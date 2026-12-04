import { reactive } from 'vue'
import { setLocale } from '../i18n.js'
import { parseYaml } from '../../electron/services/Yaml.js'
import { normalizeTheme } from '../services/theme-normalize.js'

const api = () => window.electronAPI

/** 默认主题 id */
export const DEFAULT_THEME_ID = 'blue'

/** 默认窗口标题（主题未自定义 title 时显示） */
export const DEFAULT_APP_TITLE = 'Allay Launcher'

/** 默认字体栈：主题未指定 fontFamily 时使用，同时也是切换主题时的复位值 */
export const DEFAULT_FONT =
  '"Microsoft YaHei UI", "Segoe UI", "Microsoft YaHei", system-ui, sans-serif'

/**
 * 兜底主题：当主题文件尚未加载（或读取失败）时使用，
 * 数值与 electron/services/ThemeService.js 的 DEFAULT_COLORS 保持一致。
 */
export const FALLBACK_THEME = {
  id: 'blue',
  name: '默认蓝',
  nameEn: 'Allay Blue',
  author: 'AuroraStudio',
  colors: {
    accent: '#4C8BF5',
    background: '#1B1C22',
    surface: '#25262E',
    surfaceAlt: '#2E2F39',
    border: '#3A3B47',
    text: '#EDEDF2',
    textMuted: '#9AA0AE'
  },
  window: { glass: false, opacity: 88 }
}

/** 可选语言 */
export const LANGUAGES = [
  { id: 'zh-CN', name: '简体中文' },
  { id: 'en-US', name: 'English' }
]

export const store = reactive({
  ready: false,
  settings: {
    configVersion: 1,
    playerName: 'Player',
    maxMemoryMb: 2048,
    javaPath: null,
    microsoftClientId: '',
    minecraftRoot: '',
    useMirror: true,
    versionIsolation: true,
    eulaAccepted: false,
    /* 界面语言：默认中文 */
    language: 'zh-CN',
    /* 当前选中的版本（持久化） */
    selectedVersionId: '',
    /* 附加 JVM 参数 */
    extraJvmArgs: [],
    /* 启动前自动内存优化（需管理员权限） */
    memoryOptimizeOnLaunch: false,
    accountSource: 'offline',
    offlineName: 'Player',
    offlineAvatarPath: '',
    /* 离线皮肤 */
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
    accountName: '',
    accountAvatarUrl: '',
    accountAvatarLocal: '',
    accountSkinUrl: '',
    yggdrasilApiRoot: 'https://littleskin.cn/api/yggdrasil',
    themeId: DEFAULT_THEME_ID,
    glassEffect: false,
    glassOpacity: 88,
    /* OLED 纯黑模式：降低功耗、提升对比度 */
    oledMode: false,
    /* 自定义强调色（覆盖主题强调色，空串表示跟随主题） */
    accentOverride: '',
    backgroundImage: '',
    backgroundMusic: '',
    backgroundVideo: '',
    /* Java 缺失时自动下载安装 */
    autoInstallJava: true,
    /* 启动失败时 AI 解读 */
    aiErrorAnalysis: true,
    aiApiUrl: 'https://apihub.agnes-ai.com/v1/chat/completions',
    aiApiKey: '',
    aiModel: 'agnes-2.5-flash'
  },
  account: {
    playerName: '',
    source: 'offline',
    avatarUrl: '',
    avatarLocalPath: '',
    skinUrl: ''
  },
  downloadTasks: [],
  /* 从游戏内菜单跳转到实验室时指定要打开的标签（如 mp=陶瓦联机） */
  labTab: '',
  /* 从主题目录（yml）加载的主题列表 */
  themes: [],
  /* 当前生效主题对象（供模板读取 v2 装饰字段：标题栏装饰、角落装饰等） */
  activeTheme: null,
  /* 当前窗口显示名称（主题 title，缺省为默认启动器名） */
  windowTitle: DEFAULT_APP_TITLE,
  /* 实际生效的背景媒体 = 用户手动选择 优先，未选时回退主题自带媒体 */
  media: { image: '', video: '', music: '' },
  /* 主题的按钮图标内容（键：launch/download/save/.../any） */
  buttonIcons: {},
  /* 主题的漂浮装饰列表（动态小猫娘、花瓣等） */
  floatDecorations: [],
  versions: [],
  selectedVersionId: null,
  /* 启动状态（供多面板共享） */
  launch: {
    running: false,
    progress: 0,
    stageIndex: 0,
    stage: '',
    message: ''
  }
})

export function accountLabel(source) {
  if (source === 'microsoft') return 'Microsoft 正版账户'
  if (source === 'littleskin') return 'LittleSkin 账户'
  return '离线账户'
}

export function syncAccountFromSettings() {
  const s = store.settings
  const online = s.accountSource && s.accountSource !== 'offline'
  store.account = {
    playerName: (online ? s.accountName : s.offlineName) || s.playerName || 'Player',
    source: s.accountSource || 'offline',
    avatarUrl: s.accountAvatarUrl || '',
    avatarLocalPath: s.accountAvatarLocal || s.offlineAvatarPath || '',
    skinUrl: s.accountSkinUrl || ''
  }
}

export async function loadSettings() {
  if (!api()) {
    store.ready = true
    return
  }
  try {
    const loaded = await api().loadSettings()
    if (loaded) Object.assign(store.settings, loaded)
  } catch (e) {
    console.error('加载设置失败', e)
  }
  if (store.settings.selectedVersionId) store.selectedVersionId = store.settings.selectedVersionId
  syncAccountFromSettings()
  setLocale(store.settings.language)
  store.ready = true
}

export async function persistSettings(patch) {
  Object.assign(store.settings, patch)
  // 同步当前选中版本，随设置一起持久化
  if (store.selectedVersionId) store.settings.selectedVersionId = store.selectedVersionId
  if (patch && patch.language) setLocale(patch.language)
  syncAccountFromSettings()
  applyTheme(store.settings.themeId)
  applyWindowChrome()
  if (!api()) return true
  try {
    // 注意：store.settings 是 Vue 的 reactive 代理，其嵌套的数组 / 对象
    // （extraJvmArgs、skinLibrary、microsoftAccount 等）同样是 Proxy。
    // Electron 的 IPC 序列化基于结构化克隆算法，无法克隆 Proxy 会抛
    // DataCloneError（"An object could not be cloned"），导致保存失败。
    // 因此发送前必须先深拷贝成纯对象。
    return await api().saveSettings(toPlain(store.settings))
  } catch (e) {
    console.error('保存设置失败', e)
    return false
  }
}

/**
 * 深拷贝为纯对象 / 纯数组，剥离 Vue reactive 代理。
 * Electron IPC 的结构化克隆不支持 Proxy，必须先还原成普通对象。
 */
export function toPlain(value) {
  if (value === undefined) return undefined
  try {
    return JSON.parse(JSON.stringify(value))
  } catch {
    // JSON 序列化失败（循环引用等）时手动递归剥离 Proxy，
    // 绝不能把 reactive 代理原样返回 —— IPC 结构化克隆会抛 DataCloneError
    return plainCopy(value, 0)
  }
}

function plainCopy(value, depth) {
  if (value === null || typeof value !== 'object') return value
  if (depth > 8) return null
  if (Array.isArray(value)) return value.map((v) => plainCopy(v, depth + 1))
  const out = {}
  for (const k of Object.keys(value)) out[k] = plainCopy(value[k], depth + 1)
  return out
}

/* ================= 主题（yml） ================= */

/** 从主题目录加载全部主题（yml），失败时回退到内置兜底主题 */
export async function loadThemes() {
  if (!api()?.listThemes) {
    store.themes = [FALLBACK_THEME]
    return store.themes
  }
  try {
    const list = await api().listThemes()
    // Android 端原生只回传 yml 原文（yaml 字段），在这里解析并规范化，
    // 保证电脑端主题的颜色 / v2 字段 / 装饰 / CSS 覆盖在手机端完全一致。
    const themes = (Array.isArray(list) ? list : []).map((th) => {
      if (th && typeof th.yaml === 'string' && th.yaml.trim()) {
        try {
          return normalizeTheme(parseYaml(th.yaml), th.id)
        } catch (e) {
          console.error('解析主题失败', th.id, e)
          return th
        }
      }
      return th
    })
    store.themes = themes.length ? themes : [FALLBACK_THEME]
  } catch (e) {
    console.error('加载主题失败', e)
    store.themes = [FALLBACK_THEME]
  }
  return store.themes
}

/** 按 id 查找主题；找不到时回退到默认主题 / 第一个主题 */
export function findTheme(themeId) {
  const list = store.themes || []
  return (
    list.find((t) => t.id === themeId) ||
    list.find((t) => t.id === DEFAULT_THEME_ID) ||
    list[0] ||
    FALLBACK_THEME
  )
}

/**
 * 应用主题：把主题里的颜色写入 CSS 变量，并按主题的 window 段设置窗口样式。
 * 覆盖控件强调色、背景色、面板色、边框、文字色以及窗口半透明，
 * 因此换主题会同时改变控件颜色、背景颜色与窗口样式。
 * @param {string|object} themeOrId 主题 id 或主题对象
 * @param {object} [opts] 传 { syncGlass: true } 时同步主题的窗口半透明开关（主动切换主题用）
 */
export function applyTheme(themeOrId, opts = {}) {
  const theme = typeof themeOrId === 'object' && themeOrId ? themeOrId : findTheme(themeOrId)
  if (!theme) return
  const root = document.documentElement
  const c = theme.colors || FALLBACK_THEME.colors

  // 当前主题存入 store，供模板读取标题栏装饰 / 角落装饰 / 启动按钮图标等 v2 字段
  store.activeTheme = theme
  store.windowTitle = theme.title || DEFAULT_APP_TITLE

  // 强调色（控件）
  const accent = hexToRgb(c.accent)
  root.style.setProperty('--accent', c.accent)
  root.style.setProperty('--accent-hover', shadeHex(c.accent, 16))
  root.style.setProperty('--accent-rgb', `${accent.r}, ${accent.g}, ${accent.b}`)
  root.style.setProperty('--accent-soft', `rgba(${accent.r}, ${accent.g}, ${accent.b}, 0.16)`)
  root.style.setProperty('--accent-line', `rgba(${accent.r}, ${accent.g}, ${accent.b}, 0.45)`)
  root.style.setProperty('--accent-glow', `rgba(${accent.r}, ${accent.g}, ${accent.b}, 0.35)`)
  // 强调色上的文字：浅色强调色用深色字，深色强调色用白字
  const lum = (0.299 * accent.r + 0.587 * accent.g + 0.114 * accent.b) / 255
  root.style.setProperty('--on-accent', lum > 0.62 ? '#1A1C22' : '#ffffff')
  // WinUIonWeb 组件库强调色令牌（AccentButton / 焦点圈 / 高亮态）
  applyWinUiAccent(c.accent)
  // 组件库窗口底色跟随主题背景
  root.style.setProperty('--app-bg', c.background)

  // 背景 / 面板 / 边框 / 悬停派生色
  setRgbVar(root, '--bg-rgb', c.background)
  setRgbVar(root, '--surface-rgb', c.surface)
  setRgbVar(root, '--surface-alt-rgb', c.surfaceAlt)
  setRgbVar(root, '--border-rgb', c.border)
  setRgbVar(root, '--border-hover-rgb', shadeHex(c.border, 16))
  setRgbVar(root, '--hover-rgb', shadeHex(c.surface, 8))
  setRgbVar(root, '--btn-hover-rgb', shadeHex(c.surfaceAlt, 6))
  setRgbVar(root, '--btn-pressed-rgb', shadeHex(c.surface, -8))
  root.style.setProperty('--text', c.text)
  root.style.setProperty('--text-muted', c.textMuted)

  // 窗口半透明：主题 window 段只作为“切换主题”时的默认值，由个性化面板的
  // syncFromTheme() 写入。这里若再覆盖一次，persistSettings() 里先赋值再调
  // applyTheme() 的顺序会让用户刚保存的半透明立刻被主题值冲掉。
  applyWindowChrome()

  // 按主题背景切换组件库明暗主题（OLED 纯黑会再切回深色）
  applyColorScheme(c.background)

  // 个性化覆盖：OLED 纯黑 + 自定义强调色（需在主题之后应用）
  applyOledMode()
  applyAccentOverride()

  // v2 深度自定义：标题 / 媒体 / 字体 / CSS变量 / CSS规则 / 装饰元素。
  // 无论 v1 还是 v2 都要执行 —— v1 主题传入空覆盖表，用来清掉上一个
  // v2 主题残留的字体、CSS 变量、媒体与装饰，保证切换彻底。
  applyV2Overrides(theme, opts)
}

/**
 * 应用主题的 v2 深度自定义覆盖项。
 * v1 主题（version < 2）按空覆盖处理：所有注入项复位为默认值，
 * 避免从 v2 主题切回 v1 时残留自定义字体 / CSS / 媒体 / 标题。
 *
 * @param {object} theme 主题对象
 * @param {object} [opts]
 * @param {boolean} [opts.syncGlass] 主动切换主题时传 true，
 *   把主题的窗口半透明开关同步到 store；日常保存设置时保持 false，
 *   避免主题值冲掉用户刚调整的半透明设置。
 */
function applyV2Overrides(theme, opts = {}) {
  const v2 = !!(theme && theme.version >= 2)
  const t = v2 ? theme : {}
  const root = document.documentElement
  const api = window.electronAPI

  // ── 0) 窗口标题 & 图标 ────────────────────────────────
  // 标题始终设置（含默认名），保证任务栏 / Alt+Tab 与 UI 一致；
  // 渲染进程挂载可能早于 IPC 注册，主进程启动时也会兜底恢复一次。
  if (api?.applyThemeTitle) {
    safeCall(() => api.applyThemeTitle(store.windowTitle || DEFAULT_APP_TITLE))
  }
  if (api?.applyThemeIcon && t.icon) {
    safeCall(() => api.applyThemeIcon(t.icon))
  }

  // ── 1) 背景媒体（图片 / 视频 / 音乐）─────────────────
  // 用户手动选择的媒体优先；没有手动选择时回退主题自带媒体。
  // 手动值存 settings（持久化），主题值不落盘，每次按主题动态计算。
  updateMedia()

  // ── 2) 窗口外观（通过 IPC 通知 Main 进程设置原生窗口属性）──
  if (api?.applyThemeWindow) {
    safeCall(() =>
      api.applyThemeWindow({
        radius: t.windowRadius,
        glassBlur: t.glassBlur,
        glassTint: t.glassTint,
        hideTitleBar: t.hideTitleBar,
        trafficLightColor: t.trafficLightColor
      })
    )
  }

  // ── 3) 毛玻璃 & 不透明度 ─────────────────────────────
  // v1 主题的开关在 window.glass，v2 主题在顶层 glassEffect
  const winGlass = !!(theme.window && theme.window.glass === true)
  const glassOn = t.glassEffect === true || t.glassEffect === 'true' || (!v2 && winGlass)
  if (opts.syncGlass) store.settings.glassEffect = glassOn
  store.settings.glassBlur = Number(t.glassBlur) || 20
  // 遮罩：有生效媒体时启用，保证文字可读
  const mediaOn = !!(store.media.image || store.media.video)
  store.settings.useOverlay = mediaOn && (v2 ? Number(t.overlayOpacity) > 0.01 : true)
  store.settings.overlayColor = v2 && t.overlayColor ? t.overlayColor : '#000000'
  store.settings.overlayOpacity = v2 && Number.isFinite(Number(t.overlayOpacity))
    ? Number(t.overlayOpacity)
    : 0.35

  // ── 4) 字体（必须复位，否则切回默认主题仍是上一个主题的字体）──
  // 主题可在 cssVariables['--font'] 里指定字体（霓虹/樱花主题即用此法），优先级高于 fontFamily
  const cssVarFont = t.cssVariables && typeof t.cssVariables['--font'] === 'string' && t.cssVariables['--font'].trim()
    ? t.cssVariables['--font'].trim()
    : ''
  const font = cssVarFont || (v2 && t.fontFamily ? t.fontFamily : DEFAULT_FONT)
  root.style.setProperty('--font', font)
  // 组件库的文本字体令牌（未定义时库内回退 Segoe UI，这里显式注入实现全局跟随）
  root.style.setProperty('--ContentControlThemeFontFamily', font)
  root.style.setProperty('--font-family', font)
  root.style.setProperty('--reb-font-family', font)
  root.style.setProperty('--calendar-DayItem-family', font)
  root.style.setProperty('--calendar-FirstOfMonthLabel-family', font)
  root.style.setProperty('--calendar-FirstOfYearDecadeLabel-family', font)
  root.style.setProperty('--calendar-MonthYearItem-family', font)
  root.style.setProperty('--PivotTitleFontFamily', font)
  root.style.setProperty('--PivotHeaderItemFontFamily', font)
  // 图标字形的回退字体保持图标字体优先，正文字体垫底
  root.style.setProperty('--SymbolThemeFontFamily', `"Segoe Fluent Icons", ${font}`)
  if (t.customFontUrl) {
    let fontEl = document.getElementById('__theme-v2-font')
    if (!fontEl) {
      fontEl = document.createElement('link')
      fontEl.id = '__theme-v2-font'
      fontEl.rel = 'stylesheet'
      document.head.appendChild(fontEl)
    }
    fontEl.href = t.customFontUrl
  } else {
    const old = document.getElementById('__theme-v2-font')
    if (old) old.remove()
  }

  // ── 5) CSS 变量覆盖（先清掉上一个主题注入的键）──────────
  if (appliedCssVarKeys.length) {
    const next = t.cssVariables || {}
    for (const k of appliedCssVarKeys) {
      if (!(k in next)) root.style.removeProperty(k)
    }
  }
  appliedCssVarKeys = []
  if (t.cssVariables && typeof t.cssVariables === 'object') {
    for (const [name, value] of Object.entries(t.cssVariables)) {
      if (typeof value === 'string' && value) {
        root.style.setProperty(name, value)
        appliedCssVarKeys.push(name)
      }
    }
  }

  // ── 6) 额外 CSS 规则 ─────────────────────────────────
  if (t.cssRules && typeof t.cssRules === 'string' && t.cssRules.trim()) {
    let styleEl = document.getElementById('__theme-v2-css')
    if (!styleEl) {
      styleEl = document.createElement('style')
      styleEl.id = '__theme-v2-css'
      document.head.appendChild(styleEl)
    }
    styleEl.textContent = compatCssRules(t.cssRules.trim())
  } else {
    const old = document.getElementById('__theme-v2-css')
    if (old) old.remove()
  }

  // ── 7) 控件形态 / 发光 / 动效（v1 主题全部复位）────────
  root.classList.toggle('navstyle-ghost', t.navButtonStyle === 'ghost')
  root.classList.toggle('navstyle-pill', t.navButtonStyle === 'pill')
  root.classList.toggle('shape-pill', t.cardShape === 'pill')
  root.classList.toggle('shape-square', t.cardShape === 'sharp')
  root.classList.toggle('border-glow-on', t.borderGlow === true)
  root.classList.toggle('accent-glow-on', t.accentGlow === true)
  setPxVar(root, '--button-radius', t.buttonRadius)
  setPxVar(root, '--input-radius', t.inputRadius)
  if (t.accentAnimDelay) root.style.setProperty('--accent-anim-delay', t.accentAnimDelay)
  else root.style.removeProperty('--accent-anim-delay')
  // 过渡时长按 animSpeed 缩放（>1 加速、<1 减速）
  const baseDur = Number.parseFloat(t.transitionDuration)
  const dur = (Number.isFinite(baseDur) ? baseDur : 0.15) / (Number(t.animSpeed) || 1)
  root.style.setProperty('--transition-duration', `${dur.toFixed(3)}s`)

  // ── 8) CSS 类切换（光标 / 滚动条 / 动效 / 按钮形态）────
  root.classList.toggle('paw-cursor', t.pawCursor === true)
  root.classList.toggle('ripple-effect', t.rippleEffect === true)
  root.classList.remove('scrollbar-thin', 'scrollbar-rounded', 'scrollbar-neon')
  if (t.scrollbarStyle) root.classList.add(`scrollbar-${t.scrollbarStyle}`)

  // 按钮全局形态：白名单类切换，非法值 / v1 主题一律回落 flat（无类）
  const btnStyles = ['soft', 'outline', 'glow', 'glass', 'gradient', 'neumorphic']
  const btnStyle = btnStyles.includes(t.buttonStyle) ? t.buttonStyle : ''
  root.classList.remove(...btnStyles.map((s) => `btnstyle-${s}`))
  if (btnStyle) root.classList.add(`btnstyle-${btnStyle}`)
  // 按钮发光强度（配合 btnstyle-glow，CSS 中以 --theme-btn-glow 计算阴影）
  const glow = Number(t.buttonGlow)
  if (Number.isFinite(glow) && glow > 0 && v2) root.style.setProperty('--theme-btn-glow', String(glow))
  else root.style.removeProperty('--theme-btn-glow')

  // ── 9) 按钮图标内容 / 漂浮装饰（v1 复位为空）──────────
  store.buttonIcons = v2 && t.buttonIcons && typeof t.buttonIcons === 'object' ? { ...t.buttonIcons } : {}
  store.floatDecorations = v2 && Array.isArray(t.floatDecorations) ? t.floatDecorations : []
  applyButtonIcons()
}

/** 按钮类名 → 图标位（用于给按钮打 data-btn-icon 标记） */
const BUTTON_SLOT_RE = /(launch|refresh|save|reset|delete|cancel|confirm|search|download)/i

let buttonIconObserver = null

/**
 * 把主题的 buttonIcons 写到页面所有按钮上。
 * 组件库 Button 没有图标属性，这里通过 data-btn-icon 属性 + CSS ::before 实现。
 * 按钮位按类名识别（launch-btn / refresh-btn …），识别不到的按 any 全局默认。
 * Vue 切换面板会重建按钮，所以额外挂 MutationObserver 兜底重刷。
 */
export function applyButtonIcons() {
  const root = document.documentElement
  const icons = store.buttonIcons || {}
  const hasIcon = Object.keys(icons).length > 0
  document.querySelectorAll('.win-btn, .btn').forEach((el) => {
    // 窗口控制按钮（最小化/最大化/关闭）自带字形图标，不参与主题按钮图标
    if (el.closest('.win-controls')) { el.removeAttribute('data-btn-icon'); return }
    if (!hasIcon) {
      el.removeAttribute('data-btn-icon')
      return
    }
    let slot = ''
    for (const cls of el.classList) {
      const m = BUTTON_SLOT_RE.exec(cls)
      if (m) { slot = m[1].toLowerCase(); break }
    }
    const icon = slot ? (icons[slot] || icons.any || '') : (icons.any || '')
    if (icon) el.setAttribute('data-btn-icon', icon)
    else el.removeAttribute('data-btn-icon')
  })
  root.classList.toggle('theme-btn-icon', hasIcon)
  if (hasIcon && !buttonIconObserver) {
    buttonIconObserver = new MutationObserver(() => applyButtonIcons())
    buttonIconObserver.observe(document.body, { childList: true, subtree: true })
  } else if (!hasIcon && buttonIconObserver) {
    buttonIconObserver.disconnect()
    buttonIconObserver = null
  }
}

/** applyV2Overrides 注入过的 CSS 变量键，切换主题时按此清单清除 */
let appliedCssVarKeys = []

/** 安全调用 IPC：invoke 返回 Promise，降级模式下无 handler 会 reject 成未处理异常 */
function safeCall(fn) {
  try {
    const r = fn()
    if (r && typeof r.catch === 'function') r.catch(() => {})
  } catch {
    /* 忽略 */
  }
}

/**
 * 兼容旧版自定义选择器：内置 v2 主题的 cssRules 仍写着迁移到
 * WinUIonWeb 之前的类名（.navbtn / .progressbar），注入前做映射，
 * 让自制主题在新界面上继续生效。
 */
function compatCssRules(text) {
  return text
    .replace(/\.navbtn\.active\b/g, '.win-nav-item.is-selected')
    .replace(/\.navbtn\b/g, '.win-nav-item')
    .replace(/\.progressbar\s*>\s*span\b/g, '.win-progress-bar .DeterminateProgressBarIndicator')
    .replace(/\.progressbar\b/g, '.win-progress-bar')
}

/** 数值转 px 写入变量；空值时移除（回退到 CSS 默认值） */
function setPxVar(root, name, value) {
  const n = Number(value)
  if (Number.isFinite(n) && n > 0) root.style.setProperty(name, `${n}px`)
  else root.style.removeProperty(name)
}

/**
 * 重算实际生效的背景媒体：
 * 用户手动选择优先（持久化在 settings），未选择时回退主题自带媒体。
 * 手动选择、切换主题、清空媒体后都会调用，随后同步窗口样式。
 */
export function updateMedia() {
  const s = store.settings
  const th = store.activeTheme
  const themeMedia = th && th.version >= 2 ? th : {}
  store.media.image = s.backgroundImage || themeMedia.backgroundImage || ''
  store.media.video = s.backgroundVideo || themeMedia.backgroundVideo || ''
  store.media.music = s.backgroundMusic || themeMedia.backgroundMusic || ''
  applyWindowChrome()
}

/**
 * 切换 WinUIonWeb 组件库的明暗主题。
 * 组件库的配色全部挂在 `html.theme-dark` / `html.theme-light` 下，
 * 只改自定义 CSS 变量不会让控件跟着变，必须同步切这两个类。
 * @param {string} background 当前生效的背景色（#RRGGBB 或 "r, g, b"）
 */
function applyColorScheme(background) {
  const root = document.documentElement
  const rgb = String(background).includes(',')
    ? String(background).split(',').map((n) => Number(n.trim()))
    : Object.values(hexToRgb(background))
  const [r, g, b] = rgb
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255
  const light = lum > 0.6
  root.classList.toggle('theme-light', light)
  root.classList.toggle('theme-dark', !light)
  root.setAttribute('data-theme', light ? 'light' : 'dark')
  root.style.colorScheme = light ? 'light' : 'dark'
  applyAccentDisabledTokens(light)
}

/** 当前生效的强调色 RGB（供明暗切换时重算禁用态令牌） */
let currentAccent = null

/**
 * 禁用态强调按钮（AccentButton :disabled）的令牌。
 * 组件库默认亮色用 22% 黑底 + 白字、暗色用 16% 白底 + 白字，
 * 前者在浅色背景上文字几乎不可见（启动按钮未选版本时即此状态）。
 * 改为淡化强调色打底：亮色主题配深色字、暗色主题配浅色字，保证对比度。
 * @param {boolean} light 当前是否亮色主题
 */
function applyAccentDisabledTokens(light) {
  const root = document.documentElement
  const { r, g, b } = currentAccent || hexToRgb('#4C8BF5')
  root.style.setProperty('--AccentFillColorDisabledBrush', `rgba(${r}, ${g}, ${b}, ${light ? 0.3 : 0.4})`)
  root.style.setProperty(
    '--TextOnAccentFillColorDisabledBrush',
    light ? 'rgba(30, 32, 40, 0.55)' : 'rgba(255, 255, 255, 0.75)'
  )
}

/**
 * 把强调色写入 WinUIonWeb 组件库的设计令牌，
 * 使 AccentButton、选中态、焦点圈等全部跟随启动器主题强调色。
 */
function applyWinUiAccent(hex) {
  const root = document.documentElement
  const accent = hexToRgb(hex)
  currentAccent = accent
  const lum = (0.299 * accent.r + 0.587 * accent.g + 0.114 * accent.b) / 255
  const onAccent = lum > 0.62 ? '#1A1C22' : '#ffffff'
  root.style.setProperty('--accent-base', hex)
  root.style.setProperty('--accent-hover', shadeHex(hex, 16))
  root.style.setProperty('--accent-pressed', shadeHex(hex, -16))
  // 组件库的 hover / pressed 分别取 Secondary / Tertiary 填充刷，
  // 这两个在 .theme-dark / .theme-light 里是写死的默认强调色，必须一并覆盖，
  // 否则按下去的颜色不跟随自定义强调色
  root.style.setProperty('--AccentFillColorSecondaryBrush', `${hex}e6`)
  root.style.setProperty('--AccentFillColorTertiaryBrush', `${hex}cc`)
  root.style.setProperty('--AccentFillColorDefaultBrush', hex)
  root.style.setProperty('--SystemAccentColor', hex)
  root.style.setProperty('--TextOnAccentFillColorPrimaryBrush', onAccent)
  root.style.setProperty('--accent-text', onAccent)
  // 强调色变化后重算禁用态（明暗以当前主题类为准）
  applyAccentDisabledTokens(root.classList.contains('theme-light'))
}

/**
 * OLED 纯黑模式：把背景/面板压到接近纯黑，减少 OLED 屏幕功耗并提高对比度。
 * 关闭时回到主题自身的背景色。
 */
export function applyOledMode() {
  const root = document.documentElement
  if (store.settings.oledMode) {
    root.style.setProperty('--bg-rgb', '0, 0, 0')
    root.style.setProperty('--surface-rgb', '7, 7, 9')
    root.style.setProperty('--surface-alt-rgb', '13, 13, 17')
    root.style.setProperty('--border-rgb', '30, 30, 36')
    root.classList.add('oled')
    applyColorScheme('0, 0, 0')
  } else {
    root.classList.remove('oled')
    const theme = findTheme(store.settings.themeId)
    const c = (theme && theme.colors) || FALLBACK_THEME.colors
    setRgbVar(root, '--bg-rgb', c.background)
    setRgbVar(root, '--surface-rgb', c.surface)
    setRgbVar(root, '--surface-alt-rgb', c.surfaceAlt)
    setRgbVar(root, '--border-rgb', c.border)
    applyColorScheme(c.background)
  }
}

/** 自定义强调色覆盖（为空则回退到主题强调色） */
export function applyAccentOverride() {
  const root = document.documentElement
  const hex = store.settings.accentOverride
  if (!hex || !/^#[0-9a-fA-F]{6}$/.test(hex)) {
    if (!hex) {
      const theme = findTheme(store.settings.themeId)
      const c = (theme && theme.colors) || FALLBACK_THEME.colors
      const accent = hexToRgb(c.accent)
      root.style.setProperty('--accent', c.accent)
      root.style.setProperty('--accent-rgb', `${accent.r}, ${accent.g}, ${accent.b}`)
      root.style.setProperty('--accent-soft', `rgba(${accent.r}, ${accent.g}, ${accent.b}, 0.16)`)
      root.style.setProperty('--accent-line', `rgba(${accent.r}, ${accent.g}, ${accent.b}, 0.45)`)
      root.style.setProperty('--accent-glow', `rgba(${accent.r}, ${accent.g}, ${accent.b}, 0.35)`)
      const lum0 = (0.299 * accent.r + 0.587 * accent.g + 0.114 * accent.b) / 255
      root.style.setProperty('--on-accent', lum0 > 0.62 ? '#1A1C22' : '#ffffff')
      applyWinUiAccent(c.accent)
    }
    return
  }
  const accent = hexToRgb(hex)
  root.style.setProperty('--accent', hex)
  root.style.setProperty('--accent-rgb', `${accent.r}, ${accent.g}, ${accent.b}`)
  root.style.setProperty('--accent-soft', `rgba(${accent.r}, ${accent.g}, ${accent.b}, 0.16)`)
  root.style.setProperty('--accent-line', `rgba(${accent.r}, ${accent.g}, ${accent.b}, 0.45)`)
  root.style.setProperty('--accent-glow', `rgba(${accent.r}, ${accent.g}, ${accent.b}, 0.35)`)
  const lum = (0.299 * accent.r + 0.587 * accent.g + 0.114 * accent.b) / 255
  root.style.setProperty('--on-accent', lum > 0.62 ? '#1A1C22' : '#ffffff')
  applyWinUiAccent(hex)
}

/* ================= 窗口外观（半透明 / 背景媒体） ================= */

/**
 * 统一处理窗口外观：
 * 1) 设置了背景图片/视频 -> 全部控件自动变半透明（媒体可见，不再被实心色块遮挡）
 * 2) 主题启用了窗口半透明 -> 通过原生窗口透明度让桌面透出来
 * 3) 背景媒体模式下自动加一层暗色遮罩保证文字可读
 *
 * 窗口样式（是否半透明、不透明度）由当前主题的 window 段决定，
 * 在 applyTheme() 中写入 store.settings.glassEffect / glassOpacity。
 */
export function applyWindowChrome() {
  const s = store.settings
  const root = document.documentElement
  // 实际生效媒体 = 手动选择优先，回退主题自带（见 updateMedia）
  const hasMedia = !!(store.media.image || store.media.video)

  root.classList.toggle('media-mode', hasMedia)
  root.classList.toggle('glass-mode', !!s.glassEffect)

  // 控件透明度：有背景媒体时降到 30%，让媒体透出来
  const uiAlpha = hasMedia ? 0.3 : 1
  root.style.setProperty('--ui-alpha', String(uiAlpha))

  // 原生窗口半透明（真正的“窗口半透明”，可看到桌面）
  let winAlpha = 1
  if (s.glassEffect) {
    winAlpha = clampGlassOpacity(s.glassOpacity)
  }
  root.style.setProperty('--win-alpha', String(winAlpha))
  try {
    window.electronAPI?.setWindowGlass?.(winAlpha)
  } catch { /* 忽略 */ }
}

/** 把玻璃不透明度夹取到合法区间（30% ~ 100%），默认 88% */
export function clampGlassOpacity(raw) {
  const v = Number(raw)
  const pct = Number.isFinite(v) ? Math.min(100, Math.max(30, v)) : 88
  return pct / 100
}

/* ================= 工具 ================= */

/** #RRGGBB -> { r, g, b }，无法解析时回退到默认深色 */
function hexToRgb(hex) {
  let s = String(hex || '').trim().replace('#', '')
  if (s.length === 3) s = s.split('').map((ch) => ch + ch).join('')
  if (!/^[0-9a-fA-F]{6}$/.test(s)) s = '1B1C22'
  const n = parseInt(s, 16)
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 }
}

/** 在颜色基础上整体加减亮度，返回 #RRGGBB */
function shadeHex(hex, amount) {
  const { r, g, b } = hexToRgb(hex)
  const clamp = (v) => Math.max(0, Math.min(255, Math.round(v)))
  const to2 = (v) => clamp(v).toString(16).padStart(2, '0')
  return `#${to2(r + amount)}${to2(g + amount)}${to2(b + amount)}`
}

/** 把颜色写成 `r, g, b` 形式供 rgba() 使用 */
function setRgbVar(root, name, hex) {
  const { r, g, b } = hexToRgb(hex)
  root.style.setProperty(name, `${r}, ${g}, ${b}`)
}
