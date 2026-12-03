<template>
  <div class="schem-tool">
    <!-- ==================== 工具栏 ==================== -->
    <div class="st-toolbar">
      <Button Style="AccentButtonStyle" :IsEnabled="!busy" :Content="tt('lab.schem.open')" @Click="openFile" />

      <div v-if="info" class="st-file">
        <span class="st-file-name st-mono" :title="info.file">{{ info.name }}</span>
        <span class="st-badge st-mono">{{ info.format }}</span>
      </div>
      <div v-else class="st-field st-field-grow">
        <span class="st-label st-muted">{{ tt('lab.schem.openHint') }}</span>
      </div>

      <Button v-if="info" :IsEnabled="!busy" :Content="tt('lab.schem.close')" @Click="clearFile" />
    </div>

    <!-- ==================== 主体 ==================== -->
    <div class="st-main">
      <div ref="wrapEl" class="st-canvas-wrap">
        <canvas
          ref="canvasEl"
          class="st-canvas"
          @mousedown="onDown"
          @mousemove="onMove"
          @mouseup="onUp"
          @mouseleave="onLeave"
          @wheel.prevent="onWheel"
          @contextmenu.prevent
        ></canvas>

        <div v-if="!model" class="st-empty">{{ tt('lab.schem.empty') }}</div>

        <div v-if="capFlag" class="st-cap">{{ tt('lab.schem.renderCap') }}</div>
        <div v-if="info && info.truncated" class="st-trunc">{{ tt('lab.schem.truncated') }}</div>
        <div v-if="notice" class="st-notice">{{ notice }}</div>

        <div class="st-legend st-muted">{{ tt('lab.schem.hint') }}</div>
      </div>

      <!-- ==================== 侧栏 ==================== -->
      <aside class="st-side">
        <!-- 文件信息 -->
        <div v-if="info" class="st-group">
          <div class="st-group-title">{{ tt('lab.schem.info') }}</div>
          <div class="st-stats">
            <div class="st-kv">
              <span class="st-muted">{{ tt('lab.schem.format') }}</span>
              <span class="st-mono">{{ info.format }}</span>
            </div>
            <div class="st-kv">
              <span class="st-muted">{{ tt('lab.schem.size') }}</span>
              <span class="st-mono">{{ info.sizeX }} x {{ info.sizeY }} x {{ info.sizeZ }}</span>
            </div>
            <div class="st-kv">
              <span class="st-muted">{{ tt('lab.schem.total') }}</span>
              <span class="st-mono">{{ info.total }}</span>
            </div>
            <div class="st-kv">
              <span class="st-muted">{{ tt('lab.schem.nonAir') }}</span>
              <span class="st-mono">{{ info.nonAir }}</span>
            </div>
            <div v-if="info.truncated" class="st-kv">
              <span class="st-muted">{{ tt('lab.schem.shown') }}</span>
              <span class="st-mono">{{ info.shown }}</span>
            </div>
          </div>
        </div>

        <!-- 方块组成 -->
        <div v-if="blockList.length" class="st-group">
          <div class="st-group-title">{{ tt('lab.schem.blocks') }}</div>
          <div class="st-colors">
            <div v-for="b in blockList" :key="b.block" class="st-block-row">
              <span class="st-block-dot" :style="{ background: b.color }"></span>
              <span class="st-block-name st-mono" :title="b.block">{{ shortName(b.block) }}</span>
              <span class="st-block-count st-mono">{{ b.count }}</span>
            </div>
          </div>
        </div>

        <!-- 视角 -->
        <div class="st-group">
          <div class="st-group-title">{{ tt('lab.schem.view') }}</div>
          <div class="st-seg st-seg-full">
            <Button
              class="st-seg-btn"
              :Style="projection === 'iso' ? 'AccentButtonStyle' : 'SubtleButtonStyle'"
              :Content="tt('lab.schem.proj.iso')"
              @Click="projection = 'iso'"
            />
            <Button
              class="st-seg-btn"
              :Style="projection === 'perspective' ? 'AccentButtonStyle' : 'SubtleButtonStyle'"
              :Content="tt('lab.schem.proj.perspective')"
              @Click="projection = 'perspective'"
            />
          </div>
          <CheckBox
            :IsChecked="gridLines"
            :Content="tt('lab.schem.gridLines')"
            @update:IsChecked="gridLines = $event === true"
          />
          <Button :Content="tt('lab.schem.resetView')" @Click="resetView" />
        </div>

        <!-- 分层浏览 -->
        <div v-if="info" class="st-group">
          <div class="st-group-title">{{ tt('lab.schem.layers') }}</div>
          <CheckBox
            :IsChecked="sliceMode"
            :Content="tt('lab.schem.layer.slice')"
            @update:IsChecked="sliceMode = $event === true"
          />
          <label v-if="sliceMode" class="st-field st-field-slider">
            <span class="st-label">{{ tt('lab.schem.sliceY') }} {{ sliceY }}</span>
            <Slider
              :Value="sliceY"
              Minimum="0"
              :Maximum="maxSlice"
              StepFrequency="1"
              @update:Value="sliceY = Number($event)"
            />
          </label>
        </div>
      </aside>
    </div>
  </div>
</template>

<script setup>
/**
 * SchematicTool —— 3D 投影工坊（投影文件预览器）
 *
 * 功能对标 Axolotl Launcher 的 schematic-preview：
 *  - 打开 .litematic / .schematic / .schem / .nbt 投影文件并三维预览
 *  - 主进程 SchematicReader 负责解压 / 解析 NBT / 归一化体素（零依赖）
 *  - canvas 2D 手写等距 / 透视投影 + 按面光照，不依赖 three.js
 *  - 鼠标拖拽旋转（yaw/pitch）、滚轮缩放、右键拖拽平移
 *  - 分层浏览（按 Y 层切片 + 层高滑块）
 *  - 侧栏展示文件信息与方块组成统计
 */
import { ref, reactive, computed, watch, onMounted, onBeforeUnmount } from 'vue'
import { t, locale } from '../../i18n.js'
import { zh as labZh, en as labEn } from '../../locales/lab-world.js'

/* ---------- 本地文案（lab-world.js 优先，其次回退 i18n.js） ---------- */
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

/* ---------- 文件信息与模型 ---------- */
const info = ref(null)
const model = ref(null)
const busy = ref(false)
const notice = ref('')
const capFlag = ref(false)

/* ---------- 视图状态 ---------- */
const projection = ref('iso')
const yaw = ref(0.5)
const pitch = ref(0.35)
const zoom = ref(1)
const pan = reactive({ x: 0, y: 0 })
const gridLines = ref(true)
const sliceMode = ref(false)
const sliceY = ref(0)

const paletteColors = computed(() =>
  (info.value?.palette || []).map((p) => p.color || '#8a8f98')
)
const blockList = computed(() => info.value?.blocks || [])
const maxSlice = computed(() => Math.max(0, (model.value?.height || 1) - 1))

function shortName(block) {
  return String(block || '').replace(/^minecraft:/, '')
}

/* ---------- 画布基础设施 ---------- */
const wrapEl = ref(null)
const canvasEl = ref(null)
let ctx = null
let ro = null
let viewW = 1
let viewH = 1
let dpr = 1

const theme = reactive({
  surface: '18, 20, 26',
  surfaceAlt: '26, 29, 37',
  border: '58, 63, 74'
})

function readTheme() {
  if (!wrapEl.value || typeof getComputedStyle !== 'function') return
  const cs = getComputedStyle(wrapEl.value)
  const pick = (name, fallback) => (cs.getPropertyValue(name) || '').trim() || fallback
  theme.surface = pick('--surface-rgb', theme.surface)
  theme.surfaceAlt = pick('--surface-alt-rgb', theme.surfaceAlt)
  theme.border = pick('--border-rgb', theme.border)
}

function rgba(rgb, alpha) {
  return `rgba(${rgb}, ${alpha})`
}

/* ---------- 渲染调度（requestAnimationFrame 节流） ---------- */
let rafId = 0
let renderScheduled = false
function scheduleRender() {
  if (renderScheduled) return
  renderScheduled = true
  rafId = requestAnimationFrame(() => {
    renderScheduled = false
    render()
  })
}

/* ---------- 颜色工具 ---------- */
const shadeCache = new Map()
function parseHex(hex) {
  let h = String(hex || '').replace('#', '').trim()
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2]
  const n = parseInt(h, 16)
  if (Number.isNaN(n)) return [138, 143, 152]
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}
// 按亮度系数 k 对十六进制颜色做明暗处理（带缓存，量化到 1/40 桶）
function shade(hex, k) {
  const q = Math.round(k * 40) / 40
  const key = hex + '|' + q
  let out = shadeCache.get(key)
  if (out) return out
  const rgb = parseHex(hex)
  const r = Math.max(0, Math.min(255, Math.round(rgb[0] * q)))
  const g = Math.max(0, Math.min(255, Math.round(rgb[1] * q)))
  const b = Math.max(0, Math.min(255, Math.round(rgb[2] * q)))
  out = `rgb(${r},${g},${b})`
  if (shadeCache.size > 4000) shadeCache.clear()
  shadeCache.set(key, out)
  return out
}

/* ---------- 立方体面定义（中心为体素坐标，边长 1） ----------
 * n：面法线（用于背面剔除与光照）
 * c：面四角相对中心的偏移，顺序构成不自交四边形
 */
const CUBE_FACES = [
  { n: [1, 0, 0], c: [[0.5, -0.5, -0.5], [0.5, 0.5, -0.5], [0.5, 0.5, 0.5], [0.5, -0.5, 0.5]] },
  { n: [-1, 0, 0], c: [[-0.5, -0.5, -0.5], [-0.5, -0.5, 0.5], [-0.5, 0.5, 0.5], [-0.5, 0.5, -0.5]] },
  { n: [0, 1, 0], c: [[-0.5, 0.5, -0.5], [-0.5, 0.5, 0.5], [0.5, 0.5, 0.5], [0.5, 0.5, -0.5]] },
  { n: [0, -1, 0], c: [[-0.5, -0.5, -0.5], [0.5, -0.5, -0.5], [0.5, -0.5, 0.5], [-0.5, -0.5, 0.5]] },
  { n: [0, 0, 1], c: [[-0.5, -0.5, 0.5], [0.5, -0.5, 0.5], [0.5, 0.5, 0.5], [-0.5, 0.5, 0.5]] },
  { n: [0, 0, -1], c: [[-0.5, -0.5, -0.5], [-0.5, 0.5, -0.5], [0.5, 0.5, -0.5], [0.5, -0.5, -0.5]] }
]
// 视空间光照方向（已归一化）
const LIGHT = (() => {
  const v = [-0.35, 0.82, 0.45]
  const len = Math.hypot(v[0], v[1], v[2])
  return [v[0] / len, v[1] / len, v[2] / len]
})()

const MAX_RENDER_VOXELS = 20000 // 超过则退化为仅绘制顶面

/* ---------- 由读取结果构建体素模型 ---------- */
function buildModel() {
  const res = info.value
  if (!res || !res.success || !Array.isArray(res.voxels) || !res.voxels.length) {
    model.value = null
    return
  }
  const W = Math.max(1, res.sizeX | 0)
  const H = Math.max(1, res.sizeY | 0)
  const D = Math.max(1, res.sizeZ | 0)
  const flat = res.voxels
  const n = flat.length >> 2

  // 带填充的整数键：避免相邻查询越界与键冲突
  const Wp = W + 2
  const Hp = H + 2
  const keyOf = (x, y, z) => x + 1 + (y + 1) * Wp + (z + 1) * Wp * Hp

  const voxels = new Array(n)
  const occ = new Set()
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    const x = flat[j]
    const y = flat[j + 1]
    const z = flat[j + 2]
    voxels[i] = { x, y, z, idx: flat[j + 3], surface: false }
    occ.add(keyOf(x, y, z))
  }

  // 表面标记：至少有一个方向为空则位于表面（内部体素无需绘制）
  const stepX = 1
  const stepY = Wp
  const stepZ = Wp * Hp
  for (let i = 0; i < n; i++) {
    const v = voxels[i]
    const k = keyOf(v.x, v.y, v.z)
    if (
      !occ.has(k + stepX) ||
      !occ.has(k - stepX) ||
      !occ.has(k + stepY) ||
      !occ.has(k - stepY) ||
      !occ.has(k + stepZ) ||
      !occ.has(k - stepZ)
    ) {
      v.surface = true
    }
  }

  model.value = {
    width: W,
    height: H,
    depth: D,
    voxels,
    occ,
    keyOf,
    total: W * H * D,
    nonAir: n,
    palette: res.palette || []
  }

  // 层高滑块校正
  if (sliceY.value > H - 1) sliceY.value = H - 1
  if (sliceY.value < 0) sliceY.value = 0
  capFlag.value = false
}

/* ---------- 主绘制（手写 3D 投影） ---------- */
function render() {
  if (!ctx || !canvasEl.value) return
  const el = canvasEl.value
  const cssW = el.clientWidth || 1
  const cssH = el.clientHeight || 1
  viewW = cssW
  viewH = cssH
  dpr = Math.min(2, window.devicePixelRatio || 1)
  const bw = Math.round(cssW * dpr)
  const bh = Math.round(cssH * dpr)
  if (el.width !== bw || el.height !== bh) {
    el.width = bw
    el.height = bh
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.fillStyle = rgba(theme.surface, 1)
  ctx.fillRect(0, 0, viewW, viewH)

  const m = model.value
  if (!m || !m.voxels.length) return

  // 旋转参数
  const cy = Math.cos(yaw.value)
  const sy = Math.sin(yaw.value)
  const cp = Math.cos(pitch.value)
  const sp = Math.sin(pitch.value)

  // 绕 Y 轴 yaw、再绕 X 轴 pitch
  function rotP(x, y, z) {
    const x1 = x * cy + z * sy
    const z1 = -x * sy + z * cy
    const y2 = y * cp - z1 * sp
    const z2 = y * sp + z1 * cp
    return [x1, y2, z2]
  }

  const cxModel = (m.width - 1) / 2
  const cyModel = (m.height - 1) / 2
  const czModel = (m.depth - 1) / 2
  const modelSize = Math.max(1, m.width, m.height, m.depth)
  const camDist = modelSize * 2.6 + 8
  const fit = Math.min(viewW, viewH) / (modelSize * 1.85)
  const unit = Math.max(0.4, fit * zoom.value)

  // 投影：中心化模型坐标 -> 屏幕坐标
  function toScreen(rx, ry, rz) {
    let sx = rx
    let syy = ry
    if (projection.value === 'perspective') {
      const denom = camDist - rz
      const f = camDist / (denom > 0.01 ? denom : 0.01)
      sx *= f
      syy *= f
    }
    return { x: viewW / 2 + sx * unit + pan.x, y: viewH / 2 - syy * unit + pan.y }
  }

  // 选取待绘制体素：切片模式只看单层（按 Y），否则只画表面
  let list
  if (sliceMode.value) {
    list = m.voxels.filter((v) => v.y === sliceY.value)
  } else {
    list = m.voxels.filter((v) => v.surface)
  }

  // 性能保护：体素过多时退化为仅顶面
  let topOnly = false
  if (list.length > MAX_RENDER_VOXELS) {
    topOnly = true
    capFlag.value = true
  } else if (capFlag.value) {
    capFlag.value = false
  }

  // 计算旋转后中心与深度（用于画家算法排序）
  const items = []
  for (const v of list) {
    const r = rotP(v.x - cxModel, cyModel - v.y, v.z - czModel)
    items.push({ v, rz: r[2] })
  }
  items.sort((a, b) => a.rz - b.rz) // 远（小 z）先画

  const colors = paletteColors.value
  ctx.lineWidth = 1
  ctx.lineJoin = 'round'

  for (const it of items) {
    const v = it.v
    const base = colors[v.idx] || '#8a8f98'
    for (const face of CUBE_FACES) {
      // 仅顶面模式
      if (topOnly && !(face.n[0] === 0 && face.n[1] === 1 && face.n[2] === 0)) continue
      // 被相邻体素遮挡的面跳过（切片模式除外）
      if (!sliceMode.value && !topOnly) {
        const nx = v.x + face.n[0]
        const ny = v.y + face.n[1]
        const nz = v.z + face.n[2]
        if (
          nx >= 0 && nx < m.width &&
          ny >= 0 && ny < m.height &&
          nz >= 0 && nz < m.depth &&
          m.occ.has(m.keyOf(nx, ny, nz))
        ) {
          continue
        }
      }
      // 背面剔除
      const rn = rotP(face.n[0], face.n[1], face.n[2])
      if (rn[2] <= 0.0001) continue
      // 按面朝向做明暗
      const lambert = Math.max(0, rn[0] * LIGHT[0] + rn[1] * LIGHT[1] + rn[2] * LIGHT[2])
      const k = 0.42 + 0.58 * lambert

      // 投影四角
      const p0 = toScreen(v.x + face.c[0][0] - cxModel, cyModel - (v.y + face.c[0][1]), v.z + face.c[0][2] - czModel)
      const p1 = toScreen(v.x + face.c[1][0] - cxModel, cyModel - (v.y + face.c[1][1]), v.z + face.c[1][2] - czModel)
      const p2 = toScreen(v.x + face.c[2][0] - cxModel, cyModel - (v.y + face.c[2][1]), v.z + face.c[2][2] - czModel)
      const p3 = toScreen(v.x + face.c[3][0] - cxModel, cyModel - (v.y + face.c[3][1]), v.z + face.c[3][2] - czModel)

      ctx.beginPath()
      ctx.moveTo(p0.x, p0.y)
      ctx.lineTo(p1.x, p1.y)
      ctx.lineTo(p2.x, p2.y)
      ctx.lineTo(p3.x, p3.y)
      ctx.closePath()
      ctx.fillStyle = shade(base, k)
      ctx.fill()
      if (gridLines.value) {
        ctx.strokeStyle = rgba(theme.surface, 0.5)
        ctx.stroke()
      }
    }
  }
}

/* ---------- 交互：拖拽旋转 / 右键平移 / 滚轮缩放 ---------- */
const drag = reactive({ active: false, mode: '', lx: 0, ly: 0 })
const ZOOM_MIN = 0.3
const ZOOM_MAX = 4

function onDown(e) {
  drag.active = true
  drag.mode = e.button === 2 ? 'pan' : 'rotate'
  drag.lx = e.offsetX
  drag.ly = e.offsetY
}

function onMove(e) {
  if (!drag.active) return
  const dx = e.offsetX - drag.lx
  const dy = e.offsetY - drag.ly
  drag.lx = e.offsetX
  drag.ly = e.offsetY
  if (drag.mode === 'pan') {
    pan.x += dx
    pan.y += dy
  } else {
    yaw.value += dx * 0.01
    pitch.value = Math.max(-1.5, Math.min(1.5, pitch.value + dy * 0.01))
  }
  scheduleRender()
}

function onUp() {
  drag.active = false
}

function onLeave() {
  drag.active = false
}

function onWheel(e) {
  const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12
  zoom.value = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoom.value * factor))
  scheduleRender()
}

function resetView() {
  yaw.value = 0.5
  pitch.value = 0.35
  zoom.value = 1
  pan.x = 0
  pan.y = 0
  scheduleRender()
}

/* ---------- 打开 / 关闭投影文件 ---------- */
async function openFile() {
  const api = window.electronAPI
  if (!api || typeof api.openFilePicker !== 'function' || typeof api.schematicOpen !== 'function') {
    flash(tt('lab.schem.failed'))
    return
  }
  busy.value = true
  try {
    const files = await api.openFilePicker([
      { name: tt('lab.schem.fileFilter'), extensions: ['litematic', 'schematic', 'schem', 'nbt', 'snbt'] },
      { name: tt('lab.schem.fileFilterAll'), extensions: ['*'] }
    ])
    if (!files || !files.length) return
    await loadFile(files[0])
  } catch (e) {
    flash(tt('lab.schem.failed'))
  } finally {
    busy.value = false
  }
}

async function loadFile(filePath) {
  const api = window.electronAPI
  const res = await api.schematicOpen(filePath)
  if (!res || res.success === false) {
    info.value = null
    model.value = null
    flash(res && res.message ? res.message : tt('lab.schem.failed'))
    scheduleRender()
    return
  }
  info.value = res
  sliceMode.value = false
  sliceY.value = 0
  buildModel()
  resetView()
  scheduleRender()
}

function clearFile() {
  info.value = null
  model.value = null
  sliceMode.value = false
  sliceY.value = 0
  capFlag.value = false
  scheduleRender()
}

/* ---------- 提示条 ---------- */
let noticeTimer = 0
function flash(msg) {
  notice.value = msg
  clearTimeout(noticeTimer)
  noticeTimer = setTimeout(() => {
    notice.value = ''
  }, 2400)
}

/* ---------- 生命周期 ---------- */
onMounted(() => {
  readTheme()
  ctx = canvasEl.value.getContext('2d')
  if (wrapEl.value && typeof ResizeObserver !== 'undefined') {
    ro = new ResizeObserver(() => scheduleRender())
    ro.observe(wrapEl.value)
  }
  window.addEventListener('resize', scheduleRender)
  scheduleRender()
})

onBeforeUnmount(() => {
  if (rafId) cancelAnimationFrame(rafId)
  clearTimeout(noticeTimer)
  if (ro) ro.disconnect()
  window.removeEventListener('resize', scheduleRender)
})

/* ---------- 监听 ---------- */
// 视角 / 图层 / 投影变化：重绘
watch(
  () => [projection.value, gridLines.value, sliceMode.value, sliceY.value, yaw.value, pitch.value, zoom.value, pan.x, pan.y],
  () => scheduleRender()
)
</script>

<style scoped>
.schem-tool {
  display: flex;
  flex-direction: column;
  gap: 12px;
  color: var(--text);
  min-height: 0;
}

/* ---------- 工具栏 ---------- */
.st-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 10px;
}
.st-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.st-field-grow {
  flex: 1;
  min-width: 200px;
}
.st-field-slider {
  min-width: 120px;
}
.st-label {
  font-size: 12px;
  color: var(--text-muted);
}
.st-file {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 1;
  min-width: 0;
}
.st-file-name {
  font-size: 13px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.st-badge {
  flex: 0 0 auto;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11px;
  text-transform: uppercase;
  background: var(--accent-soft);
  border: 1px solid var(--accent);
  color: var(--text);
}
.st-mono {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}
.st-seg {
  display: inline-flex;
  gap: 6px;
}
.st-seg-full {
  width: 100%;
}
.st-seg-full .st-seg-btn {
  flex: 1;
}

/* ---------- 主体布局 ---------- */
.st-main {
  display: flex;
  gap: 12px;
  min-height: 420px;
  height: 62vh;
}
.st-canvas-wrap {
  position: relative;
  flex: 1;
  min-width: 0;
  border: 1px solid rgba(var(--border-rgb), 0.8);
  border-radius: 10px;
  overflow: hidden;
  background: rgba(var(--surface-rgb), 0.6);
}
.st-canvas {
  display: block;
  width: 100%;
  height: 100%;
  cursor: grab;
}
.st-canvas:active {
  cursor: grabbing;
}
.st-empty {
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  font-size: 13px;
  color: var(--text-muted);
  pointer-events: none;
}
.st-cap {
  position: absolute;
  top: 10px;
  left: 10px;
  padding: 4px 10px;
  border-radius: 999px;
  font-size: 11px;
  color: var(--text);
  background: rgba(var(--surface-alt-rgb), 0.9);
  border: 1px solid rgba(var(--border-rgb), 0.9);
  pointer-events: none;
}
.st-trunc {
  position: absolute;
  top: 10px;
  right: 10px;
  padding: 4px 10px;
  border-radius: 999px;
  font-size: 11px;
  color: var(--text);
  background: rgba(var(--surface-alt-rgb), 0.9);
  border: 1px solid rgba(var(--border-rgb), 0.9);
  pointer-events: none;
}
.st-notice {
  position: absolute;
  top: 10px;
  left: 50%;
  transform: translateX(-50%);
  padding: 5px 12px;
  border-radius: 999px;
  font-size: 12px;
  background: var(--accent-soft);
  border: 1px solid var(--accent);
  color: var(--text);
  max-width: 80%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.st-legend {
  position: absolute;
  left: 10px;
  bottom: 10px;
  font-size: 11px;
  pointer-events: none;
}
.st-muted {
  color: var(--text-muted);
}

/* ---------- 侧栏 ---------- */
.st-side {
  width: 260px;
  flex: 0 0 260px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  overflow-y: auto;
}
.st-group {
  border: 1px solid rgba(var(--border-rgb), 0.8);
  border-radius: 10px;
  padding: 10px;
  background: rgba(var(--surface-alt-rgb), 0.5);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.st-group-title {
  font-size: 12px;
  color: var(--text-muted);
}
.st-colors {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 260px;
  overflow-y: auto;
}
.st-block-row {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
}
.st-block-dot {
  width: 12px;
  height: 12px;
  flex: 0 0 12px;
  border-radius: 3px;
  border: 1px solid rgba(var(--border-rgb), 0.8);
}
.st-block-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.st-block-count {
  flex: 0 0 auto;
  color: var(--text-muted);
}
.st-stats {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 8px;
  border-radius: 8px;
  background: rgba(var(--surface-rgb), 0.6);
  border: 1px solid rgba(var(--border-rgb), 0.6);
}
.st-kv {
  display: flex;
  justify-content: space-between;
  font-size: 12px;
}
</style>
