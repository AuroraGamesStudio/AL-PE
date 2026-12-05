<template>
  <div class="window">
    <!-- 背景层：图片 / 视频（个性化手动选择优先，否则用主题自带媒体） -->
    <img v-if="store.media.image" class="bg-layer" :src="toFileUrl(store.media.image)" alt="" />
    <video
      v-if="store.media.video"
      class="bg-layer"
      :src="toFileUrl(store.media.video)"
      autoplay
      loop
      muted
    ></video>
    <!-- 背景音乐：跟随主题 / 个性化设置自动循环播放 -->
    <audio v-if="store.media.music" :src="toFileUrl(store.media.music)" loop autoplay></audio>
    <!-- 背景遮罩：保证文字可读，且不遮挡任何控件 -->
    <div v-if="hasMedia && store.settings.useOverlay" class="bg-scrim"
      :style="overlayStyle"></div>

    <!-- WinUI 标题栏（整条可拖拽窗口） -->
    <TitleBar class="app-titlebar" :Title="store.windowTitle" :IsPaneToggleButtonVisible="false">
      <TitleBar.LeftHeader>
        <img class="titlebar-logo" :src="IMG.logo" :alt="store.windowTitle" />
        <span v-if="titleDeco" class="titlebar-decor">{{ titleDeco }}</span>
      </TitleBar.LeftHeader>
    </TitleBar>

    <!-- 窗口控制按钮：覆盖在标题栏右上角，阻断双击最大化 -->
    <div class="win-controls" @dblclick.stop>
      <button class="win-btn" :title="t('common.minimize')" @click="minimize">
        <svg width="12" height="12" viewBox="0 0 12 12"><rect x="1" y="5.4" width="10" height="1.2" rx="0.6" fill="currentColor" /></svg>
      </button>
      <button class="win-btn" :title="maximized ? t('common.restore') : t('common.maximize')" @click="toggleMaximize">
        <svg v-if="!maximized" width="12" height="12" viewBox="0 0 12 12">
          <rect x="1.4" y="1.4" width="9.2" height="9.2" rx="1" fill="none" stroke="currentColor" stroke-width="1.1" />
        </svg>
        <svg v-else width="12" height="12" viewBox="0 0 12 12">
          <rect x="1.2" y="3.2" width="7.4" height="7.4" rx="1" fill="none" stroke="currentColor" stroke-width="1.1" />
          <path d="M3.6 3.2 L3.6 2.4 A1 1 0 0 1 4.6 1.4 L9.8 1.4 L10.8 2.4 L10.8 7.6 A1 1 0 0 1 9.8 8.6 L9 8.6" fill="none" stroke="currentColor" stroke-width="1.1" />
        </svg>
      </button>
      <button class="win-btn close" :title="t('common.close')" @click="close">
        <svg width="12" height="12" viewBox="0 0 12 12">
          <path d="M1.6 1.6 L10.4 10.4 M10.4 1.6 L1.6 10.4" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" />
        </svg>
      </button>
    </div>

    <!-- 主体：WinUI NavigationView（左侧导航 + 内容区） -->
    <div class="app-body">
      <NavigationView
        class="app-nav"
        :PaneTitle="store.windowTitle"
        PaneDisplayMode="Left"
        :MenuItemsSource="navMenuItems"
        :SelectedItem="selectedNavItem"
        IsBackButtonVisible="Collapsed"
        :IsPaneOpen="true"
        @update:SelectedItem="onNavSelect"
        @ItemInvoked="onNavInvoked"
      >
        <div class="app-content">
          <transition name="panel" mode="out-in">
            <keep-alive>
              <component :is="currentPanel" :key="activePanel" />
            </keep-alive>
          </transition>
        </div>
      </NavigationView>
    </div>

    <!-- 右下角下载任务 -->
    <div class="download-dock">
      <transition name="fade">
        <div v-if="dockOpen" class="dock-panel">
          <div class="dock-head">
            <span>{{ t('dock.title') }}</span>
            <div class="dock-head-right">
              <ComboBox
                class="dock-rate"
                :ItemsSource="rateOptions"
                DisplayMemberPath="label"
                SelectedValuePath="value"
                :SelectedValue="globalRateLimit"
                :title="t('dock.rateLimit')"
                @SelectionChanged="onRateSel"
              />
              <Button Style="SubtleButtonStyle" Padding="8,3" FontSize="11" :Content="t('dock.clearFinished')" @Click="clearFinished" />
            </div>
          </div>
          <div class="dock-list">
            <div v-if="!store.downloadTasks.length" class="dock-empty muted">{{ t('dock.empty') }}</div>
            <div v-for="task in store.downloadTasks" :key="task.id" class="dock-item">
              <div class="dock-item-top">
                <div class="dock-item-title ellipsis">{{ task.title }}</div>
                <div class="dock-item-actions">
                  <Button
                    v-if="task.status === 'downloading' && task.controllable"
                    Style="SubtleButtonStyle"
                    FontSize="11"
                    Padding="6,2"
                    :title="t('dock.pause')"
                    :Content="t('dock.pause')"
                    @Click="pauseTask(task)"
                  />
                  <Button
                    v-if="task.status === 'paused'"
                    Style="SubtleButtonStyle"
                    FontSize="11"
                    Padding="6,2"
                    :title="t('dock.resume')"
                    :Content="t('dock.resume')"
                    @Click="resumeTask(task)"
                  />
                  <Button
                    v-if="(task.status === 'downloading' || task.status === 'paused') && task.controllable"
                    Style="SubtleButtonStyle"
                    FontSize="11"
                    Padding="6,2"
                    :title="t('dock.cancel')"
                    :Content="t('dock.cancel')"
                    @Click="cancelTask(task)"
                  />
                  <Button
                    v-if="task.status === 'failed' || task.status === 'cancelled'"
                    Style="SubtleButtonStyle"
                    FontSize="11"
                    Padding="6,2"
                    :title="t('dock.retry')"
                    :Content="t('dock.retry')"
                    @Click="retryTask(task)"
                  />
                </div>
              </div>
              <div class="muted" style="font-size:11px;margin:2px 0 4px">{{ dockStatus(task) }}</div>
              <div class="progressbar"><span :style="{ width: (task.progress || 0) + '%' }"></span></div>
            </div>
          </div>
        </div>
      </transition>

      <div class="dock-actions">
        <!-- 游戏运行中：返回游戏画面（游戏进程仍在时可用） -->
        <transition name="fade">
          <button
            v-if="gameRunning && isAndroid"
            class="resume-fab"
            :title="t('dock.resumeGame')"
            @click="resumeGame"
          >
            <svg width="20" height="20" viewBox="0 0 24 24">
              <path d="M8 5 L19 12 L8 19 Z" fill="currentColor" />
            </svg>
          </button>
        </transition>

        <!-- 游戏运行中：强制结束 Minecraft 进程 -->
        <transition name="fade">
          <button
            v-if="gameRunning"
            class="stop-fab"
            :disabled="stopping"
            :title="stopping ? t('dock.stopGame.stopping') : t('dock.stopGame')"
            @click="stopGame"
          >
            <svg width="20" height="20" viewBox="0 0 24 24">
              <rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" />
            </svg>
          </button>
        </transition>

        <!-- 下载按钮：无下载任务 10 秒后自动隐藏 -->
        <transition name="fade">
          <button
            v-if="dockVisible"
            class="dock-fab"
            :class="{ active: dockOpen }"
            @click="toggleDock"
          >
            <svg width="22" height="22" viewBox="0 0 24 24">
              <path
                d="M11 3 L13 3 L13 11 L16.5 11 L12 16 L7.5 11 L11 11 Z M4 18 L20 18 L20 20 L4 20 Z"
                fill="currentColor"
              />
            </svg>
          </button>
        </transition>
      </div>
    </div>

    <!-- 用户协议遮罩 -->
    <EulaOverlay v-if="showEula" @accept="onAcceptEula" @reject="onRejectEula" />

    <!-- 首次启动准备：解压 / 下载 Java 运行时与支撑组件 -->
    <SetupOverlay
      v-if="showSetup"
      :java-version="setupJavaVersion"
      allow-skip
      @done="showSetup = false"
    />

    <!-- 主题角落装饰（v2 主题的 cornerDecoration，如猫爪印记） -->
    <div v-if="cornerDeco" class="corner-decor">{{ cornerDeco }}</div>

    <!-- 漂浮装饰（v2 主题 floatDecorations：动态小猫娘、花瓣等，可跨层漂浮突破扁平限制） -->
    <template v-if="floatDecorItems.length">
      <span
        v-for="d in floatDecorItems"
        :key="d.key"
        class="float-decor"
        :style="d.style"
        aria-hidden="true"
      >{{ d.icon }}</span>
    </template>
  </div>
</template>

<script setup>
import { ref, computed, onMounted, onBeforeUnmount, watch } from 'vue'
import LaunchPanel from './panels/LaunchPanel.vue'
import DownloadPanel from './panels/DownloadPanel.vue'
import AccountPanel from './panels/AccountPanel.vue'
import PersonalizePanel from './panels/PersonalizePanel.vue'
import SettingsPanel from './panels/SettingsPanel.vue'
import ToolboxPanel from './panels/ToolboxPanel.vue'
import LabPanel from './panels/LabPanel.vue'
import EulaOverlay from './panels/EulaOverlay.vue'
import SetupOverlay from './panels/SetupOverlay.vue'
import { store, loadSettings, persistSettings, applyTheme, applyWindowChrome, loadThemes, applyOledMode, applyAccentOverride } from './store/index.js'
import { IMG } from './assets.js'
import { t, locale } from './i18n.js'

// 导航项：图标使用 Segoe Fluent Icons 字形（WinUI 原生符号字体），此处存十六进制码点
// 设置不在此列表：NavigationView 自带底部设置项，重复会出现两个设置入口
const navDefs = [
  { id: 'launch', key: 'nav.launch', code: 'E768' }, // Play
  { id: 'download', key: 'nav.download', code: 'E896' }, // Download
  { id: 'account', key: 'nav.account', code: 'E77B' }, // Contact
  { id: 'toolbox', key: 'nav.toolbox', code: 'E90F' }, // Repair
  { id: 'lab', key: 'nav.lab', code: 'E8EF' }, // Calculator
  { id: 'personalize', key: 'nav.personalize', code: 'E7E6' } // Highlight
]

// 语言切换时自动重算导航文案
const navMenuItems = computed(() => {
  locale.value
  return navDefs.map((n) => ({ Tag: n.id, Icon: String.fromCharCode(parseInt(n.code, 16)), Content: t(n.key) }))
})

// NavigationView 内置设置项对象：点击底部设置时由库回传，必须原样回传才能保持高亮
const settingsNavItem = ref(null)

const selectedNavItem = computed(() => {
  if (activePanel.value === 'settings') return settingsNavItem.value
  return navMenuItems.value.find((i) => i.Tag === activePanel.value) || null
})

function onNavSelect(item) {
  if (!item) return
  if (item.IsSettingsItem) {
    settingsNavItem.value = item
    activePanel.value = 'settings'
    return
  }
  if (panelMap[item.Tag]) activePanel.value = item.Tag
}

function onNavInvoked(payload) {
  if (payload && payload.IsSettingsInvoked) {
    activePanel.value = 'settings'
    return
  }
  const item = payload && payload.InvokedItem
  if (item && typeof item === 'object' && item.Tag) {
    activePanel.value = item.Tag
    return
  }
  if (typeof item === 'string') {
    const found = navMenuItems.value.find((i) => i.Content === item)
    if (found) activePanel.value = found.Tag
  }
}

const panelMap = {
  launch: LaunchPanel,
  download: DownloadPanel,
  account: AccountPanel,
  toolbox: ToolboxPanel,
  lab: LabPanel,
  personalize: PersonalizePanel,
  settings: SettingsPanel
}

const activePanel = ref('launch')
const currentPanel = computed(() => panelMap[activePanel.value])
const dockOpen = ref(false)
// 下载按钮是否可见（无下载任务 10 秒后自动隐藏）
const dockVisible = ref(true)
// 游戏进程是否正在运行（控制“结束运行”按钮显隐）
const gameRunning = ref(false)
// Android 才有独立的游戏 Activity，支持“返回游戏”
const isAndroid = typeof window !== 'undefined' && window.__PLATFORM === 'android'
// 正在结束运行中（按钮禁用，防止重复点击）
const stopping = ref(false)
const showEula = ref(false)
// 首次启动准备界面：默认 Java 17（MuMu 上 1.20.1 等版本使用）
const showSetup = ref(false)
const setupJavaVersion = ref(17)
const maximized = ref(false)
const hasMedia = computed(() => !!(store.media.image || store.media.video))
/* 主题装饰：标题栏 emoji 与角落印记（v2 主题字段） */
const titleDeco = computed(() => store.activeTheme?.titleBarDecor || '')
const cornerDeco = computed(() => store.activeTheme?.cornerDecoration || '')

/* ---------------- 漂浮装饰 ---------------- */
/** 端点方向 → 起点/终点定位与位移向量 */
const DECOR_ANCHORS = {
  bottom: { top: '106%', left: () => rnd(2, 96), dx: (i) => (i % 2 ? 40 : -40), dy: '-120vh' },
  top: { top: '-6%', left: () => rnd(2, 96), dx: (i) => (i % 2 ? 40 : -40), dy: '120vh' },
  left: { left: '-6%', top: () => rnd(2, 92), dx: '120vw', dy: () => rnd(-40, 40) },
  right: { right: '-6%', top: () => rnd(2, 92), dx: '-120vw', dy: () => rnd(-40, 40) }
}

function rnd(min, max) {
  return Math.round(min + Math.random() * (max - min))
}

/**
 * 把主题的 floatDecorations 展开成可渲染元素列表。
 * 起点/终点随机错位 + 随机延迟，避免多个同款元素同步移动。
 * from=random 表示随机挑一个锚点起步，to=random 终点与起点相反向。
 */
const floatDecorItems = computed(() => {
  const list = store.floatDecorations || []
  const items = []
  list.forEach((rule, ri) => {
    const count = Math.min(20, Math.max(1, Number(rule.count) || 1))
    for (let i = 0; i < count; i++) {
      const from = rule.from === 'random'
        ? ['bottom', 'top', 'left', 'right'][Math.floor(Math.random() * 4)]
        : (rule.from || 'bottom')
      const to = rule.to === 'random'
        ? ({ bottom: 'top', top: 'bottom', left: 'right', right: 'left' }[from])
        : (rule.to || (from === 'bottom' ? 'top' : 'bottom'))
      const start = DECOR_ANCHORS[from] || DECOR_ANCHORS.bottom
      const end = DECOR_ANCHORS[to]
      // 起点：锚定轴写固定值（如 bottom 起点 top:106%），另一轴随机铺开
      const axis = from === 'left' || from === 'right' ? 'top' : 'left'
      const anchorAxis = from === 'left' || from === 'right' ? 'left' : 'top'
      // 同组元素的延迟错开，避免整齐划一
      const jitter = (Number(rule.delay) || 0) + (i * (Number(rule.duration) || 18)) / count
      const style = {
        fontSize: `${Number(rule.size) || 26}px`,
        zIndex: Number(rule.zIndex) || 40,
        opacity: 0,
        [anchorAxis]: start[anchorAxis],
        [axis]: `${typeof start[axis] === 'function' ? start[axis]() : start[axis]}%`,
        animation: `${rule.animation || 'floatSwim'} ${Number(rule.duration) || 18}s linear ${jitter.toFixed(2)}s infinite`,
        '--dx': typeof end.dx === 'function' ? end.dx(i) : end.dx,
        '--dy': typeof end.dy === 'function' ? end.dy(i) : end.dy,
        '--op': String(Number(rule.opacity) || 0.9)
      }
      items.push({ key: `fd-${ri}-${i}`, icon: rule.icon, style })
    }
  })
  return items
})

const overlayStyle = computed(() => {
  const color = store.settings.overlayColor || '#000000'
  const opacity = store.settings.overlayOpacity != null ? Number(store.settings.overlayOpacity) : 0.35
  return { background: `linear-gradient(180deg, ${color}${Math.round(opacity * 99).toString(16).padStart(2,'0')}80, ${color}${Math.round(opacity * 130).toString(16).padStart(2,'0')}A0)` }
})

let unsubscribe = null
let unsubscribeMax = null
let unsubscribeGame = null
let unsubscribePanel = null
// 下载按钮自动隐藏定时器
let dockHideTimer = null

/* ---------------- 下载按钮自动隐藏（无任务 10 秒后） ---------------- */
const DOCK_HIDE_DELAY = 10000

function clearDockHideTimer() {
  if (dockHideTimer) {
    clearTimeout(dockHideTimer)
    dockHideTimer = null
  }
}

/** 根据当前任务数量/面板状态，决定下载按钮的显隐 */
function syncDockVisibility() {
  const hasTasks = (store.downloadTasks || []).length > 0
  if (hasTasks || dockOpen.value) {
    // 有任务或面板展开时始终显示，并取消隐藏计时
    clearDockHideTimer()
    dockVisible.value = true
  } else {
    // 无任务：10 秒后隐藏
    clearDockHideTimer()
    dockHideTimer = setTimeout(() => {
      dockHideTimer = null
      // 计时结束时若仍无任务且面板未展开，则隐藏
      if (!dockOpen.value && !(store.downloadTasks || []).length) {
        dockVisible.value = false
      }
    }, DOCK_HIDE_DELAY)
  }
}

function toggleDock() {
  dockOpen.value = !dockOpen.value
  syncDockVisibility()
}

onMounted(async () => {
  await loadSettings()
  // 先加载主题列表（yml），再按持久化的主题 id 应用
  await loadThemes()
  applyTheme(store.settings.themeId)
  applyWindowChrome()
  showEula.value = !store.settings.eulaAccepted

  // 首次启动：组件（Java 运行时）未就绪时先走准备流程
  try {
    const st = await window.electronAPI?.getComponentsStatus?.(setupJavaVersion.value)
    if (st && st.ready === false) showSetup.value = true
  } catch { /* 非 Android 环境忽略 */ }

  if (window.electronAPI?.onDownloadProgress) {
    unsubscribe = window.electronAPI.onDownloadProgress((tasks) => {
      store.downloadTasks = tasks || []
      // 有新任务时自动展开下载坞
      if ((tasks || []).some((x) => x.status === 'downloading')) dockOpen.value = true
    })
    // 拉取一次当前任务（避免订阅前已有任务丢失）
    try {
      const existing = await window.electronAPI?.getDownloadTasks?.()
      if (Array.isArray(existing)) store.downloadTasks = existing
    } catch { /* 忽略 */ }

    // 全局限速
    try {
      const limit = await window.electronAPI?.getGlobalRateLimit?.()
      if (typeof limit === 'number') globalRateLimit.value = limit
    } catch { /* 忽略 */ }

    // 下载并发数（Android）
    try {
      const conc = await window.electronAPI?.getDownloadConcurrency?.()
      if (typeof conc === 'number') window.electronAPI?.setDownloadConcurrency?.(conc)
    } catch { /* 忽略 */ }
  }

  // 初始化下载按钮显隐（无任务则开始 10 秒倒计时）
  syncDockVisibility()

  // 订阅游戏运行状态（“结束运行”按钮显隐）
  if (window.electronAPI?.onGameState) {
    unsubscribeGame = window.electronAPI.onGameState((state) => {
      gameRunning.value = !!state?.running
    })
  }
  // 游戏内悬浮菜单跳转（如陶瓦联机）
  if (window.electronAPI?.onOpenPanel) {
    unsubscribePanel = window.electronAPI.onOpenPanel((data) => {
      if (!data?.panel) return
      const [panel, tab] = String(data.panel).split(':')
      if (!panelMap[panel]) return
      if (tab) store.labTab = tab
      activePanel.value = panel
    })
  }
  try {
    const res = await window.electronAPI?.isGameRunning?.()
    const flag = typeof res === 'boolean' ? res : res?.running
    if (typeof flag === 'boolean') gameRunning.value = flag
  } catch { /* 忽略 */ }

  // 检测上次未正常关闭的残留游戏进程（detached 模式下 launcher 重启后游戏仍在运行）
  try {
    const orphanRes = await window.electronAPI?.findOrphanGames?.()
    const orphans = orphanRes?.orphans || []
    if (orphans.length > 0) {
      console.warn(
        `[Allay Launcher] 检测到 ${orphans.length} 个残留游戏进程（launcher 曾意外关闭），PID: ${orphans.map((o) => o.pid).join(', ')}`
      )
      // 补上 UI 状态：让"结束运行"按钮可见
      gameRunning.value = true
    }
  } catch { /* 忽略 */ }

  // 同步最大化状态（标题栏按钮图标）
  try {
    maximized.value = !!(await window.electronAPI?.isMaximized?.())
  } catch { /* 忽略 */ }
  if (window.electronAPI?.onWindowMaximized) {
    unsubscribeMax = window.electronAPI.onWindowMaximized((flag) => {
      maximized.value = !!flag
    })
  }
})

// 背景图片/视频切换时实时重算控件透明度
watch(
  () => [store.settings.backgroundImage, store.settings.backgroundVideo, store.settings.glassEffect, store.settings.glassOpacity],
  () => applyWindowChrome()
)

// OLED 纯黑模式 / 自定义强调色 实时生效
watch(
  () => [store.settings.oledMode, store.settings.accentOverride, store.settings.themeId],
  () => {
    applyOledMode()
    applyAccentOverride()
  }
)

// 任务数量变化时重算下载按钮显隐（有任务即显示，清空后 10 秒隐藏）
watch(
  () => (store.downloadTasks || []).length,
  () => syncDockVisibility()
)
// 面板展开/收起时重算（展开中不隐藏）
watch(dockOpen, () => syncDockVisibility())

onBeforeUnmount(() => {
  if (gamePollTimer) clearInterval(gamePollTimer)
  if (typeof unsubscribe === 'function') unsubscribe()
  if (typeof unsubscribeMax === 'function') unsubscribeMax()
  if (typeof unsubscribeGame === 'function') unsubscribeGame()
  if (typeof unsubscribePanel === 'function') unsubscribePanel()
  clearDockHideTimer()
})

function minimize() {
  window.electronAPI?.minimizeWindow()
}
function close() {
  window.electronAPI?.closeWindow()
}
async function toggleMaximize() {
  try {
    const flag = await window.electronAPI?.toggleMaximize?.()
    if (typeof flag === 'boolean') maximized.value = flag
    else maximized.value = !maximized.value
  } catch {
    maximized.value = !maximized.value
  }
}

async function onAcceptEula() {
  showEula.value = false
  await persistSettings({ eulaAccepted: true })
}
function onRejectEula() {
  window.electronAPI?.closeWindow()
}

async function clearFinished() {
  try {
    const tasks = await window.electronAPI?.clearFinishedTasks?.()
    store.downloadTasks = Array.isArray(tasks)
      ? tasks
      : store.downloadTasks.filter((t) => t.status === 'downloading')
  } catch {
    store.downloadTasks = store.downloadTasks.filter((t) => t.status === 'downloading')
  }
}

function formatSpeed(bytesPerSec) {
  const n = Number(bytesPerSec) || 0
  if (n <= 0) return ''
  if (n < 1024) return `${Math.round(n)} B/s`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB/s`
  return `${(n / 1024 / 1024).toFixed(2)} MB/s`
}

function dockStatus(task) {
  if (!task) return ''
  if (task.status === 'completed') return t('dock.status.done')
  if (task.status === 'cancelled') return t('dock.status.cancelled')
  if (task.status === 'paused') {
    const pct = task.progress || 0
    return t('dock.status.paused', { pct })
  }
  if (task.status === 'failed') {
    return task.error ? `${t('dock.status.failed')} · ${task.error}` : t('dock.status.failed')
  }
  const pct = task.progress || 0
  const spd = formatSpeed(task.speed)
  const base = t('dock.status.downloading', { pct })
  return spd ? `${base} · ${spd}` : base
}

/* ---------------- 下载任务控制（暂停/继续/取消/重试/限速） ---------------- */
const globalRateLimit = ref(0)

const rateOptions = computed(() => [
  { label: t('dock.rate.unlimited'), value: 0 },
  { label: '1 MB/s', value: 1048576 },
  { label: '5 MB/s', value: 5242880 },
  { label: '10 MB/s', value: 10485760 }
])

async function pauseTask(task) {
  try {
    await window.electronAPI?.pauseDownload?.(task.id)
  } catch { /* 忽略 */ }
}
async function resumeTask(task) {
  try {
    await window.electronAPI?.resumeDownload?.(task.id)
  } catch { /* 忽略 */ }
}
async function cancelTask(task) {
  try {
    await window.electronAPI?.cancelDownload?.(task.id)
  } catch { /* 忽略 */ }
}
async function retryTask(task) {
  try {
    await window.electronAPI?.retryDownload?.(task.id)
  } catch { /* 忽略 */ }
}
function onRateSel(e) {
  const item = e && Array.isArray(e.AddedItems) ? e.AddedItems[0] : null
  globalRateLimit.value = item && typeof item === 'object' && 'value' in item ? item.value : Number(item)
  onRateChange(globalRateLimit.value)
}
async function onRateChange(value) {
  const v = Number(value) || 0
  globalRateLimit.value = v
  try {
    await window.electronAPI?.setGlobalRateLimit?.(v)
  } catch { /* 忽略 */ }
}

/* ---------------- 返回游戏（不重启游戏，把后台画面带回前台） ---------------- */
async function resumeGame() {
  try {
    const res = await window.electronAPI?.resumeGame?.()
    if (res && res.success === false) {
      // 游戏画面/进程已不在，隐藏悬浮按钮
      gameRunning.value = false
    }
  } catch { /* 忽略 */ }
}

/* 游戏进程轮询：进程自行结束时收不到事件，5 秒内自动收起运行按钮 */
let gamePollTimer = null
watch(gameRunning, (running) => {
  if (running && isAndroid) {
    if (!gamePollTimer) gamePollTimer = setInterval(refreshGameRunning, 5000)
  } else if (gamePollTimer) {
    clearInterval(gamePollTimer)
    gamePollTimer = null
  }
})
async function refreshGameRunning() {
  try {
    const flag = await window.electronAPI?.isGameRunning?.()
    const running = typeof flag === 'boolean' ? flag : !!flag?.running
    if (running !== gameRunning.value) gameRunning.value = running
  } catch { /* 忽略 */ }
}

/* ---------------- 结束运行（强制结束 Minecraft 进程） ---------------- */
async function stopGame() {
  if (stopping.value) return
  stopping.value = true
  try {
    await window.electronAPI?.stopGame?.()
  } catch { /* 忽略 */ } finally {
    stopping.value = false
  }
}

function toFileUrl(p) {
  if (!p) return ''
  let s = String(p)
  if (/^(https?|data|blob|alpe):/i.test(s)) return s
  // 安卓 WebView 仍是 file:// 页面，本地媒体直接用 file://
  if (window.__PLATFORM === 'android') {
    return /^file:/i.test(s) ? s : 'file:///' + s.replace(/\\/g, '/')
  }
  // 桌面端经 alpe:// 自定义协议读取（该协议响应带 COOP/COEP，
  // 让内嵌的世界探索 3D 能拿到 SharedArrayBuffer）
  s = s.replace(/^file:\/{2,3}/i, '')
  const encoded = s.replace(/\\/g, '/').split('/').map(encodeURIComponent).join('/')
  return 'alpe://file/' + encoded
}
</script>

<style scoped>
.window {
  position: relative;
  width: 100%;
  height: 100%;
  background: var(--bg);
  border-radius: 10px;
  border: 1px solid var(--border);
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.bg-layer {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  z-index: 0;
  pointer-events: none;
}

/* 背景遮罩：位于背景媒体之上、所有控件之下 */
.bg-scrim {
  position: absolute;
  inset: 0;
  z-index: 1;
  pointer-events: none;
  background: linear-gradient(180deg, rgba(10, 11, 15, .42), rgba(10, 11, 15, .58));
}

/* ---------- WinUI 标题栏 ---------- */
.app-titlebar {
  position: relative;
  z-index: 30;
  width: 100%;
  height: 48px;
  flex: 0 0 48px;
  -webkit-app-region: drag;
}
.titlebar-logo {
  width: 22px;
  height: 22px;
  object-fit: contain;
  margin-left: 14px;
}

/* 窗口控制按钮：覆盖在标题栏最右侧 */
.win-controls {
  position: absolute;
  top: 0;
  right: 0;
  z-index: 60;
  display: flex;
  -webkit-app-region: no-drag;
}
.win-btn {
  width: 46px;
  height: 48px;
  border: none;
  background: transparent;
  color: var(--text);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: background .12s ease;
}
.win-btn:hover { background: var(--hover); }
.win-btn.close:hover { background: #E81123; color: #fff; }

/* ---------- 主体：NavigationView ---------- */
.app-body {
  position: relative;
  z-index: 5;
  flex: 1;
  display: flex;
  min-height: 0;
}
.app-nav {
  flex: 1 1 auto;
  min-width: 0;
  height: 100%;
}
.app-content {
  position: relative;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  padding: 20px;
  overflow: auto;
}

/* ---------- 下载浮层 ---------- */
.download-dock {
  position: absolute;
  right: 24px;
  bottom: 24px;
  z-index: 50;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
}
.dock-panel {
  width: 360px;
  max-height: 380px;
  margin-bottom: 10px;
  background: var(--surface-alt);
  border: 1px solid var(--border);
  border-radius: 10px;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.dock-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 14px 8px;
  font-size: 14px;
  font-weight: 600;
}
.dock-head-right { display: flex; align-items: center; gap: 6px; }
.dock-rate {
  width: 110px;
  font-size: 11px;
}
.dock-list { padding: 0 12px 12px; overflow-y: auto; }
.dock-empty { padding: 12px 4px; font-size: 12px; }
.dock-item { padding: 8px 4px; }
.dock-item-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.dock-item-title { font-size: 13px; flex: 1; min-width: 0; }
.dock-item-actions { display: flex; gap: 4px; flex: 0 0 auto; }
.dock-fab {
  width: 52px;
  height: 52px;
  border-radius: 50%;
  border: none;
  background: var(--accent-fill);
  color: #fff;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 4px 16px rgba(0, 0, 0, .35);
  transition: background .12s ease, transform .12s ease;
}
.dock-fab:hover { background: var(--accent-hover); transform: translateY(-1px); }
.dock-fab.active { background: var(--accent-hover); }

/* 按钮行：下载按钮在右，“结束运行”按钮自动排在其左侧；
   下载按钮隐藏时“结束运行”按钮自动占据其位置（同一锚点，随窗口变化） */
.dock-actions {
  display: flex;
  flex-direction: row;
  align-items: flex-end;
  gap: 10px;
}
.stop-fab {
  width: 52px;
  height: 52px;
  border-radius: 50%;
  border: none;
  background: #d9534f;
  color: #fff;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 4px 16px rgba(0, 0, 0, .35);
  transition: background .12s ease, transform .12s ease, opacity .12s ease;
}
.stop-fab:hover { background: #c9302c; transform: translateY(-1px); }
.stop-fab:disabled { opacity: .6; cursor: default; transform: none; }
.resume-fab {
  width: 52px;
  height: 52px;
  border-radius: 50%;
  border: none;
  background: var(--accent-fill);
  color: #fff;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 4px 16px rgba(0, 0, 0, .35);
  transition: background .12s ease, transform .12s ease;
}
.resume-fab:hover { background: var(--accent-hover); transform: translateY(-1px); }
</style>
