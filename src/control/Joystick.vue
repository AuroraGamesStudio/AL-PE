<template>
  <div
    ref="el"
    class="joy ctl"
    @pointerdown.stop.prevent="onDown"
    @pointermove.stop.prevent="onMove"
    @pointerup.stop.prevent="onUp"
    @pointercancel.stop.prevent="onUp"
    @lostpointercapture="onUp"
  >
    <div class="joy-ring"></div>
    <div class="joy-knob" :style="knobStyle"></div>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { GameInput, GLFW } from './input'

const el = ref(null)
const kx = ref(0)
const ky = ref(0)
const knobStyle = computed(() => ({ transform: `translate(${kx.value}px, ${ky.value}px)` }))

let active = false
let pid = null
let cx = 0
let cy = 0
let radius = 1
const pressed = new Set()

function setKey(code, on) {
  if (on === pressed.has(code)) return
  if (on) pressed.add(code)
  else pressed.delete(code)
  GameInput.key(code, on)
}

function releaseKeys() {
  for (const code of [...pressed]) {
    pressed.delete(code)
    GameInput.key(code, false)
  }
  kx.value = 0
  ky.value = 0
}

function update(px, py) {
  let dx = (px - cx) / radius
  let dy = (py - cy) / radius
  const len = Math.hypot(dx, dy)
  if (len > 1) {
    dx /= len
    dy /= len
  }
  const mag = Math.min(len, 1)
  kx.value = dx * radius * 0.62
  ky.value = dy * radius * 0.62

  if (mag < 0.16) {
    releaseKeys()
    return
  }
  const t = 0.34
  setKey(GLFW.A, dx < -t)
  setKey(GLFW.D, dx > t)
  setKey(GLFW.W, dy < -t)
  setKey(GLFW.S, dy > t)
  // ZL2 的 lockEvents：推到底自动按住 Ctrl 疾跑
  setKey(GLFW.CTRL, mag > 0.92)
}

function onDown(e) {
  const r = el.value.getBoundingClientRect()
  cx = r.left + r.width / 2
  cy = r.top + r.height / 2
  radius = r.width / 2
  active = true
  pid = e.pointerId
  try {
    e.currentTarget.setPointerCapture(e.pointerId)
  } catch (err) {
    /* ignore */
  }
  update(e.clientX, e.clientY)
}

function onMove(e) {
  if (!active || e.pointerId !== pid) return
  update(e.clientX, e.clientY)
}

function onUp(e) {
  if (!active || (e && e.pointerId !== pid)) return
  active = false
  pid = null
  releaseKeys()
}

onMounted(() => window.addEventListener('controls-release', releaseKeys))
onBeforeUnmount(() => window.removeEventListener('controls-release', releaseKeys))
</script>

<style scoped>
.joy {
  position: absolute;
  left: 3%;
  bottom: 3%;
  width: 32vh;
  height: 32vh;
  border-radius: 50%;
  background: rgba(18, 18, 22, 0.28);
  border: 2px solid rgba(255, 255, 255, 0.22);
  backdrop-filter: blur(2px);
}
.joy-ring {
  position: absolute;
  inset: 18%;
  border-radius: 50%;
  border: 1px dashed rgba(255, 255, 255, 0.18);
}
.joy-knob {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 38%;
  height: 38%;
  margin-left: -19%;
  margin-top: -19%;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.42);
  border: 2px solid rgba(255, 255, 255, 0.7);
  box-shadow: 0 0 1.4vh rgba(0, 0, 0, 0.35);
  will-change: transform;
}
</style>
