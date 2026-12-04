import { createServer } from 'http'
import { URL } from 'url'
import net from 'net'
import crypto from 'crypto'
import { clipboard } from 'electron'
import LauncherSettings from './LauncherSettings.js'

/**
 * Microsoft OAuth 正版登录服务（PKCE + Xbox Live + XSTS + Minecraft Token）
 *
 * 完整认证链路：
 * 1. 生成 PKCE code_verifier / code_challenge
 * 2. 打开系统浏览器访问微软授权页
 * 3. 监听本地回调服务器获取授权码
 * 4. 用授权码换取微软 access_token
 * 5. Xbox Live 认证 → XSTS 认证 → Minecraft access_token
 * 6. 获取玩家信息（name + uuid），校验游戏所有权
 */
export class MicrosoftAuthService {
  static AUTHORIZE_URL = 'https://login.live.com/oauth20_authorize.srf'
  static TOKEN_URL = 'https://login.live.com/oauth20_token.srf'
  static XBOX_AUTH_URL = 'https://user.auth.xboxlive.com/user/authenticate'
  static XSTS_AUTH_URL = 'https://xsts.auth.xboxlive.com/xsts/authorize'
  static MC_AUTH_URL = 'https://api.minecraftservices.com/authentication/login_with_xbox'
  static MC_PROFILE_URL = 'https://api.minecraftservices.com/minecraft/profile'
  static MC_ENTITLEMENTS_URL = 'https://api.minecraftservices.com/entitlements/mcstore'

  static SCOPE = 'XboxLive.signin offline_access'

  /** Minecraft Launcher 的公开 clientId（设备码流程无需注册回调地址） */
  static DEFAULT_CLIENT_ID = '00000000402b5328'
  /** 老式设备码端点：公开 clientId 在 v2 端点会报 AADSTS700016，必须用 live.com 这套 */
  static DEVICE_CODE_URL = 'https://login.live.com/oauth20_connect.srf'
  static DEVICE_TOKEN_URL = 'https://login.live.com/oauth20_token.srf'
  static DEVICE_SCOPE = 'service::user.auth.xboxlive.com::MBI_SSL'

  constructor(clientId, redirectUri = 'http://127.0.0.1:25565/callback') {
    this.clientId = String(clientId || '').trim() || MicrosoftAuthService.DEFAULT_CLIENT_ID
    this.redirectUri = redirectUri
  }

  /**
   * 设备码登录（推荐）：内置 Minecraft Launcher clientId，
   * 用户在浏览器打开 microsoft.com/link 输入代码即可，无需配置 Azure 应用。
   */
  async loginWithDeviceCode(progressCallback = null, ct = null) {
    progressCallback?.('正在请求登录代码...')
    const device = await this.requestDeviceCode()
    try {
      clipboard.writeText(device.user_code)
    } catch {
      /* 剪贴板不可用时忽略 */
    }
    progressCallback?.(
      `代码已复制到剪贴板，请在浏览器打开 ${device.verification_uri} 并输入：${device.user_code}`
    )
    await this.openBrowser(device.verification_uri || 'https://www.microsoft.com/link')
    const msToken = await this.pollDeviceToken(device, ct)
    return this.finishLogin(msToken, progressCallback)
  }

  async requestDeviceCode() {
    const body = new URLSearchParams({
      client_id: this.clientId,
      scope: MicrosoftAuthService.DEVICE_SCOPE,
      response_type: 'device_code'
    }).toString()
    const res = await fetch(this.DEVICE_CODE_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      signal: AbortSignal.timeout(15000)
    })
    const data = await res.json()
    if (!res.ok || !data.device_code) {
      throw new Error(data.error_description || '无法获取登录代码')
    }
    return data
  }

  /** 轮询设备码 token；处理 authorization_pending / slow_down */
  async pollDeviceToken(device, ct = null) {
    const deadline = Date.now() + Math.min(device.expires_in || 900, 900) * 1000
    let interval = Math.max(3, device.interval || 5)
    while (Date.now() < deadline) {
      if (ct?.signal?.aborted) throw new DOMException('Cancelled', 'AbortError')
      await new Promise((resolve) => setTimeout(resolve, interval * 1000))
      const body = new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
        client_id: this.clientId,
        device_code: device.device_code
      }).toString()
      const res = await fetch(this.DEVICE_TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body,
        signal: AbortSignal.timeout(15000)
      })
      const data = await res.json()
      if (res.ok && data.access_token) return data
      if (data.error === 'authorization_pending') continue
      if (data.error === 'slow_down') {
        interval += 5
        continue
      }
      if (data.error === 'expired_token') throw new Error('登录代码已过期，请重试')
      if (data.error === 'authorization_declined') throw new Error('登录被取消')
      throw new Error(data.error_description || data.error || '登录失败')
    }
    throw new Error('登录超时，请重试')
  }

  /**
   * 完整登录流程，返回 { name, uuid, accessToken, refreshToken, clientId }
   */
  async loginWithBrowser(progressCallback = null, ct = null) {
    // 1. 生成 PKCE
    progressCallback?.('正在准备登录...')
    const { codeVerifier, codeChallenge } = this.generatePKCE()

    // 2. 打开浏览器
    const authorizeUrl = this.buildAuthorizeUrl(codeChallenge)
    progressCallback?.('正在打开浏览器，请完成 Microsoft 登录...')
    await this.openBrowser(authorizeUrl)

    // 3. 监听回调
    const port = await this.findFreePort()
    const redirectUri = `http://127.0.0.1:${port}/callback`
    progressCallback?.('等待登录回调...')

    const authCode = await this.waitForCallback(port, ct)

    // 4. 用授权码换微软 token
    progressCallback?.('正在获取令牌...')
    const msToken = await this.exchangeMsToken(authCode, codeVerifier, redirectUri)
    return this.finishLogin(msToken, progressCallback)
  }

  /** 微软 token → Xbox Live → XSTS → Minecraft → 玩家信息 */
  async finishLogin(msToken, progressCallback = null) {
    progressCallback?.('正在连接 Xbox Live...')
    const xboxResp = await this.requestXboxAuth(msToken.access_token)
    const xboxToken = xboxResp.ResponseData.Token
    const uhs = xboxResp.ResponseData.DisplayClaims.xui[0].uhs

    progressCallback?.('正在获取 Minecraft 令牌...')
    const xstsResp = await this.requestXstsAuth(xboxToken)
    const xstsToken = xstsResp.ResponseData.Token

    const mcResp = await this.requestMcToken(
      `XBL3.0 x=${uhs};${xstsToken}`
    )
    const mcAccessToken = mcResp.access_token

    progressCallback?.('正在获取玩家信息...')
    const profile = await this.requestMcProfile(mcAccessToken)

    progressCallback?.('正在校验游戏所有权...')
    const hasGame = await this.checkOwnership(mcAccessToken)
    if (!hasGame) {
      console.warn('[Auth] 账号未拥有 Minecraft 所有权')
    }

    return {
      name: profile.name,
      uuid: profile.id,
      accessToken: mcAccessToken,
      refreshToken: msToken.refresh_token,
      clientId: this.clientId,
      isMicrosoft: true,
      hasGame
    }
  }

  /**
   * 使用保存的 refreshToken 刷新账号（无需重新登录）
   */
  async refreshAccount(refreshToken) {
    // 1. 用 refresh_token 换新的微软 token
    const msToken = await this.refreshMsToken(refreshToken)

    // 2. Xbox Live
    const xboxResp = await this.requestXboxAuth(msToken.access_token)
    const xboxToken = xboxResp.ResponseData.Token
    const uhs = xboxResp.ResponseData.DisplayClaims.xui[0].uhs

    // 3. XSTS → Minecraft
    const xstsResp = await this.requestXstsAuth(xboxToken)
    const xstsToken = xstsResp.ResponseData.Token

    const mcResp = await this.requestMcToken(
      `XBL3.0 x=${uhs};${xstsToken}`
    )

    return {
      accessToken: mcResp.access_token,
      refreshToken: msToken.refresh_token
    }
  }

  // ==================== 内部实现 ====================

  generatePKCE() {
    const verifier = crypto.randomBytes(32).toString('base64url')
    const challenge = crypto.createHash('sha256')
      .update(verifier)
      .digest('base64url')
    return { codeVerifier: verifier, codeChallenge: challenge }
  }

  buildAuthorizeUrl(codeChallenge) {
    return `${this.AUTHORIZE_URL}?client_id=${encodeURIComponent(this.clientId)}` +
      `&response_type=code` +
      `&redirect_uri=${encodeURIComponent(this.redirectUri)}` +
      `&scope=${encodeURIComponent(this.SCOPE)}` +
      `&code_challenge=${encodeURIComponent(codeChallenge)}` +
      `&code_challenge_method=S256`
  }

  openBrowser(url) {
    return new Promise((resolve, reject) => {
      const { exec } = require('child_process')
      if (process.platform === 'win32') {
        exec(`start "" "${url}"`, (err) => err ? reject(err) : resolve())
      } else if (process.platform === 'darwin') {
        exec(`open "${url}"`, (err) => err ? reject(err) : resolve())
      } else {
        require('open')(url).then(resolve).catch(reject)
      }
    })
  }

  findFreePort() {
    return new Promise((resolve) => {
      const server = net.createServer()
      server.listen(0, () => {
        const port = server.address().port
        server.close(() => resolve(port))
      })
    })
  }

  waitForCallback(port, ct) {
    return new Promise((resolve, reject) => {
      const server = createServer((req, res) => {
        const url = new URL(req.url, `http://127.0.0.1:${port}`)
        const code = url.searchParams.get('code')
        const error = url.searchParams.get('error')

        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
        res.end('<html><body style="font-family:sans-serif;text-align:center;padding-top:80px">' +
          '<h2>登录完成</h2><p>可以关闭此页面，返回启动器。</p></body></html>')

        server.close()
        if (error) reject(new Error(`登录被取消: ${error}`))
        else if (code) resolve(code)
        else reject(new Error('未获取到授权码'))
      })

      server.listen(port, () => {
        if (ct?.signal?.aborted) {
          server.close()
          reject(new DOMException('Cancelled', 'AbortError'))
        }
      })

      ct?.signal?.addEventListener('abort', () => {
        server.close()
        reject(new DOMException('Cancelled', 'AbortError'))
      })
    })
  }

  async exchangeMsToken(code, verifier, redirectUri) {
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
      client_id: this.clientId,
      code_verifier: verifier
    }).toString()

    const res = await fetch(this.TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      signal: AbortSignal.timeout(15000)
    })
    const data = await res.json()
    if (!res.ok) throw new Error(`微软令牌获取失败: ${data.error_description || data.error}`)
    return data
  }

  async refreshMsToken(refreshToken) {
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
      redirect_uri: this.redirectUri,
      client_id: this.clientId
    }).toString()

    const res = await fetch(this.TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      signal: AbortSignal.timeout(15000)
    })
    const data = await res.json()
    if (!res.ok) throw new Error(`令牌刷新失败: ${data.error_description || data.error}`)
    return data
  }

  async requestXboxAuth(msAccessToken) {
    const payload = JSON.stringify({
      Properties: {
        AuthMethod: 'RPS',
        SiteName: 'user.auth.xboxlive.com',
        RpsTicket: `d=${msAccessToken}`
      },
      RelyingParty: 'http://auth.xboxlive.com',
      TokenType: 'JWT'
    })

    const res = await fetch(this.XBOX_AUTH_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
      signal: AbortSignal.timeout(15000)
    })
    const data = await res.json()
    if (!res.ok || !data.ResponseData?.Token) {
      throw new Error(`Xbox 认证失败: ${JSON.stringify(data)}`)
    }
    return data
  }

  async requestXstsAuth(xboxToken) {
    const payload = JSON.stringify({
      Properties: {
        SandboxId: 'RETAIL',
        UserTokens: [xboxToken]
      },
      RelyingParty: 'rp://api.minecraftservices.com/',
      TokenType: 'JWT'
    })

    const res = await fetch(this.XSTS_AUTH_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
      signal: AbortSignal.timeout(15000)
    })
    const data = await res.json()
    if (!res.ok || !data.ResponseData?.Token) {
      throw new Error(`XSTS 认证失败: ${JSON.stringify(data)}`)
    }
    return data
  }

  async requestMcToken(identityToken) {
    const payload = JSON.stringify({ identityToken })

    const res = await fetch(this.MC_AUTH_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
      signal: AbortSignal.timeout(15000)
    })
    const data = await res.json()
    if (!res.ok || !data.access_token) {
      throw new Error(`Minecraft 令牌获取失败: ${JSON.stringify(data)}`)
    }
    return data
  }

  async requestMcProfile(accessToken) {
    const res = await fetch(this.MC_PROFILE_URL, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(10000)
    })
    const data = await res.json()
    if (!res.ok || !data.name) {
      throw new Error(`获取玩家信息失败: ${JSON.stringify(data)}`)
    }
    return { name: data.name, id: data.id }
  }

  async checkOwnership(accessToken) {
    try {
      const res = await fetch(this.MC_ENTITLEMENTS_URL, {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(10000)
      })
      const data = await res.json()
      if (!res.ok) return false
      const items = data.items || []
      return items.includes('game_minecraft')
    } catch {
      return false
    }
  }
}

export default MicrosoftAuthService
