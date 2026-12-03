/**
 * 内置主题
 *
 * 每个主题以 yml 文本形式内置；首次启动时会写入
 * `{exe目录}/Allay-Launcher/themes/<id>.yml`，用户可直接复制修改，
 * 做成自己的主题（自制主题）。
 *
 * 主题文件字段说明：
 *   id            主题唯一标识（建议与文件名一致）
 *   name          中文名称
 *   nameEn        英文名称
 *   author        作者
 *   version       主题格式版本（1 = 基础色板，2 = 深度自定义）
 *   colors        颜色
 *     accent        控件强调色（按钮 / 选中 / 进度条 / 焦点环）
 *     background    窗口背景色
 *     surface       卡片 / 面板背景色
 *     surfaceAlt    次级面板背景色
 *     border        边框颜色
 *     text          主文字颜色
 *     textMuted     次要文字颜色
 *   window        窗口样式
 *     glass         是否启用窗口半透明（可看到桌面）
 *     opacity       半透明不透明度（30 ~ 100）
 *   # v2 专属字段（version: 2 时生效）：
 *   title         自定义窗口标题（空串 = 保持默认）
 *   icon          自定义窗口图标（路径相对于 themes 目录）
 *   cssVariables  运行时直接写入 :root 的 CSS 变量覆盖
 *   cssRules      追加到页面的额外 CSS 规则（多行字符串）
 */

const DARK = {
  background: '#1B1C22',
  surface: '#25262E',
  surfaceAlt: '#2E2F39',
  border: '#3A3B47',
  text: '#EDEDF2',
  textMuted: '#9AA0AE'
}

function darkTheme(id, name, nameEn, accent, extra = {}) {
  return `# Allay Launcher 主题：${name}
id: ${id}
name: ${name}
nameEn: ${nameEn}
author: AuroraStudio
version: 1

colors:
  accent: "${accent}"
  background: "${extra.background || DARK.background}"
  surface: "${extra.surface || DARK.surface}"
  surfaceAlt: "${extra.surfaceAlt || DARK.surfaceAlt}"
  border: "${extra.border || DARK.border}"
  text: "${extra.text || DARK.text}"
  textMuted: "${extra.textMuted || DARK.textMuted}"

window:
  glass: ${extra.glass ? 'true' : 'false'}
  opacity: ${extra.opacity || 88}
`
}

export const BUILTIN_THEMES = [
  { id: 'blue', content: darkTheme('blue', '默认蓝', 'Allay Blue', '#4C8BF5') },
  { id: 'purple', content: darkTheme('purple', '紫罗兰', 'Violet', '#9A6BF5', { background: '#1C1A26', surface: '#262233', surfaceAlt: '#2F2A40' }) },
  { id: 'green', content: darkTheme('green', '森林绿', 'Forest', '#3FB950', { background: '#16211A', surface: '#1E2C23', surfaceAlt: '#26362C' }) },
  { id: 'red', content: darkTheme('red', '烈焰红', 'Flame', '#F5544C', { background: '#251A1B', surface: '#312224', surfaceAlt: '#3C2A2C' }) },
  { id: 'orange', content: darkTheme('orange', '落日橙', 'Sunset', '#F59A4C', { background: '#241E17', surface: '#2F2820', surfaceAlt: '#3A3227' }) },
  { id: 'cyan', content: darkTheme('cyan', '天空青', 'Sky', '#4CD3F5', { background: '#14212A', surface: '#1C2C37', surfaceAlt: '#243744' }) },
  { id: 'pink', content: darkTheme('pink', '樱花粉', 'Sakura', '#F54C9A', { background: '#251A22', surface: '#31222C', surfaceAlt: '#3C2A36' }) },
  { id: 'gray', content: darkTheme('gray', '石墨灰', 'Graphite', '#8A8F99', { background: '#1C1D20', surface: '#26272B', surfaceAlt: '#2F3035' }) },
  { id: 'glass', content: darkTheme('glass', '玻璃蓝', 'Glass Blue', '#4C8BF5', { glass: true, opacity: 82 }) },
  {
    id: 'light',
    content: `# Allay Launcher 主题：明亮白
id: light
name: 明亮白
nameEn: Light
author: AuroraStudio
version: 1

colors:
  accent: "#3A78E0"
  background: "#F4F5F8"
  surface: "#FFFFFF"
  surfaceAlt: "#EDEFF4"
  border: "#D6DAE3"
  text: "#1E2028"
  textMuted: "#5A6070"

window:
  glass: false
  opacity: 88
`
  },
  // -------- v2 示例主题（展示 version: 2 深度自定义能力）--------
  {
    id: 'sakura-v2',
    content: `# Allay Launcher 主题 v2：樱花二次元
#
# v2 特性：
#   - title：自定义窗口标题（"悦灵启动器" 替代默认的 "Allay Launcher"）
#   - icon：  自定义窗口图标（需要把 sakura.ico 放到 themes 目录）
#   - colors：二次元粉色调配色
#   - cssVariables：覆盖字体和卡片阴影为粉色柔光
#   - cssRules：按钮改为药丸形圆角、完成图标用花朵 ✿

id: sakura-v2
name: 樱花二次元
nameEn: Sakura Anime
author: AuroraStudio
version: 2

# 窗口标题（空串则保持默认）
title: '悦灵启动器'

# 自定义图标（路径相对于 themes 目录，支持 .ico / .png）
icon: 'sakura.ico'

colors:
  accent: "#F54C9A"
  background: "#2A1B22"
  surface: "#35222D"
  surfaceAlt: "#3F2A38"
  border: "#4A3240"
  text: "#FFF0F5"
  textMuted: "#D4A0B8"

window:
  glass: false
  opacity: 90

# 运行时直接注入 :root 的 CSS 变量
cssVariables:
  --font: "'Segoe UI', 'Microsoft YaHei UI', 'Noto Sans CJK SC', sans-serif"
  --card-shadow: "0 4px 28px rgba(245, 76, 154, 0.18)"
  --accent-soft: "rgba(245, 76, 154, 0.12)"
  --accent-line: "rgba(245, 76, 154, 0.35)"
  --accent-glow: "rgba(245, 76, 154, 0.28)"

# 追加到页面的额外 CSS 规则（多行字符串）
cssRules: |
  /* 主启动按钮改为药丸形 */
  .launch-btn {
    border-radius: 28px !important;
  }
  /* 阶段完成图标用花朵代替对号 */
  .stage-item.done .stage-dot::after {
    content: '✿';
    font-size: 11px;
  }
  /* 卡片添加粉色柔光描边 */
  .card {
    border-color: rgba(245, 76, 154, 0.25);
  }
`
  },
  {
    id: 'neon-v2',
    content: `# Allay Launcher 主题 v2：霓虹赛博
#
# v2 特性：
#   - title：赛博朋克风格标题
#   - icon： 自定义图标
#   - colors：深色背景 + 青色/品红霓虹配色
#   - cssVariables：等宽字体 + 霓虹 glow 效果
#   - cssRules：进度条改为渐变霓虹，边框带发光效果

id: neon-v2
name: 霓虹赛博
nameEn: Neon Cyber
author: AuroraStudio
version: 2

title: '赛博启动器'
icon: 'neon.ico'

colors:
  accent: "#00F0FF"
  background: "#0A0E17"
  surface: "#111827"
  surfaceAlt: "#1A2235"
  border: "#1E3A5F"
  text: "#E0F7FA"
  textMuted: "#5A7A9A"

window:
  glass: true
  opacity: 85

cssVariables:
  --font: "'JetBrains Mono', 'Fira Code', 'Microsoft YaHei UI', monospace"
  --card-shadow: "0 0 20px rgba(0, 240, 255, 0.12), 0 4px 32px rgba(0, 0, 0, 0.5)"
  --accent-soft: "rgba(0, 240, 255, 0.10)"
  --accent-line: "rgba(0, 240, 255, 0.40)"
  --accent-glow: "rgba(0, 240, 255, 0.35)"

cssRules: |
  /* 霓虹发光边框 */
  .card {
    border-color: rgba(0, 240, 255, 0.2);
    box-shadow: 0 0 15px rgba(0, 240, 255, 0.08), var(--card-shadow);
  }
  /* 进度条改为青色渐变 */
  .progressbar > span {
    background: linear-gradient(90deg, #00F0FF, #BF00FF) !important;
  }
  /* 导航选中项霓虹光晕 */
  .navbtn.active {
    box-shadow: 0 0 12px rgba(0, 240, 255, 0.25);
  }
  .navbtn.active::before {
    box-shadow: 0 0 10px rgba(0, 240, 255, 0.6);
  }
`
  },
  // -------- v2 猫娘主题：几乎全部自定义项演示 --------
  {
    id: 'neko-catgirl',
    content: `# Allay Launcher 主题 v2：猫娘启动器
#
# 完整演示 v2 所有自定义能力：
#   背景图片（免费图床）、窗口标题/图标、窗口圆角、毛玻璃、叠加遮罩
#   自定义字体、导航样式、卡片形状、按钮/输入框圆角
#   边框发光、动态流光、过渡时长、猫爪光标、滚动条、点击涟漪
#   顶部装饰、角落装饰、启动按钮图标、红绿灯颜色

id: neko-catgirl
name: 猫娘启动器
nameEn: Neko Catgirl
author: AuroraStudio
version: 2

# ── 窗口 ──────────────────────────────────────────────
# 自定义窗口标题
title: 'Neko Launcher'
# 自定义图标（相对 themes 目录，支持 .ico / .png）
icon: 'neko-catgirl.ico'

# ── 配色：柔和粉紫猫娘风 ─────────────────────────────
colors:
  accent: "#FF6B9D"
  background: "#1E1220"
  surface: "#2A1C30"
  surfaceAlt: "#35223A"
  border: "#4A3050"
  text: "#FFF0F6"
  textMuted: "#D4A0C0"

# ── 窗口外观 ─────────────────────────────────────────
window:
  glass: false
  opacity: 92

# ── 媒体背景：免费图床（picsum.photos，无需密钥） ────
# 猫娘相关图片从 picsum 随机选取（seed 固定确保一致性）
backgroundImage: "https://picsum.photos/seed/nekolauncher/1920/1080"
backgroundVideo: ""
backgroundMusic: ""
bgFit: cover
bgPosition: center
bgRepeat: no-repeat

# ── 叠加遮罩：让 UI 在图片上清晰可读 ───────────────
overlayColor: "#1E1220"
overlayOpacity: 0.32

# ── 窗口样式 ─────────────────────────────────────────
# 更大圆角，更柔和的窗口轮廓
windowRadius: 16
glassEffect: true
glassBlur: 24
glassTint: "#2A1C30"
hideTitleBar: false
# 红绿灯按钮粉色
trafficLightColor: "#FF6B9D"

# ── 装饰元素 ─────────────────────────────────────────
# 标题栏左侧装饰文字
titleBarDecor: "🐱"
# 角落爪印装饰（通过 cssRules 实现）
cornerDecoration: "🐾"
# 启动按钮内置 emoji 图标（通过 cssRules 实现）
launchButtonIcon: "🐾"

# ── 按钮全局形态 ─────────────────────────────────────
# 按钮样式：flat | soft | outline | glow | glass | gradient | neumorphic
buttonStyle: "glow"
# 发光强度 0~1（配合 glow 形态）
buttonGlow: 0.7

# ── 按钮图标内容（键 = 按钮位，any = 所有按钮）────────
buttonIcons:
  launch: "🐾"
  refresh: "🌸"
  save: "😺"
  reset: "🐾"
  any: "🌸"

# ── 漂浮装饰：突破窗口扁平限制的动态元素 ──────────────
# 小猫娘从底部游到顶部，花瓣从两侧飘入
floatDecorations:
  - icon: "🐱"
    count: 4
    from: "bottom"
    to: "top"
    size: 34
    animation: "floatSwim"
    duration: 22
    zIndex: 45
    opacity: 0.85
  - icon: "🌸"
    count: 8
    from: "right"
    to: "left"
    size: 20
    animation: "floatDrift"
    duration: 30
    zIndex: 42
    opacity: 0.7

# ── 字体 ─────────────────────────────────────────────
# 圆润可爱的字体，Google Fonts 直接引用
fontFamily: "'Quicksand', 'Nunito', 'Microsoft YaHei UI', sans-serif"
# 从 Google Fonts 加载（免费，无需密钥）
customFontUrl: "https://fonts.googleapis.com/css2?family=Quicksand:wght@400;500;600;700&display=swap"

# ── 控件样式 ─────────────────────────────────────────
# 导航按钮：胶囊形
navButtonStyle: "pill"
# 卡片：完全圆角
cardShape: "rounded"
# 按钮：大圆角（接近药丸）
buttonRadius: 24
# 输入框：中等圆角
inputRadius: 12
# 边框发光效果
borderGlow: true
# 强调色发光
accentGlow: true
# 流光动画延迟（2秒一周期）
accentAnimDelay: "2s"
# 过渡时长（稍慢更优雅）
transitionDuration: "0.25s"

# ── 光标 / 滚动条 / 动效 ────────────────────────────
# 猫爪光标
pawCursor: true
# 细滚动条
scrollbarStyle: "thin"
# 动画速度（1 = 正常，越高越快）
animSpeed: 0.8
# 点击涟漪效果
rippleEffect: true

# ── CSS 变量覆盖 ─────────────────────────────────────
cssVariables:
  --glass-blur: "24px"
  --transition-duration: "0.25s"
  --button-radius: "24px"
  --input-radius: "12px"
  --accent-glow: "rgba(255, 107, 157, 0.45)"
  --accent-soft: "rgba(255, 107, 157, 0.14)"
  --accent-line: "rgba(255, 107, 157, 0.40)"
  --card-shadow: "0 4px 32px rgba(255, 107, 157, 0.12), 0 2px 8px rgba(0,0,0,0.3)"

# ── 追加 CSS 规则 ────────────────────────────────────
cssRules: |
  /* 强调色按钮脉冲光晕 */
  .launch-btn.btn.accent {
    animation: catPulse 2s ease-in-out infinite;
  }
  @keyframes catPulse {
    0%, 100% { box-shadow: 0 0 10px rgba(255,107,157,0.3), 0 2px 10px rgba(255,107,157,0.2); }
    50% { box-shadow: 0 0 24px rgba(255,107,157,0.5), 0 2px 18px rgba(255,107,157,0.35); }
  }
  /* 阶段完成用猫爪代替对号 */
  .stage-item.done .stage-dot::after {
    content: '🐾';
    font-size: 10px;
  }
  /* 导航激活项底部指示器改为粉色圆点 */
  .navbtn.active::before {
    width: 6px;
    height: 18px;
    border-radius: 3px;
    background: #FF6B9D;
    box-shadow: 0 0 8px rgba(255,107,157,0.6);
  }
`
  }
]

export default BUILTIN_THEMES
