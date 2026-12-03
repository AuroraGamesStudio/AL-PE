import path from 'path'
import fs from 'fs/promises'
import fsSync from 'fs'
import { GamePaths } from './GamePaths.js'

/**
 * 启动器持久化设置（allaylauncher.json）
 * 路径以启动器目录为基准存储为相对路径（minecraftRoot 例外，见 save()）
 */
export class LauncherSettings {
  basePath = ''
  filePath = ''

  /** 配置文件结构版本号，便于后续升级迁移 */
  configVersion = 1

  async init(basePath) {
    this.basePath = basePath
    this.filePath = path.join(basePath, 'allaylauncher.json')
    // 旧品牌配置文件一次性迁移
    for (const legacy of ['auroralauncher.json', 'zenithpc.json']) {
      try {
        const old = path.join(basePath, legacy)
        if (!fsSync.existsSync(this.filePath) && fsSync.existsSync(old)) {
          fsSync.renameSync(old, this.filePath)
          break
        }
      } catch (e) {
        // 忽略迁移失败
      }
    }
  }

  // ===== 默认值 =====
  playerName = 'Player'
  maxMemoryMb = 2048
  javaPath = null
  microsoftClientId = ''
  minecraftRoot = ''
  useMirror = true
  versionIsolation = true
  eulaAccepted = false

  /** 启动器当前选中的版本（下载模组等操作的目标版本） */
  selectedVersionId = ''

  /** 启动游戏时附加的 JVM 参数 */
  extraJvmArgs = []

  /** 启动前自动进行内存优化（需要管理员权限） */
  memoryOptimizeOnLaunch = false

  // 界面语言（默认中文）
  language = 'zh-CN'

  // 账户
  accountName = ''
  accountUuid = ''
  accountToken = ''
  accountClientToken = ''
  accountUserType = 'legacy'
  accountSource = 'offline'
  accountApiRoot = ''
  yggdrasilApiRoot = 'https://littleskin.cn'
  offlineName = 'Player'
  offlineAvatarPath = ''
  accountAvatarLocal = ''
  accountAvatarUrl = ''
  accountSkinUrl = ''
  /** 完整的登录账户对象（供 token 刷新 / 启动时注入凭据） */
  microsoftAccount = null
  littleSkinAccount = null

  // 离线皮肤
  offlineSkinPath = ''
  offlineSkinModel = 'classic' // classic | slim
  skinLibrary = []

  // 外观
  themeId = 'blue'
  glassEffect = false
  glassOpacity = 88
  backgroundImage = ''
  backgroundMusic = ''
  backgroundVideo = ''

  // Java 缺失时自动下载安装
  autoInstallJava = true

  /** 启动器自动更新源（JSON feed：{version, url, sha1, size, notes}） */
  updateFeedUrl = ''

  /** OLED 纯黑模式 */
  oledMode = false

  /** 自定义强调色（空串跟随主题） */
  accentOverride = ''

  // 启动失败 AI 解读
  aiErrorAnalysis = true
  aiApiUrl = 'https://apihub.agnes-ai.com/v1/chat/completions'
  aiApiKey = ''
  aiModel = 'agnes-2.5-flash'

  // ===== 加载 / 保存 =====
  async load() {
    try {
      if (!this.filePath) return this
      // 首次运行：先规范化（补全 minecraftRoot 等），再落盘一份默认配置，便于用户查看/编辑
      if (!(await this._exists(this.filePath))) {
        this.normalize()
        await this.save()
        return this
      }
      const content = await fs.readFile(this.filePath, 'utf-8')
      const data = JSON.parse(content)
      Object.assign(this, data)
      this.normalize()
      return this
    } catch {
      return this
    }
  }

  async _exists(file) {
    try {
      await fs.access(file)
      return true
    } catch {
      return false
    }
  }

  /** 写入 allaylauncher.json；成功返回 true，失败返回 false（并打印日志） */
  async save() {
    if (!this.filePath) return false
    try {
      // 保存前把绝对路径转成相对启动器目录的形式
      const copy = {
        configVersion: this.configVersion,
        playerName: this.playerName,
        maxMemoryMb: this.maxMemoryMb,
        javaPath: this._toStorablePath(this.javaPath),
        microsoftClientId: this.microsoftClientId,
        // 游戏目录：写入绝对路径，便于用户直接查看/编辑；normalize() 会在路径失效时回退到默认目录
        minecraftRoot: this.minecraftRoot || GamePaths.MinecraftRoot,
        useMirror: this.useMirror,
        versionIsolation: this.versionIsolation,
        eulaAccepted: this.eulaAccepted,
        language: this.language,
        selectedVersionId: this.selectedVersionId,
        extraJvmArgs: Array.isArray(this.extraJvmArgs) ? this.extraJvmArgs : [],
        memoryOptimizeOnLaunch: !!this.memoryOptimizeOnLaunch,

        accountName: this.accountName,
        accountUuid: this.accountUuid,
        accountToken: this.accountToken,
        accountClientToken: this.accountClientToken,
        accountUserType: this.accountUserType,
        accountSource: this.accountSource,
        accountApiRoot: this.accountApiRoot,
        yggdrasilApiRoot: this.yggdrasilApiRoot,
        offlineName: this.offlineName,
        offlineAvatarPath: this._toStorablePath(this.offlineAvatarPath),
        accountAvatarLocal: this._toStorablePath(this.accountAvatarLocal),
        accountAvatarUrl: this.accountAvatarUrl,
        accountSkinUrl: this.accountSkinUrl,
        microsoftAccount: this.microsoftAccount || null,
        littleSkinAccount: this.littleSkinAccount || null,

        offlineSkinPath: this._toStorablePath(this.offlineSkinPath),
        offlineSkinModel: this.offlineSkinModel,
        /* 当前装备的披风路径 */
        capePath: this._toStorablePath(this.capePath),
        /* 皮肤库视图模式：grid | list */
        skinLibView: this.skinLibView || 'grid',
        /* 自建皮肤库 API 地址 */
        skinlibApiUrl: typeof this.skinlibApiUrl === 'string' ? this.skinlibApiUrl : '',
        /* 自建皮肤库登录态 */
        skinlibToken: typeof this.skinlibToken === 'string' ? this.skinlibToken : '',
        skinlibUser: this.skinlibUser != null ? this.skinlibUser : null,
        skinLibrary: Array.isArray(this.skinLibrary)
          ? this.skinLibrary.map((item) => ({
              ...item,
              path: this._toStorablePath(item.path)
            }))
          : [],

        themeId: this.themeId,
        glassEffect: this.glassEffect,
        glassOpacity: this.glassOpacity,
        backgroundImage: this._toStorablePath(this.backgroundImage),
        backgroundMusic: this._toStorablePath(this.backgroundMusic),
        backgroundVideo: this._toStorablePath(this.backgroundVideo),

        autoInstallJava: this.autoInstallJava,
        updateFeedUrl: this.updateFeedUrl || '',
        oledMode: !!this.oledMode,
        accentOverride: this.accentOverride || '',

        aiErrorAnalysis: this.aiErrorAnalysis,
        aiApiUrl: this.aiApiUrl,
        aiApiKey: this.aiApiKey,
        aiModel: this.aiModel
      }
      await fs.writeFile(this.filePath, JSON.stringify(copy, null, 2))
      return true
    } catch (e) {
      console.error('Failed to save settings:', e)
      return false
    }
  }

  normalize() {
    if (!this.basePath) return
    // 游戏目录：默认与 GamePaths 保持一致（exe 同级 .minecraft），避免指向不存在的嵌套目录
    if (!this.minecraftRoot) {
      this.minecraftRoot = GamePaths.MinecraftRoot
    } else if (!path.isAbsolute(this.minecraftRoot)) {
      this.minecraftRoot = path.resolve(this.basePath, this.minecraftRoot)
    }
    // 目录不存在时自动创建，不覆盖用户的自定义路径
    if (!this._dirExists(this.minecraftRoot)) {
      try {
        fsSync.mkdirSync(this.minecraftRoot, { recursive: true })
      } catch {
        this.minecraftRoot = GamePaths.MinecraftRoot
      }
    }

    // Java path
    if (this.javaPath && !this._fileExists(this.javaPath)) {
      this.javaPath = null
    }

    // Clean invalid paths
    this.backgroundImage = this._keepIfExists(this.backgroundImage)
    this.backgroundMusic = this._keepIfExists(this.backgroundMusic)
    this.backgroundVideo = this._keepIfExists(this.backgroundVideo)
    this.offlineAvatarPath = this._keepIfExists(this.offlineAvatarPath)
    this.accountAvatarLocal = this._keepIfExists(this.accountAvatarLocal)
    this.offlineSkinPath = this._keepIfExists(this.offlineSkinPath)
    this.capePath = this._keepIfExists(this.capePath)

    // 皮肤库：只保留仍然存在的文件
    if (Array.isArray(this.skinLibrary)) {
      this.skinLibrary = this.skinLibrary
        .map((item) => {
          const resolved = this._keepIfExists(item.path)
          return resolved ? { ...item, path: resolved } : null
        })
        .filter(Boolean)
    } else {
      this.skinLibrary = []
    }

    if (!this.language) this.language = 'zh-CN'
    if (this.offlineSkinModel !== 'slim') this.offlineSkinModel = 'classic'
    if (!Number.isFinite(Number(this.glassOpacity))) this.glassOpacity = 88
    // 内存值必须归一化为有限数字，否则会拼出无效 JVM 参数（-XmxNaNm）
    const memNum = Math.floor(Number(this.maxMemoryMb))
    if (!Number.isFinite(memNum) || memNum < 512) this.maxMemoryMb = 2048
    else this.maxMemoryMb = memNum

    // 新增配置项的类型兜底
    if (!Number.isFinite(Number(this.configVersion))) this.configVersion = 1
    if (typeof this.selectedVersionId !== 'string') this.selectedVersionId = ''
    if (typeof this.updateFeedUrl !== 'string') this.updateFeedUrl = ''
    this.oledMode = !!this.oledMode
    if (typeof this.accentOverride !== 'string') this.accentOverride = ''
    if (!Array.isArray(this.extraJvmArgs)) this.extraJvmArgs = []
    this.memoryOptimizeOnLaunch = !!this.memoryOptimizeOnLaunch
    if (this.microsoftAccount === undefined) this.microsoftAccount = null
    if (this.littleSkinAccount === undefined) this.littleSkinAccount = null
    if (!Array.isArray(this.skinLibrary)) this.skinLibrary = []

    // CurseForge API Key（为空时主进程自动使用免密钥镜像）
    if (typeof this.curseforgeApiKey !== 'string') this.curseforgeApiKey = ''
    // 多账户认证体系：账户列表
    if (!Array.isArray(this.accounts)) this.accounts = []
    // 皮肤库视图：grid | list
    if (this.skinLibView !== 'list') this.skinLibView = 'grid'
    if (typeof this.skinlibApiUrl !== 'string') this.skinlibApiUrl = ''
    if (typeof this.skinlibToken !== 'string') this.skinlibToken = ''
    if (this.skinlibUser == null) this.skinlibUser = null
  }

  _dirExists(dir) {
    try {
      return fsSync.statSync(dir).isDirectory()
    } catch {
      return false
    }
  }

  _fileExists(file) {
    try {
      return fsSync.statSync(file).isFile()
    } catch {
      return false
    }
  }

  _keepIfExists(stored) {
    if (!stored) return ''
    try {
      const resolved = this._resolvePath(stored)
      return this._fileExists(resolved) ? resolved : ''
    } catch {
      return ''
    }
  }

  _resolvePath(stored) {
    if (!stored) return ''
    return path.isAbsolute(stored) ? stored : path.resolve(this.basePath, stored)
  }

  _toStorablePath(absolute) {
    if (!absolute) return absolute
    const full = path.resolve(absolute)
    if (full.startsWith(this.basePath)) {
      const rel = path.relative(this.basePath, full)
      return rel === '.' ? '' : rel
    }
    return full
  }

  // ===== 账户相关方法 =====
  getAccount() {
    return {
      playerName: this.accountName || this.offlineName,
      uuid: this.accountUuid,
      accessToken: this.accountToken,
      userType: this.accountUserType,
      isOnline: this.accountSource !== 'offline',
      source: this.accountSource,
      apiRoot: this.accountApiRoot,
      clientToken: this.accountClientToken,
      avatarUrl: this.accountAvatarUrl,
      avatarLocalPath: this.accountAvatarLocal,
      skinUrl: this.accountSkinUrl
    }
  }

  setAccount(account) {
    this.accountName = account.playerName || ''
    this.accountUuid = account.uuid || ''
    this.accountToken = account.accessToken || ''
    this.accountUserType = account.userType || 'legacy'
    this.accountSource = account.source || 'offline'
    this.accountApiRoot = account.apiRoot || ''
    this.accountClientToken = account.clientToken || ''
    this.accountAvatarUrl = account.avatarUrl || ''
    this.accountAvatarLocal = account.avatarLocalPath || ''
    this.accountSkinUrl = account.skinUrl || ''
  }

  clearAccount() {
    this.accountName = ''
    this.accountUuid = ''
    this.accountToken = ''
    this.accountUserType = 'legacy'
    this.accountSource = 'offline'
    this.accountApiRoot = ''
    this.accountClientToken = ''
    this.accountAvatarUrl = ''
    this.accountAvatarLocal = ''
    this.accountSkinUrl = ''
  }
}

export default LauncherSettings
