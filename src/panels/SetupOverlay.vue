<template>
  <div class="setup-overlay">
    <div class="setup-card">
      <div class="setup-head">
        <img class="setup-logo" :src="ALLAY.anim" alt="" />
        <div>
          <div class="setup-title">正在准备运行环境</div>
          <div class="setup-sub">首次启动需要解压 Java 运行时与启动组件</div>
        </div>
      </div>

      <div class="setup-step">
        <span class="dot" :class="stepClass"></span>
        <span class="ellipsis">{{ statusText }}</span>
        <span class="pct">{{ percent }}%</span>
      </div>

      <div class="progressbar"><span :style="{ width: percent + '%' }"></span></div>

      <div v-if="errorMsg" class="setup-err">{{ errorMsg }}</div>

      <div class="setup-actions">
        <Button
          v-if="!running"
          Style="AccentButtonStyle"
          :Content="errorMsg ? '重试' : '开始准备'"
          @Click="start"
        />
        <Button
          v-if="!running && allowSkip"
          :Content="'稍后再说'"
          @Click="$emit('done')"
        />
      </div>

      <div class="setup-note">
        Java {{ javaVersion }} · ABI {{ abi || '-' }}
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, onMounted, onBeforeUnmount } from 'vue'
import { ALLAY } from '../assets.js'

const props = defineProps({
  javaVersion: { type: Number, default: 17 },
  allowSkip: { type: Boolean, default: false }
})
const emit = defineEmits(['done'])

const percent = ref(0)
const message = ref('')
const running = ref(false)
const done = ref(false)
const errorMsg = ref('')
const abi = ref('')

let unsubscribe = null

const statusText = computed(() => message.value || (done.value ? '准备完成' : '等待开始'))
const stepClass = computed(() => {
  if (errorMsg.value) return 'fail'
  if (done.value) return 'ok'
  return running.value ? 'busy' : ''
})

async function start() {
  if (running.value) return
  running.value = true
  errorMsg.value = ''
  percent.value = 0
  message.value = '正在检查组件…'

  try {
    // 原生库（.so）缺失时无法启动 JVM
    const st = await window.electronAPI?.getComponentsStatus?.(props.javaVersion)
    if (st) {
      abi.value = st.abi || ''
      if (st.nativeReady === false) {
        throw new Error(`APK 缺少 ${st.abi || ''} 原生库，无法启动游戏`)
      }
      if (st.jreInstalled) {
        percent.value = 100
        done.value = true
        message.value = `Java ${props.javaVersion} 已就绪`
        running.value = false
        setTimeout(() => emit('done'), 400)
        return
      }
    }

    message.value = `正在安装 Java ${props.javaVersion}…`
    const res = await window.electronAPI?.installJre?.(props.javaVersion)
    if (!res?.success) throw new Error(res?.message || '安装失败')

    percent.value = 100
    done.value = true
    message.value = res.message || '准备完成'
    running.value = false
    setTimeout(() => emit('done'), 600)
  } catch (e) {
    running.value = false
    errorMsg.value = String(e?.message || e)
    message.value = '准备失败'
  }
}

onMounted(() => {
  if (window.electronAPI?.onComponentsProgress) {
    unsubscribe = window.electronAPI.onComponentsProgress((evt) => {
      if (!evt) return
      if (evt.percent != null) percent.value = Math.max(0, Math.min(100, Math.round(evt.percent)))
      if (evt.message) message.value = evt.message
    })
  }
  if (window.electronAPI?.getComponentsStatus) start()
})

onBeforeUnmount(() => {
  if (typeof unsubscribe === 'function') unsubscribe()
})
</script>

<style scoped>
.setup-overlay {
  position: absolute;
  inset: 0;
  z-index: 200;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(10, 11, 15, .72);
  backdrop-filter: blur(6px);
}
.setup-card {
  width: 420px;
  max-width: calc(100% - 48px);
  padding: 22px;
  border-radius: 12px;
  background: var(--surface-alt, #1b1d24);
  border: 1px solid var(--border, rgba(255, 255, 255, .1));
  box-shadow: 0 12px 40px rgba(0, 0, 0, .5);
}
.setup-head { display: flex; align-items: center; gap: 12px; margin-bottom: 18px; }
.setup-logo { width: 44px; height: 44px; object-fit: contain; }
.setup-title { font-size: 17px; font-weight: 600; color: var(--text, #fff); }
.setup-sub { font-size: 12px; color: var(--text-secondary, #9a9a9a); margin-top: 2px; }

.setup-step {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  color: var(--text-secondary, #cfcfcf);
  margin-bottom: 8px;
}
.setup-step .pct { margin-left: auto; font-variant-numeric: tabular-nums; }
.dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #6b7280;
  flex: 0 0 auto;
}
.dot.busy { background: #4f9cf9; animation: pulse 1s ease-in-out infinite; }
.dot.ok { background: #3fb950; }
.dot.fail { background: #d9534f; }
@keyframes pulse { 0%, 100% { opacity: .35 } 50% { opacity: 1 } }

.progressbar {
  height: 6px;
  border-radius: 3px;
  background: rgba(255, 255, 255, .1);
  overflow: hidden;
}
.progressbar span {
  display: block;
  height: 100%;
  background: var(--accent-fill, #4f9cf9);
  transition: width .25s ease;
}

.setup-err {
  margin-top: 12px;
  font-size: 12px;
  line-height: 18px;
  color: #ff7b72;
  word-break: break-word;
}
.setup-actions { display: flex; gap: 8px; margin-top: 18px; }
.setup-note {
  margin-top: 12px;
  font-size: 11px;
  color: var(--text-secondary, #7a7a7a);
}
</style>
