<template>
  <div class="mp-tool">
    <!-- ==================== 标题 ==================== -->
    <div class="mp-head">
      <div class="mp-title">{{ tt('lab.mp.title') }}</div>
      <div class="mp-sub">{{ tt('lab.mp.subtitle') }}</div>
    </div>

    <!-- ==================== 组件安装状态 ==================== -->
    <div class="mp-card mp-install">
      <div class="mp-install-main">
        <div class="mp-install-line">
          <span
            class="mp-dot"
            :class="state.binaryInstalled ? 'mp-dot-ok' : 'mp-dot-warn'"
          ></span>
          <span class="mp-install-text">
            {{ state.binaryInstalled ? tt('lab.mp.installed') : tt('lab.mp.notInstalled') }}
          </span>
        </div>
        <div class="mp-install-meta">
          <span v-if="state.installedVersion || updateInfo.installedVersion">
            {{ tt('lab.mp.installedVersion') }}:
            <b>{{ state.installedVersion || updateInfo.installedVersion }}</b>
          </span>
          <span v-if="updateInfo.latestVersion">
            {{ tt('lab.mp.latestVersion') }}:
            <b>{{ updateInfo.latestVersion }}</b>
          </span>
          <span v-if="updateInfo.updateAvailable" class="mp-warn">
            {{ tt('lab.mp.updateAvailable') }}
          </span>
          <span
            v-else-if="state.binaryInstalled && updateInfo.latestVersion"
            class="mp-ok"
          >
            {{ tt('lab.mp.upToDate') }}
          </span>
        </div>
      </div>
      <div class="mp-install-actions">
        <Button
          class="mp-btn"
          Style="AccentButtonStyle"
          :IsEnabled="!busy && !downloading"
          @Click="doDownload"
          :Content="state.binaryInstalled ? tt('lab.mp.update') : tt('lab.mp.download')"
        />
        <Button
          class="mp-btn"
          Style="SubtleButtonStyle"
          :IsEnabled="!busy"
          @Click="doCheckUpdate"
          :Content="tt('lab.mp.retry')"
        />
        <Button class="mp-btn" Style="SubtleButtonStyle" @Click="openFolder" :Content="tt('lab.mp.openFolder')" />
      </div>
      <!-- 下载进度 -->
      <div v-if="downloading" class="mp-progress-wrap">
        <div class="mp-progress-label">
          <span>{{ stageText || tt('lab.mp.downloading') }}</span>
          <span>{{ Math.round(state.downloadProgress * 100) }}%</span>
        </div>
        <div class="mp-progress">
          <div
            class="mp-progress-bar"
            :style="{ width: Math.round(state.downloadProgress * 100) + '%' }"
          ></div>
        </div>
      </div>
    </div>

    <!-- ==================== 主体 ==================== -->
    <div class="mp-main">
      <!-- 左栏：操作 -->
      <section class="mp-side">
        <div class="mp-group">
          <label class="mp-field">
            <span class="mp-label">{{ tt('lab.mp.playerName') }}</span>
            <TextBox
              class="mp-input"
              :Text="playerName"
              :PlaceholderText="tt('lab.mp.playerNamePlaceholder')"
              @update:Text="playerName = $event"
            />
          </label>
        </div>

        <!-- 未在房间：创建 / 加入 -->
        <div v-if="!inRoom" class="mp-group">
          <Button
            class="mp-btn mp-btn-block"
            Style="AccentButtonStyle"
            :IsEnabled="!busy && ready"
            @Click="doHost"
            :Content="tt('lab.mp.host')"
          />

          <label class="mp-field">
            <span class="mp-label">{{ tt('lab.mp.roomCode') }}</span>
            <TextBox
              class="mp-input mp-mono"
              :Text="roomCodeInput"
              :PlaceholderText="tt('lab.mp.roomCodePlaceholder')"
              @update:Text="roomCodeInput = $event; roomCodeError = ''"
            />
          </label>
          <div v-if="roomCodeError" class="mp-hint mp-err">{{ roomCodeError }}</div>
          <div v-else class="mp-hint">{{ tt('lab.mp.roomCodeHint') }}</div>
          <Button
            class="mp-btn mp-btn-block"
            Style="SubtleButtonStyle"
            :IsEnabled="!busy && ready && !!roomCodeInput.trim()"
            @Click="doJoin"
            :Content="tt('lab.mp.join')"
          />
        </div>

        <!-- 已在房间：房间码 / 分享 / 解散 -->
        <div v-else class="mp-group">
          <div class="mp-room">
            <div class="mp-label">{{ tt('lab.mp.roomCode') }}</div>
            <div class="mp-room-code">
              <code>{{ state.roomCode || '—' }}</code>
              <Button
                class="mp-btn mp-btn-sm"
                Style="SubtleButtonStyle"
                :IsEnabled="!!state.roomCode"
                @Click="copyCode"
                :Content="copied ? tt('lab.mp.copied') : tt('lab.mp.copyCode')"
              />
            </div>
            <div class="mp-hint">{{ tt('lab.mp.shareHint') }}</div>
          </div>
          <Button
            class="mp-btn mp-btn-block mp-btn-danger"
            Style="SubtleButtonStyle"
            :IsEnabled="!busy"
            @Click="doReset"
            :Content="isHost ? tt('lab.mp.dissolve') : tt('lab.mp.leave')"
          />
        </div>

        <div v-if="!ready" class="mp-hint mp-warn">{{ tt('lab.mp.binaryRequired') }}</div>
        <div class="mp-hint">{{ tt('lab.mp.hint') }}</div>
      </section>

      <!-- 右栏：状态 / 成员 / 日志 -->
      <section class="mp-body">
        <!-- 状态 -->
        <div class="mp-group">
          <div class="mp-status">
            <span class="mp-label">{{ tt('lab.mp.status') }}</span>
            <span class="mp-status-pill" :class="statusClass">{{ statusText }}</span>
          </div>
          <div v-if="state.errorMessage" class="mp-hint mp-err">
            <b>{{ errorTypeText }}</b>
            <span v-if="state.errorMessage"> · {{ state.errorMessage }}</span>
          </div>
          <div v-if="state.httpPort || state.serverPort" class="mp-ports">
            <span v-if="state.httpPort">HTTP {{ state.httpPort }}</span>
            <span v-if="state.serverPort">Server {{ state.serverPort }}</span>
          </div>
        </div>

        <!-- 成员列表 -->
        <div class="mp-group mp-grow">
          <div class="mp-group-title">
            {{ tt('lab.mp.players') }}
            <span v-if="players.length" class="mp-count">{{ players.length }}</span>
          </div>
          <div v-if="!players.length" class="mp-empty">—</div>
          <ul v-else class="mp-players">
            <li v-for="p in players" :key="p.name" class="mp-player">
              <span class="mp-avatar">{{ initial(p.name) }}</span>
              <span class="mp-player-name">{{ p.name }}</span>
              <span class="mp-role" :class="p.kind === 'HOST' ? 'mp-role-host' : ''">
                {{ roleText(p.kind) }}
              </span>
            </li>
          </ul>
        </div>

        <!-- 运行日志 -->
        <div class="mp-group">
          <div class="mp-group-title">
            {{ tt('lab.mp.console') }}
            <HyperlinkButton class="mp-link" :Content="tt('lab.mp.clearConsole')" @Click="logs = []" />
          </div>
          <pre class="mp-console">{{ logs.join('\n') || '—' }}</pre>
        </div>
      </section>
    </div>

    <!-- ==================== 进阶：局域网直连 ==================== -->
    <div class="mp-card mp-advanced">
      <Button
        class="mp-adv-toggle"
        Style="SubtleButtonStyle"
        @Click="advancedOpen = !advancedOpen"
      >
        <span class="mp-caret" :class="advancedOpen ? 'mp-caret-open' : ''">▸</span>
        {{ tt('lab.mp.advanced') }}
      </Button>
      <div v-if="advancedOpen" class="mp-adv-body">
        <div class="mp-hint">{{ tt('lab.mp.advancedHint') }}</div>
        <div class="mp-adv-row">
          <label class="mp-field mp-field-grow">
            <span class="mp-label">{{ tt('lab.mp.lanInstance') }}</span>
            <ComboBox
              class="mp-input"
              :ItemsSource="lanInstanceOptions"
              DisplayMemberPath="label"
              SelectedValuePath="value"
              :SelectedValue="lanInstance"
              @SelectionChanged="onLanInstanceSel"
            />
          </label>
          <Button
            class="mp-btn"
            Style="SubtleButtonStyle"
            :IsEnabled="!lanBusy"
            @Click="detectLan"
            :Content="tt('lab.mp.lanDetect')"
          />
        </div>
        <div v-if="lanConnect" class="mp-adv-row">
          <div class="mp-field mp-field-grow">
            <span class="mp-label">{{ tt('lab.mp.lanAddress') }}</span>
            <code class="mp-lan-code">{{ lanConnect }}</code>
          </div>
          <Button
            class="mp-btn"
            Style="AccentButtonStyle"
            @Click="useQuickJoin"
            :Content="tt('lab.mp.lanConnect')"
          />
        </div>
      </div>
    </div>

    <!-- 提示条 -->
    <transition name="mp-fade">
      <div v-if="notice" class="mp-notice">{{ notice }}</div>
    </transition>
  </div>
</template>

<script setup>
/**
 * MultiplayerTool —— 陶瓦一键联机（自制 UI）
 *
 * 功能对标 Axolotl Launcher 的 terracotta 一键联机：
 *  - 组件安装/更新检测（GitHub Releases），下载进度与阶段展示
 *  - 玩家名输入（默认取 store.settings.playerName）
 *  - 创建房间（房主）：房间码展示 + 复制 + 分享提示 + 成员列表 + 解散
 *  - 加入房间（成员）：房间码输入 + 格式校验 + 连接状态 + 离开
 *  - 状态机文案来自 terracotta.js 的 STATUS_TEXT
 *  - 进阶折叠项：局域网直连地址（复用 lanInfo / lanDetect / lanAddress 桥接）
 *
 * 说明：所有实际能力都在主进程 TerracottaService.js 中，本组件只做 UI 与状态订阅。
 */
import { ref, reactive, computed, onMounted, onBeforeUnmount } from 'vue'
import { t, locale } from '../../i18n.js'
import { zh as labZh, en as labEn } from '../../locales/lab-community.js'
import { store, persistSettings } from '../../store/index.js'
import {
  terracotta,
  STATUS_TEXT,
  DOWNLOAD_STAGE_TEXT,
  ERROR_TYPE_TEXT,
  ROLE_TEXT,
  emptyState,
  isValidRoomCode
} from '../../services/terracotta.js'

/* ---------- 本地文案（lab-community.js 优先，其次回退 i18n.js） ---------- */
function tt(key, params) {
  const dict = locale.value === 'en-US' ? labEn : labZh
  let text = dict[key]
  if (text == null) text = labZh[key]
  if (text == null) return t(key, params)
  if (params) {
    for (const k of Object.keys(params)) text = text.split(`{${k}}`).join(String(params[k]))
  }
  return text
}

function api() {
  return typeof window !== 'undefined' ? window.electronAPI : null
}

/* ---------- 状态 ---------- */
const state = reactive(emptyState())
const updateInfo = reactive({ installedVersion: '', latestVersion: '', updateAvailable: false })
const busy = ref(false)
const downloading = ref(false)
const notice = ref('')
const copied = ref(false)
const logs = ref([])
const playerName = ref(store?.settings?.playerName || '')
const roomCodeInput = ref('')
const roomCodeError = ref('')

// 进阶：局域网
const advancedOpen = ref(false)
const lanBusy = ref(false)
const lanInstance = ref('')
const lanConnect = ref('')
const instances = ref([])

const lanInstanceOptions = computed(() => [
  { label: tt('lab.mp.lanNotOpen'), value: '' },
  ...instances.value.map((inst) => ({
    label: inst.name || inst.id,
    value: inst.id || inst.name
  }))
])

function onLanInstanceSel(e) {
  const item = e && Array.isArray(e.AddedItems) ? e.AddedItems[0] : null
  lanInstance.value =
    item && typeof item === 'object' && 'value' in item ? item.value : item ?? ''
}

/* ---------- 派生 ---------- */
const players = computed(() => (Array.isArray(state.players) ? state.players : []))
const ready = computed(() => !!state.binaryInstalled)
const inRoom = computed(() =>
  ['host_ready', 'guest_connecting', 'guest_starting', 'guest_ready'].includes(state.status)
)
const isHost = computed(() => state.status === 'host_ready' || state.status === 'host_starting' || state.status === 'host_scanning')
const statusText = computed(() => STATUS_TEXT[state.status] || state.status || tt('lab.mp.statusIdle'))
const stageText = computed(() => DOWNLOAD_STAGE_TEXT[state.downloadStage] || '')
const errorTypeText = computed(() => ERROR_TYPE_TEXT[state.errorType] || '')

const statusClass = computed(() => {
  const s = state.status
  if (s === 'error' || s === 'fatal') return 'mp-pill-err'
  if (s === 'host_ready' || s === 'guest_ready') return 'mp-pill-ok'
  if (s === 'idle') return 'mp-pill-idle'
  return 'mp-pill-busy'
})

/* ---------- 工具 ---------- */
let noticeTimer = null
function flash(msg) {
  notice.value = msg
  if (noticeTimer) clearTimeout(noticeTimer)
  noticeTimer = setTimeout(() => (notice.value = ''), 2600)
}

function pushLog(line) {
  if (!line) return
  const time = new Date().toLocaleTimeString()
  logs.value.push(`[${time}] ${line}`)
  if (logs.value.length > 300) logs.value.splice(0, logs.value.length - 300)
}

function applyState(next) {
  if (!next || typeof next !== 'object') return
  const prevStatus = state.status
  Object.assign(state, next)
  if (next.status && next.status !== prevStatus) {
    pushLog(`status: ${STATUS_TEXT[next.status] || next.status}`)
    if (next.status === 'host_ready') flash(tt('lab.mp.roomReady'))
    else if (next.status === 'guest_ready') flash(tt('lab.mp.joined'))
  }
  if (next.errorMessage) pushLog(`error(${next.errorType || 'unknown'}): ${next.errorMessage}`)
}

function initial(name) {
  return String(name || '?').trim().charAt(0).toUpperCase() || '?'
}

function roleText(kind) {
  return ROLE_TEXT[kind] || ROLE_TEXT.UNKNOWN
}

/* ---------- 生命周期 ---------- */
let unsubscribe = null

onMounted(async () => {
  if (!terracotta.isAvailable()) {
    pushLog('terracotta bridge unavailable')
    return
  }
  unsubscribe = terracotta.onState(applyState)
  try {
    const s = await terracotta.getState()
    applyState(s)
  } catch {
    /* 忽略 */
  }
  doCheckUpdate()
  loadInstances()
})

onBeforeUnmount(() => {
  if (noticeTimer) clearTimeout(noticeTimer)
  if (typeof unsubscribe === 'function') unsubscribe()
})

/* ---------- 安装 / 更新 ---------- */
async function doCheckUpdate() {
  if (!terracotta.isAvailable()) return
  try {
    const res = await terracotta.checkForUpdate()
    if (res && typeof res === 'object') {
      Object.assign(updateInfo, {
        installedVersion: res.installedVersion || '',
        latestVersion: res.latestVersion || '',
        updateAvailable: !!res.updateAvailable
      })
      if (res.errorMessage) pushLog(`update-check: ${res.errorMessage}`)
    }
  } catch (err) {
    pushLog(`update-check failed: ${err?.message || err}`)
  }
}

async function doDownload() {
  if (busy.value || downloading.value) return
  downloading.value = true
  busy.value = true
  try {
    const res = await terracotta.download()
    if (res && res.success === false && res.errorMessage) {
      flash(res.errorMessage)
      pushLog(`download failed: ${res.errorMessage}`)
    } else {
      flash(tt('lab.mp.downloadStage.complete'))
      await doCheckUpdate()
    }
  } catch (err) {
    pushLog(`download failed: ${err?.message || err}`)
  } finally {
    downloading.value = false
    busy.value = false
  }
}

async function openFolder() {
  await terracotta.openFolder()
}

/* ---------- 房间 ---------- */
function ensureName() {
  const name = String(playerName.value || '').trim()
  if (!name) {
    flash(tt('lab.mp.needName'))
    return ''
  }
  // 记忆玩家名
  try {
    if (store?.settings && store.settings.playerName !== name) {
      store.settings.playerName = name
      persistSettings({ playerName: name })
    }
  } catch {
    /* 忽略 */
  }
  return name
}

async function doHost() {
  if (!ready.value) {
    flash(tt('lab.mp.binaryRequired'))
    return
  }
  const name = ensureName()
  if (!name) return
  busy.value = true
  try {
    const res = await terracotta.host(name)
    if (res && res.success === false && res.errorMessage) {
      flash(res.errorMessage)
      pushLog(`host failed: ${res.errorMessage}`)
    }
  } catch (err) {
    pushLog(`host failed: ${err?.message || err}`)
  } finally {
    busy.value = false
  }
}

async function doJoin() {
  if (!ready.value) {
    flash(tt('lab.mp.binaryRequired'))
    return
  }
  const name = ensureName()
  if (!name) return
  const code = String(roomCodeInput.value || '').trim()
  if (!isValidRoomCode(code)) {
    roomCodeError.value = tt('lab.mp.roomCodeInvalid')
    return
  }
  roomCodeError.value = ''
  busy.value = true
  try {
    const res = await terracotta.join(name, code)
    if (res && res.success === false && res.errorMessage) {
      flash(res.errorMessage)
      pushLog(`join failed: ${res.errorMessage}`)
    }
  } catch (err) {
    pushLog(`join failed: ${err?.message || err}`)
  } finally {
    busy.value = false
  }
}

async function doReset() {
  busy.value = true
  try {
    await terracotta.reset()
    roomCodeInput.value = ''
    flash(tt('lab.mp.roomClosed'))
  } catch (err) {
    pushLog(`reset failed: ${err?.message || err}`)
  } finally {
    busy.value = false
  }
}

async function copyCode() {
  const code = state.roomCode
  if (!code) return
  try {
    await navigator.clipboard.writeText(code)
    copied.value = true
    setTimeout(() => (copied.value = false), 1600)
  } catch {
    flash(code)
  }
}

/* ---------- 进阶：局域网直连 ---------- */
async function loadInstances() {
  try {
    const res = await api()?.listInstances?.()
    instances.value = Array.isArray(res) ? res : []
  } catch {
    instances.value = []
  }
}

async function detectLan() {
  lanBusy.value = true
  try {
    const res = await api()?.lanDetect?.(lanInstance.value)
    if (res && res.found) {
      lanConnect.value = res.connect || (res.primary && res.port ? `${res.primary}:${res.port}` : '')
    } else {
      lanConnect.value = ''
      flash(tt('lab.mp.lanNotOpen'))
    }
  } catch (err) {
    pushLog(`lan detect failed: ${err?.message || err}`)
  } finally {
    lanBusy.value = false
  }
}

async function useQuickJoin() {
  if (!lanConnect.value) return
  try {
    store.settings.quickJoinServer = lanConnect.value
    await persistSettings({ quickJoinServer: lanConnect.value })
    flash(tt('lab.mp.lanConnect'))
  } catch {
    /* 忽略 */
  }
}
</script>

<style scoped>
.mp-tool {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

/* ---------- 标题 ---------- */
.mp-head {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.mp-title {
  font-size: 15px;
  font-weight: 600;
}
.mp-sub {
  font-size: 12px;
  color: var(--text-muted);
}

/* ---------- 通用卡片 / 分组 ---------- */
.mp-card {
  border: 1px solid rgba(var(--border-rgb), 0.8);
  border-radius: 10px;
  background: rgba(var(--surface-alt-rgb), 0.5);
  padding: 10px;
}
.mp-group {
  border: 1px solid rgba(var(--border-rgb), 0.8);
  border-radius: 10px;
  background: rgba(var(--surface-alt-rgb), 0.5);
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.mp-group-title {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--text-muted);
}
.mp-grow {
  flex: 1;
  min-height: 0;
}
.mp-count {
  padding: 0 6px;
  border-radius: 999px;
  background: var(--accent-soft);
  color: var(--text);
  font-size: 11px;
}

/* ---------- 安装区 ---------- */
.mp-install {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}
.mp-install-main {
  flex: 1;
  min-width: 220px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.mp-install-line {
  display: flex;
  align-items: center;
  gap: 6px;
}
.mp-install-text {
  font-size: 13px;
}
.mp-install-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  font-size: 12px;
  color: var(--text-muted);
}
.mp-install-actions {
  display: flex;
  gap: 6px;
}
.mp-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex: none;
}
.mp-dot-ok {
  background: #57b36b;
}
.mp-dot-warn {
  background: #d9a441;
}
.mp-ok {
  color: #57b36b;
}
.mp-warn {
  color: #d9a441;
}
.mp-err {
  color: #e06c75;
}

/* ---------- 进度条 ---------- */
.mp-progress-wrap {
  flex-basis: 100%;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.mp-progress-label {
  display: flex;
  justify-content: space-between;
  font-size: 12px;
  color: var(--text-muted);
}
.mp-progress {
  height: 6px;
  border-radius: 999px;
  background: rgba(var(--border-rgb), 0.8);
  overflow: hidden;
}
.mp-progress-bar {
  height: 100%;
  background: var(--accent);
  transition: width 0.2s ease;
}

/* ---------- 主体两栏 ---------- */
.mp-main {
  display: grid;
  grid-template-columns: minmax(240px, 1fr) minmax(280px, 1.4fr);
  gap: 12px;
  align-items: start;
}
.mp-side,
.mp-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
}

/* ---------- 表单 ---------- */
.mp-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.mp-field-grow {
  flex: 1;
  min-width: 0;
}
.mp-label {
  font-size: 12px;
  color: var(--text-muted);
}
/* 输入类 WinUI 组件（TextBox/ComboBox）：仅保留布局，外观交给组件库 */
.mp-input {
  width: 100%;
  box-sizing: border-box;
}
.mp-mono,
.mp-lan-code {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}

/* ---------- 按钮（WinUI 组件，仅保留布局规则） ---------- */
.mp-btn {
  white-space: nowrap;
}
.mp-btn-block {
  width: 100%;
}
.mp-btn-sm {
  font-size: 12px;
}
.mp-link {
  margin-left: auto;
  font-size: 12px;
}
.mp-btn-danger {
  color: #e06c75;
}

/* ---------- 房间 ---------- */
.mp-room {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.mp-room-code {
  display: flex;
  align-items: center;
  gap: 8px;
}
.mp-room-code code {
  flex: 1;
  min-width: 0;
  padding: 7px 10px;
  border-radius: 8px;
  background: rgba(var(--surface-alt-rgb), 0.7);
  border: 1px solid rgba(var(--border-rgb), 0.8);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 13px;
  letter-spacing: 0.5px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* ---------- 状态 ---------- */
.mp-status {
  display: flex;
  align-items: center;
  gap: 8px;
}
.mp-status-pill {
  padding: 3px 10px;
  border-radius: 999px;
  font-size: 12px;
  border: 1px solid transparent;
}
.mp-pill-idle {
  background: rgba(var(--surface-alt-rgb), 0.7);
  border-color: rgba(var(--border-rgb), 0.8);
  color: var(--text-muted);
}
.mp-pill-busy {
  background: var(--accent-soft);
  border-color: var(--accent);
  color: var(--text);
}
.mp-pill-ok {
  background: rgba(87, 179, 107, 0.16);
  border-color: rgba(87, 179, 107, 0.6);
  color: #57b36b;
}
.mp-pill-err {
  background: rgba(224, 108, 117, 0.14);
  border-color: rgba(224, 108, 117, 0.6);
  color: #e06c75;
}
.mp-ports {
  display: flex;
  gap: 12px;
  font-size: 12px;
  color: var(--text-muted);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}

/* ---------- 成员 ---------- */
.mp-empty {
  font-size: 12px;
  color: var(--text-muted);
}
.mp-players {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-height: 200px;
  overflow: auto;
}
.mp-player {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 8px;
  border-radius: 8px;
  background: rgba(var(--surface-alt-rgb), 0.5);
}
.mp-avatar {
  width: 22px;
  height: 22px;
  flex: none;
  border-radius: 6px;
  background: var(--accent-soft);
  color: var(--text);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  font-weight: 600;
}
.mp-player-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
}
.mp-role {
  font-size: 11px;
  color: var(--text-muted);
}
.mp-role-host {
  color: var(--accent);
}

/* ---------- 日志 ---------- */
.mp-console {
  margin: 0;
  max-height: 140px;
  overflow: auto;
  padding: 8px;
  border-radius: 8px;
  background: rgba(var(--surface-rgb), 0.6);
  border: 1px solid rgba(var(--border-rgb), 0.6);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11px;
  line-height: 1.5;
  color: var(--text-muted);
  white-space: pre-wrap;
  word-break: break-all;
}

/* ---------- 进阶 ---------- */
.mp-advanced {
  padding: 0;
}
.mp-adv-toggle {
  width: 100%;
  justify-content: flex-start;
  font-size: 13px;
}
.mp-caret {
  transition: transform 0.15s;
  display: inline-block;
}
.mp-caret-open {
  transform: rotate(90deg);
}
.mp-adv-body {
  padding: 0 10px 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.mp-adv-row {
  display: flex;
  align-items: flex-end;
  gap: 8px;
}
.mp-lan-code {
  display: block;
  padding: 7px 10px;
  border-radius: 8px;
  background: rgba(var(--surface-alt-rgb), 0.7);
  border: 1px solid rgba(var(--border-rgb), 0.8);
  font-size: 13px;
}

/* ---------- 提示 ---------- */
.mp-hint {
  font-size: 12px;
  color: var(--text-muted);
  line-height: 1.5;
}
.mp-notice {
  position: fixed;
  bottom: 24px;
  left: 50%;
  transform: translateX(-50%);
  padding: 6px 14px;
  border-radius: 999px;
  font-size: 12px;
  background: var(--accent-soft);
  border: 1px solid var(--accent);
  color: var(--text);
  z-index: 20;
}
.mp-fade-enter-active,
.mp-fade-leave-active {
  transition: opacity 0.2s;
}
.mp-fade-enter-from,
.mp-fade-leave-to {
  opacity: 0;
}

/* ---------- 响应式 ---------- */
@media (max-width: 860px) {
  .mp-main {
    grid-template-columns: 1fr;
  }
}
</style>
