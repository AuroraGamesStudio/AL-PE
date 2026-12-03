<template>
  <div
    class="cb ctl"
    :class="{ active: isActive, small }"
    @pointerdown.stop.prevent="onDown"
    @pointerup.stop.prevent="onUp"
    @pointercancel.stop.prevent="onUp"
    @lostpointercapture="onUp"
  >
    <span class="cb-label">{{ label }}</span>
    <span v-if="sub" class="cb-sub">{{ sub }}</span>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { GameInput } from './input'

const props = defineProps({
  label: { type: String, default: '' },
  sub: { type: String, default: '' },
  code: { type: Number, default: null },
  mouseButton: { type: Number, default: null },
  toggle: { type: Boolean, default: false },
  small: { type: Boolean, default: false }
})

const down = ref(false)
const toggled = ref(false)
const isActive = computed(() => down.value || toggled.value)

function send(on) {
  if (props.mouseButton !== null) GameInput.mouse(props.mouseButton, on)
  else if (props.code !== null) GameInput.key(props.code, on)
}

function onDown(e) {
  try {
    e.currentTarget.setPointerCapture(e.pointerId)
  } catch (err) {
    /* 部分 WebView 不支持，忽略 */
  }
  if (props.toggle) {
    toggled.value = !toggled.value
    down.value = false
    send(toggled.value)
  } else {
    down.value = true
    send(true)
  }
}

function onUp() {
  if (props.toggle) return
  if (down.value) {
    down.value = false
    send(false)
  }
}

function releaseAll() {
  if (props.toggle) {
    if (toggled.value) {
      toggled.value = false
      send(false)
    }
  } else if (down.value) {
    down.value = false
    send(false)
  }
}

onMounted(() => window.addEventListener('controls-release', releaseAll))
onBeforeUnmount(() => window.removeEventListener('controls-release', releaseAll))
</script>

<style scoped>
.cb {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 10vh;
  height: 7vh;
  padding: 0 1.6vh;
  border-radius: 1.6vh;
  background: rgba(18, 18, 22, 0.52);
  border: 1px solid rgba(255, 255, 255, 0.22);
  color: rgba(255, 255, 255, 0.92);
  font-size: 2.1vh;
  font-weight: 600;
  letter-spacing: 0.03em;
  backdrop-filter: blur(2px);
  transition: background 0.08s linear, transform 0.08s linear;
}
.cb.small {
  min-width: 7.5vh;
  height: 5.6vh;
  font-size: 1.8vh;
  border-radius: 1.2vh;
}
.cb.active {
  background: rgba(255, 255, 255, 0.42);
  border-color: rgba(255, 255, 255, 0.85);
  color: #101014;
  transform: scale(0.96);
}
.cb-sub {
  position: absolute;
  bottom: 0.4vh;
  right: 0.8vh;
  font-size: 1.2vh;
  opacity: 0.55;
  font-weight: 400;
}
</style>
