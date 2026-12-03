import http from 'http'
import path from 'path'
import fs from 'fs/promises'
import fsSync from 'fs'
import crypto from 'crypto'
import { GamePaths } from './GamePaths.js'

/**
 * 本地 Yggdrasil 皮肤服务器
 *
 * 目的：让启动器里自定义的皮肤（离线皮肤 / 在线皮肤库 / LittleSkin 账户皮肤）
 *       能在游戏内正常显示。
 *
 * 原理：
 *   authlib-injector 会把游戏进程对 Yggdrasil API 的请求劫持到本服务器，
 *   本服务器返回当前选中皮肤的 textures 属性，游戏据此渲染皮肤。
 *
 * 关键点（见官方规范 yggdrasil-server-technical-specification）：
 *   - API 元数据：{ meta, skinDomains, signaturePublickey }
 *   - 纹理属性 value = Base64(JSON)，signature = RSA-SHA1(value) 的 Base64
 *   - 纹理图片响应头必须是 Content-Type: image/png
 *   - 离线 UUID = UUID.nameUUIDFromBytes("OfflinePlayer:<name>")（md5）
 */
export class YggdrasilSkinServer {
  static get KeyDir() {
    return path.join(GamePaths.RuntimeRoot, 'yggdrasil')
  }

  static get PrivateKeyPath() {
    return path.join(this.KeyDir, 'private.pem')
  }

  static get PublicKeyPath() {
    return path.join(this.KeyDir, 'public.pem')
  }

  /**
   * @param {{name?:string,uuid?:string,skinPath?:string,model?:string,capePath?:string,upstream?:string}} opts
   *   upstream：上游认证服务器（LittleSkin 等），用于转发登录 / 联机相关请求
   */
  constructor(opts = {}) {
    this.name = String(opts.name || 'Player')
    this.uuid = normalizeUuid(opts.uuid) || offlineUuid(this.name)
    this.skinPath = opts.skinPath || ''
    this.model = opts.model === 'slim' ? 'slim' : 'classic'
    this.capePath = opts.capePath || ''
    this.upstream = String(opts.upstream || '').trim().replace(/\/+$/, '')

    this._server = null
    this._port = 0
    this._keys = null
    this._skin = null // { hash, buffer }
    this._cape = null // { hash, buffer }
  }

  get apiRoot() {
    return `http://127.0.0.1:${this._port}`
  }

  /** 启动服务器，返回 API 根地址（http://127.0.0.1:<port>） */
  async start() {
    if (this._server) return this.apiRoot
    this._keys = await this._loadKeys()
    await this._loadSkin()

    this._server = http.createServer((req, res) => {
      this._handle(req, res).catch((err) => {
        try {
          res.writeHead(500, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ error: 'InternalServerError', errorMessage: err?.message || 'error' }))
        } catch {
          /* 忽略 */
        }
      })
    })

    await new Promise((resolve, reject) => {
      this._server.once('error', reject)
      this._server.listen(0, '127.0.0.1', () => resolve())
    })
    this._port = this._server.address().port
    return this.apiRoot
  }

  async stop() {
    if (!this._server) return
    const server = this._server
    this._server = null
    await new Promise((resolve) => server.close(() => resolve()))
  }

  /** 供 -Dauthlibinjector.yggdrasil.prefetched 使用的 Base64 元数据 */
  buildPrefetched() {
    return Buffer.from(JSON.stringify(this.buildMetadata()), 'utf8').toString('base64')
  }

  buildMetadata() {
    return {
      meta: {
        serverName: 'Allay Launcher',
        implementationName: 'Allay Launcher',
        implementationVersion: '1.0.0',
        feature: { non_email_login: true }
      },
      skinDomains: ['127.0.0.1', 'localhost'],
      signaturePublickey: this._keys?.publicKey || ''
    }
  }

  /* ================= HTTP 路由 ================= */

  async _handle(req, res) {
    const url = new URL(req.url, this.apiRoot)
    const pathname = decodeURIComponent(url.pathname)
    const method = (req.method || 'GET').toUpperCase()

    // API 元数据
    if (method === 'GET' && (pathname === '/' || pathname === '')) {
      return this._json(res, 200, this.buildMetadata())
    }

    // 认证相关
    if (method === 'POST' && pathname === '/authserver/authenticate') {
      return this._authenticate(req, res)
    }
    if (method === 'POST' && pathname === '/authserver/refresh') {
      return this._refresh(req, res)
    }
    if (method === 'POST' && pathname === '/authserver/validate') {
      return this._empty(res, 204)
    }
    if (method === 'POST' && (pathname === '/authserver/invalidate' || pathname === '/authserver/signout')) {
      return this._empty(res, 204)
    }

    // 档案（含皮肤纹理）
    const profileMatch = pathname.match(/^\/sessionserver\/session\/minecraft\/profile\/([^/]+)$/)
    if (method === 'GET' && profileMatch) {
      const uuid = normalizeUuid(profileMatch[1])
      if (!uuid || uuid === this.uuid) {
        return this._profile(res, url.searchParams.get('unsigned'))
      }
      // 其它玩家：转发到上游（若有）
      if (await this._proxy(req, res, null)) return
      return this._json(res, 204, null)
    }

    // 联机校验：转发到上游，保证 LittleSkin 联机可用
    if (pathname === '/sessionserver/session/minecraft/join' || pathname === '/sessionserver/session/minecraft/hasJoined') {
      const body = await readBody(req)
      if (await this._proxy(req, res, body)) return
      return this._json(res, 204, null)
    }

    // 皮肤纹理图片
    const texMatch = pathname.match(/^\/textures\/(.+)$/)
    if (method === 'GET' && texMatch) {
      return this._texture(res, texMatch[1])
    }

    // 其它请求尽量转发到上游
    if (this.upstream) {
      const body = await readBody(req)
      if (await this._proxy(req, res, body)) return
    }

    return this._json(res, 404, { error: 'NotFound', errorMessage: 'Not Found' })
  }

  _authenticate(req, res) {
    return readBody(req).then((body) => {
      const clientToken = String(body?.clientToken || randomHex(16))
      return this._json(res, 200, {
        accessToken: this._accessToken(),
        clientToken,
        availableProfiles: [this._profileRef()],
        selectedProfile: this._profileRef(),
        user: { id: randomHex(16), properties: [] }
      })
    })
  }

  _refresh(req, res) {
    return readBody(req).then((body) => {
      const clientToken = String(body?.clientToken || randomHex(16))
      return this._json(res, 200, {
        accessToken: this._accessToken(),
        clientToken,
        selectedProfile: this._profileRef(),
        user: { id: randomHex(16), properties: [] }
      })
    })
  }

  _profileRef() {
    return { id: this.uuid, name: this.name }
  }

  /** 稳定的本地访问令牌（游戏启动时也会直接传入真实令牌，这里仅作兜底） */
  _accessToken() {
    return crypto.createHash('sha1').update(`Allay Launcher:${this.uuid}`).digest('hex')
  }

  _profile(res, unsigned) {
    const properties = []
    const tex = this._texturesProperty()
    if (tex) {
      if (String(unsigned) === 'true') {
        properties.push({ name: 'textures', value: tex.value })
      } else {
        properties.push(tex)
      }
    }
    return this._json(res, 200, {
      id: this.uuid,
      name: this.name,
      properties
    })
  }

  _texturesProperty() {
    if (!this._skin && !this._cape) return null
    const payload = {
      timestamp: Date.now(),
      profileId: this.uuid,
      profileName: this.name,
      textures: {}
    }
    if (this._skin) {
      payload.textures.SKIN = {
        url: `${this.apiRoot}/textures/${this._skin.hash}`
      }
      if (this.model === 'slim') {
        payload.textures.SKIN.metadata = { model: 'slim' }
      }
    }
    if (this._cape) {
      payload.textures.CAPE = {
        url: `${this.apiRoot}/textures/${this._cape.hash}`
      }
    }
    const value = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64')
    const signature = crypto
      .createSign('RSA-SHA1')
      .update(value, 'utf8')
      .sign(this._keys.privateKey, 'base64')
    return { name: 'textures', value, signature }
  }

  _texture(res, hash) {
    if (this._cape && hash === this._cape.hash) {
      res.writeHead(200, {
        'Content-Type': 'image/png',
        'Content-Length': this._cape.buffer.length,
        'Cache-Control': 'no-store'
      })
      res.end(this._cape.buffer)
      return
    }
    if (!this._skin || hash !== this._skin.hash) {
      return this._json(res, 404, { error: 'NotFound', errorMessage: 'Texture not found' })
    }
    res.writeHead(200, {
      'Content-Type': 'image/png',
      'Content-Length': this._skin.buffer.length,
      'Cache-Control': 'no-store'
    })
    res.end(this._skin.buffer)
  }

  /* ================= 上游转发 ================= */

  async _proxy(req, res, bodyBuffer) {
    if (!this.upstream) return false
    try {
      const headers = { ...req.headers }
      delete headers.host
      delete headers.connection
      delete headers['content-length']

      const hasBody = bodyBuffer && bodyBuffer.length > 0
      const resp = await fetch(`${this.upstream}${req.url}`, {
        method: req.method,
        headers,
        body: hasBody ? bodyBuffer : undefined,
        signal: AbortSignal.timeout(15000)
      })

      const buf = Buffer.from(await resp.arrayBuffer())
      const outHeaders = {}
      resp.headers.forEach((value, key) => {
        if (['content-encoding', 'transfer-encoding', 'connection', 'content-length'].includes(key)) return
        outHeaders[key] = value
      })
      res.writeHead(resp.status, outHeaders)
      res.end(buf)
      return true
    } catch {
      return false
    }
  }

  /* ================= 资源加载 ================= */

  async _loadKeys() {
    try {
      const [privateKey, publicKey] = await Promise.all([
        fs.readFile(YggdrasilSkinServer.PrivateKeyPath, 'utf8'),
        fs.readFile(YggdrasilSkinServer.PublicKeyPath, 'utf8')
      ])
      if (privateKey && publicKey) return { privateKey, publicKey }
    } catch {
      /* 生成新密钥对 */
    }

    const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
    })

    try {
      await fs.mkdir(YggdrasilSkinServer.KeyDir, { recursive: true })
      await fs.writeFile(YggdrasilSkinServer.PrivateKeyPath, privateKey, 'utf8')
      await fs.writeFile(YggdrasilSkinServer.PublicKeyPath, publicKey, 'utf8')
    } catch {
      /* 持久化失败不影响运行 */
    }
    return { privateKey, publicKey }
  }

  async _loadSkin() {
    const file = this.skinPath
    if (!file || !fsSync.existsSync(file)) {
      this._skin = null
    } else {
      try {
        const buffer = await fs.readFile(file)
        if (!buffer.length) {
          this._skin = null
        } else {
          const hash = crypto.createHash('sha256').update(buffer).digest('hex')
          this._skin = { hash, buffer }
        }
      } catch {
        this._skin = null
      }
    }

    const capeFile = this.capePath
    if (!capeFile || !fsSync.existsSync(capeFile)) {
      this._cape = null
    } else {
      try {
        const buffer = await fs.readFile(capeFile)
        if (!buffer.length) {
          this._cape = null
        } else {
          const hash = crypto.createHash('sha256').update(buffer).digest('hex')
          this._cape = { hash, buffer }
        }
      } catch {
        this._cape = null
      }
    }
  }

  /* ================= 工具 ================= */

  _json(res, status, data) {
    if (status === 204 || data === null) {
      res.writeHead(status)
      return res.end()
    }
    const text = JSON.stringify(data)
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(text)
    })
    res.end(text)
  }

  _empty(res, status) {
    res.writeHead(status)
    res.end()
  }
}

/* ================= 工具函数 ================= */

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      if (!chunks.length) return resolve(null)
      const buf = Buffer.concat(chunks)
      if (!buf.length) return resolve(null)
      try {
        return resolve(JSON.parse(buf.toString('utf8')))
      } catch {
        return resolve(buf)
      }
    })
    req.on('error', () => resolve(null))
  })
}

function randomHex(bytes = 16) {
  return crypto.randomBytes(bytes).toString('hex')
}

function normalizeUuid(value) {
  const hex = String(value || '')
    .replace(/[^0-9a-fA-F]/g, '')
    .toLowerCase()
  return hex.length === 32 ? hex : ''
}

/** 离线 UUID（与 PCL / Java name-based UUID 一致，md5 32 位 hex） */
function offlineUuid(name) {
  return crypto
    .createHash('md5')
    .update(Buffer.from('OfflinePlayer:' + String(name || 'Player'), 'utf8'))
    .digest('hex')
}

export default YggdrasilSkinServer
