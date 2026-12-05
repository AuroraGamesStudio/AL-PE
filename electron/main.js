const { app, BrowserWindow, ipcMain, dialog, shell, protocol, session } = require('electron')
const path = require('path')
const fs = require('fs')
const { Readable } = require('stream')

/* ---------------- 应用资源协议（alpe://） ----------------
 * 用 file:// 加载页面时浏览器不会为文档附加 COOP/COEP 响应头，
 * 导致内嵌的第三方页面（如 WKD 世界探索的 3D 地形）无法进入
 * crossOriginIsolated 状态，SharedArrayBuffer 不可用。
 * 这里用自定义的 standard + secure 协议提供 dist 静态资源，
 * 并在响应头里带上 COOP/COEP，让整个启动器（含 iframe）处于
 * 跨源隔离状态；本地皮肤 / 背景文件同样走该协议读取。
 */
const APP_SCHEME = 'alpe'
const APP_HOST = 'app'
const LOCAL_HOST = 'file'
const WKD_HOST = 'wkd'

protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true
    }
  }
])

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.wasm': 'application/wasm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm'
}

function mimeOf(file) {
  return MIME_TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream'
}

// 所有响应都带跨源隔离头：文档需要它，其他资源带上也无副作用
const ISOLATION_HEADERS = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'credentialless',
  'Cache-Control': 'no-cache'
}

async function respondWithFile(file, request) {
  let stat
  try {
    stat = await fs.promises.stat(file)
  } catch {
    return new Response('Not Found', { status: 404 })
  }
  if (!stat.isFile()) return new Response('Not Found', { status: 404 })

  const headers = {
    ...ISOLATION_HEADERS,
    'Content-Type': mimeOf(file),
    'Accept-Ranges': 'bytes'
  }

  // 音视频依赖 Range 请求才能拖动进度
  const range = request && request.headers ? request.headers.get('range') : null
  const match = range ? /^bytes=(\d*)-(\d*)$/.exec(String(range).trim()) : null
  if (match) {
    let start = match[1] === '' ? null : Number(match[1])
    let end = match[2] === '' ? null : Number(match[2])
    if (start === null && end !== null) {
      start = Math.max(0, stat.size - end)
      end = stat.size - 1
    }
    if (start !== null && end === null) end = stat.size - 1
    if (start === null) start = 0
    if (end >= stat.size) end = stat.size - 1
    if (start > end || start >= stat.size) {
      return new Response('', {
        status: 416,
        headers: { ...ISOLATION_HEADERS, 'Content-Range': `bytes */${stat.size}` }
      })
    }
    headers['Content-Range'] = `bytes ${start}-${end}/${stat.size}`
    headers['Content-Length'] = String(end - start + 1)
    return new Response(Readable.toWeb(fs.createReadStream(file, { start, end })), {
      status: 206,
      headers
    })
  }

  headers['Content-Length'] = String(stat.size)
  return new Response(Readable.toWeb(fs.createReadStream(file)), { status: 200, headers })
}

async function registerAppProtocol() {
  const distRoot = path.join(__dirname, '../dist')
  // alpe://wkd/…：内嵌「3D 世界探索」页面的本机中转（小文件缓存，大文件回源）
  const { createWkdMirror } = await import('./services/WkdMirror.js')
  const wkdHandler = createWkdMirror({
    cacheRoot: path.join(app.getPath('userData'), 'wkd-cache'),
    log: (msg) => console.log('[Allay Launcher]' + msg)
  })
  protocol.handle(APP_SCHEME, async (request) => {
    try {
      const u = new URL(request.url)
      // alpe://file/<本地绝对路径>：皮肤、背景图 / 视频 / 音乐
      if (u.host === LOCAL_HOST) {
        const local = decodeURIComponent(u.pathname.replace(/^\//, ''))
        return await respondWithFile(local, request)
      }
      // alpe://wkd/<wkd.gg 上的路径>
      if (u.host === WKD_HOST) {
        return await wkdHandler(request)
      }
      // alpe://app/<dist 内资源>
      const rel = decodeURIComponent(u.pathname === '/' ? '/index.html' : u.pathname)
      const target = path.normalize(path.join(distRoot, rel))
      if (!target.startsWith(path.normalize(distRoot))) {
        return new Response('Forbidden', { status: 403 })
      }
      return await respondWithFile(target, request)
    } catch (e) {
      console.error('[Allay Launcher] 资源加载失败：', e)
      return new Response('Internal Error', { status: 500 })
    }
  })
}

/* ---------------- 内嵌第三方页面的嵌入许可 ----------------
 * 启动器自身处于跨源隔离（COEP）状态，跨源 iframe 文档默认会被
 * 当作 same-origin 处理并因此被拦截（ERR_BLOCKED_BY_RESPONSE）。
 * 这里只给真正的内嵌站点补上 Cross-Origin-Resource-Policy，
 * 不修改其余远程响应，避免影响皮肤 / 头像等资源加载。
 */
const EMBEDDABLE_HOSTS = ['wkd.gg']

function enableEmbeddedFrames() {
  const filter = { urls: EMBEDDABLE_HOSTS.flatMap((host) => [`*://${host}/*`, `*://*.${host}/*`]) }
  session.defaultSession.webRequest.onHeadersReceived(filter, (details, callback) => {
    const headers = { ...(details.responseHeaders || {}) }
    for (const key of Object.keys(headers)) {
      if (key.toLowerCase() === 'cross-origin-resource-policy') delete headers[key]
    }
    headers['Cross-Origin-Resource-Policy'] = ['cross-origin']
    callback({ responseHeaders: headers })
  })
}

let mainWindow = null
let splashWindow = null

// 启动画面至少展示的时长，避免闪烁
const SPLASH_MIN_MS = 1000
let splashShownAt = 0
let mainRevealed = false
let splashReadyPromise = null

/* ---------------- 启动画面 ---------------- */
function createSplashWindow() {
  splashReadyPromise = new Promise((resolve) => {
    let settled = false
    const done = () => {
      if (settled) return
      settled = true
      resolve()
    }

    splashWindow = new BrowserWindow({
      width: 420,
      height: 280,
      frame: false,
      transparent: true,
      resizable: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      show: false,
      webPreferences: { contextIsolation: true, nodeIntegration: false }
    })

    splashWindow.loadFile(path.join(__dirname, 'splash.html'))

    splashWindow.once('ready-to-show', () => {
      if (splashWindow && !splashWindow.isDestroyed()) {
        splashShownAt = Date.now()
        splashWindow.show()
      }
      done()
    })

    splashWindow.on('closed', () => {
      splashWindow = null
      done()
    })

    // 兜底：若 splash 始终未就绪，5s 后强制结束
    setTimeout(done, 5000)
  })
}

// 主窗口就绪后切换：显示主窗口，关闭启动画面
function revealMainWindow() {
  if (mainRevealed) return
  mainRevealed = true

  // 直接延迟展示，不再死等 splashReadyPromise
  const elapsed = splashShownAt ? Date.now() - splashShownAt : 0
  const wait = Math.max(0, SPLASH_MIN_MS - elapsed)

  setTimeout(() => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show()
      mainWindow.focus()
    }
    if (splashWindow && !splashWindow.isDestroyed()) {
      splashWindow.close()
    }
  }, wait)
}

/* ---------------- 主窗口（对应原版无边框窗口 1060x720） ---------------- */
function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1060,
    height: 720,
    minWidth: 880,
    minHeight: 560,
    frame: false,
    roundedCorners: true,
    backgroundColor: '#1B1C22',
    show: false,
    icon: path.join(__dirname, '../Assets/logo.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  mainWindow.loadURL(`${APP_SCHEME}://${APP_HOST}/index.html`)

  mainWindow.once('ready-to-show', revealMainWindow)

  // 外部链接交给系统浏览器
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url)
    return { action: 'deny' }
  })

  // 最大化状态变化通知渲染进程（用于切换标题栏按钮图标）
  const notifyMaximize = () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      try {
        mainWindow.webContents.send('window:maximized', mainWindow.isMaximized())
      } catch {
        /* 忽略 */
      }
    }
  }
  mainWindow.on('maximize', notifyMaximize)
  mainWindow.on('unmaximize', notifyMaximize)

  mainWindow.on('closed', () => {
    mainWindow = null
  })

  // 把主窗口交给 IPC 层（半透明 / 任务栏进度需要）
  import('./services/MainIPC.js')
    .then((m) => m.MainIPC.setMainWindow(mainWindow))
    .catch(() => {})

  if (process.env.NODE_ENV === 'development') {
    mainWindow.webContents.openDevTools()
  }
}

/* ---------------- 内嵌页面加载状态（世界探索） ----------------
 * iframe 是跨源的，渲染进程读不到它的 DOM；WKD 页面本身又很大，
 * load 事件可能几十秒都不触发。这里把子框架的真实 URL 交给前端判断，
 * 用于区分“还在加载”和“被网络拦截 / 加载失败”。
 */
ipcMain.handle('lab:embedded-frames', (event) => {
  try {
    const urls = []
    const walk = (frame) => {
      for (const child of frame.frames || []) {
        urls.push(child.url)
        walk(child)
      }
    }
    walk(event.sender.mainFrame)
    return urls
  } catch {
    return []
  }
})

/* ---------------- 窗口控制 ---------------- */
ipcMain.on('window:minimize', () => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.minimize()
})
ipcMain.on('window:close', () => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.close()
})

/* ---------------- 降级处理器（MainIPC 不可用时启用） ---------------- */
function getExeDirectory() {
  // 单文件便携版解压到临时目录，PORTABLE_EXECUTABLE_DIR 才是用户 exe 的真实位置
  const portableDir = process.env.PORTABLE_EXECUTABLE_DIR
  if (portableDir && portableDir.trim()) {
    return portableDir
  }
  return path.dirname(app.getPath('exe'))
}
function getLauncherRoot() {
  return path.join(getExeDirectory(), 'Allay-Launcher')
}
function getSettingsFile() {
  return path.join(getLauncherRoot(), 'allaylauncher.json')
}

const defaultSettings = {
  configVersion: 1,
  playerName: 'Player',
  maxMemoryMb: 2048,
  javaPath: null,
  microsoftClientId: '',
  minecraftRoot: path.join(getExeDirectory(), '.minecraft'),
  useMirror: true,
  versionIsolation: true,
  eulaAccepted: false,
  language: 'zh-CN',
  selectedVersionId: '',
  extraJvmArgs: [],
  memoryOptimizeOnLaunch: false,

  accountSource: 'offline',
  accountName: '',
  accountUuid: '',
  accountToken: '',
  accountClientToken: '',
  accountUserType: 'legacy',
  accountApiRoot: '',
  accountAvatarUrl: '',
  accountAvatarLocal: '',
  accountSkinUrl: '',
  offlineName: 'Player',
  offlineAvatarPath: '',
  yggdrasilApiRoot: 'https://littleskin.cn',
  microsoftAccount: null,
  littleSkinAccount: null,

  offlineSkinPath: '',
  offlineSkinModel: 'classic',
  /* 当前装备的披风路径 */
  capePath: '',
  /* 皮肤库视图模式：grid | list */
  skinLibView: 'grid',
  /* 自建皮肤库 API 地址（空 = 仅使用 LittleSkin） */
  skinlibApiUrl: '',
  /* 自建皮肤库登录态 */
  skinlibToken: '',
  skinlibUser: null,
  skinLibrary: [],

  themeId: 'blue',
  glassEffect: false,
  glassOpacity: 88,
  backgroundImage: '',
  backgroundMusic: '',
  backgroundVideo: '',

  autoInstallJava: true,

  aiErrorAnalysis: true,
  aiApiUrl: 'https://apihub.agnes-ai.com/v1/chat/completions',
  aiApiKey: '',
  aiModel: 'agnes-2.5-flash'
}

function registerFallbackHandlers() {
  const win = () => (mainWindow && !mainWindow.isDestroyed() ? mainWindow : null)

  ipcMain.handle('get-app-path', (_, name) => {
    try {
      return app.getPath(name || 'userData')
    } catch {
      return ''
    }
  })
  ipcMain.handle('app:version', () => app.getVersion())
  ipcMain.handle('game-paths:get-launcher-root', () => getLauncherRoot())
  ipcMain.handle('game-paths:get-minecraft-root', () => {
    try {
      const settings = fs.existsSync(getSettingsFile())
        ? JSON.parse(fs.readFileSync(getSettingsFile(), 'utf-8'))
        : {}
      return settings.minecraftRoot || path.join(getExeDirectory(), '.minecraft')
    } catch {
      return path.join(getExeDirectory(), '.minecraft')
    }
  })

  ipcMain.handle('settings:load', () => {
    try {
      fs.mkdirSync(getLauncherRoot(), { recursive: true })
      if (!fs.existsSync(getSettingsFile())) {
        // 首次运行：落盘一份默认配置，便于用户查看/编辑
        fs.writeFileSync(getSettingsFile(), JSON.stringify(defaultSettings, null, 2))
        return { ...defaultSettings }
      }
      const merged = { ...defaultSettings, ...JSON.parse(fs.readFileSync(getSettingsFile(), 'utf-8')) }
      // 降级路径没有 LauncherSettings.normalize()，至少保证内存值是有效数字
      const mem = Math.floor(Number(merged.maxMemoryMb))
      if (!Number.isFinite(mem) || mem < 512) merged.maxMemoryMb = 2048
      else merged.maxMemoryMb = mem
      return merged
    } catch {
      return { ...defaultSettings }
    }
  })

  ipcMain.handle('settings:save', (_, settings) => {
    try {
      fs.mkdirSync(getLauncherRoot(), { recursive: true })
      // 与磁盘上已有配置合并，避免渲染进程未提交的字段（如账户 token）被覆盖丢失
      let existing = {}
      try {
        existing = JSON.parse(fs.readFileSync(getSettingsFile(), 'utf-8'))
      } catch {
        /* 文件不存在或损坏 */
      }
      const merged = { ...defaultSettings, ...existing, ...(settings || {}) }
      fs.writeFileSync(getSettingsFile(), JSON.stringify(merged, null, 2))
      return true
    } catch (e) {
      console.error('保存设置失败:', e)
      return false
    }
  })

  ipcMain.handle('dialog:open-directory', async () => {
    const r = await dialog.showOpenDialog(win() || undefined, { properties: ['openDirectory'] })
    return r.canceled ? null : r.filePaths[0]
  })

  ipcMain.handle('dialog:open-files', async (_, filters) => {
    const r = await dialog.showOpenDialog(win() || undefined, {
      properties: ['openFile', 'multiSelections'],
      filters: filters || [{ name: '所有文件', extensions: ['*'] }]
    })
    return r.canceled ? [] : r.filePaths
  })

  ipcMain.handle('dialog:open-image', async () => {
    const r = await dialog.showOpenDialog(win() || undefined, {
      properties: ['openFile'],
      filters: [{ name: '皮肤 / 图片', extensions: ['png', 'jpg', 'jpeg'] }]
    })
    return r.canceled ? null : r.filePaths[0]
  })

  ipcMain.handle('dialog:message', async (_, message, title = '提示') => {
    await dialog.showMessageBox(win() || undefined, { message, title })
  })

  ipcMain.handle('window:glass', (_, alpha) => {
    const w = win()
    const v = Number(alpha)
    const target = Number.isFinite(v) ? Math.min(1, Math.max(0.2, v)) : 1
    try {
      w?.setOpacity(target)
    } catch {
      /* 忽略 */
    }
    return target
  })

  ipcMain.handle('window:accent', (_, color) => color)

  ipcMain.handle('window:taskbar-progress', (_, value) => {
    const w = win()
    if (!w) return false
    try {
      const v = Number(value)
      w.setProgressBar(!Number.isFinite(v) || v < 0 ? -1 : Math.min(1, Math.max(0, v)))
      return true
    } catch {
      return false
    }
  })

  ipcMain.handle('window:toggle-maximize', () => {
    const w = win()
    if (!w) return false
    if (w.isMaximized()) w.unmaximize()
    else w.maximize()
    return w.isMaximized()
  })

  ipcMain.handle('window:is-maximized', () => !!win()?.isMaximized())

  ipcMain.handle('app:open-path', async (_, target) =>
    target ? await shell.openPath(String(target)).then((e) => !e) : false
  )
  ipcMain.handle('app:show-in-folder', (_, target) => {
    if (target) shell.showItemInFolder(String(target))
    return !!target
  })
  ipcMain.handle('app:open-external', async (_, url) => {
    if (url) await shell.openExternal(String(url))
    return !!url
  })

  // 皮肤 / AI / 安装相关：降级模式下返回可读错误而不是崩溃
  const notReady = (feature) => async () => ({
    success: false,
    error: `后端服务未就绪（${feature}），请重启启动器后重试`,
    items: []
  })
  ipcMain.handle('versions:install', notReady('安装版本'))
  ipcMain.handle('java:ensure', notReady('安装 Java'))
  ipcMain.handle('skins:list', notReady('皮肤库'))
  ipcMain.handle('skins:texture', notReady('皮肤详情'))
  ipcMain.handle('skins:download', notReady('皮肤下载'))
  ipcMain.handle('skins:random', notReady('随机皮肤'))
  ipcMain.handle('skins:import', notReady('导入皮肤'))
  ipcMain.handle('skins:local', async () => [])
  ipcMain.handle('skins:remove', async () => false)
  ipcMain.handle('ai:analyze', notReady('AI 解读'))
  ipcMain.handle('launch:game', notReady('启动游戏'))
  ipcMain.handle('launch:stop', async () => ({ success: true, alreadyStopped: true }))
  ipcMain.handle('launch:is-running', async () => ({ running: false }))
  ipcMain.handle('versions:get-manifest', notReady('版本清单'))
  ipcMain.handle('versions:get-detail', notReady('版本详情'))
  ipcMain.handle('versions:get-installed', async () => [])
  ipcMain.handle('downloads:download', notReady('下载'))
  ipcMain.handle('downloads:tasks', async () => [])
  ipcMain.handle('java:detect', async () => [])
  ipcMain.handle('java:find-suitable', async () => null)

  ipcMain.on('log', (_, level, message) => {
    console[level === 'error' ? 'error' : 'log'](`[Allay Launcher] ${message}`)
  })
}

/* ---------------- 应用启动 ---------------- */
app.whenReady().then(async () => {
  try {
    await registerAppProtocol()
  } catch (e) {
    console.error('[Allay Launcher] 资源协议注册失败：', e)
  }

  try {
    enableEmbeddedFrames()
  } catch (e) {
    console.error('[Allay Launcher] 内嵌页面许可注册失败：', e)
  }

  try {
    createSplashWindow()
  } catch (e) {
    console.error('[Allay Launcher] 启动画面创建失败，直接进入主界面：', e)
    splashWindow = null
  }

  createMainWindow()

  // 兜底：若 ready-to-show 始终未触发，12s 后强制显示主窗口
  setTimeout(revealMainWindow, 12000)

  // 接通完整后端（版本 / 下载 / 账户 / 皮肤 / 启动）
  try {
    const { MainIPC } = await import('./services/MainIPC.js')
    await MainIPC.init()
    MainIPC.setupHandlers(ipcMain)
    MainIPC.setMainWindow(mainWindow)
    console.log('[Allay Launcher] 后端服务已就绪')
  } catch (e) {
    console.error('[Allay Launcher] 后端服务初始化失败，启用内置降级处理器：', e)
    registerFallbackHandlers()
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow()
    }
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
