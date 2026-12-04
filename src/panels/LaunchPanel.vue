<template>
  <div class="panel-launch">
    <!-- 左：已安装版本列表 -->
    <div class="col-versions">
      <Button class="refresh-btn" :Content="t('launch.refreshInstalled')" @Click="refresh" />
      <div class="version-list">
        <div
          v-for="v in store.versions"
          :key="v.id"
          class="version-item"
          :class="{ selected: v.id === store.selectedVersionId }"
          @click="selectVersion(v)"
        >
          <img class="version-icon" :src="IMG.grass" alt="" />
          <div class="version-meta">
            <div class="version-name ellipsis">{{ v.id }}</div>
            <div class="version-tags">
              <span class="badge">{{ editionLabel(v.type) }}</span>
              <span v-if="loaderOf(v.id)" class="badge accent">{{ loaderOf(v.id) }}</span>
            </div>
          </div>
        </div>
        <div v-if="!store.versions.length" class="empty-state">
          <img class="empty-allay" :src="ALLAY.anim" alt="悦灵" />
          <div class="empty-hint">{{ t('launch.noVersions') }}</div>
        </div>
      </div>
    </div>

    <!-- 右：启动卡片 -->
    <div class="card col-main">
      <div class="launch-head">
        <img class="allay-mascot" :src="ALLAY.anim" alt="悦灵" />
        <div class="launch-head-text">
          <div class="title-xl">{{ t('launch.title') }}</div>
          <div class="launch-brand">{{ brandName }}</div>
        </div>
      </div>

      <!-- 玩家卡片 -->
      <div class="player-card">
        <SkinHead :skin="currentSkin" :size="64" :model="skinModel" />
        <div class="player-info">
          <div class="player-name ellipsis">{{ store.account.playerName || 'Player' }}</div>
          <div class="player-label">{{ accountLabel(store.account.source) }}</div>
        </div>
      </div>

      <!-- 游戏运行中：版本 / 运行时长 / 返回 / 结束 -->
      <div v-if="gameRunning" class="game-live-card">
        <span class="live-dot"></span>
        <div class="live-info">
          <div class="live-title">{{ t('launch.runningTitle') }}</div>
          <div class="muted live-sub">
            {{ gameInfo.versionId || t('launch.runningUnknown') }} · {{ t('launch.runningFor', { time: elapsedText }) }}
          </div>
        </div>
        <div class="live-actions">
          <Button Padding="10,4" FontSize="12" Style="AccentButtonStyle" :Content="t('launch.resume')" @Click="resumeGame" />
          <Button
            Padding="10,4"
            FontSize="12"
            :IsEnabled="!stopping"
            :Content="stopping ? t('dock.stopGame.stopping') : t('dock.stopGame')"
            @Click="stopGame"
          />
        </div>
      </div>

      <!-- 上次游戏异常退出：一键重启 / 忽略 -->
      <div v-if="lastExit" class="game-crash-card">
        <div class="live-info">
          <div class="crash-title">{{ t('launch.crashTitle') }}</div>
          <div class="muted live-sub">
            {{ t('launch.crashDesc', { version: lastExit.versionId || selected?.id || '-', code: lastExit.exitCode }) }}
          </div>
        </div>
        <div class="live-actions">
          <Button Padding="10,4" FontSize="12" Style="AccentButtonStyle" :Content="t('launch.crashRestart')" @Click="restartAfterCrash" />
          <Button Padding="10,4" FontSize="12" :Content="t('launch.crashDismiss')" @Click="dismissCrash" />
        </div>
      </div>

      <Button
        class="launch-btn"
        Style="AccentButtonStyle"
        FontSize="16"
        HorizontalAlignment="Stretch"
        :Content="launchButtonLabel"
        :IsEnabled="(!!selected || gameRunning) && !launching"
        @Click="launch"
      />

      <!-- 取消按钮（启动过程中显示） -->
      <Button
        v-if="launching"
        class="cancel-btn"
        :Content="cancelled ? t('launch.cancelling') : t('launch.cancel')"
        :IsEnabled="!cancelled"
        @Click="doCancel"
      />

      <!-- 进度 + 阶段 -->
      <div class="progress-wrap">
        <ProgressBar class="progress-bar" :Value="progress" Height="6" />
        <div class="progress-meta">
          <span class="ellipsis">{{ statusText }}</span>
          <span>{{ progress }}%</span>
        </div>
        <div class="stage-list">
          <div
            v-for="(st, i) in stages"
            :key="st.id"
            class="stage-item"
            :class="stageClass(i)"
          >
            <span class="stage-dot">
              <template v-if="stageClass(i) === 'done'">{{ DONE_GLYPH }}</template>
              <template v-else-if="stageClass(i) === 'failed'">!</template>
              <template v-else>{{ i + 1 }}</template>
            </span>
            <span class="ellipsis">{{ st.label }}</span>
            <ProgressRing v-if="i === activeStage && launching" class="stage-spin" Width="14" Height="14" />
          </div>
        </div>
      </div>

      <div class="section-label">{{ t('launch.versionMgmt') }}</div>

      <div class="actions">
        <Button :Content="t('launch.deleteVersion')" :IsEnabled="!!selected" @Click="openDeleteDialog" />
        <Button :Content="t('launch.openVersionDir')" :IsEnabled="!!selected" @Click="openFolder('version')" />
        <Button :Content="t('launch.openModsDir')" :IsEnabled="!!selected" @Click="openFolder('mods')" />
        <Button :Content="t('launch.openResourcepacksDir')" :IsEnabled="!!selected" @Click="openFolder('resourcepacks')" />
      </div>

      <div class="status">{{ status }}</div>
    </div>

    <!-- 缺少 Java 运行时：准备界面 -->
    <SetupOverlay
      v-if="setupVisible"
      :java-version="needComponentsVersion"
      allow-skip
      @done="onSetupDone"
    />

    <!-- 删除确认弹窗 -->
    <ContentDialog
      ref="deleteDialog"
      :Title="t('launch.deleteVersion')"
      :PrimaryButtonText="t('common.confirm')"
      :CloseButtonText="t('common.cancel')"
      DefaultButton="Close"
      @PrimaryButtonClick="doDelete"
    >
      <div class="dialog-text">{{ t('launch.deleteVersion') }} <b>{{ selected?.id }}</b> ?</div>
    </ContentDialog>

    <!-- 报错弹窗 + AI 解读 -->
    <ContentDialog
      ref="errorDialog"
      :Title="t('error.title')"
      :PrimaryButtonText="t('error.reanalyze')"
      :CloseButtonText="t('common.close')"
      DefaultButton="Close"
      :IsPrimaryButtonEnabled="!analyzing"
      @PrimaryButtonClick="runAnalysis"
      @Closed="errorVisible = false"
    >
      <div class="dialog-body">
        <div v-if="analyzing" class="analyzing">
          <ProgressRing Width="20" Height="20" />
          <span>{{ t('error.analyzing') }}</span>
        </div>
        <template v-else>
          <div class="err-badges">
            <span v-if="analysis" class="badge" :class="analysis.source === 'ai' ? 'accent' : ''">
              {{ analysis.source === 'ai' ? t('error.aiBadge') : t('error.localBadge') }}
            </span>
          </div>
          <div v-if="analysis?.aiError" class="warn-line">{{ t('error.aiFailed') }}</div>
          <div class="md" v-html="rendered"></div>
          <div v-if="errorLogs" class="log-block">
            <Expander :Header="t('error.detail')" :IsExpanded="showLog" @Expanding="showLog = true" @Collapsed="showLog = false">
              <pre class="log-pre">{{ errorLogs }}</pre>
            </Expander>
          </div>
          <div v-else class="no-log">{{ t('error.noLog') }}</div>
        </template>
      </div>
    </ContentDialog>
  </div>
</template>

<script setup>
import { ref, computed, onMounted, onActivated, onBeforeUnmount, nextTick, watch } from 'vue'
import { store, accountLabel, persistSettings } from '../store/index.js'
import { t } from '../i18n.js'
import { IMG, ALLAY } from '../assets.js'
import SkinHead from './SkinHead.vue'
import SetupOverlay from './SetupOverlay.vue'

/** 启动卡片品牌名：主题自定义标题时显示主题名，否则显示默认启动器名 */
const brandName = computed(() => {
  const title = store.activeTheme?.title
  return title ? `${title} · 悦灵启动器` : 'Allay Launcher · 悦灵启动器'
})

/** 启动按钮文案：游戏在后台运行时变为「返回游戏」；v2 主题可配置前置图标（如猫爪 🐾） */
const launchButtonLabel = computed(() => {
  const icon = store.activeTheme?.launchButtonIcon
  const text = gameRunning.value
    ? t('launch.resume')
    : launching.value ? t('launch.launching') : t('launch.start')
  return icon ? `${icon} ${text}` : text
})

// 使用 Unicode 通用勾选符号（与系统字体无关，不会显示为方框）
const DONE_GLYPH = '\u2714' // ✔

const status = ref(t('common.ready'))
const launching = ref(false)
// Android：游戏进程仍在后台运行，点击主按钮可返回游戏画面
const isAndroid = typeof window !== 'undefined' && window.__PLATFORM === 'android'
const gameRunning = ref(false)
// 运行卡片：版本、启动时间、运行时长
const gameInfo = ref({ versionId: '', startedAt: 0 })
const nowTs = ref(Date.now())
const stopping = ref(false)
// 上次游戏异常退出记录（非用户主动结束且退出码非 0）
const lastExit = ref(null)
let clockTimer = null
const cancelled = ref(false)
const progress = ref(0)
const activeStage = ref(-1)
const stageDone = ref(-1)      // 已完成的最高阶段索引
const failed = ref(false)
const deleteDialog = ref(null)
let unsubscribe = null
let unsubscribeGame = null
let resetTimer = null

// 缺少 Java 运行时 → 弹出准备界面
const setupVisible = ref(false)
const needComponentsVersion = ref(17)

/* ---------------- 报错弹窗 ---------------- */
const errorDialog = ref(null)
const errorVisible = ref(false)
const analyzing = ref(false)
const analysis = ref(null)
const errorLogs = ref('')
const errorPayload = ref({ error: '', exitCode: null, versionId: '' })
const showLog = ref(false)

const selected = computed(() => store.versions.find((v) => v.id === store.selectedVersionId) || null)

/** 已运行时长：mm:ss / h:mm:ss */
const elapsedText = computed(() => {
  const started = Number(gameInfo.value.startedAt) || 0
  if (!started) return '--:--'
  let s = Math.max(0, Math.floor((nowTs.value - started) / 1000))
  const h = Math.floor(s / 3600)
  s %= 3600
  const m = Math.floor(s / 60)
  s %= 60
  const pad = (n) => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`
})

const currentSkin = computed(() => {
  const s = store.settings
  if (s.accountSource && s.accountSource !== 'offline') return s.accountSkinUrl || s.offlineSkinPath || ''
  return s.offlineSkinPath || ''
})
const skinModel = computed(() => store.settings.offlineSkinModel || 'classic')

/* ---------------- 启动阶段 ---------------- */
// 默认 6 阶段，会被后端动态阶段配置覆盖
const defaultStages = () => [
  { id: 'login', label: t('launch.stage.login') },
  { id: 'files', label: t('launch.stage.files') },
  { id: 'extract', label: t('launch.stage.extract') },
  { id: 'args', label: t('launch.stage.args') },
  { id: 'optimize', label: t('launch.stage.optimize') },
  { id: 'window', label: t('launch.stage.window') }
]
const dynamicStages = ref(defaultStages())

const stages = computed(() => dynamicStages.value)

const statusText = computed(() => status.value)

function stageClass(i) {
  if (failed.value && i === activeStage.value) return 'failed'
  if (i < stageDone.value || stageDone.value >= stages.value.length) return 'done'
  if (i === activeStage.value) return 'active'
  return ''
}

/* ---------------- 版本列表 ---------------- */
function selectVersion(v) {
  if (store.selectedVersionId === v.id) return
  store.selectedVersionId = v.id
  // 立即持久化，否则重启后选中的版本会丢失
  persistSettings({ selectedVersionId: v.id })
}
function editionLabel(type) {
  if (type === 'snapshot') return t('launch.snapshot')
  if (type === 'old_beta' || type === 'old_alpha') return t('launch.old')
  return t('launch.release')
}
function loaderOf(id) {
  const s = String(id || '').toLowerCase()
  if (s.includes('neoforge')) return 'NeoForge'
  if (s.includes('forge')) return 'Forge'
  if (s.includes('fabric')) return 'Fabric'
  if (s.includes('quilt')) return 'Quilt'
  if (s.includes('optifine')) return 'OptiFine'
  return ''
}

async function refresh() {
  if (!window.electronAPI?.getInstalledVersions) return
  try {
    store.versions = await window.electronAPI.getInstalledVersions()
    if (!store.selectedVersionId && store.versions.length) {
      store.selectedVersionId = store.versions[0].id
    }
    if (store.selectedVersionId && !store.versions.some((v) => v.id === store.selectedVersionId)) {
      store.selectedVersionId = store.versions[0]?.id || ''
    }
  } catch (e) {
    status.value = String(e?.message || e)
  }
}

/* ---------------- 启动 ---------------- */
function resetProgressUi() {
  progress.value = 0
  activeStage.value = -1
  stageDone.value = -1
  failed.value = false
  cancelled.value = false
  dynamicStages.value = defaultStages()
}

async function doCancel() {
  if (cancelled.value || !launching.value) return
  cancelled.value = true
  try {
    await window.electronAPI.cancelGame()
  } catch { /* ignore */ }
}

/** 返回后台运行中的游戏画面（不重启游戏） */
async function resumeGame() {
  try {
    const res = await window.electronAPI?.resumeGame?.()
    if (res && res.success === false) {
      gameRunning.value = false
      status.value = res.message || t('launch.resumeFailed')
    }
  } catch (e) {
    status.value = String(e?.message || e)
  }
}

/** 主动结束游戏（不算异常退出） */
async function stopGame() {
  if (stopping.value) return
  stopping.value = true
  try {
    await window.electronAPI?.stopGame?.()
  } catch { /* 忽略 */ } finally {
    stopping.value = false
  }
}

/** 检查上一次游戏是否异常退出（退出码非 0 且不是用户主动结束） */
async function checkLastExit() {
  if (!isAndroid) return
  try {
    const res = await window.electronAPI?.getLastGameExit?.()
    lastExit.value = res && typeof res.exitCode === 'number' && res.exitCode !== 0 ? res : null
  } catch {
    lastExit.value = null
  }
}

async function dismissCrash() {
  lastExit.value = null
  try {
    await window.electronAPI?.clearLastGameExit?.()
  } catch { /* 忽略 */ }
}

/** 崩溃后一键重启：优先使用崩溃记录的版本 */
async function restartAfterCrash() {
  const versionId = lastExit.value?.versionId || selected.value?.id
  await dismissCrash()
  if (versionId) {
    const v = store.versions.find((x) => x.id === versionId)
    if (v) selectVersion(v)
  }
  // 进程若仍在运行则只回到游戏，不重复启动
  try {
    const st = await window.electronAPI?.isGameRunning?.()
    const running = typeof st === 'boolean' ? st : !!st?.running
    gameRunning.value = running
    if (running) {
      await resumeGame()
      return
    }
  } catch { /* 忽略 */ }
  await launch()
}

async function launch() {
  if (launching.value) return
  // 游戏仍在后台运行：返回游戏而不是重新启动
  if (gameRunning.value) {
    await resumeGame()
    return
  }
  if (!selected.value) return
  clearTimeout(resetTimer)
  launching.value = true
  failed.value = false
  resetProgressUi()
  progress.value = 2
  activeStage.value = 0
  status.value = t('launch.launching')

  try {
    // 原生 PojavLauncher 读取的是 username/uuid/accessToken，不是 playerName
    const s = store.settings
    const online = !!s.accountSource && s.accountSource !== 'offline'
    const launchOptions = { username: store.account.playerName || s.offlineName || 'Player' }
    if (online) {
      if (s.accountUuid) launchOptions.uuid = s.accountUuid
      if (s.accountToken) launchOptions.accessToken = s.accountToken
      if (s.accountClientToken) launchOptions.clientId = s.accountClientToken
      launchOptions.userType = s.accountUserType || 'mojang'
    }
    const res = await window.electronAPI.launchGame(selected.value.id, launchOptions)
    if (res?.success) {
      stageDone.value = stages.value.length
      activeStage.value = -1
      progress.value = 100
      status.value = t('launch.started')
      // 启动成功后进度条归零（任务栏由后端清理）
      resetTimer = setTimeout(() => {
        progress.value = 0
        stageDone.value = -1
        if (!launching.value && !failed.value) status.value = t('common.ready')
      }, 1400)
    } else if (res?.needComponents) {
      // 缺少 Java 运行时：拉起准备界面
      launching.value = false
      status.value = res.message || t('launch.launching')
      needComponentsVersion.value = res.javaVersion || 17
      setupVisible.value = true
    } else {
      onLaunchFailed(res || {})
    }
  } catch (e) {
    onLaunchFailed({ error: e?.message || String(e), logs: e?.logs || '', exitCode: e?.code ?? null, versionId: selected.value?.id })
  } finally {
    launching.value = false
  }
}

function onLaunchFailed(res) {
  failed.value = true
  progress.value = 0
  status.value = `${t('launch.failed')}：${res.error || ''}`
  openError(res)
}

/** 准备界面关闭：若组件已就绪则重新启动 */
async function onSetupDone() {
  setupVisible.value = false
  try {
    const ok = await window.electronAPI?.isComponentsReady?.(needComponentsVersion.value)
    if (ok?.ready) {
      launching.value = false
      launch()
    }
  } catch { /* 忽略 */ }
}

/* ---------------- 报错弹窗 ---------------- */
async function openError(res) {
  errorPayload.value = {
    error: res.error || '',
    exitCode: res.exitCode ?? null,
    versionId: res.versionId || selected.value?.id || ''
  }
  errorLogs.value = res.logs || ''
  analysis.value = null
  showLog.value = false
  errorVisible.value = true
  await nextTick()
  errorDialog.value?.ShowAsync?.()
  await runAnalysis()
}

async function runAnalysis() {
  if (!window.electronAPI?.analyzeError) return
  analyzing.value = true
  try {
    const res = await window.electronAPI.analyzeError({
      logs: errorLogs.value,
      error: errorPayload.value.error,
      exitCode: errorPayload.value.exitCode,
      versionId: errorPayload.value.versionId
    })
    analysis.value = res || null
  } catch (e) {
    analysis.value = {
      source: 'local',
      title: t('error.title'),
      content: `**${t('error.reason')}**\n${errorPayload.value.error}\n\n**${t('error.solution')}**\n${String(e?.message || e)}`
    }
  } finally {
    analyzing.value = false
  }
}

/** 极简 Markdown 渲染：**加粗**、换行、- 列表 */
const rendered = computed(() => {
  const raw = analysis.value?.content || analysis.value?.title || ''
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  return esc(raw)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .split('\n')
    .map((line) => {
      const trimmed = line.trim()
      if (!trimmed) return '<div class="md-gap"></div>'
      if (/^[-*]\s+/.test(trimmed)) return `<div class="md-li">• ${trimmed.replace(/^[-*]\s+/, '')}</div>`
      return `<div>${line}</div>`
    })
    .join('')
})

/* ---------------- 版本管理 ---------------- */
async function openFolder(kind) {
  if (!selected.value || !window.electronAPI) return
  const versionId = selected.value.id
  const map = {
    version: () => window.electronAPI.getVersionDir(versionId),
    mods: () => window.electronAPI.getModsDir(versionId),
    resourcepacks: () => window.electronAPI.getResourcePacksDir(versionId)
  }
  try {
    const dir = map[kind] ? await map[kind]() : null
    if (dir) await window.electronAPI.openPath(dir)
  } catch (e) {
    status.value = String(e?.message || e)
  }
}

function openDeleteDialog() {
  if (!selected.value) return
  deleteDialog.value?.ShowAsync?.()
}

async function doDelete() {
  if (!selected.value) return
  const id = selected.value.id
  try {
    const res = await window.electronAPI.deleteVersion(id)
    if (res?.success) {
      status.value = t('launch.deleted', { id })
      await refresh()
    } else {
      status.value = `${t('launch.failed')}：${res?.error || ''}`
    }
  } catch (e) {
    status.value = String(e?.message || e)
  }
}

/* ---------------- 生命周期 ---------------- */
onMounted(async () => {
  await refresh()
  if (window.electronAPI?.onLaunchProgress) {
    unsubscribe = window.electronAPI.onLaunchProgress((msg) => {
      if (!msg) return
      // 后端推送动态阶段配置（内存优化开关不同时，阶段数不同）
      if (Array.isArray(msg.stages)) {
        dynamicStages.value = msg.stages
        return
      }
      if (msg.message) status.value = msg.message
      if (msg.percent != null) progress.value = Math.max(0, Math.min(100, Math.round(msg.percent)))

      const idx = typeof msg.stageIndex === 'number' ? msg.stageIndex : -1
      if (msg.error) {
        failed.value = true
        if (idx >= 0) activeStage.value = idx
        return
      }
      if (msg.done) {
        // 阶段全部完成（进度归零由 launch() 的定时器负责）
        const total = stages.value.length
        if (idx >= total || idx >= 5) {
          stageDone.value = total
          activeStage.value = -1
        } else if (idx >= 0) {
          stageDone.value = Math.max(stageDone.value, idx + 1)
          activeStage.value = -1
        }
        return
      }
      if (idx >= 0) {
        activeStage.value = idx
        stageDone.value = Math.max(stageDone.value, idx)
      }
    })
  }
  if (window.electronAPI?.onGameState) {
    unsubscribeGame = window.electronAPI.onGameState((msg) => {
      if (msg?.cancelled) {
        cancelled.value = false
        launching.value = false
        status.value = t('common.cancel')
      }
      if (typeof msg?.running === 'boolean') {
        const wasRunning = gameRunning.value
        gameRunning.value = msg.running
        // 状态栏跟随游戏运行状态：后台运行提示 / 游戏已退出回到就绪
        if (!launching.value) {
          if (msg.running) status.value = t('launch.resumeHint')
          else if (wasRunning) status.value = t('common.ready')
        }
        // 游戏结束后检查是否异常退出（崩溃卡片）
        if (!msg.running) {
          syncGameRunning()
          checkLastExit()
        }
      }
    })
  }
  // 面板被缓存：切回时游戏可能仍在后台运行，同步按钮状态
  if (isAndroid) {
    syncGameRunning()
    checkLastExit()
  }
  // 运行时长计时器
  clockTimer = setInterval(() => { nowTs.value = Date.now() }, 1000)
})
onActivated(() => {
  // 面板被 keep-alive 缓存，切回启动页时刷新已安装版本列表
  refresh()
  if (isAndroid) {
    syncGameRunning()
    checkLastExit()
  }
})
onBeforeUnmount(() => {
  clearTimeout(resetTimer)
  if (clockTimer) clearInterval(clockTimer)
  if (gamePollTimer) clearInterval(gamePollTimer)
  if (typeof unsubscribe === 'function') unsubscribe()
  if (typeof unsubscribeGame === 'function') unsubscribeGame()
})

async function syncGameRunning() {
  try {
    const res = await window.electronAPI?.getGameState?.()
    if (res && typeof res.running === 'boolean') {
      gameRunning.value = res.running
      gameInfo.value = {
        versionId: res.versionId || '',
        startedAt: Number(res.startedAt) || 0
      }
    } else {
      const flag = await window.electronAPI?.isGameRunning?.()
      gameRunning.value = typeof flag === 'boolean' ? flag : !!flag?.running
    }
    if (launching.value) return
    if (gameRunning.value) status.value = t('launch.resumeHint')
    else if (status.value === t('launch.resumeHint')) status.value = t('common.ready')
  } catch { /* 忽略 */ }
}

/* 游戏进程轮询：进程自行结束时收不到事件，5 秒内自动收起运行卡片 */
let gamePollTimer = null
watch(gameRunning, (running) => {
  if (running && isAndroid) {
    if (!gamePollTimer) gamePollTimer = setInterval(checkGameAlive, 5000)
  } else if (gamePollTimer) {
    clearInterval(gamePollTimer)
    gamePollTimer = null
  }
})
async function checkGameAlive() {
  try {
    const st = await window.electronAPI?.isGameRunning?.()
    const running = typeof st === 'boolean' ? st : !!st?.running
    if (!running) {
      gameRunning.value = false
      status.value = t('common.ready')
      checkLastExit()
    }
  } catch { /* 忽略 */ }
}
</script>

<style scoped>
.panel-launch {
  height: 100%;
  display: grid;
  grid-template-columns: 300px 1fr;
  gap: 16px;
}
.col-versions {
  display: flex;
  flex-direction: column;
  min-height: 0;
  gap: 8px;
}
.refresh-btn { align-self: flex-start; }

.version-list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  background: var(--card-bg, #ffffff0d);
  border: 1px solid var(--card-stroke, #0000001a);
  border-radius: 8px;
  padding: 4px;
}
.version-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  border-radius: 6px;
  cursor: pointer;
  transition: background .12s ease;
}
.version-item:hover { background: var(--subtle-secondary, #ffffff0f); }
.version-item.selected {
  background: color-mix(in srgb, var(--accent-base) 30%, transparent);
  outline: 1px solid var(--accent-base);
  outline-offset: -1px;
}
.version-icon { width: 24px; height: 24px; object-fit: contain; image-rendering: pixelated; }
.version-meta { min-width: 0; }
.version-name { font-weight: 600; font-size: 13px; color: var(--text-primary); }
.version-tags { display: flex; gap: 6px; margin-top: 3px; }

.badge {
  font-size: 10px;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--ctrl-fill-default, #ffffff0f);
  border: 1px solid var(--ctrl-border, #ffffff12);
  color: var(--text-secondary);
}
.badge.accent {
  background: color-mix(in srgb, var(--accent-base) 30%, transparent);
  border-color: var(--accent-base);
  color: var(--text-primary);
}

.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 28px 10px;
  gap: 4px;
}
.empty-allay {
  width: 88px;
  height: 88px;
  object-fit: contain;
  image-rendering: pixelated;
  opacity: .9;
  animation: allay-bob 3.4s ease-in-out infinite;
}
.empty-hint { font-size: 12px; color: var(--text-secondary); }

.col-main {
  min-width: 0;
  background: var(--card-bg, #ffffff0d);
  border: 1px solid var(--card-stroke, #0000001a);
  border-radius: 8px;
  padding: 20px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
}
/* overflow 非 visible 会让 flex 子项的自动最小高度变成 0：
   窗口较矮时子项（尤其是启动按钮）会被压扁到 0 而不是触发滚动 */
.col-main > * { flex-shrink: 0; }

/* ---- 悦灵吉祥物 ---- */
.launch-head {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 6px;
}
.launch-head-text { min-width: 0; }
.title-xl { font-size: 22px; font-weight: 600; color: var(--text-primary); }
.launch-brand { font-size: 12px; margin-top: 2px; color: var(--text-secondary); }
.allay-mascot {
  width: 52px;
  height: 52px;
  flex: 0 0 52px;
  object-fit: contain;
  image-rendering: pixelated;
  filter: drop-shadow(0 6px 14px rgba(76, 211, 245, .35));
  animation: allay-bob 2.8s ease-in-out infinite;
}
@keyframes allay-bob {
  0%, 100% { transform: translateY(0) rotate(-2deg); }
  50% { transform: translateY(-7px) rotate(2deg); }
}

.player-card {
  display: flex;
  align-items: center;
  gap: 14px;
  background: var(--ctrl-fill-default, #ffffff0f);
  border: 1px solid var(--ctrl-border, #ffffff12);
  border-radius: 8px;
  padding: 14px 16px;
  margin: 4px 0 18px;
}
.player-info { min-width: 0; }
.player-name { font-size: 17px; font-weight: 600; color: var(--text-primary); }
.player-label { font-size: 12px; margin-top: 4px; color: var(--text-secondary); }

/* 游戏运行中 / 异常退出卡片 */
.game-live-card,
.game-crash-card {
  display: flex;
  align-items: center;
  gap: 12px;
  background: var(--ctrl-fill-default, #ffffff0f);
  border: 1px solid var(--ctrl-border, #ffffff12);
  border-radius: 8px;
  padding: 12px 14px;
  margin: 0 0 14px;
}
.game-live-card { border-left: 3px solid #4cd3f5; }
.game-crash-card { border-left: 3px solid #d9534f; }
.live-dot {
  width: 8px;
  height: 8px;
  flex: 0 0 8px;
  border-radius: 50%;
  background: #4cd3f5;
  box-shadow: 0 0 8px #4cd3f5;
  animation: live-pulse 1.6s ease-in-out infinite;
}
@keyframes live-pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: .35; }
}
.live-info { min-width: 0; flex: 1; }
.live-title { font-size: 14px; font-weight: 600; color: var(--text-primary); }
.crash-title { font-size: 14px; font-weight: 600; color: #e0807c; }
.live-sub { font-size: 12px; margin-top: 3px; }
.live-actions { display: flex; gap: 8px; flex: 0 0 auto; }

/* .launch-btn 的样式在 src/styles/launcher.css —— 组件根元素拿不到 data-v，scoped 不生效 */

.progress-wrap { margin-top: 18px; }
.progress-bar { display: block; }
.progress-meta {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  font-size: 12px;
  margin: 8px 0 12px;
  color: var(--text-secondary);
}
.stage-spin { margin-left: auto; }

.stage-list { display: flex; flex-direction: column; gap: 6px; }
.stage-item {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: var(--text-secondary);
  padding: 4px 8px;
  border-radius: 6px;
  background: var(--subtle-secondary, #ffffff0b);
}
.stage-item.done { color: var(--text-primary); }
.stage-item.active {
  color: var(--text-primary);
  outline: 1px solid var(--accent-base);
  outline-offset: -1px;
}
.stage-item.failed {
  color: #ff99a4;
  outline: 1px solid #ff5c66;
  outline-offset: -1px;
}
.stage-dot {
  width: 18px;
  height: 18px;
  flex: 0 0 18px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 10px;
  background: var(--ctrl-fill-default, #ffffff0f);
  border: 1px solid var(--ctrl-border, #ffffff12);
}
.stage-item.done .stage-dot {
  background: var(--accent-base);
  border-color: var(--accent-base);
  color: var(--accent-text);
}

.section-label {
  margin: 22px 0 10px;
  font-size: 13px;
  color: var(--text-secondary);
}
.actions { display: flex; flex-wrap: wrap; gap: 8px; }
.status { margin-top: 14px; font-size: 12px; word-break: break-all; color: var(--text-secondary); }

/* ---- 弹窗内容 ---- */
.dialog-text { font-size: 14px; color: var(--text-primary); }
.dialog-body { max-height: 420px; overflow-y: auto; }
.analyzing { display: flex; align-items: center; gap: 10px; padding: 20px 0; color: var(--text-secondary); }
.err-badges { margin-bottom: 8px; }
.warn-line { font-size: 12px; margin-bottom: 8px; color: var(--text-secondary); }

.md { font-size: 13px; line-height: 1.7; color: var(--text-primary); }
.md :deep(strong) { color: var(--accent-base); }
.md-gap { height: 8px; }
.md-li { padding-left: 6px; }

.log-block { margin-top: 14px; }
.log-pre {
  margin-top: 8px;
  max-height: 220px;
  overflow: auto;
  background: var(--ctrl-fill-default, #ffffff0f);
  border: 1px solid var(--ctrl-border, #ffffff12);
  border-radius: 6px;
  padding: 10px;
  font-size: 11px;
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-all;
  color: var(--text-secondary);
}
.no-log { margin-top: 10px; font-size: 12px; color: var(--text-secondary); }
</style>
