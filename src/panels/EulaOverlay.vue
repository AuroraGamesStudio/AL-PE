<template>
  <ContentDialog
    ref="dlg"
    class="eula-dialog"
    Title="Allay Launcher 用户协议"
    PrimaryButtonText="同意"
    CloseButtonText="拒绝并退出"
    DefaultButton="Primary"
    @PrimaryButtonClick="onAccept"
    @CloseButtonClick="onReject"
    @Closed="onClosed"
  >
    <div class="eula-sub">v1.0.0 · 所有权归 AuroraStudio</div>
    <div class="eula-body">
      <template v-for="(b, i) in blocks" :key="i">
        <div v-if="b.type === 'hr'" class="eula-hr"></div>
        <div v-else-if="b.type === 'h'" class="eula-h" :class="`h${b.level}`">{{ b.text }}</div>
        <p v-else class="eula-p">{{ b.text }}</p>
      </template>
    </div>
  </ContentDialog>
</template>

<script setup>
import { ref, computed, onMounted, nextTick } from 'vue'
import eulaText from '../../EULA.md?raw'

const emit = defineEmits(['accept', 'reject'])

const dlg = ref(null)
let answered = false

onMounted(async () => {
  await nextTick()
  dlg.value?.ShowAsync?.()
})

function onAccept() {
  answered = true
  emit('accept')
}

function onReject() {
  answered = true
  emit('reject')
}

/* Esc / 关闭弹窗等未点按钮的退出路径也要给出结论，避免界面卡死 */
function onClosed() {
  if (!answered) emit('reject')
}

const blocks = computed(() => {
  const out = []
  for (const raw of eulaText.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    if (/^-{3,}$/.test(line)) {
      out.push({ type: 'hr' })
      continue
    }
    const h = line.match(/^(#{1,6})\s*(.+)$/)
    if (h) {
      out.push({ type: 'h', level: h[1].length, text: strip(h[2]) })
      continue
    }
    out.push({ type: 'p', text: strip(line) })
  }
  return out
})

function strip(s) {
  return s.replace(/\*\*(.+?)\*\*/g, '$1').replace(/[*`]/g, '').trim()
}
</script>

<style scoped>
.eula-sub {
  font-size: 11px;
  color: var(--TextFillColorSecondaryBrush, #9a9a9a);
  margin-bottom: 10px;
}
.eula-body {
  max-height: 320px;
  overflow-y: auto;
  border-radius: 8px;
  background: var(--ControlFillColorDefaultBrush, rgba(255, 255, 255, .06));
  border: 1px solid var(--ControlStrokeColorDefaultBrush, rgba(255, 255, 255, .09));
  padding: 16px;
}
.eula-h {
  font-size: 13.5px;
  font-weight: 600;
  color: var(--TextFillColorPrimaryBrush, #fff);
  margin: 14px 0 6px;
}
.eula-h.h1 { font-size: 16px; margin-top: 0; }
.eula-p {
  font-size: 13px;
  line-height: 21px;
  color: var(--TextFillColorSecondaryBrush, #d0d0d0);
  margin: 0 0 6px;
  word-break: break-word;
}
.eula-hr {
  height: 1px;
  background: var(--ControlStrokeColorDefaultBrush, rgba(255, 255, 255, .09));
  margin: 12px 0;
}
</style>
