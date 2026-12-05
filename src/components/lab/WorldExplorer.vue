<template>
  <div class="we-tool">
    <div class="we-head">
      <div>
        <div class="we-title">{{ t('lab.explorer.title') }}</div>
        <div class="we-sub">{{ t('lab.explorer.subtitle') }}</div>
      </div>
      <div class="we-actions">
        <Button :Content="t('lab.explorer.reload')" @Click="reload" />
        <Button
          Style="AccentButtonStyle"
          :Content="t('lab.explorer.openExternal')"
          @Click="openExternal"
        />
      </div>
    </div>

    <div class="we-frame-wrap">
      <iframe
        :key="reloadKey"
        ref="frameEl"
        class="we-frame"
        :src="url"
        allow="fullscreen; clipboard-write; gamepad; cross-origin-isolated"
        referrerpolicy="no-referrer"
        @load="onFrameLoad"
      ></iframe>
      <div v-if="loading" class="we-loading">
        <span class="we-spinner"></span>
        {{ t('lab.explorer.loading') }}
      </div>
      <div v-else-if="failed" class="we-loading">
        <div class="we-failed">
          <span>{{ t('lab.explorer.loadFailed') }}</span>
          <Button Style="AccentButtonStyle" :Content="t('lab.explorer.openExternal')" @Click="openExternal" />
        </div>
      </div>
    </div>

    <div class="we-note">{{ t('lab.explorer.note') }}</div>
    <div v-if="isAndroid" class="we-note we-note-warn">{{ t('lab.explorer.android3d') }}</div>
  </div>
</template>

<script setup>
/**
 * WorldExplorer —— 3D 世界探索（种子查看器）
 *
 * 嵌入 WKD 的 World Explorer 页面。该站的 3D 地形基于 Mojang 游戏数据，
 * 群系 / 结构生成使用开源 cubiomes（MIT）。页面本体不复制进仓库：
 * 桌面端通过 alpe://wkd/ 由主进程中转并缓存到本机（小文件落盘、大文件回源），
 * 手机端仍直接访问在线页面；两端都可一键用外部浏览器打开。
 */
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { t } from '../../i18n.js'

const REMOTE_URL = 'https://wkd.gg/minecraft/world-explorer/'
const isAndroid = typeof window !== 'undefined' && window.__PLATFORM === 'android'
// 桌面端走本机中转：同源 + 跨源隔离头齐全，且第二次打开走缓存
const url = isAndroid ? REMOTE_URL : 'alpe://wkd/minecraft/world-explorer/'
const frameEl = ref(null)
const loading = ref(true)
const failed = ref(false)
const reloadKey = ref(0)
let failTimer = null
let pollTimer = null
let errorSeenAt = 0

// 目标页面很大（地图生成器 WASM 要下载很久），iframe 的 load 事件可能很晚才触发，
// 因此只要子框架真的落在目标页面上就认为加载成功；被拦截时框架会变成 chrome-error。
const TARGET_PREFIX = isAndroid ? 'https://wkd.gg/' : 'alpe://wkd/'

function stopPoll() {
  if (pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
  }
}

function markLoaded() {
  stopPoll()
  clearTimeout(failTimer)
  loading.value = false
  failed.value = false
}

function markFailed() {
  stopPoll()
  clearTimeout(failTimer)
  loading.value = false
  failed.value = true
}

function armTimer() {
  clearTimeout(failTimer)
  // 兜底：长时间既没成功也没报错，提示改用浏览器打开
  failTimer = setTimeout(() => {
    if (loading.value) markFailed()
  }, 25000)
}

function startPoll() {
  stopPoll()
  errorSeenAt = 0
  const api = window.electronAPI
  if (!api || typeof api.embeddedFrames !== 'function') return false
  pollTimer = setInterval(async () => {
    if (!loading.value) {
      stopPoll()
      return
    }
    let urls = []
    try {
      urls = (await api.embeddedFrames()) || []
    } catch {
      return
    }
    if (urls.some((u) => String(u).startsWith(TARGET_PREFIX))) {
      markLoaded()
      return
    }
    if (urls.some((u) => String(u).includes('chrome-error'))) {
      if (!errorSeenAt) errorSeenAt = Date.now()
      if (Date.now() - errorSeenAt > 2500) markFailed()
    } else {
      errorSeenAt = 0
    }
  }, 600)
  return true
}

function onFrameLoad() {
  // 部分环境（Android WebView）没有 embeddedFrames，只能依赖 load 事件
  if (!pollTimer) markLoaded()
}

function reload() {
  loading.value = true
  failed.value = false
  reloadKey.value += 1
  armTimer()
  if (!startPoll()) errorSeenAt = 0
}

onMounted(() => {
  armTimer()
  startPoll()
})
onBeforeUnmount(() => {
  clearTimeout(failTimer)
  stopPoll()
})

async function openExternal() {
  try {
    if (window.electronAPI?.openExternal) {
      await window.electronAPI.openExternal(REMOTE_URL)
      return
    }
  } catch {
    /* 忽略，回退到 window.open */
  }
  window.open(REMOTE_URL, '_blank', 'noopener')
}
</script>

<style scoped>
.we-tool {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.we-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.we-title {
  font-size: 18px;
  font-weight: 600;
}
.we-sub {
  margin-top: 2px;
  font-size: 12px;
  color: var(--text-muted);
}
.we-actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}
.we-frame-wrap {
  position: relative;
  width: 100%;
  height: clamp(420px, 72vh, 820px);
  border: 1px solid rgba(var(--border-rgb), 0.8);
  border-radius: 10px;
  overflow: hidden;
  background: rgba(var(--surface-rgb), 0.6);
}
.we-frame {
  width: 100%;
  height: 100%;
  border: 0;
  display: block;
}
.we-loading {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  font-size: 13px;
  color: var(--text-muted);
  background: rgba(var(--surface-rgb), 0.85);
  pointer-events: none;
}
.we-failed {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  pointer-events: auto;
}
.we-spinner {
  width: 16px;
  height: 16px;
  border: 2px solid rgba(var(--accent-rgb), 0.35);
  border-top-color: var(--accent);
  border-radius: 50%;
  animation: we-spin 0.8s linear infinite;
}
@keyframes we-spin {
  to {
    transform: rotate(360deg);
  }
}
.we-note {
  font-size: 11px;
  line-height: 1.5;
  color: var(--text-muted);
}
.we-note-warn {
  color: var(--accent);
}
</style>
