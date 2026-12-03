/**
 * Allay Launcher Skin Library API
 * Cloudflare Workers + D1 (SQLite) + KV (图片/付款码二进制存储)
 *
 * 部署步骤见 worker/README.md
 */

// ==================== 配置 ====================
const TOKEN_TTL      = 7200; // Token 有效期秒数（3600s = 1小时）
const MAX_FILE_SIZE  = 5 * 1024 * 1024;                         // 5MB（KV 单值上限 25MB）
const ALLOWED_MIME   = ['image/png', 'image/jpeg', 'image/webp'];

// KV Key 前缀
const KEY_SKIN    = 'skin:';     // 存皮肤原图
const KEY_CAPE    = 'cape:';     // 存披风原图
const KEY_QR      = 'qr:';       // 存付款码

// ==================== 工具函数 ====================
function jsonResp(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' }
  });
}

function errResp(msg, status = 400) {
  return jsonResp({ ok: false, error: msg }, status);
}

function now() { return Math.floor(Date.now() / 1000); }

function generateToken() {
  const arr = new Uint8Array(32);
  crypto.getRandomValues(arr);
  return Array.from(arr, b => b.toString(16).padStart(2, '0')).join('');
}

function makeTid(type) {
  const arr = new Uint8Array(4);
  crypto.getRandomValues(arr);
  return type + '-' + Array.from(arr, b => b.toString(16).padStart(2, '0')).join('');
}

async function hashPassword(password) {
  const hashBuf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(password));
  return Array.from(new Uint8Array(hashBuf), b => b.toString(16).padStart(2, '0')).join('');
}

// 从错误中提取可读消息
function errMsg(e) {
  if (!e) return '未知错误';
  if (typeof e === 'string') return e;
  return e.message || e.toString();
}

// 生成带 CORS 头的 Response（接收 data 对象，不在外部预先序列化 body）
function withCors(data, status = 200, extraHeaders = {}) {
  const headers = new Headers({ 'Content-Type': 'application/json; charset=utf-8', ...extraHeaders });
  return new Response(JSON.stringify(data), { status, headers });
}

// ==================== Schema ====================
async function initSchema(env) {
  await env.DB.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      username    TEXT UNIQUE NOT NULL,
      email       TEXT UNIQUE,
      password    TEXT NOT NULL,
      avatar_url  TEXT DEFAULT '',
      created_at  INTEGER NOT NULL,
      role        TEXT DEFAULT 'user'
    );
    CREATE TABLE IF NOT EXISTS tokens (
      id       INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id  INTEGER NOT NULL,
      token    TEXT UNIQUE NOT NULL,
      expires  INTEGER NOT NULL,
      created  INTEGER NOT NULL,
      FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS skins (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      tid         TEXT UNIQUE NOT NULL,
      uploader_id INTEGER NOT NULL,
      name        TEXT NOT NULL,
      description TEXT DEFAULT '',
      model       TEXT DEFAULT 'classic',
      image_url   TEXT NOT NULL,
      price       REAL DEFAULT 0,
      likes       INTEGER DEFAULT 0,
      downloads   INTEGER DEFAULT 0,
      wechat_qr   TEXT DEFAULT '',
      alipay_qr   TEXT DEFAULT '',
      created_at  INTEGER NOT NULL,
      FOREIGN KEY(uploader_id) REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS capes (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      tid         TEXT UNIQUE NOT NULL,
      uploader_id INTEGER NOT NULL,
      name        TEXT NOT NULL,
      description TEXT DEFAULT '',
      image_url   TEXT NOT NULL,
      price       REAL DEFAULT 0,
      likes       INTEGER DEFAULT 0,
      downloads   INTEGER DEFAULT 0,
      wechat_qr   TEXT DEFAULT '',
      alipay_qr   TEXT DEFAULT '',
      created_at  INTEGER NOT NULL,
      FOREIGN KEY(uploader_id) REFERENCES users(id) ON DELETE CASCADE
    );
  `);

  // 幂等追加付款码列（兼容旧库，列已存在时会静默失败）
  for (const tbl of ['skins', 'capes']) {
    try { await env.DB.exec(`ALTER TABLE ${tbl} ADD COLUMN wechat_qr TEXT DEFAULT ''`); } catch (_) {}
    try { await env.DB.exec(`ALTER TABLE ${tbl} ADD COLUMN alipay_qr TEXT DEFAULT ''`); } catch (_) {}
  }

  await env.DB.exec(`
    CREATE INDEX IF NOT EXISTS idx_skins_model   ON skins(model);
    CREATE INDEX IF NOT EXISTS idx_skins_created ON skins(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_capes_created ON capes(created_at DESC);
  `);
}

// ==================== 认证 ====================
async function getAuthUser(env, request) {
  const auth = request.headers.get('Authorization') || '';
  if (!auth.startsWith('Bearer ')) return null;
  const token = auth.slice(7);
  const row = await env.DB.prepare(
    "SELECT user_id, expires FROM tokens WHERE token = ? AND expires > ?"
  ).bind(token, now()).first();
  if (!row) return null;
  return env.DB.prepare(
    "SELECT id, username, email, avatar_url, role FROM users WHERE id = ?"
  ).bind(row.user_id).first();
}

// ==================== KV 操作 ====================
async function kvPut(env, key, file) {
  const buf = await file.arrayBuffer();
  await env.SKIN_KV.put(key, buf, {
    expirationTtl: 0,
    metadata: { contentType: file.type }
  });
  return `/assets/${key}`;
}

// 修复：getWithMetadata 返回 { value, metadata }，不是 metadata 本身
async function kvGet(env, key) {
  const metaResult = await env.SKIN_KV.getWithMetadata(key, 'arrayBuffer');
  if (!metaResult.value) return null;
  const contentType = metaResult.metadata?.contentType || 'image/png';
  return { body: metaResult.value, contentType };
}

// 修复：增加 env 参数
async function handleUpload(file, env, type) {
  if (!file || !file.size) throw new Error('上传失败：无文件');
  if (file.size > MAX_FILE_SIZE) throw new Error('文件大小不能超过 5MB');
  if (!ALLOWED_MIME.includes(file.type)) throw new Error('不支持的图片格式，请使用 PNG/JPEG/WebP');

  const tid   = makeTid(type === 'cape' ? 'cape' : 'skin');
  const prefix = type === 'cape' ? KEY_CAPE : KEY_SKIN;
  await kvPut(env, `${prefix}${tid}`, file);
  return { tid, url: `/assets/${prefix}${tid}` };
}

// 修复：增加 env 参数
async function handleQrUpload(file, env, qrType) {
  if (!file || !file.size) return '';
  if (file.size > MAX_FILE_SIZE) throw new Error('付款码文件不能超过 5MB');
  if (!ALLOWED_MIME.includes(file.type)) throw new Error('不支持的图片格式，请使用 PNG/JPEG/WebP');

  const key = `${KEY_QR}${qrType}-${generateToken().slice(0, 8)}-${now()}`;
  await kvPut(env, key, file);
  return `/assets/${key}`;
}

// ==================== 列表查询 ====================
async function listItems(table, request, env) {
  try {
    const url = new URL(request.url);
    const page    = Math.max(1, parseInt(url.searchParams.get('page'))  || 1);
    const limit   = Math.min(100, Math.max(1, parseInt(url.searchParams.get('limit')) || 20));
    const offset  = (page - 1) * limit;
    const search  = (url.searchParams.get('search') || '').trim();
    const sort    = url.searchParams.get('sort') || 'time';

    let where = '1=1';
    const params = [];
    if (search) {
      where += ' AND (name LIKE ? OR description LIKE ?)';
      params.push('%' + search + '%', '%' + search + '%');
    }

    // ORDER BY 直接用列名，不需要别名（SELECT * FROM table 无别名）
    const order = (sort === 'likes') ? 'likes DESC, created_at DESC' : 'created_at DESC';

    const totalRow = await env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM ${table} WHERE ${where}`
    ).bind(...params).first();
    const total = totalRow?.cnt || 0;

    const rows = await env.DB.prepare(
      `SELECT * FROM ${table} WHERE ${where} ORDER BY ${order} LIMIT ? OFFSET ?`
    ).bind(...params, limit, offset).all();

    const data = (rows.results || []).map(r => ({
      ...r,
      price:     parseFloat(r.price)     || 0,
      likes:     parseInt(r.likes)      || 0,
      downloads: parseInt(r.downloads)  || 0,
    }));

    return { ok: true, data, page, total, pages: Math.ceil(total / limit) };
  } catch (e) {
    console.error("listItems error:", e);
    throw new Error("列表查询失败:" + errMsg(e));
  }
}

// ==================== 删除清理 ====================
async function deleteKVByKey(env, key) {
  try { await env.SKIN_KV.delete(key); } catch (_) {}
}

// ==================== 主路由 ====================
async function handleRequest(request, env) {
  const origin = request.headers.get('Origin') || '*';
  const corsHeaders = {
    'Access-Control-Allow-Origin':  origin,
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age':       '86400'
  };

  // CORS preflight
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  const url    = new URL(request.url);
  const path   = url.pathname;
  const method = request.method;

  // ---------- 根路径：API 说明 ----------
  if (path === '/' && method === 'GET') {
    return withCors({
      ok: true,
      name: 'Allay Launcher Skin Library API',
      endpoints: {
        'POST /register':    '注册账号 {username, password, email(可选)}',
        'POST /login':       '登录账号 {username, password}',
        'GET  /me':          '获取当前登录用户信息（需 Bearer Token）',
        'POST /logout':      '退出登录（需 Bearer Token）',
        'GET  /skins':       '皮肤列表（?page=1&limit=20&search=关键词&sort=time|likes）',
        'GET  /skins/{tid}': '获取单个皮肤详情',
        'POST /skins':       '上传皮肤（multipart: file, name, description, model, price, wechat_qr, alipay_qr）',
        'DELETE /skins/{tid}':'删除皮肤（需 Bearer Token）',
        'POST /skins/{tid}/like': '点赞皮肤',
        'GET  /capes':       '披风列表（同 /skins 参数）',
        'GET  /capes/{tid}': '获取单个披风详情',
        'POST /capes':       '上传披风（同 /skins 参数结构）',
        'DELETE /capes/{tid}':'删除披风（需 Bearer Token）',
        'GET  /health':      '健康检查',
      }
    }, 200, corsHeaders);
  }

  // ---------- 健康检查 ----------
  if (path === '/health') {
    return withCors({ ok: true, time: now() }, 200, corsHeaders);
  }

  // ---------- KV 图片读取代理 ----------
  if (path.startsWith('/assets/') && method === 'GET') {
    const rawKey = path.slice('/assets/'.length);
    const result = await kvGet(env, rawKey);
    if (!result) return withCors({ ok: false, error: '文件不存在' }, 404, corsHeaders);
    return new Response(result.body, {
      headers: {
        'Content-Type': result.contentType,
        'Cache-Control': 'public, max-age=86400',
        ...corsHeaders
      }
    });
  }

  // ---------- 注册 ----------
  if (path === '/register') {
    if (method === 'GET') return withCors({ ok: true, hint: '注册请使用 POST 方法，参数: {username, password, email(可选)}' }, 200, corsHeaders);
    if (method !== 'POST') return withCors({ ok: false, error: '方法不允许' }, 405, corsHeaders);
    let data;
    try { data = await request.json(); } catch { return withCors({ ok: false, error: '请求格式错误' }, 400, corsHeaders); }
    const username = (data.username || '').trim();
    const password = data.password || '';
    const email    = (data.email || '').trim();

    if (!username || username.length < 2 || username.length > 20) return withCors({ ok: false, error: '用户名 2-20 位字符' }, 400, corsHeaders);
    if (!password || password.length < 6) return withCors({ ok: false, error: '密码至少 6 位' }, 400, corsHeaders);

    const pwHash = await hashPassword(password);
    let uid, token;
    try {
      const result = await env.DB.prepare(
        "INSERT INTO users (username, email, password, created_at) VALUES (?, ?, ?, ?)"
      ).bind(username, email || null, pwHash, now()).run();
      uid = result.meta?.last_row_id;
      token = generateToken();
      await env.DB.prepare(
        "INSERT INTO tokens (user_id, token, expires, created) VALUES (?, ?, ?, ?)"
      ).bind(uid, token, now() + TOKEN_TTL, now()).run();
    } catch (e) {
      const msg = errMsg(e);
      if (msg.includes('UNIQUE') || e?.code === 2067) return withCors({ ok: false, error: '用户名或邮箱已被注册' }, 409, corsHeaders);
      return withCors({ ok: false, error: '注册失败' }, 500, corsHeaders);
    }

    return withCors({ ok: true, token, user: { id: uid, username, email } }, 200, corsHeaders);
  }

  // ---------- 登录 ----------
  if (path === '/login') {
    if (method === 'GET') return withCors({ ok: true, hint: '登录请使用 POST 方法，参数: {username, password}' }, 200, corsHeaders);
    if (method !== 'POST') return withCors({ ok: false, error: '方法不允许' }, 405, corsHeaders);
    let data;
    try { data = await request.json(); } catch { return withCors({ ok: false, error: '请求格式错误' }, 400, corsHeaders); }
    const username = (data.username || '').trim();
    const password = data.password || '';
    if (!username || !password) return withCors({ ok: false, error: '请输入用户名和密码' }, 400, corsHeaders);

    const pwHash = await hashPassword(password);
    const user = await env.DB.prepare(
      "SELECT id, username, password, avatar_url, email FROM users WHERE username = ? OR email = ? LIMIT 1"
    ).bind(username, username).first();

    if (!user || user.password !== pwHash) return withCors({ ok: false, error: '用户名或密码错误' }, 401, corsHeaders);

    await env.DB.prepare("DELETE FROM tokens WHERE user_id = ?").bind(user.id).run();
    const token = generateToken();
    await env.DB.prepare(
      "INSERT INTO tokens (user_id, token, expires, created) VALUES (?, ?, ?, ?)"
    ).bind(user.id, token, now() + TOKEN_TTL, now()).run();

    return withCors({
      ok: true, token,
      user: { id: user.id, username: user.username, email: user.email || '', avatar_url: user.avatar_url || '' }
    }, 200, corsHeaders);
  }

  // ---------- 当前用户 ----------
  if (path === '/me' && method === 'GET') {
    const user = await getAuthUser(env, request);
    if (!user) return withCors({ ok: false, error: '未登录' }, 401, corsHeaders);
    return withCors({ ok: true, user }, 200, corsHeaders);
  }

  // ---------- 登出 ----------
  if (path === '/logout' && method === 'POST') {
    const user = await getAuthUser(env, request);
    if (!user) return withCors({ ok: false, error: '未登录' }, 401, corsHeaders);
    await env.DB.prepare("DELETE FROM tokens WHERE user_id = ?").bind(user.id).run();
    return withCors({ ok: true }, 200, corsHeaders);
  }

  // ---------- 列表 ----------
  if (path === '/skins' && method === 'GET') return withCors(await listItems('skins', request, env), 200, corsHeaders);
  if (path === '/capes' && method === 'GET') return withCors(await listItems('capes', request, env), 200, corsHeaders);

  // ---------- 单个详情 ----------
  const skinMatch = path.match(/^\/skins\/([^/]+)$/);
  if (skinMatch && method === 'GET') {
    const row = await env.DB.prepare("SELECT * FROM skins WHERE tid = ?").bind(skinMatch[1]).first();
    if (!row) return withCors({ ok: false, error: '皮肤不存在' }, 404, corsHeaders);
    return withCors({ ok: true, data: { ...row, price: parseFloat(row.price)||0, likes: parseInt(row.likes)||0, downloads: parseInt(row.downloads)||0 } }, 200, corsHeaders);
  }

  const capeMatch = path.match(/^\/capes\/([^/]+)$/);
  if (capeMatch && method === 'GET') {
    const row = await env.DB.prepare("SELECT * FROM capes WHERE tid = ?").bind(capeMatch[1]).first();
    if (!row) return withCors({ ok: false, error: '披风不存在' }, 404, corsHeaders);
    return withCors({ ok: true, data: { ...row, price: parseFloat(row.price)||0, likes: parseInt(row.likes)||0, downloads: parseInt(row.downloads)||0 } }, 200, corsHeaders);
  }

  // ---------- 上传皮肤 ----------
  if (path === '/skins' && method === 'POST') {
    const user = await getAuthUser(env, request);
    if (!user) return withCors({ ok: false, error: '未登录' }, 401, corsHeaders);

    const ct = request.headers.get('Content-Type') || '';
    if (!ct.includes('multipart/form-data')) return withCors({ ok: false, error: '请使用 multipart/form-data' }, 400, corsHeaders);

    const fd    = await request.formData();
    const name  = (fd.get('name') || '').toString().trim();
    const desc  = (fd.get('description') || '').toString().trim();
    const model = ['classic','slim'].includes(fd.get('model')) ? fd.get('model') : 'classic';
    const price = Math.max(0, parseFloat(fd.get('price')) || 0);

    if (!name) return withCors({ ok: false, error: '请输入名称' }, 400, corsHeaders);
    const file = fd.get('file');
    if (!file) return withCors({ ok: false, error: '请选择图片文件' }, 400, corsHeaders);

    try {
      // 修复：传入 env 参数
      const upload   = await handleUpload(file, env, 'skin');
      const wechatQr = await handleQrUpload(fd.get('wechat_qr'), env, 'wechat');
      const alipayQr = await handleQrUpload(fd.get('alipay_qr'), env, 'alipay');

      await env.DB.prepare(
        "INSERT INTO skins (tid, uploader_id, name, description, model, image_url, price, wechat_qr, alipay_qr, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
      ).bind(upload.tid, user.id, name, desc, model, upload.url, price, wechatQr, alipayQr, now()).run();

      return withCors({ ok: true, tid: upload.tid, url: upload.url }, 200, corsHeaders);
    } catch (e) {
      return withCors({ ok: false, error: errMsg(e) }, 500, corsHeaders);
    }
  }

  // ---------- 上传披风 ----------
  if (path === '/capes' && method === 'POST') {
    const user = await getAuthUser(env, request);
    if (!user) return withCors({ ok: false, error: '未登录' }, 401, corsHeaders);

    const fd    = await request.formData();
    const name  = (fd.get('name') || '').toString().trim();
    const desc  = (fd.get('description') || '').toString().trim();
    const price = Math.max(0, parseFloat(fd.get('price')) || 0);

    if (!name) return withCors({ ok: false, error: '请输入名称' }, 400, corsHeaders);
    const file = fd.get('file');
    if (!file) return withCors({ ok: false, error: '请选择图片文件' }, 400, corsHeaders);

    try {
      // 修复：传入 env 参数
      const upload   = await handleUpload(file, env, 'cape');
      const wechatQr = await handleQrUpload(fd.get('wechat_qr'), env, 'wechat');
      const alipayQr = await handleQrUpload(fd.get('alipay_qr'), env, 'alipay');

      await env.DB.prepare(
        "INSERT INTO capes (tid, uploader_id, name, description, image_url, price, wechat_qr, alipay_qr, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
      ).bind(upload.tid, user.id, name, desc, upload.url, price, wechatQr, alipayQr, now()).run();

      return withCors({ ok: true, tid: upload.tid, url: upload.url }, 200, corsHeaders);
    } catch (e) {
      return withCors({ ok: false, error: errMsg(e) }, 500, corsHeaders);
    }
  }

  // ---------- 点赞 ----------
  const likeMatch = path.match(/^\/(skins|capes)\/([^/]+)\/like$/);
  if (likeMatch && method === 'POST') {
    const user = await getAuthUser(env, request);
    if (!user) return withCors({ ok: false, error: '未登录' }, 401, corsHeaders);
    const table = likeMatch[1] === 'skins' ? 'skins' : 'capes';
    await env.DB.prepare(`UPDATE ${table} SET likes = likes + 1 WHERE tid = ?`).bind(likeMatch[2]).run();
    return withCors({ ok: true }, 200, corsHeaders);
  }

  // ---------- 删除 ----------
  const deleteMatch = path.match(/^\/(skins|capes)\/([^/]+)$/);
  if (deleteMatch && method === 'DELETE') {
    const user = await getAuthUser(env, request);
    if (!user) return withCors({ ok: false, error: '未登录' }, 401, corsHeaders);

    const type = deleteMatch[1];
    const tid  = deleteMatch[2];
    const table = type === 'skins' ? 'skins' : 'capes';

    const row = await env.DB.prepare(`SELECT uploader_id, image_url, wechat_qr, alipay_qr FROM ${table} WHERE tid = ?`).bind(tid).first();
    if (!row) return withCors({ ok: false, error: '不存在' }, 404, corsHeaders);
    if (row.uploader_id !== user.id && user.role !== 'admin') return withCors({ ok: false, error: '无权删除' }, 403, corsHeaders);

    // 清理 KV：原图 + 付款码
    await deleteKVByKey(env, `${type === 'skins' ? 'skin' : 'cape'}:${tid}`);
    if (row.wechat_qr) await deleteKVByKey(env, row.wechat_qr.replace('/assets/', ''));
    if (row.alipay_qr) await deleteKVByKey(env, row.alipay_qr.replace('/assets/', ''));

    await env.DB.prepare(`DELETE FROM ${table} WHERE tid = ?`).bind(tid).run();
    return withCors({ ok: true }, 200, corsHeaders);
  }

  return withCors({ ok: false, error: '接口不存在', tip: '访问 / 查看可用接口列表' }, 404, corsHeaders);
}

// ==================== Worker 入口 ====================
// 修复1：外层全局 try/catch，防止 1101
// 修复2：注释掉 initSchema，表已手动创建，每次请求执行会触发 D1 锁
export default {
  async fetch(request, env, ctx) {
    try {
      // initSchema 只需手动执行一次（已通过 wrangler d1 execute 完成），不再每次请求执行
      // await initSchema(env);
      return await handleRequest(request, env);
    } catch (e) {
      console.error("Global Uncaught Exception:", e);
      return new Response(JSON.stringify({ ok: false, error: errMsg(e), stack: e.stack }), {
        status: 500,
        headers: {
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': '*'
        }
      });
    }
  }
};
