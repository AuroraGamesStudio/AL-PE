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
 *  - 渲染层使用开源 three.js（MIT）：InstancedMesh 体素 + 实时光照 + 抗锯齿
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

/* ---------- 3D 渲染基础设施（three.js） ---------- */
const wrapEl = ref(null)
const canvasEl = ref(null)
let renderer = null
let scene = null
let camera = null
let cameraPersp = null
let cameraOrtho = null
let voxelMesh = null
let gridHelper = null
let ro = null
let viewW = 1
let viewH = 1
let sceneReady = false
let glFailed = false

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

/* ---------- 渲染上限 ---------- */
const MAX_INSTANCES = 400000 // 单次实例化绘制的体素上限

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

/* ---------- three.js 场景 ----------
 * three.js 只在打开投影工坊时按需加载，避免拖慢启动器冷启动。
 */
let THREE = null
let boxGeometry = null

async function initThree() {
  const canvas = canvasEl.value
  if (!canvas || renderer) return
  try {
    THREE = await import('three')
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
  } catch (e) {
    glFailed = true
    flash(tt('lab.schem.failed'))
    return
  }
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1))
  renderer.outputColorSpace = THREE.SRGBColorSpace

  boxGeometry = new THREE.BoxGeometry(1, 1, 1)
  viewDir = new THREE.Vector3()
  viewRight = new THREE.Vector3()
  viewUp = new THREE.Vector3()
  camTarget = new THREE.Vector3()
  WORLD_UP = new THREE.Vector3(0, 1, 0)

  scene = new THREE.Scene()
  scene.background = new THREE.Color(`rgb(${theme.surface})`)

  cameraPersp = new THREE.PerspectiveCamera(45, 1, 0.1, 6000)
  cameraOrtho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 6000)
  camera = cameraOrtho

  // 环境光 + 半球光保证暗面不死黑，两盏平行光塑造方块明暗
  scene.add(new THREE.AmbientLight(0xffffff, 0.6))
  scene.add(new THREE.HemisphereLight(0xffffff, 0x2a2f3a, 0.45))

  const keyLight = new THREE.DirectionalLight(0xffffff, 1.25)
  keyLight.position.set(0.55, 1, 0.4)
  scene.add(keyLight)

  const fillLight = new THREE.DirectionalLight(0xffffff, 0.4)
  fillLight.position.set(-0.7, 0.35, -0.6)
  scene.add(fillLight)

  sceneReady = true

  // three.js 加载完成前若已打开文件，这里补建网格
  rebuildVoxelMesh()
  scheduleRender()
}

function disposeVoxelMesh() {
  if (!voxelMesh) return
  scene.remove(voxelMesh)
  voxelMesh.material.dispose()
  voxelMesh = null
}

function disposeGrid() {
  if (!gridHelper) return
  scene.remove(gridHelper)
  gridHelper.geometry.dispose()
  gridHelper.material.dispose()
  gridHelper = null
}

// 按当前模型 / 切片重建实例化体素
function rebuildVoxelMesh() {
  if (!sceneReady) return
  disposeVoxelMesh()
  disposeGrid()
  const m = model.value
  if (!m || !m.voxels.length) {
    capFlag.value = false
    return
  }

  // 切片模式只看单层（按 Y），否则只画表面方块
  let list = sliceMode.value
    ? m.voxels.filter((v) => v.y === sliceY.value)
    : m.voxels.filter((v) => v.surface)
  if (list.length > MAX_INSTANCES) {
    list = list.slice(0, MAX_INSTANCES)
    capFlag.value = true
  } else {
    capFlag.value = false
  }
  if (!list.length) return

  const material = new THREE.MeshLambertMaterial({ color: 0xffffff })
  const mesh = new THREE.InstancedMesh(boxGeometry, material, list.length)
  mesh.instanceMatrix.setUsage(THREE.StaticDrawUsage)

  const cx = (m.width - 1) / 2
  const cy = (m.height - 1) / 2
  const cz = (m.depth - 1) / 2
  const matrix = new THREE.Matrix4()
  const color = new THREE.Color()
  const colors = paletteColors.value

  for (let i = 0; i < list.length; i++) {
    const v = list[i]
    matrix.makeTranslation(v.x - cx, v.y - cy, v.z - cz)
    mesh.setMatrixAt(i, matrix)
    color.set(colors[v.idx] || '#8a8f98')
    mesh.setColorAt(i, color)
  }
  mesh.instanceMatrix.needsUpdate = true
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
  scene.add(mesh)
  voxelMesh = mesh

  // 地面网格：一格对应一个方块
  const span = Math.max(m.width, m.depth, 1)
  const divisions = Math.max(1, Math.min(128, Math.round(span)))
  const grid = new THREE.GridHelper(span, divisions, 0x66718a, 0x3a4150)
  grid.position.set(0, -(m.height - 1) / 2 - 0.75, 0)
  grid.material.opacity = 0.45
  grid.material.transparent = true
  grid.visible = gridLines.value
  scene.add(grid)
  gridHelper = grid
}

/* ---------- 相机 ---------- */
let viewDir = null
let viewRight = null
let viewUp = null
let camTarget = null
let WORLD_UP = null

function updateCamera() {
  const m = model.value
  const size = m ? Math.max(m.width, m.height, m.depth, 1) : 8
  const aspect = viewW / Math.max(1, viewH)

  viewDir.set(
    Math.sin(yaw.value) * Math.cos(pitch.value),
    Math.sin(pitch.value),
    Math.cos(yaw.value) * Math.cos(pitch.value)
  )
  if (viewDir.lengthSq() < 1e-6) viewDir.set(0, 0, 1)
  viewDir.normalize()

  viewRight.crossVectors(WORLD_UP, viewDir)
  if (viewRight.lengthSq() < 1e-6) viewRight.set(1, 0, 0)
  viewRight.normalize()
  viewUp.crossVectors(viewDir, viewRight).normalize()

  camTarget.set(0, 0, 0)
  let worldPerPixel

  if (projection.value === 'perspective') {
    const dist = (size * 1.9 + 8) / Math.max(0.2, zoom.value)
    camera = cameraPersp
    camera.fov = 45
    camera.aspect = aspect
    camera.near = Math.max(0.05, dist * 0.01)
    camera.far = dist * 6 + size * 4
    worldPerPixel = (2 * dist * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) / Math.max(1, viewH)
    camera.updateProjectionMatrix()
    camTarget.addScaledVector(viewRight, -pan.x * worldPerPixel)
    camTarget.addScaledVector(viewUp, pan.y * worldPerPixel)
    camera.position.copy(camTarget).addScaledVector(viewDir, dist)
    camera.lookAt(camTarget)
  } else {
    const dist = size * 2.6 + 12
    camera = cameraOrtho
    const frustumH = (size * 1.25 + 3) / Math.max(0.2, zoom.value)
    const frustumW = frustumH * aspect
    camera.left = -frustumW / 2
    camera.right = frustumW / 2
    camera.top = frustumH / 2
    camera.bottom = -frustumH / 2
    camera.near = 0.1
    camera.far = dist * 4 + size * 4
    worldPerPixel = frustumH / Math.max(1, viewH)
    camera.updateProjectionMatrix()
    camTarget.addScaledVector(viewRight, -pan.x * worldPerPixel)
    camTarget.addScaledVector(viewUp, pan.y * worldPerPixel)
    camera.position.copy(camTarget).addScaledVector(viewDir, dist)
    camera.lookAt(camTarget)
  }
}

/* ---------- 主绘制 ---------- */
function render() {
  if (!sceneReady || glFailed) return
  const el = canvasEl.value
  if (!el) return
  const cssW = el.clientWidth || 1
  const cssH = el.clientHeight || 1
  if (cssW !== viewW || cssH !== viewH) {
    viewW = cssW
    viewH = cssH
    renderer.setSize(cssW, cssH, false)
  }
  readTheme()
  scene.background = new THREE.Color(`rgb(${theme.surface})`)
  if (gridHelper) gridHelper.visible = gridLines.value
  updateCamera()
  renderer.render(scene, camera)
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
function onWindowResize() {
  viewW = 0
  viewH = 0
  scheduleRender()
}

onMounted(() => {
  readTheme()
  initThree()
  if (wrapEl.value && typeof ResizeObserver !== 'undefined') {    ro = new ResizeObserver(() => {
      viewW = 0
      viewH = 0
      scheduleRender()
    })
    ro.observe(wrapEl.value)
  }
  window.addEventListener('resize', onWindowResize)
  scheduleRender()
})

onBeforeUnmount(() => {
  if (rafId) cancelAnimationFrame(rafId)
  clearTimeout(noticeTimer)
  if (ro) ro.disconnect()
  window.removeEventListener('resize', onWindowResize)
  disposeVoxelMesh()
  disposeGrid()
  if (renderer) {
    renderer.dispose()
    renderer = null
  }
  sceneReady = false
})

/* ---------- 监听 ---------- */
// 新模型 / 切片变化：重建实例化体素
watch(
  () => model.value,
  () => {
    rebuildVoxelMesh()
    scheduleRender()
  }
)
watch(
  () => [sliceMode.value, sliceY.value],
  () => {
    rebuildVoxelMesh()
    scheduleRender()
  }
)
// 视角 / 投影 / 网格变化：只更新相机
watch(
  () => [projection.value, gridLines.value, yaw.value, pitch.value, zoom.value, pan.x, pan.y],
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
