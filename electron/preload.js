const { contextBridge, ipcRenderer } = require('electron')

const invoke = (channel, ...args) => ipcRenderer.invoke(channel, ...args)

/** 陶瓦联机状态订阅：callback -> ipcRenderer 订阅函数，用于精确退订 */
const terracottaSubs = new Map()

contextBridge.exposeInMainWorld('electronAPI', {
  /* ---------------- 窗口控制 ---------------- */
  minimizeWindow: () => ipcRenderer.send('window:minimize'),
  closeWindow: () => ipcRenderer.send('window:close'),
  toggleMaximize: () => invoke('window:toggle-maximize'),
  isMaximized: () => invoke('window:is-maximized'),
  onWindowMaximized: (callback) => {
    const subscription = (_, flag) => callback(flag)
    ipcRenderer.on('window:maximized', subscription)
    return () => ipcRenderer.removeListener('window:maximized', subscription)
  },
  getAppPath: (name) => invoke('get-app-path', name),
  getAppVersion: () => invoke('app:version'),

  /* ---------------- 设置 ---------------- */
  loadSettings: () => invoke('settings:load'),
  saveSettings: (settings) => invoke('settings:save', settings),

  /* ---------------- 路径 ---------------- */
  getMinecraftRoot: () => invoke('game-paths:get-minecraft-root'),
  getLauncherRoot: () => invoke('game-paths:get-launcher-root'),
  getVersionDir: (versionId) => invoke('game-paths:get-version-dir', versionId),
  getModsDir: (versionId) => invoke('game-paths:get-mods-dir', versionId),
  getResourcePacksDir: (versionId) => invoke('game-paths:get-resourcepacks-dir', versionId),

  /* ---------------- 版本 ---------------- */
  getManifest: () => invoke('versions:get-manifest'),
  getVersionDetail: (versionId) => invoke('versions:get-detail', versionId),
  getInstalledVersions: () => invoke('versions:get-installed'),
  installVersion: (versionId, options) => invoke('versions:install', versionId, options),
  deleteVersion: (versionId) => invoke('versions:delete', versionId),

  /* ---------------- 下载 ---------------- */
  download: (url, dest, sha1, size) => invoke('downloads:download', url, dest, sha1, size),
  getDownloadTasks: () => invoke('downloads:tasks'),
  clearFinishedTasks: () => invoke('downloads:clear-finished'),
  installProjectFile: (payload) => invoke('projects:install', payload),
  pauseDownload: (taskId) => invoke('downloads:pause', taskId),
  resumeDownload: (taskId) => invoke('downloads:resume', taskId),
  cancelDownload: (taskId) => invoke('downloads:cancel', taskId),
  retryDownload: (taskId) => invoke('downloads:retry', taskId),
  setDownloadRateLimit: (taskId, bytesPerSec) => invoke('downloads:set-rate-limit', taskId, bytesPerSec),
  setGlobalRateLimit: (bytesPerSec) => invoke('downloads:set-global-rate-limit', bytesPerSec),
  getGlobalRateLimit: () => invoke('downloads:get-global-rate-limit'),
  onDownloadProgress: (callback) => {
    const subscription = (_, tasks) => callback(tasks)
    ipcRenderer.on('downloads:progress', subscription)
    return () => ipcRenderer.removeListener('downloads:progress', subscription)
  },
  // 安装（游戏本体 / 模组加载器）专用进度通道，与启动进度分离
  onInstallProgress: (callback) => {
    const subscription = (_, msg) => callback(msg)
    ipcRenderer.on('installs:progress', subscription)
    return () => ipcRenderer.removeListener('installs:progress', subscription)
  },

  /* ---------------- 主题 ---------------- */
  listThemes: () => invoke('themes:list'),
  openThemesFolder: () => invoke('themes:open-folder'),
  applyThemeTitle: (title) => invoke('theme:apply-title', title),
  applyThemeIcon: (iconPath) => invoke('theme:apply-icon', iconPath),
  applyThemeMedia: (opts) => invoke('theme:media', opts),
  applyThemeWindow: (opts) => invoke('theme:window', opts),

  /* ---------------- 镜像 ---------------- */
  setMirror: (useMirror) => invoke('mirror:set', useMirror),
  getMirror: () => invoke('mirror:get'),

  /* ---------------- Java ---------------- */
  detectJava: () => invoke('java:detect'),
  findSuitableJava: (requiredVersion) => invoke('java:find-suitable', requiredVersion),
  ensureJava: (majorVersion) => invoke('java:ensure', majorVersion),

  /* ---------------- 实例管理 ---------------- */
  listInstances: () => invoke('instances:list'),
  instanceInfo: (id) => invoke('instances:info', id),
  createInstance: (id, meta) => invoke('instances:create', id, meta),
  setInstanceMeta: (id, patch) => invoke('instances:set-meta', id, patch),
  removeInstance: (id) => invoke('instances:remove', id),
  cloneInstance: (from, to) => invoke('instances:clone', from, to),
  instanceWorlds: (id) => invoke('instances:worlds', id),
  openInstanceFolder: (id) => invoke('instances:open-folder', id),

  /* ---------------- 备份 / 还原 ---------------- */
  listBackups: () => invoke('backups:list'),
  createBackup: (payload) => invoke('backups:create', payload),
  restoreBackup: (id, opts) => invoke('backups:restore', id, opts),
  removeBackup: (id) => invoke('backups:remove', id),
  openBackupsFolder: () => invoke('backups:open-folder'),

  /* ---------------- 崩溃日志 ---------------- */
  listCrashes: (instanceId) => invoke('crash:list', instanceId),
  readCrash: (filePath) => invoke('crash:read', filePath),
  diagnoseCrash: (text) => invoke('crash:diagnose', text),
  analyzeCrash: (payload) => invoke('crash:analyze', payload),
  openCrashFolder: (instanceId) => invoke('crash:open-folder', instanceId),

  /* ---------------- 服务器列表 ---------------- */
  listServers: (instanceId) => invoke('servers:list', instanceId),
  addServer: (instanceId, server) => invoke('servers:add', instanceId, server),
  updateServer: (instanceId, index, patch) => invoke('servers:update', instanceId, index, patch),
  removeServer: (instanceId, index) => invoke('servers:remove', instanceId, index),
  clearServers: (instanceId) => invoke('servers:clear', instanceId),
  openServersFolder: (instanceId) => invoke('servers:open-folder', instanceId),

  /* ---------------- 整合包导入 ---------------- */
  inspectModpack: (zipPath) => invoke('modpack:inspect', zipPath),
  importModpack: (payload) => invoke('modpack:import', payload),

  /* ---------------- 启动器更新 ---------------- */
  checkUpdate: () => invoke('updater:check'),
  downloadUpdate: (payload) => invoke('updater:download', payload),
  installUpdate: (file) => invoke('updater:install', file),
  cleanupUpdate: () => invoke('updater:cleanup'),
  openUpdateFolder: () => invoke('updater:open-folder'),

  /* ---------------- 模组冲突检测 ---------------- */
  detectModConflicts: (versionId) => invoke('mods:detect-conflicts', versionId),

  /* ---------------- 实验室 ---------------- */
  // 3D 投影工坊：打开投影文件进行预览
  schematicOpen: (filePath) => invoke('lab:schematic-open', filePath),
  // 配方生成器
  recipeGenerate: (payload) => invoke('lab:recipe-generate', payload),
  recipePreview: (payload) => invoke('lab:recipe-preview', payload),
  // 模组翻译
  translateInspect: (jarPath) => invoke('lab:translate-inspect', jarPath),
  translateScanDir: (dir) => invoke('lab:translate-scan-dir', dir),
  translateExport: (payload) => invoke('lab:translate-export', payload),
  // 联机助手
  lanInfo: () => invoke('lab:lan-info'),
  lanDetect: (instanceId) => invoke('lab:lan-detect', instanceId),
  lanAddress: (payload) => invoke('lab:lan-address', payload),
  // 打开实验室产物目录
  openLabFolder: (kind) => invoke('lab:open-folder', kind),

  // 世界探索等内嵌页面的子框架 URL（跨源无法从渲染进程直接读取）
  embeddedFrames: () => invoke('lab:embedded-frames'),

  /* ---------------- 陶瓦一键联机 ---------------- */
  terracottaGetState: () => invoke('terracotta:get-state'),
  terracottaPlatform: () => invoke('terracotta:platform'),
  terracottaCheckUpdate: () => invoke('terracotta:check-update'),
  terracottaDownload: () => invoke('terracotta:download'),
  terracottaStart: (payload) => invoke('terracotta:start', payload),
  terracottaHost: (payload) => invoke('terracotta:host', payload),
  terracottaJoin: (payload) => invoke('terracotta:join', payload),
  terracottaSetConfig: (payload) => invoke('terracotta:set-config', payload),
  terracottaReset: () => invoke('terracotta:reset'),
  terracottaStop: () => invoke('terracotta:stop'),
  terracottaOpenFolder: () => invoke('terracotta:open-folder'),
  onTerracottaState: (callback) => {
    const subscription = (_, state) => callback(state)
    terracottaSubs.set(callback, subscription)
    ipcRenderer.on('terracotta:state', subscription)
    return () => {
      const sub = terracottaSubs.get(callback)
      if (sub) {
        ipcRenderer.removeListener('terracotta:state', sub)
        terracottaSubs.delete(callback)
      }
    }
  },
  offTerracottaState: (callback) => {
    const sub = terracottaSubs.get(callback)
    if (sub) {
      ipcRenderer.removeListener('terracotta:state', sub)
      terracottaSubs.delete(callback)
    }
  },

  /* ---------------- CurseForge 深度集成 ---------------- */
  curseforgeCapability: () => invoke('curseforge:capability'),
  curseforgeSetKey: (key) => invoke('curseforge:set-key', key),
  curseforgeSearch: (args) => invoke('curseforge:search', args),
  curseforgeGetProject: (id) => invoke('curseforge:get-project', id),
  curseforgeGetFiles: (projectId, opts) => invoke('curseforge:get-files', projectId, opts),
  curseforgeGetCategories: (classId) => invoke('curseforge:get-categories', classId),
  curseforgeGetGameVersions: () => invoke('curseforge:get-game-versions'),
  curseforgeGetDownloadUrl: (projectId, fileId) =>
    invoke('curseforge:get-download-url', projectId, fileId),

  /* ---------------- 账户 ---------------- */
  microsoftLogin: (clientId) => invoke('auth:microsoft-login', clientId),
  refreshToken: (provider) => invoke('auth:refresh-token', provider),
  removeAccount: (provider) => invoke('auth:remove-account', provider),
  littleSkinLogin: (credentials) => invoke('auth:littleskin-login', credentials),

  /* ---------------- 皮肤 ---------------- */
  listSkins: (opts) => invoke('skins:list', opts),
  getSkinTexture: (tid) => invoke('skins:texture', tid),
  downloadSkin: (tid, opts) => invoke('skins:download', tid, opts),
  downloadCape: (tid, opts) => invoke('skins:cape:download', tid, opts),
  randomSkin: (model) => invoke('skins:random', model),
  importSkin: (filePath, model) => invoke('skins:import', filePath, model),
  listLocalSkins: () => invoke('skins:local'),
  removeLocalSkin: (filePath) => invoke('skins:remove', filePath),
  /* 自建皮肤库 */
  skinlibDownload: (tid, type) => invoke('skinlib:download', tid, type),
  skinlibLogin: (credentials) => invoke('skinlib:login', credentials),
  skinlibRegister: (credentials) => invoke('skinlib:register', credentials),
  skinlibMe: () => invoke('skinlib:me'),
  skinlibLike: (type, tid) => invoke('skinlib:like', type, tid),
  skinlibList: (opts) => invoke('skinlib:list', opts),

  /* ---------------- 头像 ---------------- */
  refreshAvatar: (payload) => invoke('avatar:refresh', payload),
  saveAvatar: (dataUrl, defaultName) => invoke('avatar:save', dataUrl, defaultName),

  /* ---------------- AI 报错解读 ---------------- */
  analyzeError: (payload) => invoke('ai:analyze', payload),

  /* ---------------- 启动 ---------------- */
  launchGame: (versionId, options) => invoke('launch:game', versionId, options),
  onLaunchProgress: (callback) => {
    const subscription = (_, msg) => callback(msg)
    ipcRenderer.on('launch:progress', subscription)
    return () => ipcRenderer.removeListener('launch:progress', subscription)
  },
  // 强制结束正在运行的 Minecraft 进程
  stopGame: () => invoke('launch:stop'),
  // 把仍在运行的游戏窗口切回前台（电脑端“返回游戏”）
  resumeGame: () => invoke('launch:resume'),
  // 取消当前正在进行的启动流程（安装 / Java 检查等阶段）
  cancelGame: () => invoke('launch:cancel'),
  isGameRunning: () => invoke('launch:is-running'),
  // 检测上次未正常关闭的残留游戏进程（launcher 重启后调用）
  findOrphanGames: () => invoke('launch:find-orphan'),
  onGameState: (callback) => {
    const subscription = (_, msg) => callback(msg)
    ipcRenderer.on('launch:state', subscription)
    return () => ipcRenderer.removeListener('launch:state', subscription)
  },

  /* ---------------- 对话框 ---------------- */
  openDirectoryPicker: () => invoke('dialog:open-directory'),
  openFilePicker: (filters) => invoke('dialog:open-files', filters),
  openImagePicker: () => invoke('dialog:open-image'),
  showMessage: (message, title) => invoke('dialog:message', message, title),

  /* ---------------- 窗口外观 / 任务栏 ---------------- */
  setWindowGlass: (alpha) => invoke('window:glass', alpha),
  setWindowAccent: (color) => invoke('window:accent', color),
  setTaskbarProgress: (value) => invoke('window:taskbar-progress', value),

  /* ---------------- 系统 ---------------- */
  openPath: (target) => invoke('app:open-path', target),
  showInFolder: (target) => invoke('app:show-in-folder', target),
  openExternal: (url) => invoke('app:open-external', url),

  log: (level, message) => ipcRenderer.send('log', level, message)
})
