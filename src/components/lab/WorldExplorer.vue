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
        allow="fullscreen; clipboard-write; gamepad"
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
  </div>
</template>

<script setup>
/**
 * WorldExplorer —— 3D 世界探索（种子查看器）
 *
 * 直接嵌入 WKD 的 World Explorer 页面。该站的 3D 地形基于 Mojang 游戏数据，
 * 群系 / 结构生成使用开源 cubiomes（MIT）。页面及其 WASM 为 WKD 所有，
 * 不适合复制进仓库，因此这里以官方在线页面的形式内置；
 * 桌面端也可一键用外部浏览器打开。
 */
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { t } from '../../i18n.js'

const url = 'https://wkd.gg/minecraft/world-explorer/'
const frameEl = ref(null)
const loading = ref(true)
const failed = ref(false)
const reloadKey = ref(0)
let failTimer = null

function armTimer() {
  clearTimeout(failTimer)
  // 页面被网络拦截 / 长时间无响应时，改为提示用浏览器打开
  failTimer = setTimeout(() => {
    if (!loading.value) return
    loading.value = false
    failed.value = true
  }, 15000)
}

function onFrameLoad() {
  clearTimeout(failTimer)
  loading.value = false
  failed.value = false
}

function reload() {
  loading.value = true
  failed.value = false
  reloadKey.value += 1
  armTimer()
}

onMounted(armTimer)
onBeforeUnmount(() => clearTimeout(failTimer))

async function openExternal() {
  try {
    if (window.electronAPI?.openExternal) {
      await window.electronAPI.openExternal(url)
      return
    }
  } catch {
    /* 忽略，回退到 window.open */
  }
  window.open(url, '_blank', 'noopener')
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
</style>
