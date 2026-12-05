<?php
/**
 * ZenithPC Skin Library API
 * 
 * 独立 PHP 后端，SQLite 存储，零外部依赖。
 * 部署方式：把本文件 + skinlib.db（自动生成）放到 Web 服务器任意目录即可。
 * 
 * 环境变量（可在 .htaccess 或服务器配置中设置）：
 *   ZENITH_DB_PATH   - SQLite 数据库路径（默认 ./skinlib.db）
 *   ZENITH_TOKEN_TTL - Token 有效期秒数（默认 7200 = 2小时）
 */

// ==================== 配置 ====================
$dbPath   = getenv('ZENITH_DB_PATH') ?: __DIR__ . '/skinlib.db';
$tokenTtl = (int)(getenv('ZENITH_TOKEN_TTL') ?: 7200);
$maxFileSize = 5 * 1024 * 1024; // 5MB
$allowedMime = ['image/png', 'image/jpeg', 'image/webp'];

header('Content-Type: application/json; charset=utf-8');
header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Methods: GET, POST, PUT, DELETE, OPTIONS');
header('Access-Control-Allow-Headers: Content-Type, Authorization');

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(200);
    exit;
}

// ==================== DB ====================
function getDB(): PDO {
    static $pdo = null;
    if ($pdo === null) {
        $dir = dirname($dbPath);
        if (!is_dir($dir)) mkdir($dir, 0755, true);
        $pdo = new PDO('sqlite:' . $dbPath);
        $pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
        $pdo->exec('PRAGMA journal_mode=WAL');
        initSchema($pdo);
    }
    return $pdo;
}

function initSchema(PDO $db): void {
    $db->exec("CREATE TABLE IF NOT EXISTS users (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        username    TEXT UNIQUE NOT NULL,
        email       TEXT UNIQUE,
        password    TEXT NOT NULL,
        avatar_url  TEXT DEFAULT '',
        created_at  INTEGER NOT NULL,
        role        TEXT DEFAULT 'user'
    )");
    $db->exec("CREATE TABLE IF NOT EXISTS tokens (
        id       INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id  INTEGER NOT NULL,
        token    TEXT UNIQUE NOT NULL,
        expires  INTEGER NOT NULL,
        created  INTEGER NOT NULL,
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
    )");
    $db->exec("CREATE TABLE IF NOT EXISTS skins (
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
    )");
    $db->exec("CREATE TABLE IF NOT EXISTS capes (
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
    )");
    // 为旧库自动追加付款码列（幂等，已存在则忽略）
    foreach (['skins', 'capes'] as $tbl) {
        try { $db->exec("ALTER TABLE $tbl ADD COLUMN wechat_qr TEXT DEFAULT ''"); } catch (Exception $e) {}
        try { $db->exec("ALTER TABLE $tbl ADD COLUMN alipay_qr TEXT DEFAULT ''"); } catch (Exception $e) {}
    }
    $db->exec("CREATE INDEX IF NOT EXISTS idx_skins_model   ON skins(model)");
    $db->exec("CREATE INDEX IF NOT EXISTS idx_skins_created ON skins(created_at DESC)");
    $db->exec("CREATE INDEX IF NOT EXISTS idx_capes_created ON capes(created_at DESC)");
}

// ==================== 工具 ====================
function jsonResp(mixed $data, int $code = 200): void {
    http_response_code($code);
    echo json_encode($data, JSON_UNESCAPED_UNICODE);
    exit;
}

function errResp(string $msg, int $code = 400): void {
    jsonResp(['ok' => false, 'error' => $msg], $code);
}

function now(): int { return time(); }

function generateToken(): string {
    return bin2hex(random_bytes(32));
}

function getAuthHeader(): ?string {
    $auth = $_SERVER['HTTP_AUTHORIZATION'] ?? '';
    return str_starts_with($auth, 'Bearer ') ? substr($auth, 7) : null;
}

function requireAuth(): array {
    $token = getAuthHeader();
    if (!$token) errResp('未登录', 401);
    $db = getDB();
    $row = $db->prepare("SELECT user_id, expires FROM tokens WHERE token = ? AND expires > ?");
    $row->execute([$token, now()]);
    $t = $row->fetch(PDO::FETCH_ASSOC);
    if (!$t) errResp('登录已过期，请重新登录', 401);
    $user = $db->prepare("SELECT id, username, email, avatar_url, role FROM users WHERE id = ?");
    $user->execute([$t['user_id']]);
    $u = $user->fetch(PDO::FETCH_ASSOC);
    if (!$u) errResp('用户不存在', 401);
    return $u;
}

function loginCheck(string $username, string $password): array {
    $db = getDB();
    $row = $db->prepare("SELECT id, username, password, avatar_url FROM users WHERE username = ? OR email = ? LIMIT 1");
    $row->execute([$username, $username]);
    $u = $row->fetch(PDO::FETCH_ASSOC);
    if (!$u || !password_verify($password, $u['password'])) errResp('用户名或密码错误', 401);
    // 刷新 token
    $db->prepare("DELETE FROM tokens WHERE user_id = ?")->execute([$u['id']]);
    $token = generateToken();
    $expires = now() + $tokenTtl;
    $db->prepare("INSERT INTO tokens (user_id, token, expires, created) VALUES (?, ?, ?, ?)")
       ->execute([$u['id'], $token, $expires, now()]);
    return [
        'ok'    => true,
        'token' => $token,
        'user'  => [
            'id'         => (int)$u['id'],
            'username'   => $u['username'],
            'email'      => $u['email'] ?? '',
            'avatar_url' => $u['avatar_url'] ?? '',
        ]
    ];
}

// 生成统一 tid（格式：site-{short_id}）
function makeTid(string $type): string {
    return $type . '-' . bin2hex(random_bytes(4));
}

// 上传文件处理
function handleUpload(array $file, string $ext): array {
    if (!isset($file['tmp_name']) || !is_uploaded_file($file['tmp_name'])) {
        errResp('上传失败：无文件');
    }
    if ($file['size'] > $maxFileSize) errResp('文件大小不能超过 5MB');
    $mime = mime_content_type($file['tmp_name']);
    if (!in_array($mime, $allowedMime, true)) errResp('不支持的图片格式，请使用 PNG/JPEG/WebP');

    $uploadDir = __DIR__ . '/assets/' . ($ext === 'cape' ? 'capes' : 'skins');
    if (!is_dir($uploadDir)) mkdir($uploadDir, 0755, true);

    $tid = makeTid($ext);
    $dest = $uploadDir . '/' . $tid . '.png';
    move_uploaded_file($file['tmp_name'], $dest);
    return ['tid' => $tid, 'url' => '/assets/' . ($ext === 'cape' ? 'capes' : 'skins') . '/' . $tid . '.png'];
}

// 上传付款码（独立目录，不生成 tid）
function handleQrUpload(array $file, string $qrType): array {
    if (!isset($file['tmp_name']) || !is_uploaded_file($file['tmp_name'])) return '';
    if ($file['size'] > $maxFileSize) errResp('付款码文件不能超过 5MB');
    $mime = mime_content_type($file['tmp_name']);
    if (!in_array($mime, $allowedMime, true)) errResp('不支持的图片格式，请使用 PNG/JPEG/WebP');

    $qrDir = __DIR__ . '/assets/qrcodes';
    if (!is_dir($qrDir)) mkdir($qrDir, 0755, true);

    $safeName = preg_replace('/[^a-zA-Z0-9_\-]/', '_', basename($file['name'])) . '.' . pathinfo($file['name'], PATHINFO_EXTENSION);
    $destName = $qrType . '-' . bin2hex(random_bytes(4)) . '-' . time() . '.' . pathinfo($safeName, PATHINFO_EXTENSION);
    $dest = $qrDir . '/' . $destName;
    if (!move_uploaded_file($file['tmp_name'], $dest)) errResp('付款码上传失败');
    return '/assets/qrcodes/' . $destName;
}

// ==================== 路由 ====================
$path = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
$body = json_decode(file_get_contents('php://input'), true) ?? [];

// ---------- 认证 ----------
if ($path === '/register' && $_SERVER['REQUEST_METHOD'] === 'POST') {
    $username = trim($body['username'] ?? '');
    $password = $body['password'] ?? '';
    $email    = trim($body['email'] ?? '');
    if (!$username || strlen($username) < 2 || strlen($username) > 20) errResp('用户名 2-20 位字符');
    if (!$password || strlen($password) < 6) errResp('密码至少 6 位');
    $db = getDB();
    try {
        $db->beginTransaction();
        $stmt = $db->prepare("INSERT INTO users (username, email, password, created_at) VALUES (?, ?, ?, ?)");
        $stmt->execute([$username, $email ?: null, password_hash($password, PASSWORD_BCRYPT), now()]);
        $userId = (int)$db->lastInsertId();
        $token = generateToken();
        $expires = now() + $tokenTtl;
        $db->prepare("INSERT INTO tokens (user_id, token, expires, created) VALUES (?, ?, ?, ?)")
           ->execute([$userId, $token, $expires, now()]);
        $db->commit();
        jsonResp([
            'ok'    => true,
            'token' => $token,
            'user'  => ['id' => $userId, 'username' => $username, 'email' => $email]
        ]);
    } catch (PDOException $e) {
        $db->rollBack();
        if (str_contains($e->getMessage(), 'UNIQUE')) errResp('用户名或邮箱已被注册', 409);
        errResp('注册失败：' . $e->getMessage());
    }
}

if ($path === '/login' && $_SERVER['REQUEST_METHOD'] === 'POST') {
    loginCheck($body['username'] ?? '', $body['password'] ?? '');
}

if ($path === '/me' && $_SERVER['REQUEST_METHOD'] === 'GET') {
    $user = requireAuth();
    jsonResp(['ok' => true, 'user' => $user]);
}

if ($path === '/logout' && $_SERVER['REQUEST_METHOD'] === 'POST') {
    $user = requireAuth();
    getDB()->prepare("DELETE FROM tokens WHERE user_id = ?")->execute([$user['id']]);
    jsonResp(['ok' => true]);
}

// ---------- 皮肤列表 / 搜索 ----------
if ($path === '/skins' && $_SERVER['REQUEST_METHOD'] === 'GET') {
    $db    = getDB();
    $page  = max(1, (int)($_GET['page']  ?? 1));
    $limit = min(100, max(1, (int)($_GET['limit'] ?? 20)));
    $offset = ($page - 1) * $limit;
    $search = trim($_GET['search'] ?? '');
    $model  = $_GET['model'] ?? '';
    $sort   = $_GET['sort'] ?? 'time';

    $where = '1=1';
    $params = [];
    if ($search) {
        $where .= ' AND (s.name LIKE ? OR s.description LIKE ?)';
        $params[] = "%$search%";
        $params[] = "%$search%";
    }
    if ($model) {
        $where .= ' AND s.model = ?';
        $params[] = $model;
    }
    $order = match ($sort) {
        'likes' => 's.likes DESC, s.created_at DESC',
        default => 's.created_at DESC',
    };
    $total = (int)$db->prepare("SELECT COUNT(*) FROM skins s WHERE $where")->execute($params)->fetchColumn();
    $rows  = $db->prepare("SELECT * FROM skins s WHERE $where ORDER BY $order LIMIT $limit OFFSET $offset")
                 ->execute($params)->fetchAll(PDO::FETCH_ASSOC);
    foreach ($rows as &$r) { $r['price'] = (float)$r['price']; $r['likes'] = (int)$r['likes']; $r['downloads'] = (int)$r['downloads']; }
    jsonResp(['ok' => true, 'data' => $rows, 'page' => $page, 'total' => $total, 'pages' => (int)ceil($total / $limit)]);
}

// ---------- 披风列表 ----------
if ($path === '/capes' && $_SERVER['REQUEST_METHOD'] === 'GET') {
    $db    = getDB();
    $page  = max(1, (int)($_GET['page']  ?? 1));
    $limit = min(100, max(1, (int)($_GET['limit'] ?? 20)));
    $offset = ($page - 1) * $limit;
    $search = trim($_GET['search'] ?? '');
    $sort   = $_GET['sort'] ?? 'time';

    $where = '1=1';
    $params = [];
    if ($search) {
        $where .= ' AND (c.name LIKE ? OR c.description LIKE ?)';
        $params[] = "%$search%";
        $params[] = "%$search%";
    }
    $order = match ($sort) {
        'likes' => 'c.likes DESC, c.created_at DESC',
        default => 'c.created_at DESC',
    };
    $total = (int)$db->prepare("SELECT COUNT(*) FROM capes c WHERE $where")->execute($params)->fetchColumn();
    $rows  = $db->prepare("SELECT * FROM capes c WHERE $where ORDER BY $order LIMIT $limit OFFSET $offset")
                 ->execute($params)->fetchAll(PDO::FETCH_ASSOC);
    foreach ($rows as &$r) { $r['price'] = (float)$r['price']; $r['likes'] = (int)$r['likes']; $r['downloads'] = (int)$r['downloads']; }
    jsonResp(['ok' => true, 'data' => $rows, 'page' => $page, 'total' => $total, 'pages' => (int)ceil($total / $limit)]);
}

// ---------- 单个详情 ----------
if (preg_match('#^/skins/([^/]+)$#', $path, $m) && $_SERVER['REQUEST_METHOD'] === 'GET') {
    $db = getDB();
    $row = $db->prepare("SELECT * FROM skins WHERE tid = ?")->execute([$m[1]])->fetch(PDO::FETCH_ASSOC);
    if (!$row) errResp('皮肤不存在', 404);
    $row['price'] = (float)$row['price']; $row['likes'] = (int)$row['likes']; $row['downloads'] = (int)$row['downloads'];
    jsonResp(['ok' => true, 'data' => $row]);
}

if (preg_match('#^/capes/([^/]+)$#', $path, $m) && $_SERVER['REQUEST_METHOD'] === 'GET') {
    $db = getDB();
    $row = $db->prepare("SELECT * FROM capes WHERE tid = ?")->execute([$m[1]])->fetch(PDO::FETCH_ASSOC);
    if (!$row) errResp('披风不存在', 404);
    $row['price'] = (float)$row['price']; $row['likes'] = (int)$row['likes']; $row['downloads'] = (int)$row['downloads'];
    jsonResp(['ok' => true, 'data' => $row]);
}

// ---------- 上传皮肤 ----------
if ($path === '/skins' && $_SERVER['REQUEST_METHOD'] === 'POST') {
    $user = requireAuth();
    $name       = trim($body['name'] ?? '');
    $description = trim($body['description'] ?? '');
    $model      = in_array($body['model'] ?? '', ['classic','slim']) ? $body['model'] : 'classic';
    $price      = max(0, (float)($body['price'] ?? 0));
    if (!$name) errResp('请输入名称');
    if (!isset($_FILES['file'])) errResp('请选择图片文件');
    $upload = handleUpload($_FILES['file'], 'skin');
    $tid = $upload['tid'];

    $wechatQr = handleQrUpload($_FILES['wechat_qr'] ?? [], 'wechat');
    $alipayQr = handleQrUpload($_FILES['alipay_qr'] ?? [], 'alipay');

    $db  = getDB();
    try {
        $db->prepare("INSERT INTO skins (tid, uploader_id, name, description, model, image_url, price, wechat_qr, alipay_qr, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
           ->execute([$tid, $user['id'], $name, $description, $model, $upload['url'], $price, $wechatQr, $alipayQr, now()]);
        jsonResp(['ok' => true, 'tid' => $tid, 'url' => $upload['url']]);
    } catch (PDOException $e) {
        if (str_contains($e->getMessage(), 'UNIQUE')) errResp('该文件已存在', 409);
        errResp('上传失败：' . $e->getMessage());
    }
}

// ---------- 上传披风 ----------
if ($path === '/capes' && $_SERVER['REQUEST_METHOD'] === 'POST') {
    $user = requireAuth();
    $name       = trim($body['name'] ?? '');
    $description = trim($body['description'] ?? '');
    $price      = max(0, (float)($body['price'] ?? 0));
    if (!$name) errResp('请输入名称');
    if (!isset($_FILES['file'])) errResp('请选择图片文件');
    $upload = handleUpload($_FILES['file'], 'cape');
    $tid = $upload['tid'];

    $wechatQr = handleQrUpload($_FILES['wechat_qr'] ?? [], 'wechat');
    $alipayQr = handleQrUpload($_FILES['alipay_qr'] ?? [], 'alipay');

    $db  = getDB();
    try {
        $db->prepare("INSERT INTO capes (tid, uploader_id, name, description, image_url, price, wechat_qr, alipay_qr, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
           ->execute([$tid, $user['id'], $name, $description, $upload['url'], $price, $wechatQr, $alipayQr, now()]);
        jsonResp(['ok' => true, 'tid' => $tid, 'url' => $upload['url']]);
    } catch (PDOException $e) {
        if (str_contains($e->getMessage(), 'UNIQUE')) errResp('该文件已存在', 409);
        errResp('上传失败：' . $e->getMessage());
    }
}

// ---------- 点赞 ----------
if (preg_match('#^/(skins|capes)/([^/]+)/like$#', $path, $m) && $_SERVER['REQUEST_METHOD'] === 'POST') {
    $user = requireAuth();
    $type = $m[1]; $tid = $m[2];
    $table = $type === 'skins' ? 'skins' : 'capes';
    $db = getDB();
    $db->prepare("UPDATE $table SET likes = likes + 1 WHERE tid = ?")->execute([$tid]);
    jsonResp(['ok' => true]);
}

// ---------- 删除（仅上传者或管理员） ----------
if (preg_match('#^/(skins|capes)/([^/]+)$#', $path, $m) && $_SERVER['REQUEST_METHOD'] === 'DELETE') {
    $user = requireAuth();
    $type = $m[1]; $tid = $m[2];
    $table = $type === 'skins' ? 'skins' : 'capes';
    $db = getDB();
    $row = $db->prepare("SELECT uploader_id FROM $table WHERE tid = ?")->execute([$tid])->fetch(PDO::FETCH_ASSOC);
    if (!$row) errResp('不存在', 404);
    if ($row['uploader_id'] !== (int)$user['id'] && $user['role'] !== 'admin') errResp('无权删除', 403);
    $pathToDelete = __DIR__ . '/assets/' . ($type === 'skins' ? 'skins' : 'capes') . '/' . $tid . '.png';
    @unlink($pathToDelete);
    $db->prepare("DELETE FROM $table WHERE tid = ?")->execute([$tid]);
    jsonResp(['ok' => true]);
}

// ---------- 404 ----------
errResp('接口不存在', 404);
