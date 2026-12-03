<template>
  <div class="sv3d" :style="wrapStyle">
    <div ref="containerRef" class="sv3d-container"></div>
  </div>
</template>

<script setup>
import { ref, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue'
import {
  Render,
  IdleAnimation,
  WalkingAnimation,
  RunningAnimation,
  FlyingAnimation,
  WaveAnimation,
  CrouchAnimation,
  HitAnimation,
  FunctionAnimation
} from 'skin3d'

const props = defineProps({
  skin: { type: String, default: '' },
  model: { type: String, default: 'classic' },
  size: { type: Number, default: 160 },
  autoRotate: { type: Boolean, default: false },
  interactive: { type: Boolean, default: true },
  background: { type: String, default: '' },
  action: { type: String, default: 'idle' },
  // 披风 PNG URL（可选）
  cape: { type: String, default: '' }
})

const emit = defineEmits(['loaded', 'error'])

const containerRef = ref(null)
let viewer = null
let animInstance = null

/* ---------- 路径归一化 ---------- */
function toUrl(p) {
  if (!p) return ''
  if (/^(https?|file|data):/i.test(p)) return p
  return encodeURI('file:///' + String(p).replace(/\\/g, '/'))
}

/* ---------- 动画映射 ---------- */
const ANIM_MAP = {
  idle:  IdleAnimation,
  walk:  WalkingAnimation,
  run:   RunningAnimation,
  fly:   FlyingAnimation,
  wave:  WaveAnimation,
  crouch: CrouchAnimation,
  hit:   HitAnimation
}

function makeAnimation(name) {
  const cls = ANIM_MAP[name] || IdleAnimation
  return new cls()
}

function setAnimation(name) {
  const a = makeAnimation(name)
  viewer.animation = a
  animInstance = a
}

/* ---------- 初始化 ---------- */
function init() {
  if (!containerRef.value || !props.skin) return
  destroy()

  viewer = new Render({
    canvas: undefined, // skin3d 自己创建 canvas 并 append 到 container
    width:  props.size,
    height: Math.round(props.size * 1.25), // 稍高一些，完整展示全身
    skin:   toUrl(props.skin),
    model:  props.model === 'slim' ? 'slim' : 'default',
    enableControls: props.interactive,
    autoRotate:       props.autoRotate,
    fov:              50,
    zoom:             0.9
  })

  // 把 canvas 移到容器内
  const cv = viewer.canvas
  if (cv && containerRef.value && !containerRef.value.contains(cv)) {
    cv.style.display = 'block'
    cv.style.width  = '100%'
    cv.style.height = '100%'
    containerRef.value.appendChild(cv)
  }

  // 背景色
  if (props.background) {
    viewer.background = props.background
  }

  // 披风（异步加载，加载完成后触发重绘）
  if (props.cape) {
    viewer.loadCape(toUrl(props.cape)).then(() => viewer.render()).catch(() => {})
  }

  // 初始动画
  setAnimation(props.action)

  emit('loaded')
}

function destroy() {
  if (viewer) {
    try { viewer.dispose() } catch (_) {}
    viewer = null
  }
  animInstance = null
}

/* ---------- 动态更新 ---------- */
function updateSkin() {
  if (!viewer || !props.skin) return
  viewer.loadSkin(toUrl(props.skin)).then(() => viewer.render()).catch(() => emit('error'))
}

function updateCape() {
  if (!viewer) return
  if (props.cape) {
    viewer.loadCape(toUrl(props.cape)).then(() => viewer.render()).catch(() => {})
  } else {
    // 移除披风：将 visible 设为 false
    if (viewer.playerObject?.cape) {
      viewer.playerObject.cape.visible = false
      viewer.render()
    }
  }
}

function updateModel() {
  if (!viewer) return
  viewer.model = props.model === 'slim' ? 'slim' : 'default'
  viewer.render()
}

function updateInteractive() {
  if (!viewer) return
  viewer.controls.enabled = props.interactive
}

function updateAutoRotate() {
  if (!viewer) return
  viewer.autoRotate = props.autoRotate
}

function updateAction() {
  if (!viewer) return
  setAnimation(props.action)
}

function updateBackground() {
  if (!viewer) return
  if (props.background) {
    viewer.background = props.background
  } else {
    viewer.background = null
  }
}

function updateSize() {
  if (!viewer) return
  // skin3d 的 size 通过 CSS 控制，无需重设 width/height
  // 重新初始化以应用新尺寸
  destroy()
  nextTick(init)
}

/* ---------- 生命周期 ---------- */
onMounted(() => {
  nextTick(init)
})
onBeforeUnmount(() => {
  destroy()
})

watch(() => props.skin, (newVal, oldVal) => {
  // 当 skin 从无到有（如切换披风→普通皮肤），需要重新初始化整个 viewer
  if (!viewer && newVal) {
    nextTick(init)
  } else if (viewer && newVal) {
    viewer.loadSkin(toUrl(newVal)).then(() => viewer.render()).catch(() => emit('error'))
  }
})
watch(() => props.cape,       () => updateCape())
watch(() => props.model,      () => updateModel())
watch(() => props.interactive, () => updateInteractive())
watch(() => props.autoRotate, () => updateAutoRotate())
watch(() => props.action,     () => updateAction())
watch(() => props.background, () => updateBackground())
watch(() => props.size,       () => updateSize())

defineExpose({
  toDataURL() {
    if (!viewer?.canvas) return ''
    return viewer.canvas.toDataURL('image/png')
  },
  redraw() {
    viewer?.render()
  }
})

const wrapStyle = computed(() => ({
  width:  props.size + 'px',
  height: Math.round(props.size * 1.25) + 'px'
}))
</script>

<style scoped>
.sv3d {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
}
.sv3d-container {
  width: 100%;
  height: 100%;
  position: relative;
  border-radius: 4px;
}
</style>
