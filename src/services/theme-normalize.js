/**
 * 主题对象规范化（渲染进程版）
 *
 * 桌面端由 electron/services/ThemeService.js 解析 yml 并规范化后再交给前端；
 * Android 端由原生只返回 yml 原文，这里在渲染进程用同一套规则补全，
 * 保证电脑端主题在手机端也能完整生效（颜色 / v2 字段 / 装饰 / CSS 覆盖）。
 */

/** 主题缺省颜色（与 launcher.css 默认值一致） */
export const DEFAULT_COLORS = {
  accent: '#4C8BF5',
  background: '#1B1C22',
  surface: '#25262E',
  surfaceAlt: '#2E2F39',
  border: '#3A3B47',
  text: '#EDEDF2',
  textMuted: '#9AA0AE'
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

/** 漂浮装饰的合法动画名 */
const FLOAT_ANIMS = new Set([
  'floatSwim', 'floatSway', 'floatBounce', 'floatDrift', 'floatBob', 'floatSpin'
])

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

/**
 * 规范化主题对象（与桌面端 ThemeService.normalize 行为一致）。
 * @param {object} raw 解析后的 yml 对象
 * @param {string} fallbackId 文件名为 id 的兜底
 */
export function normalizeTheme(raw, fallbackId = 'custom') {
  const src = raw && typeof raw === 'object' ? raw : {}
  const version = Number.isFinite(Number(src.version)) ? Number(src.version) : 1
  const colors = src.colors && typeof src.colors === 'object' ? src.colors : {}
  const win = src.window && typeof src.window === 'object' ? src.window : {}
  const pick = (value, fallback) => (typeof value === 'string' && value.trim() ? value.trim() : fallback)
  const num = (v, min, max, def) => {
    const n = Number(v)
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def
  }
  const bool = (v, def) => (v === true || v === 'true' || v === 1 || v === '1' ? true : !!def)
  const strOrEmpty = (v, def = '') => (typeof v === 'string' && v.trim() ? v.trim() : def)

  const base = {
    id: pick(src.id, fallbackId),
    name: pick(src.name, fallbackId),
    nameEn: pick(src.nameEn, ''),
    author: pick(src.author, ''),
    version: version >= 2 ? 2 : 1,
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
    }
  }

  if (base.version < 2) {
    return {
      ...base,
      title: '',
      icon: '',
      buttonStyle: 'flat',
      buttonIcons: {},
      floatDecorations: [],
      cssVariables: {},
      cssRules: ''
    }
  }

  const cv = src.cssVariables && typeof src.cssVariables === 'object' ? src.cssVariables : {}
  const cssVars = {}
  for (const [k, v] of Object.entries(cv)) {
    cssVars[k] = typeof v === 'string' ? v.trim() : String(v ?? '')
  }

  return {
    ...base,
    title: pick(src.title, ''),
    icon: pick(src.icon, ''),
    backgroundImage: strOrEmpty(src.backgroundImage),
    backgroundVideo: strOrEmpty(src.backgroundVideo),
    backgroundMusic: strOrEmpty(src.backgroundMusic),
    bgFit: strOrEmpty(src.bgFit, 'cover'),
    bgPosition: strOrEmpty(src.bgPosition, 'center'),
    bgRepeat: strOrEmpty(src.bgRepeat, 'no-repeat'),
    overlayColor: strOrEmpty(src.overlayColor, '#000000'),
    overlayOpacity: num(src.overlayOpacity, 0, 1, 0.35),
    windowRadius: num(src.windowRadius, 0, 20, 12),
    glassEffect: bool(src.glassEffect, bool(win.glass, false)),
    glassBlur: num(src.glassBlur, 0, 40, 20),
    glassTint: strOrEmpty(src.glassTint),
    opacity: num(win.opacity, 30, 100, 88),
    hideTitleBar: bool(src.hideTitleBar, false),
    trafficLightColor: strOrEmpty(src.trafficLightColor),
    titleBarDecor: strOrEmpty(src.titleBarDecor),
    cornerDecoration: strOrEmpty(src.cornerDecoration),
    launchButtonIcon: strOrEmpty(src.launchButtonIcon),
    fontFamily: strOrEmpty(src.fontFamily),
    customFontUrl: strOrEmpty(src.customFontUrl),
    navButtonStyle: strOrEmpty(src.navButtonStyle, 'flat'),
    cardShape: strOrEmpty(src.cardShape, 'rounded'),
    buttonRadius: num(src.buttonRadius, 0, 50, 6),
    inputRadius: num(src.inputRadius, 0, 50, 4),
    borderGlow: bool(src.borderGlow, true),
    accentGlow: bool(src.accentGlow, true),
    accentAnimDelay: strOrEmpty(src.accentAnimDelay, '0s'),
    transitionDuration: strOrEmpty(src.transitionDuration, '0.15s'),
    buttonStyle: strOrEmpty(src.buttonStyle, 'flat'),
    buttonGlow: num(src.buttonGlow, 0, 1, 0.5),
    buttonIcons: normalizeButtonIcons(src.buttonIcons),
    floatDecorations: normalizeFloatDecorations(src.floatDecorations),
    pawCursor: bool(src.pawCursor, false),
    scrollbarStyle: strOrEmpty(src.scrollbarStyle, 'thin'),
    animSpeed: num(src.animSpeed, 0.1, 5, 1),
    rippleEffect: bool(src.rippleEffect, false),
    cssVariables: cssVars,
    cssRules: typeof src.cssRules === 'string' ? src.cssRules.trim() : ''
  }
}

export default normalizeTheme
