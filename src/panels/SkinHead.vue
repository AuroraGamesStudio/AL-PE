<template>
  <div class="avatar-head" :style="{ width: size + 'px', height: size + 'px' }">
    <canvas ref="canvasEl" :width="res" :height="res" :style="{ width: size + 'px', height: size + 'px' }"></canvas>
  </div>
</template>

<script setup>
import { ref, watch, onMounted, computed } from 'vue'

/**
 * PCL 风格的 Minecraft 头像渲染
 *  - 取皮肤 64x64 图中的「头部正面」(8,8,8,8)
 *  - 叠加「帽子/头发层」(40,8,8,8) 并放大，从而露出多出来的部分（即“耳朵”）
 */
const props = defineProps({
  /** 皮肤图片地址（本地路径 / file:// / https://） */
  skin: { type: String, default: '' },
  /** 显示尺寸（CSS 像素） */
  size: { type: Number, default: 56 },
  /** classic | slim（仅作标记，正面渲染一致） */
  model: { type: String, default: 'classic' }
})

const canvasEl = ref(null)
// 内部渲染分辨率：8 的整数倍，配合 image-rendering: pixelated 保持像素感
const res = computed(() => Math.max(32, Math.round((props.size * 2) / 8) * 8))

let image = null
let loaded = false
let token = 0

function toUrl(p) {
  if (!p) return ''
  if (/^(https?|file|data):/i.test(p)) return p
  // 中文文件名 / 空格需编码，否则 file:// 可能加载失败
  return encodeURI('file:///' + String(p).replace(/\\/g, '/'))
}

function drawPlaceholder(ctx, W) {
  // 兜底：画一个简易的“史蒂夫”头，避免出现空方块
  ctx.fillStyle = '#8a5a3b'
  ctx.fillRect(0, 0, W, W)
  ctx.fillStyle = '#6b4529'
  ctx.fillRect(0, 0, W, W * 0.28)
  ctx.fillStyle = '#2b1a12'
  ctx.fillRect(W * 0.22, W * 0.42, W * 0.16, W * 0.14)
  ctx.fillRect(W * 0.62, W * 0.42, W * 0.16, W * 0.14)
  ctx.fillRect(W * 0.34, W * 0.72, W * 0.32, W * 0.1)
}

function render() {
  const c = canvasEl.value
  if (!c) return
  const ctx = c.getContext('2d')
  ctx.imageSmoothingEnabled = false
  const W = c.width
  ctx.clearRect(0, 0, W, W)

  if (!loaded || !image) {
    drawPlaceholder(ctx, W)
    return
  }

  // 帽子层相对头部放大，露出的边缘就是“耳朵”
  const outer = 1.16
  const headSize = W / outer
  const pad = (W - headSize) / 2

  // 头部正面
  ctx.drawImage(image, 8, 8, 8, 8, pad, pad, headSize, headSize)
  // 头发 / 帽子层（放大铺满整块画布 -> 边缘外凸）
  ctx.drawImage(image, 40, 8, 8, 8, 0, 0, W, W)
}

function load() {
  const url = toUrl(props.skin)
  loaded = false
  image = null
  if (!url) {
    render()
    return
  }
  const my = ++token
  const img = new Image()
  img.onload = () => {
    if (my !== token) return
    image = img
    loaded = true
    render()
  }
  img.onerror = () => {
    if (my !== token) return
    loaded = false
    image = null
    render()
  }
  img.src = url
}

onMounted(load)
watch(() => props.skin, load)
watch(() => props.size, render)

/** 导出当前渲染的头像为 PNG dataURL（供「保存头像文件」使用） */
defineExpose({
  toDataURL: () => (canvasEl.value ? canvasEl.value.toDataURL('image/png') : '')
})
</script>

<style scoped>
.avatar-head {
  position: relative;
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: center;
}
.avatar-head canvas {
  image-rendering: pixelated;
  image-rendering: crisp-edges;
  display: block;
}
</style>
