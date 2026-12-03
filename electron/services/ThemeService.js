import path from 'path'
import fs from 'fs'
import { GamePaths } from './GamePaths.js'
import { parseYaml } from './Yaml.js'
import { BUILTIN_THEMES } from './BuiltinThemes.js'

/** 主题缺省颜色（与 launcher.css 的默认值保持一致） */
export const DEFAULT_COLORS = {
  accent: '#4C8BF5',
  background: '#1B1C22',
  surface: '#25262E',
  surfaceAlt: '#2E2F39',
  border: '#3A3B47',
  text: '#EDEDF2',
  textMuted: '#9AA0AE'
}

/**
 * 主题服务
 *
 * 主题目录：`{exe目录}/Allay-Launcher/themes`
 * 首次运行会把内置主题写成 yml 文件，用户可直接编辑或新增自己的 yml 主题，
 * 启动器每次打开（或点击"刷新主题"）时都会重新扫描该目录。
 *
 * 支持两种主题格式：
 *   version: 1  — 基础色板 + 窗口半透明（向后兼容所有现有 yml）
 *   version: 2  — 在 v1 基础上增加：自定义标题、自定义图标、CSS 变量覆盖、任意 CSS 规则注入
 */
export class ThemeService {
  /** 主题目录 */
  static get ThemesDir() {
    return path.join(GamePaths.LauncherRoot, 'themes')
  }

  /** 确保主题目录存在，并补齐 / 更新内置主题。
   *
   * 当磁盘上已存在同名 yml 且内容与内置版本一致时视为"用户已自行修改或保持默认"，
   * 不做覆盖；否则（文件不存在、内容不同步、格式损坏）均从 BUILTIN_THEMES 写盘，
   * 确保新增主题或更新后的内置主题始终可用。
   */
  static ensureBuiltinThemes() {
    const dir = this.ThemesDir
    try {
      fs.mkdirSync(dir, { recursive: true })
      for (const theme of BUILTIN_THEMES) {
        const file = path.join(dir, `${theme.id}.yml`)
        try {
          const existing = fs.readFileSync(file, 'utf-8')
          // 仅当内容与内置版本完全一致时才跳过（说明用户未修改过）
          if (existing === theme.content) continue
        } catch {
          /* 文件不存在或读取失败，需要写入 */
        }
        fs.writeFileSync(file, theme.content, 'utf-8')
      }
    } catch {
      /* 目录创建失败时忽略，list() 会回退到内置主题 */
    }
  }

  /** 扫描主题目录，返回全部可用主题（同 id 只保留最后出现的文件） */
  static list() {
    this.ensureBuiltinThemes()
    const dir = this.ThemesDir
    const themes = []
    let entries = []
    try {
      entries = fs.readdirSync(dir)
    } catch {
      entries = []
    }

    // 按文件名排序后再解析，确保同名 id 时文件名字母序靠后的覆盖前面的
    entries.sort()
    for (const name of entries) {
      if (!/\.ya?ml$/i.test(name)) continue
      try {
        const text = fs.readFileSync(path.join(dir, name), 'utf-8')
        const parsed = parseYaml(text)
        themes.push(this.normalize(parsed, name.replace(/\.ya?ml$/i, '')))
      } catch {
        /* 跳过损坏 / 无法解析的主题文件 */
      }
    }

    // 内置主题固定排在前面，其余按名称排序
    const order = BUILTIN_THEMES.map((t) => t.id)
    themes.sort((a, b) => {
      const ia = order.indexOf(a.id)
      const ib = order.indexOf(b.id)
      if (ia !== -1 && ib !== -1) return ia - ib
      if (ia !== -1) return -1
      if (ib !== -1) return 1
      return String(a.name).localeCompare(String(b.name))
    })

    // 同 id 去重：保留最后一个（文件名字母序靠后的覆盖前面的，避免用户复制 red.yml 改名为 gay.yml 后 id 仍为 red 导致重复）
    const seen = new Map()
    for (const t of themes) {
      seen.set(t.id, t)
    }
    let deduped = [...seen.values()]

    // 重新按内置顺序排序后返回
    deduped.sort((a, b) => {
      const ia = order.indexOf(a.id)
      const ib = order.indexOf(b.id)
      if (ia !== -1 && ib !== -1) return ia - ib
      if (ia !== -1) return -1
      if (ib !== -1) return 1
      return String(a.name).localeCompare(String(b.name))
    })

    // 兜底：若目录为空或无有效主题（便携版首次运行、yml 被误删等场景），
    // 从 BUILTIN_THEMES 动态生成并补齐到磁盘，保证启动器始终有主题可用
    if (deduped.length === 0) {
      try {
        const dir = this.ThemesDir
        fs.mkdirSync(dir, { recursive: true })
        for (const bt of BUILTIN_THEMES) {
          const file = path.join(dir, `${bt.id}.yml`)
          if (!fs.existsSync(file)) {
            fs.writeFileSync(file, bt.content, 'utf-8')
          }
        }
        // 重新扫描一次（此时文件已写入）
        return this.list()
      } catch {
        // 写盘失败时回退到内存中的内置主题
        return BUILTIN_THEMES.map((bt) => this.normalize(bt.content, bt.id))
      }
    }

    return deduped
  }

  /** 按 id 取主题 */
  static get(id) {
    return this.list().find((t) => t.id === id) || null
  }

  /**
   * 把解析结果补全成完整主题对象。
   * version 字段决定走 v1 还是 v2 路径：
   *   v1 — 基础颜色 + 窗口样式（向后兼容）
   *   v2 — 在 v1 基础上额外支持：title / icon / cssVariables / cssRules
   */
  static normalize(raw, fallbackId = 'custom') {
    const src = raw && typeof raw === 'object' ? raw : {}
    const version = Number.isFinite(Number(src.version)) ? Number(src.version) : 1
    if (version >= 2) return this.normalizeV2(src, fallbackId)
    return this.normalizeV1(src, fallbackId)
  }

  /* ================= v1 解析（保持完全向后兼容）================== */

  /** v1 主题对象：仅支持 colors 和 window 段 */
  static normalizeV1(src, fallbackId) {
    const colors = src.colors && typeof src.colors === 'object' ? src.colors : {}
    const win = src.window && typeof src.window === 'object' ? src.window : {}
    const pick = (value, fallback) =>
      typeof value === 'string' && value.trim() ? value.trim() : fallback

    return {
      id: pick(src.id, fallbackId),
      name: pick(src.name, fallbackId),
      nameEn: pick(src.nameEn, ''),
      author: pick(src.author, ''),
      version: 1,
      colors: {
        accent: pick(colors.accent, DEFAULT_COLORS.accent),
        background: pick(colors.background, DEFAULT_COLORS.background),
        surface: pick(colors.surface, DEFAULT_COLORS.surface),
        surfaceAlt: pick(colors.surfaceAlt, DEFAULT_COLORS.surfaceAlt),
        border: pick(colors.border, DEFAULT_COLORS.border),
        text: pick(colors.text, DEFAULT_COLORS.text),
        textMuted: pick(colors.textMuted, DEFAULT_COLORS.textMuted)
      },
      window: {
        glass: win.glass === true || win.glass === 'true',
        opacity: Number.isFinite(Number(win.opacity))
          ? Math.min(100, Math.max(30, Number(win.opacity)))
          : 88
      },
      // v2 专属字段：v1 主题统一为空
      title: '',
      icon: '',
      buttonStyle: 'flat',
      buttonIcons: {},
      floatDecorations: [],
      cssVariables: {},
      cssRules: ''
    }
  }

  /* ================= v2 解析（深度自定义）================== */

  /**
 * v2 主题对象扩展字段：
 *
 * ── 媒体背景 ──────────────────────────────────────────────
 * backgroundImage   背景图片（URL 或相对于 themes 目录的文件名）
 * backgroundVideo   背景视频（同上）
 * backgroundMusic   背景音乐（同上，支持 URL）
 * bgFit             图片填充方式：cover | contain | fill | stretch（默认 cover）
 * bgPosition        图片位置：center | top | bottom | left | right（默认 center）
 * bgRepeat          平铺方式：no-repeat | repeat（默认 no-repeat）
 *
 * ── 叠加遮罩 ──────────────────────────────────────────────
 * overlayColor      遮罩颜色（默认 '#000000'）
 * overlayOpacity    遮罩不透明度 0~1（默认 0.35）
 *
 * ── 窗口外观（通过 Electron API 设置）─────────────────────
 * windowRadius      窗口圆角 0~20px（默认 12）
 * glassEffect       是否启用毛玻璃窗口（默认 false）
 * glassBlur         毛玻璃模糊半径 0~40px（默认 20）
 * glassTint         毛玻璃 tint 色
 * opacity           窗口整体不透明度 30~100（默认 88）
 * hideTitleBar      隐藏原生标题栏（使用自定义标题栏，需配合 titleBarDecor）
 * trafficLightColor 红绿灯按钮颜色（如 '#FF6060'）
 *
 * ── 装饰元素 ──────────────────────────────────────────────
 * titleBarDecor     标题栏装饰字符/emoji（显示在窗口标题左侧）
 * cornerDecoration  窗口角落装饰（右下角，如 '🐾'）
 * launchButtonIcon  启动按钮前缀 emoji
 *
 * ── 字体 / 排版 ────────────────────────────────────────────
 * fontFamily        自定义字体族
 * customFontUrl     自定义字体文件 URL（@font-face 自动注入）
 *
 * ── 控件样式 ──────────────────────────────────────────────
 * navButtonStyle    导航按钮样式：flat | ghost | accent（默认 flat）
 * cardShape         卡片形状：rounded | pill | sharp（默认 rounded）
 * buttonRadius      按钮圆角 px（覆盖默认）
 * inputRadius       输入框圆角 px
 * borderGlow        边框发光效果开关（默认 true）
 * accentGlow        强调色发光效果开关（默认 true）
 * accentAnimDelay   强调色动画延迟（如 '0.2s'）
 * transitionDuration 全局过渡时长（如 '0.15s'）
 *
 * ── 按钮全局形态（自定义所有按钮样式）────────────────────
 * buttonStyle       按钮形态：flat | soft | outline | glow | glass |
 *                   gradient | neumorphic（默认 flat）
 * buttonGlow        按钮发光强度 0~1（配合 buttonStyle: glow）
 * buttonIcons       按钮图标内容，键为按钮位（launch/download/save/
 *                   reset/refresh/delete/cancel/confirm），any = 全部按钮；
 *                   值为 emoji / 字符，显示在按钮文字前
 *
 * ── 漂浮装饰（突破窗口扁平限制的动态元素）────────────────
 * floatDecorations  数组，每项：icon（必填，emoji）/ count / from / to
 *                   （bottom|top|left|right|random）/ size / zIndex /
 *                   animation（floatSwim|floatSway|floatBounce|
 *                   floatDrift|floatBob|floatSpin）/ duration / delay / opacity
 *
 * ── 光标 / 滚动条 / 动效 ───────────────────────────────────
 * pawCursor         启用猫爪光标（默认 false）
 * scrollbarStyle    滚动条样式：thin | rounded | neon（默认 thin）
 * animSpeed         动画速度倍率（1.0 = 正常，0.5 = 慢速，2.0 = 快速）
 * rippleEffect      点击涟漪特效（默认 false）
 *
 * ── 其他 ──────────────────────────────────────────────────
 * cssVariables      运行时写入 :root 的 CSS 变量
 * cssRules          追加到页面的额外 CSS 规则
 */
  static normalizeV2(src, fallbackId) {
    const colors = src.colors && typeof src.colors === 'object' ? src.colors : {}
    const win = src.window && typeof src.window === 'object' ? src.window : {}
    const cv = src.cssVariables && typeof src.cssVariables === 'object' ? src.cssVariables : {}
    const pick = (value, fallback) =>
      typeof value === 'string' && value.trim() ? value.trim() : fallback

    // cssVariables 的值可能是字符串或数字，统一转为字符串
    const cssVars = {}
    for (const [k, v] of Object.entries(cv)) {
      cssVars[k] = typeof v === 'string' ? v.trim() : String(v ?? '')
    }

    // cssRules 支持 YAML 多行字符串
    const cssRules = typeof src.cssRules === 'string' ? src.cssRules.trim() : ''

    // 数值字段安全解析
    const num = (v, min, max, def) => {
      const n = Number(v)
      if (Number.isFinite(n)) return Math.min(max, Math.max(min, n))
      return def
    }
    const bool = (v, def) => v === true || v === 'true' || v === 1 || v === '1' ? true : !!def
    const strOrEmpty = (v, def) => (typeof v === 'string' && v.trim() ? v.trim() : def)

    return {
      id: pick(src.id, fallbackId),
      name: pick(src.name, fallbackId),
      nameEn: pick(src.nameEn, ''),
      author: pick(src.author, ''),
      version: 2,
      // ── 原有字段（保持向后兼容）──
      title: pick(src.title, ''),
      icon: pick(src.icon, ''),
      colors: {
        accent: pick(colors.accent, DEFAULT_COLORS.accent),
        background: pick(colors.background, DEFAULT_COLORS.background),
        surface: pick(colors.surface, DEFAULT_COLORS.surface),
        surfaceAlt: pick(colors.surfaceAlt, DEFAULT_COLORS.surfaceAlt),
        border: pick(colors.border, DEFAULT_COLORS.border),
        text: pick(colors.text, DEFAULT_COLORS.text),
        textMuted: pick(colors.textMuted, DEFAULT_COLORS.textMuted)
      },
      window: {
        glass: win.glass === true || win.glass === 'true',
        opacity: Number.isFinite(Number(win.opacity))
          ? Math.min(100, Math.max(30, Number(win.opacity)))
          : 88
      },
      // ── v2 媒体背景 ──
      backgroundImage: strOrEmpty(src.backgroundImage, ''),
      backgroundVideo: strOrEmpty(src.backgroundVideo, ''),
      backgroundMusic: strOrEmpty(src.backgroundMusic, ''),
      bgFit: strOrEmpty(src.bgFit, 'cover'),
      bgPosition: strOrEmpty(src.bgPosition, 'center'),
      bgRepeat: strOrEmpty(src.bgRepeat, 'no-repeat'),
      // ── 叠加遮罩 ──
      overlayColor: strOrEmpty(src.overlayColor, '#000000'),
      overlayOpacity: num(src.overlayOpacity, 0, 1, 0.35),
      // ── 窗口外观 ──
      windowRadius: num(src.windowRadius, 0, 20, 12),
      glassEffect: bool(src.glassEffect, bool(win.glass, false)),
      glassBlur: num(src.glassBlur, 0, 40, 20),
      glassTint: strOrEmpty(src.glassTint, ''),
      opacity: num(win.opacity, 30, 100, 88),
      hideTitleBar: bool(src.hideTitleBar, false),
      trafficLightColor: strOrEmpty(src.trafficLightColor, ''),
      // ── 装饰元素 ──
      titleBarDecor: strOrEmpty(src.titleBarDecor, ''),
      cornerDecoration: strOrEmpty(src.cornerDecoration, ''),
      launchButtonIcon: strOrEmpty(src.launchButtonIcon, ''),
      // ── 字体 / 排版 ──
      fontFamily: strOrEmpty(src.fontFamily, ''),
      customFontUrl: strOrEmpty(src.customFontUrl, ''),
      // ── 控件样式 ──
      navButtonStyle: strOrEmpty(src.navButtonStyle, 'flat'),
      cardShape: strOrEmpty(src.cardShape, 'rounded'),
      buttonRadius: num(src.buttonRadius, 0, 50, 6),
      inputRadius: num(src.inputRadius, 0, 50, 4),
      borderGlow: bool(src.borderGlow, true),
      accentGlow: bool(src.accentGlow, true),
      accentAnimDelay: strOrEmpty(src.accentAnimDelay, '0s'),
      transitionDuration: strOrEmpty(src.transitionDuration, '0.15s'),
      // ── 按钮全局形态 ──
      // flat | soft | outline | glow | glass | gradient | neumorphic
      buttonStyle: strOrEmpty(src.buttonStyle, 'flat'),
      buttonGlow: num(src.buttonGlow, 0, 1, 0.5),
      // ── 按钮图标内容（按按钮位覆盖文字前的图标，emoji / 字形字符）──
      buttonIcons: normalizeButtonIcons(src.buttonIcons),
      // ── 漂浮装饰（突破窗口扁平限制的动态元素：小猫娘、飘花等）──
      floatDecorations: normalizeFloatDecorations(src.floatDecorations),
      // ── 光标 / 滚动条 / 动效 ──
      pawCursor: bool(src.pawCursor, false),
      scrollbarStyle: strOrEmpty(src.scrollbarStyle, 'thin'),
      animSpeed: num(src.animSpeed, 0.1, 5, 1),
      rippleEffect: bool(src.rippleEffect, false),
      // ── CSS 变量 & 规则 ──
      cssVariables: cssVars,
      cssRules: cssRules
    }
  }

  /**
   * 计算图标文件的绝对路径（相对于 themes 目录）。
   * 返回 null 表示没有自定义图标。
   */
  static resolveIconPath(theme) {
    if (!theme || !theme.icon) return null
    const rel = String(theme.icon).trim()
    if (!rel) return null
    return path.resolve(this.ThemesDir, rel)
  }
}

/** 按钮位别名 → 统一 key（buttonIcons 的键） */
const BUTTON_ICON_KEYS = new Map([
  ['launch', 'launch'], ['启动', 'launch'], ['launchbtn', 'launch'],
  ['download', 'download'], ['下载', 'download'],
  ['save', 'save'], ['保存', 'save'],
  ['reset', 'reset'], ['重置', 'reset'],
  ['refresh', 'refresh'], ['刷新', 'refresh'],
  ['delete', 'delete'], ['删除', 'delete'],
  ['cancel', 'cancel'], ['取消', 'cancel'],
  ['confirm', 'confirm'], ['确定', 'confirm'],
  ['search', 'search'], ['搜索', 'search'],
  ['any', 'any'], ['default', 'any'], ['所有', 'any'], ['全部', 'any'], ['*', 'any']
])

/**
 * 解析 buttonIcons：{ launch: '🐾', any: '🌸' }。
 * 未指定按钮位时回退 any 键（图标内容全局默认）。
 */
function normalizeButtonIcons(src) {
  const out = {}
  if (src && typeof src === 'object' && !Array.isArray(src)) {
    for (const [k, v] of Object.entries(src)) {
      const key = BUTTON_ICON_KEYS.get(String(k).trim().toLowerCase())
      if (key !== undefined && typeof v === 'string' && v.trim()) out[key] = v.trim()
    }
    return out
  }
  if (typeof src === 'string' && src.trim()) return { any: src.trim() }
  return out
}

/** 漂浮装饰的合法动画名（其余一律回退，防止注入任意关键帧名） */
const FLOAT_ANIMS = new Set([
  'floatSwim', 'floatSway', 'floatBounce', 'floatDrift', 'floatBob', 'floatSpin'
])

/**
 * 解析漂浮装饰列表：可在窗口内漂浮的动态元素（小猫娘、花瓣、猫爪等）。
 * 每项可指定图标 / 数量 / 起止位置 / 大小 / 层级 / 动画 / 时长 / 延迟 / 透明度。
 */
function normalizeFloatDecorations(src) {
  if (!Array.isArray(src)) return []
  const num = (v, min, max, def) => {
    const n = Number(v)
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def
  }
  const out = []
  for (const raw of src.slice(0, 12)) {
    if (typeof raw === 'string' && raw.trim()) {
      out.push({ icon: raw.trim(), count: 1, from: 'bottom', to: 'top', size: 26, zIndex: 40, animation: 'floatSwim', duration: 18, delay: 0, opacity: 0.9 })
      continue
    }
    if (!raw || typeof raw !== 'object') continue
    const icon = typeof raw.icon === 'string' && raw.icon.trim() ? raw.icon.trim() : ''
    if (!icon) continue
    out.push({
      icon,
      count: Math.round(num(raw.count, 1, 20, 3)),
      from: ['bottom', 'top', 'left', 'right', 'random'].includes(raw.from) ? raw.from : 'bottom',
      to: ['bottom', 'top', 'left', 'right', 'random'].includes(raw.to) ? raw.to : 'top',
      size: num(raw.size, 8, 160, 26),
      zIndex: num(raw.zIndex, 0, 999, 40),
      animation: FLOAT_ANIMS.has(raw.animation) ? raw.animation : 'floatSwim',
      duration: num(raw.duration, 3, 120, 18),
      delay: num(raw.delay, 0, 60, 0),
      opacity: num(raw.opacity, 0, 1, 0.9)
    })
  }
  return out
}

export default ThemeService
