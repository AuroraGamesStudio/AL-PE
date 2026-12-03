<template>
  <div class="seedmap-tool">
    <!-- ==================== 顶部工具栏 ==================== -->
    <div class="sm-toolbar">
      <label class="sm-field sm-field-seed">
        <span class="sm-label">{{ tt('lab.seed.seedLabel') }}</span>
        <TextBox
          class="sm-mono"
          :Text="seedInput"
          :PlaceholderText="tt('lab.seed.seedPlaceholder')"
          @update:Text="seedInput = $event"
          @change="onSeedChange"
        />
      </label>
      <Button :Content="tt('lab.seed.random')" @Click="randomSeed" />
      <Button :Content="tt('lab.seed.copySeed')" @Click="copySeed" />

      <div class="sm-seg">
        <Button
          v-for="d in DIMENSIONS"
          :key="d.id"
          :Style="dimension === d.id ? 'AccentButtonStyle' : 'SubtleButtonStyle'"
          :Content="nameOf(d, locale)"
          @Click="switchDimension(d.id)"
        />
      </div>

      <div class="sm-spacer"></div>

      <!-- 版本选择 -->
      <label class="sm-field sm-field-select">
        <span class="sm-label">{{ tt('lab.seed.version') }}</span>
        <ComboBox
          :ItemsSource="SEED_MAP_VERSIONS"
          :SelectedValue="gameVersion"
          @SelectionChanged="e => gameVersion = e.AddedItems[0]"
        />
      </label>

      <!-- 高度层 -->
      <label v-if="dimension === 'overworld'" class="sm-field sm-field-select">
        <span class="sm-label">{{ tt('lab.seed.elevation') }}</span>
        <ComboBox
          :ItemsSource="[
            { label: tt('lab.seed.elevation.surface'), value: 128 },
            { label: tt('lab.seed.elevation.shallow'), value: 16 },
            { label: tt('lab.seed.elevation.deep'), value: -32 }
          ]"
          DisplayMemberPath="label"
          SelectedValuePath="value"
          :SelectedValue="elevation"
          @SelectionChanged="e => elevation = e.AddedItems[0].value"
        />
      </label>

      <div class="sm-zoom-group">
        <Button Content="-" v-bind="{ 'ToolTipService.ToolTip': tt('lab.seed.zoomOut') }" @Click="zoomBy(1 / 1.4)" />
        <span class="sm-zoom-text sm-mono">{{ zoom.toFixed(1) }}x</span>
        <Button Content="+" v-bind="{ 'ToolTipService.ToolTip': tt('lab.seed.zoomIn') }" @Click="zoomBy(1.4)" />
        <Button :Content="tt('lab.seed.resetView')" @Click="resetView" />
      </div>

      <!-- 分享按钮 -->
      <Button
        v-bind="{ 'ToolTipService.ToolTip': tt('lab.seed.shareTooltip') }"
        :Content="tt('lab.seed.share')"
        @Click="shareMap"
      />
    </div>

    <!-- ==================== 主体 ==================== -->
    <div class="sm-main">
      <div ref="wrapEl" class="sm-canvas-wrap">
        <canvas
          ref="canvasEl"
          class="sm-canvas"
          @mousedown="onDown"
          @mousemove="onMove"
          @mouseup="onUp"
          @mouseleave="onLeave"
          @wheel.prevent="onWheel"
          @contextmenu.prevent
        ></canvas>

        <!-- 悬停信息 -->
        <div v-if="hoverInfo" class="sm-hover sm-mono">
          <span>X {{ hoverInfo.x }} Z {{ hoverInfo.z }}</span>
          <span class="sm-dot" :style="{ background: hoverInfo.biome.color }"></span>
          <span>{{ nameOf(hoverInfo.biome, locale) }}</span>
        </div>

        <!-- 结构信息气泡 -->
        <div v-if="bubble" class="sm-bubble" :style="bubbleStyle">
          <div class="sm-bubble-head">
            <span class="sm-swatch" :style="{ background: bubble.color }"></span>
            <span class="sm-bubble-title">{{ nameOf(bubble.def, locale) }}</span>
            <HyperlinkButton class="sm-bubble-close" Padding="0" Content="×" @Click="bubble = null" />
          </div>
          <div class="sm-bubble-row sm-mono">X {{ bubble.x }} / Z {{ bubble.z }}</div>
          <div class="sm-bubble-row sm-muted">
            {{ tt('lab.seed.distance') }} {{ Math.round(bubble.dist) }}
          </div>
        </div>

        <!-- 提示条 -->
        <div v-if="notice" class="sm-notice">{{ notice }}</div>
      </div>

      <!-- ==================== 侧栏 ==================== -->
      <aside class="sm-side">
        <div class="sm-group">
          <div class="sm-group-title">{{ tt('lab.seed.layers') }}</div>
          <CheckBox
            class="sm-check"
            :IsChecked="layers.biome"
            :Content="tt('lab.seed.layer.biome')"
            @update:IsChecked="layers.biome = $event === true"
          />
          <CheckBox
            class="sm-check"
            :IsChecked="layers.terrain"
            :IsEnabled="terrainSupported"
            :Content="tt('lab.seed.layer.terrain')"
            @update:IsChecked="layers.terrain = $event === true"
          />
          <CheckBox
            class="sm-check"
            :IsChecked="layers.contours"
            :Content="tt('lab.seed.layer.contours')"
            @update:IsChecked="layers.contours = $event === true"
          />
          <CheckBox
            class="sm-check"
            :IsChecked="layers.structures"
            :Content="tt('lab.seed.layer.structures')"
            @update:IsChecked="layers.structures = $event === true"
          />
          <CheckBox
            class="sm-check"
            :IsChecked="layers.ores"
            :Content="tt('lab.seed.layer.ores')"
            @update:IsChecked="layers.ores = $event === true"
          />
          <CheckBox
            class="sm-check"
            :IsChecked="layers.slime"
            :Content="tt('lab.seed.layer.slime')"
            @update:IsChecked="layers.slime = $event === true"
          />
          <CheckBox
            class="sm-check"
            :IsChecked="layers.grid"
            :Content="tt('lab.seed.layer.grid')"
            @update:IsChecked="layers.grid = $event === true"
          />
          <CheckBox
            class="sm-check"
            :IsChecked="layers.spawn"
            :Content="tt('lab.seed.layer.spawn')"
            @update:IsChecked="layers.spawn = $event === true"
          />
          <CheckBox
            class="sm-check"
            :IsChecked="layers.highlight"
            :Content="tt('lab.seed.layer.highlight')"
            @update:IsChecked="layers.highlight = $event === true"
          />
        </div>

        <!-- 群系高亮选择器 -->
        <div v-if="layers.highlight" class="sm-group">
          <div class="sm-group-title">
            <span>{{ tt('lab.seed.biomeHighlight') }}</span>
            <span class="sm-mini-actions">
              <HyperlinkButton class="sm-link" Padding="0" :Content="tt('lab.seed.selectAll')" @Click="selectAllBiomes" />
              <HyperlinkButton class="sm-link" Padding="0" :Content="tt('lab.seed.invert')" @Click="invertBiomes" />
              <HyperlinkButton class="sm-link" Padding="0" :Content="tt('lab.seed.clear')" @Click="clearBiomes" />
            </span>
          </div>
          <!-- 搜索框 -->
          <TextBox
            class="sm-biome-search"
            :Text="biomeSearch"
            :PlaceholderText="tt('lab.seed.searchBiomes')"
            @update:Text="biomeSearch = $event"
          />
          <div class="sm-list">
            <template v-for="grp in visibleBiomeGroups" :key="grp.category">
              <div class="sm-cat-title">{{ categoryLabel(grp.category) }}</div>
              <label
                v-for="b in grp.biomes"
                :key="b.id"
                class="sm-list-row"
                :class="{ 'sm-biome-active': highlightedBiomes.includes(b.id) }"
                @click="toggleBiome(b.id)"
              >
                <span @click.stop>
                  <CheckBox
                    :IsChecked="biomeCheck[b.id]"
                    @update:IsChecked="biomeCheck[b.id] = $event === true"
                  />
                </span>
                <span class="sm-swatch" :style="{ background: b.color }"></span>
                <span class="sm-list-name">{{ nameOf(b, locale) }}</span>
              </label>
            </template>
            <div v-if="visibleBiomeGroups.length === 0" class="sm-muted sm-empty">
              {{ tt('lab.seed.noBiomes') }}
            </div>
          </div>
        </div>

        <div class="sm-group">
          <div class="sm-group-title">
            <span>{{ tt('lab.seed.structures') }}</span>
            <span class="sm-mini-actions">
              <HyperlinkButton class="sm-link" Padding="0" :Content="tt('lab.seed.selectAll')" @Click="toggleAllStructures(true)" />
              <HyperlinkButton class="sm-link" Padding="0" :Content="tt('lab.seed.clearAll')" @Click="toggleAllStructures(false)" />
            </span>
          </div>
          <div class="sm-list">
            <label v-for="s in listStructures" :key="s.id" class="sm-list-row">
              <CheckBox :IsChecked="structureOn[s.id]" @update:IsChecked="structureOn[s.id] = $event === true" />
              <span class="sm-swatch" :style="{ background: s.color }"></span>
              <span class="sm-list-name">{{ nameOf(s, locale) }}</span>
            </label>
          </div>
        </div>

        <div v-if="layers.ores" class="sm-group">
          <div class="sm-group-title">{{ tt('lab.seed.ores') }}</div>
          <div class="sm-list">
            <label v-for="o in dimOres" :key="o.id" class="sm-list-row">
              <CheckBox :IsChecked="oreOn[o.id]" @update:IsChecked="oreOn[o.id] = $event === true" />
              <span class="sm-swatch" :style="{ background: o.color }"></span>
              <span class="sm-list-name">{{ nameOf(o, locale) }}</span>
              <span class="sm-muted sm-tiny sm-mono">{{ o.yRange[0] }}~{{ o.yRange[1] }}</span>
            </label>
            <div v-if="!dimOres.length" class="sm-muted sm-empty">{{ tt('lab.seed.none') }}</div>
          </div>
        </div>

        <!-- 种子历史 -->
        <div class="sm-group">
          <div class="sm-group-title">
            <span>{{ tt('lab.seed.history') }}</span>
            <HyperlinkButton
              v-if="history.length > 0"
              class="sm-link"
              Padding="0"
              :Content="tt('lab.seed.historyClear')"
              @Click="clearHistory"
            />
          </div>
          <div class="sm-list sm-history-list">
            <div
              v-for="h in history"
              :key="h.id"
              class="sm-history-item"
              @click="loadFromHistory(h)"
            >
              <span class="sm-h-seed sm-mono">{{ h.seed }}</span>
              <span v-if="h.gameVersion" class="sm-h-ver sm-tiny sm-muted">{{ h.gameVersion }}</span>
              <span @click.stop>
                <HyperlinkButton
                  class="sm-history-del"
                  Padding="0"
                  Content="×"
                  ToolTipService.ToolTip="删除"
                  @Click="removeHistoryEntry(h.id)"
                />
              </span>
            </div>
            <div v-if="history.length === 0" class="sm-muted sm-empty">
              {{ tt('lab.seed.historyEmpty') }}
            </div>
          </div>
        </div>

        <div class="sm-group">
          <div class="sm-group-title">{{ tt('lab.seed.coords') }}</div>
          <div class="sm-kv sm-mono">
            <span class="sm-muted">{{ tt('lab.seed.center') }}</span>
            <span>{{ Math.round(center.x) }} / {{ Math.round(center.z) }}</span>
          </div>
          <div class="sm-row">
            <Button :Content="tt('lab.seed.copyCoords')" @Click="copyCoords" />
            <Button :Content="tt('lab.seed.openChunkbase')" @Click="openChunkbase" />
          </div>
        </div>
      </aside>
    </div>

    <!-- ==================== 底部状态 ==================== -->
    <div class="sm-status">
      <span class="sm-muted">{{ tt('lab.seed.hint') }}</span>
      <span class="sm-spacer"></span>
      <span class="sm-muted sm-tiny">{{ tt('lab.seed.performance') }}</span>
    </div>
  </div>
</template>

<script setup>
/**
 * SeedMapTool —— 启动器内可交互的种子地图（canvas 2D 自制实现）
 *
 * 功能对标 Axolotl Launcher 的种子地图：结构定位、群系底图、矿物层、
 * 史莱姆区块、地形估算、等高线、群系高亮、版本选择、高度层切换、
 * 分享链接、种子历史等。
 * 群系与矿物为确定性近似模型（详见 src/services/seedmap.js）。
 */
import { ref, reactive, computed, watch, onMounted, onBeforeUnmount } from 'vue'
import { t, locale } from '../../i18n.js'
import { zh as labZh, en as labEn } from '../../locales/lab-world.js'
import {
  DIMENSIONS,
  ORE_LAYERS,
  BIOME_CATEGORIES,
  biomeGroups,
  structuresForDimension,
  oresForDimension,
  structurePositions,
  isSlimeChunk,
  biomeAt,
  oreDensityAt,
  terrainHeight,
  isBiomeHighlighted,
  applyBiomeHighlight,
  normalizeSeed,
  nameOf,
  SEED_MAP_VERSIONS,
  loadSeedMapHistory,
  removeSeedMapHistoryEntry,
  clearSeedMapHistory,
  recordSeedMapHistory,
  buildSeedMapShareQuery
} from '../../services/seedmap.js'

/* ---------- 组件接口 ---------- */
const props = defineProps({
  initialSeed: { type: String, default: '' }
})
const emit = defineEmits(['update:seed'])

/* ---------- 本地文案 ---------- */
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

/* ---------- 基础常量 ---------- */
const BASE_PX_PER_BLOCK = 0.09
const ZOOM_MIN = 1
const ZOOM_MAX = 8
const BIOME_STEPS = [16, 32, 64, 128, 256, 512]
const GRID_STEPS = [16, 32, 64, 128, 256, 512, 1024, 2048, 4096]
const MAX_MARKERS = 6000
const ELEVATIONS = [128, 16, -32]
const CONTOUR_INTERVALS = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9]

/* ---------- DOM refs ---------- */
const wrapEl = ref(null)
const canvasEl = ref(null)
let ctx = null
let ro = null
let viewW = 0
let viewH = 0
let dpr = 1

/* ---------- 响应式状态 ---------- */
const seedInput = ref(props.initialSeed || 'AllayLauncher')
const dimension = ref('overworld')
const zoom = ref(1)
const center = reactive({ x: 0, z: 0 })
const gameVersion = ref(SEED_MAP_VERSIONS[0])
const elevation = ref(128)

const layers = reactive({
  biome: true,
  terrain: false,
  contours: false,
  structures: true,
  ores: false,
  slime: false,
  grid: true,
  spawn: true,
  highlight: false
})

const structureOn = reactive({})
const oreOn = reactive({})

// 群系高亮
const highlightedBiomes = ref([])
const biomeCheck = reactive({})
const biomeSearch = ref('')

// 种子历史
const history = ref([])

const hoverInfo = ref(null)
const bubble = ref(null)
const notice = ref('')

const seedBig = computed(() => normalizeSeed(seedInput.value || '0'))
const listStructures = computed(() => structuresForDimension(dimension.value).filter((s) => s.id !== 'slime_chunk'))
const dimOres = computed(() => oresForDimension(dimension.value))
const terrainSupported = computed(() => dimension.value !== 'nether')

// 群系分组（带搜索过滤）
const biomeGroupsData = computed(() => biomeGroups(dimension.value))
const visibleBiomeGroups = computed(() => {
  const q = biomeSearch.value.trim().toLocaleLowerCase()
  if (!q) return biomeGroupsData.value
  return biomeGroupsData.value
    .map((g) => ({
      ...g,
      biomes: g.biomes.filter((b) => `${b.id} ${nameOf(b, locale.value)}`.toLocaleLowerCase().includes(q))
    }))
    .filter((g) => g.biomes.length > 0)
})

/* ---------- 主题色 ---------- */
const theme = reactive({
  surface: '18, 20, 26',
  surfaceAlt: '26, 29, 37',
  border: '58, 63, 74',
  text: '237, 237, 242',
  textMuted: '154, 160, 174',
  accent: '#4C8BF5'
})

function readTheme() {
  if (!wrapEl.value || typeof getComputedStyle !== 'function') return
  const cs = getComputedStyle(wrapEl.value)
  const pick = (name, fallback) => (cs.getPropertyValue(name) || '').trim() || fallback
  theme.surface = pick('--surface-rgb', theme.surface)
  theme.surfaceAlt = pick('--surface-alt-rgb', theme.surfaceAlt)
  theme.border = pick('--border-rgb', theme.border)
  theme.text = pick('--text', theme.text)
  theme.textMuted = pick('--text-muted', theme.textMuted)
  theme.accent = pick('--accent', theme.accent)
}

function rgba(rgb, alpha) {
  return `rgba(${rgb}, ${alpha})`
}

/* ---------- 视图变换 ---------- */
function scale() {
  return BASE_PX_PER_BLOCK * zoom.value
}
function worldToScreenX(wx) {
  return (wx - center.x) * scale() + viewW / 2
}
function worldToScreenZ(wz) {
  return (wz - center.z) * scale() + viewH / 2
}
function screenToWorld(sx, sy) {
  return { x: center.x + (sx - viewW / 2) / scale(), z: center.z + (sy - viewH / 2) / scale() }
}
function visibleRect() {
  const s = scale()
  return {
    x0: center.x - viewW / 2 / s,
    x1: center.x + viewW / 2 / s,
    z0: center.z - viewH / 2 / s,
    z1: center.z + viewH / 2 / s
  }
}

/* ---------- 渲染调度 ---------- */
let rafId = 0
let renderScheduled = false
function scheduleRender() {
  if (renderScheduled) return
  renderScheduled = true
  rafId = requestAnimationFrame(() => {
    renderScheduled = false
    draw()
  })
}

/* ---------- 群系底图缓存 ---------- */
const biomeCache = new Map()

function drawBiome(rect) {
  const s = scale()
  let step = BIOME_STEPS[BIOME_STEPS.length - 1]
  for (const cand of BIOME_STEPS) {
    if (cand * s >= 6) { step = cand; break }
  }
  const kx0 = Math.floor(rect.x0 / step)
  const kx1 = Math.ceil(rect.x1 / step)
  const kz0 = Math.floor(rect.z0 / step)
  const kz1 = Math.ceil(rect.z1 / step)
  const cell = step * s + 1
  const useHighlight = layers.highlight && highlightedBiomes.value.length > 0
  for (let kz = kz0; kz <= kz1; kz++) {
    for (let kx = kx0; kx <= kx1; kx++) {
      const key = `${dimension.value}|${step}|${kx}|${kz}`
      let color = biomeCache.get(key)
      if (color == null) {
        const wx = kx * step + step / 2
        const wz = kz * step + step / 2
        const b = biomeAt(seedBig.value, wx, wz, dimension.value)
        if (useHighlight) {
          color = applyBiomeHighlight(b.color, isBiomeHighlighted(b.id, highlightedBiomes.value))
        } else {
          color = b.color
        }
        if (biomeCache.size > 60000) biomeCache.clear()
        biomeCache.set(key, color)
      }
      ctx.fillStyle = color
      ctx.fillRect(worldToScreenX(kx * step), worldToScreenZ(kz * step), cell, cell)
    }
  }
}

/* ---------- 地形估算层（Axolotl 移植）---------- */
const terrainCache = new Map()

function drawTerrain(rect) {
  if (!terrainSupported.value) return
  const s = scale()
  let step = BIOME_STEPS[BIOME_STEPS.length - 1]
  for (const cand of BIOME_STEPS) {
    if (cand * s >= 6) { step = cand; break }
  }
  const kx0 = Math.floor(rect.x0 / step)
  const kx1 = Math.ceil(rect.x1 / step)
  const kz0 = Math.floor(rect.z0 / step)
  const kz1 = Math.ceil(rect.z1 / step)
  const cell = step * s + 1
  for (let kz = kz0; kz <= kz1; kz++) {
    for (let kx = kx0; kx <= kx1; kx++) {
      const key = `terrain|${dimension.value}|${step}|${kx}|${kz}|${elevation.value}`
      let val = terrainCache.get(key)
      if (val == null) {
        const wx = kx * step + step / 2
        const wz = kz * step + step / 2
        val = terrainHeight(seedBig.value, wx, wz, elevation.value)
        if (terrainCache.size > 40000) terrainCache.clear()
        terrainCache.set(key, val)
      }
      // 用亮度表示地形高度，叠加在半透明灰上
      const gray = Math.round(40 + val * 140) // 40~180
      ctx.fillStyle = `rgba(${gray}, ${gray}, ${gray}, 0.35)`
      ctx.fillRect(worldToScreenX(kx * step), worldToScreenZ(kz * step), cell, cell)
    }
  }
}

/* ---------- 等高线（Axolotl 移植）---------- */
function drawContours(rect) {
  if (!layers.terrain) return
  const s = scale()
  // 等高线在较高缩放时才有意义
  if (s < 0.18) return
  let step = 32
  if (s >= 0.5) step = 16
  else if (s >= 0.25) step = 32
  else step = 64
  const kx0 = Math.floor(rect.x0 / step)
  const kx1 = Math.ceil(rect.x1 / step)
  const kz0 = Math.floor(rect.z0 / step)
  const kz1 = Math.ceil(rect.z1 / step)
  ctx.lineWidth = 1
  ctx.strokeStyle = 'rgba(200, 200, 210, 0.45)'
  ctx.font = '9px ui-monospace, monospace'
  ctx.fillStyle = 'rgba(200, 200, 210, 0.7)'
  for (let kz = kz0; kz <= kz1; kz++) {
    for (let kx = kx0; kx <= kx1; kx++) {
      const wx = kx * step + step / 2
      const wz = kz * step + step / 2
      const h = terrainHeight(seedBig.value, wx, wz, elevation.value)
      // 判断是否跨越等高线阈值
      const crossed = CONTOUR_INTERVALS.some((threshold) => {
        // 检查四周四个角是否跨越该阈值
        const hs = [
          terrainHeight(seedBig.value, kx * step, kz * step, elevation.value),
          terrainHeight(seedBig.value, (kx + 1) * step, kz * step, elevation.value),
          terrainHeight(seedBig.value, kx * step, (kz + 1) * step, elevation.value),
          terrainHeight(seedBig.value, (kx + 1) * step, (kz + 1) * step, elevation.value)
        ]
        return hs.some((v) => v < threshold) && hs.some((v) => v >= threshold)
      })
      if (crossed) {
        const sx = worldToScreenX(wx)
        const sz = worldToScreenZ(wz)
        const hInt = Math.round(h * 10) / 10
        const label = hInt.toFixed(1)
        // 画小点标记等高线穿过点
        ctx.beginPath()
        ctx.arc(sx, sz, 1.5, 0, Math.PI * 2)
        ctx.fill()
        // 只在较高缩放时显示高度标签
        if (s >= 0.4) {
          ctx.fillText(label, sx + 3, sz - 3)
        }
      }
    }
  }
}

/* ---------- 矿物层 ---------- */
function drawOres(rect) {
  const s = scale()
  const active = ORE_LAYERS.filter((o) => oreOn[o.id] && dimOres.value.some((d) => d.id === o.id))
  if (!active.length) return
  let step = BIOME_STEPS[BIOME_STEPS.length - 1]
  for (const cand of BIOME_STEPS) {
    if (cand * s >= 10) { step = cand; break }
  }
  const kx0 = Math.floor(rect.x0 / step)
  const kx1 = Math.ceil(rect.x1 / step)
  const kz0 = Math.floor(rect.z0 / step)
  const kz1 = Math.ceil(rect.z1 / step)
  const cell = step * s + 1
  for (let kz = kz0; kz <= kz1; kz++) {
    for (let kx = kx0; kx <= kx1; kx++) {
      const wx = kx * step + step / 2
      const wz = kz * step + step / 2
      let best = null
      let bestV = 0
      for (const o of active) {
        const v = oreDensityAt(seedBig.value, wx, wz, o.id)
        if (v > bestV) { bestV = v; best = o }
      }
      if (best && bestV > 0.62) {
        ctx.globalAlpha = Math.min(0.85, (bestV - 0.62) * 2.4)
        ctx.fillStyle = best.color
        ctx.fillRect(worldToScreenX(kx * step), worldToScreenZ(kz * step), cell, cell)
        ctx.globalAlpha = 1
      }
    }
  }
}

/* ---------- 坐标网格 ---------- */
function drawGrid(rect) {
  const s = scale()
  let step = GRID_STEPS[GRID_STEPS.length - 1]
  for (const cand of GRID_STEPS) {
    if (cand * s >= 70) { step = cand; break }
  }
  ctx.lineWidth = 1
  ctx.strokeStyle = rgba(theme.border, 0.7)
  ctx.fillStyle = rgba(theme.textMuted, 0.9)
  ctx.font = '10px ui-monospace, monospace'
  ctx.textBaseline = 'top'
  const gx0 = Math.floor(rect.x0 / step) * step
  const gz0 = Math.floor(rect.z0 / step) * step
  for (let wx = gx0; wx <= rect.x1; wx += step) {
    const sx = Math.round(worldToScreenX(wx)) + 0.5
    ctx.beginPath()
    ctx.moveTo(sx, 0)
    ctx.lineTo(sx, viewH)
    ctx.stroke()
    ctx.fillText(String(wx), sx + 3, 3)
  }
  for (let wz = gz0; wz <= rect.z1; wz += step) {
    const sz = Math.round(worldToScreenZ(wz)) + 0.5
    ctx.beginPath()
    ctx.moveTo(0, sz)
    ctx.lineTo(viewW, sz)
    ctx.stroke()
    ctx.fillText(String(wz), 3, sz + 3)
  }
}

/* ---------- 史莱姆区块 ---------- */
function drawSlime(rect) {
  const s = scale()
  if (s * 16 < 8) return
  const c0x = Math.floor(rect.x0 / 16)
  const c1x = Math.ceil(rect.x1 / 16)
  const c0z = Math.floor(rect.z0 / 16)
  const c1z = Math.ceil(rect.z1 / 16)
  const cell = 16 * s + 1
  ctx.fillStyle = 'rgba(131, 183, 53, 0.35)'
  ctx.strokeStyle = 'rgba(131, 183, 53, 0.75)'
  ctx.lineWidth = 1
  for (let cz = c0z; cz <= c1z; cz++) {
    for (let cx = c0x; cx <= c1x; cx++) {
      if (!isSlimeChunk(seedBig.value, cx, cz)) continue
      const sx = worldToScreenX(cx * 16)
      const sz = worldToScreenZ(cz * 16)
      ctx.fillRect(sx, sz, cell, cell)
      ctx.strokeRect(sx + 0.5, sz + 0.5, cell - 1, cell - 1)
    }
  }
}

/* ---------- 结构标记 ---------- */
const markerHits = []

function drawStructures(rect) {
  markerHits.length = 0
  if (!layers.structures) return
  const s = scale()
  ctx.lineWidth = 1.5
  for (const def of listStructures.value) {
    if (!structureOn[def.id]) continue
    let positions = []
    if (def.id === 'stronghold') {
      positions = structurePositions(seedBig.value, def.id)
    } else {
      const spacing = def.spacing || 1
      const rx0 = Math.floor(rect.x0 / 16 / spacing) - 1
      const rx1 = Math.ceil(rect.x1 / 16 / spacing) + 1
      const rz0 = Math.floor(rect.z0 / 16 / spacing) - 1
      const rz1 = Math.ceil(rect.z1 / 16 / spacing) + 1
      for (let rz = rz0; rz <= rz1; rz++) {
        for (let rx = rx0; rx <= rx1; rx++) {
          const arr = structurePositions(seedBig.value, def.id, { regionX: rx, regionZ: rz })
          if (arr.length) positions.push(arr[0])
        }
      }
    }
    for (const p of positions) {
      if (p.x < rect.x0 || p.x > rect.x1 || p.z < rect.z0 || p.z > rect.z1) continue
      const sx = worldToScreenX(p.x)
      const sz = worldToScreenZ(p.z)
      const r = Math.max(3.5, Math.min(7, 4 + (s - 0.09) * 3))
      ctx.beginPath()
      ctx.arc(sx, sz, r, 0, Math.PI * 2)
      ctx.fillStyle = def.color
      ctx.fill()
      ctx.strokeStyle = rgba(theme.surface, 0.9)
      ctx.stroke()
      if (markerHits.length < MAX_MARKERS) {
        markerHits.push({ id: def.id, def, x: p.x, z: p.z, sx, sy: sz, color: def.color })
      }
    }
  }
}

/* ---------- 出生点 ---------- */
function drawSpawn() {
  if (!layers.spawn) return
  const sx = worldToScreenX(0)
  const sz = worldToScreenZ(0)
  if (sx < -20 || sx > viewW + 20 || sz < -20 || sz > viewH + 20) return
  ctx.strokeStyle = theme.accent
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.moveTo(sx - 7, sz)
  ctx.lineTo(sx + 7, sz)
  ctx.moveTo(sx, sz - 7)
  ctx.lineTo(sx, sz + 7)
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(sx, sz, 3, 0, Math.PI * 2)
  ctx.fillStyle = theme.accent
  ctx.fill()
  ctx.fillStyle = rgba(theme.text, 0.95)
  ctx.font = '10px ui-monospace, monospace'
  ctx.fillText('0, 0', sx + 9, sz - 9)
}

/* ---------- 主绘制 ---------- */
function draw() {
  if (!ctx || !canvasEl.value) return
  const el = canvasEl.value
  const cssW = el.clientWidth || 1
  const cssH = el.clientHeight || 1
  if (viewW !== cssW || viewH !== cssH) {
    viewW = cssW
    viewH = cssH
  }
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

  const rect = visibleRect()
  if (layers.biome) drawBiome(rect)
  if (layers.terrain && terrainSupported.value) drawTerrain(rect)
  if (layers.contours) drawContours(rect)
  if (layers.ores) drawOres(rect)
  if (layers.slime) drawSlime(rect)
  if (layers.grid) drawGrid(rect)
  drawStructures(rect)
  drawSpawn()
}

/* ---------- 交互 ---------- */
const drag = reactive({ active: false, moved: 0, lx: 0, ly: 0 })

function onDown(e) {
  if (e.button !== 0) return
  drag.active = true
  drag.moved = 0
  drag.lx = e.offsetX
  drag.ly = e.offsetY
}

function onMove(e) {
  const mx = e.offsetX
  const my = e.offsetY
  if (drag.active) {
    const dx = mx - drag.lx
    const dy = my - drag.ly
    drag.moved += Math.abs(dx) + Math.abs(dy)
    center.x -= dx / scale()
    center.z -= dy / scale()
    drag.lx = mx
    drag.ly = my
    bubble.value = null
    scheduleRender()
  }
  const w = screenToWorld(mx, my)
  const b = biomeAt(seedBig.value, Math.round(w.x), Math.round(w.z), dimension.value)
  hoverInfo.value = { x: Math.round(w.x), z: Math.round(w.z), biome: b }
  if (canvasEl.value) {
    canvasEl.value.style.cursor = hitTest(mx, my) ? 'pointer' : drag.active ? 'grabbing' : 'crosshair'
  }
}

function onUp(e) {
  if (!drag.active) return
  const wasClick = drag.moved < 4
  drag.active = false
  if (wasClick) {
    const hit = hitTest(e.offsetX, e.offsetY)
    if (hit) {
      bubble.value = {
        def: hit.def, x: hit.x, z: hit.z, color: hit.color,
        dist: Math.hypot(hit.x, hit.z), sx: hit.sx, sy: hit.sy
      }
    } else {
      bubble.value = null
    }
  }
}

function onLeave() {
  drag.active = false
  hoverInfo.value = null
}

function hitTest(mx, my) {
  let best = null
  let bestD = 12
  for (const m of markerHits) {
    const d = Math.hypot(m.sx - mx, m.sy - my)
    if (d < bestD) { bestD = d; best = m }
  }
  return best
}

function onWheel(e) {
  const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15
  const before = screenToWorld(e.offsetX, e.offsetY)
  zoom.value = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoom.value * factor))
  const after = screenToWorld(e.offsetX, e.offsetY)
  center.x += before.x - after.x
  center.z += before.z - after.z
  scheduleRender()
}

function zoomBy(factor) {
  const before = screenToWorld(viewW / 2, viewH / 2)
  zoom.value = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoom.value * factor))
  const after = screenToWorld(viewW / 2, viewH / 2)
  center.x += before.x - after.x
  center.z += before.z - after.z
  scheduleRender()
}

function resetView() {
  zoom.value = 1
  center.x = 0
  center.z = 0
  bubble.value = null
  scheduleRender()
}

/* ---------- 数据操作 ---------- */
function onSeedChange() {
  biomeCache.clear()
  terrainCache.clear()
  recordToHistory()
  emit('update:seed', seedInput.value)
  scheduleRender()
}

function randomSeed() {
  let n
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    const buf = new Int32Array(1)
    crypto.getRandomValues(buf)
    n = Math.abs(buf[0])
  } else {
    n = Math.floor(Math.random() * 2147483647)
  }
  seedInput.value = String(n)
  onSeedChange()
}

function switchDimension(id) {
  if (dimension.value === id) return
  dimension.value = id
  biomeCache.clear()
  terrainCache.clear()
  bubble.value = null
  scheduleRender()
}

function toggleAllStructures(on) {
  for (const s of listStructures.value) structureOn[s.id] = on
  scheduleRender()
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(String(text))
    flash(tt('lab.seed.copied'))
  } catch {
    flash(tt('lab.seed.copyFailed'))
  }
}

function copySeed() {
  copyText(seedInput.value)
}

function copyCoords() {
  const x = hoverInfo.value ? hoverInfo.value.x : Math.round(center.x)
  const z = hoverInfo.value ? hoverInfo.value.z : Math.round(center.z)
  copyText(`${x} ${z}`)
}

function openChunkbase() {
  const url = `https://www.chunkbase.com/apps/seed-map#seed=${encodeURIComponent(seedInput.value)}`
  try {
    window.electronAPI?.openExternal?.(url)
  } catch {
    flash(tt('lab.seed.copyFailed'))
  }
}

function shareMap() {
  const qs = buildSeedMapShareQuery({
    seed: seedInput.value,
    dimension: dimension.value,
    displayMode: layers.ores ? 'ores' : 'structures',
    center,
    zoom: zoom.value,
    terrainEstimation: layers.terrain && terrainSupported.value,
    contourLines: layers.contours,
    highlightedBiomes: highlightedBiomes.value,
    selectedOres: Object.keys(oreOn).filter((k) => oreOn[k]),
    oreYMin: null,
    oreYMax: null
  })
  const params = new URLSearchParams(qs)
  const url = `${window.location.origin}${window.location.pathname}?${params.toString()}`
  copyText(url)
}

let noticeTimer = 0
function flash(msg) {
  notice.value = msg
  clearTimeout(noticeTimer)
  noticeTimer = setTimeout(() => { notice.value = '' }, 1600)
}

const bubbleStyle = computed(() => {
  if (!bubble.value) return {}
  const left = Math.max(8, Math.min(viewW - 180, bubble.value.sx + 12))
  const top = Math.max(8, Math.min(viewH - 90, bubble.value.sy + 12))
  return { left: `${left}px`, top: `${top}px` }
})

/* ---------- 群系高亮操作 ---------- */
function toggleBiome(biomeId) {
  const idx = highlightedBiomes.value.indexOf(biomeId)
  if (idx >= 0) {
    highlightedBiomes.value = highlightedBiomes.value.filter((id) => id !== biomeId)
    biomeCheck[biomeId] = false
  } else {
    highlightedBiomes.value = [...highlightedBiomes.value, biomeId]
    biomeCheck[biomeId] = true
  }
  // 强制刷新缓存（颜色变了）
  biomeCache.clear()
  terrainCache.clear()
  scheduleRender()
  // 同步更新 biomeCheck
  for (const b of biomeGroupsData.value.flatMap((g) => g.biomes)) {
    if (biomeCheck[b.id] == null) biomeCheck[b.id] = false
  }
}

function selectAllBiomes() {
  const ids = biomeGroupsData.value.flatMap((g) => g.biomes.map((b) => b.id))
  highlightedBiomes.value = ids
  for (const id of ids) biomeCheck[id] = true
  biomeCache.clear()
  terrainCache.clear()
  layers.highlight = true
  scheduleRender()
}

function invertBiomes() {
  const allIds = biomeGroupsData.value.flatMap((g) => g.biomes.map((b) => b.id))
  const current = new Set(highlightedBiomes.value)
  const next = allIds.filter((id) => !current.has(id))
  highlightedBiomes.value = next
  for (const id of allIds) biomeCheck[id] = next.includes(id)
  biomeCache.clear()
  terrainCache.clear()
  layers.highlight = next.length > 0
  scheduleRender()
}

function clearBiomes() {
  highlightedBiomes.value = []
  for (const k of Object.keys(biomeCheck)) biomeCheck[k] = false
  biomeCache.clear()
  terrainCache.clear()
  scheduleRender()
}

function categoryLabel(catId) {
  const map = {
    ocean: 'lab.seed.biomeCat.ocean', river: 'lab.seed.biomeCat.river',
    plains: 'lab.seed.biomeCat.plains', forest: 'lab.seed.biomeCat.forest',
    taiga: 'lab.seed.biomeCat.taiga', ice: 'lab.seed.biomeCat.ice',
    desert: 'lab.seed.biomeCat.desert', savanna: 'lab.seed.biomeCat.savanna',
    jungle: 'lab.seed.biomeCat.jungle', swamp: 'lab.seed.biomeCat.swamp',
    mesa: 'lab.seed.biomeCat.mesa', mountains: 'lab.seed.biomeCat.mountains',
    mushroom: 'lab.seed.biomeCat.mushroom', cave: 'lab.seed.biomeCat.cave',
    nether: 'lab.seed.biomeCat.nether', end: 'lab.seed.biomeCat.end'
  }
  return tt(map[catId] || catId)
}

/* ---------- 种子历史 ---------- */
function recordToHistory() {
  const entries = recordSeedMapHistory({
    seed: seedInput.value,
    edition: 'java',
    gameVersion: gameVersion.value,
    source: 'manual'
  })
  history.value = entries
}

function loadFromHistory(h) {
  seedInput.value = h.seed
  gameVersion.value = h.gameVersion || SEED_MAP_VERSIONS[0]
  biomeCache.clear()
  terrainCache.clear()
  scheduleRender()
}

function removeHistoryEntry(id) {
  const entries = removeSeedMapHistoryEntry(id)
  history.value = entries
}

function clearHistory() {
  clearSeedMapHistory()
  history.value = []
}

/* ---------- 初始化 ---------- */
function initDefaults() {
  for (const s of structuresForDimension(dimension.value)) {
    if (structureOn[s.id] == null) structureOn[s.id] = true
  }
  for (const o of ORE_LAYERS) {
    if (oreOn[o.id] == null) oreOn[o.id] = false
  }
  history.value = loadSeedMapHistory()
}

onMounted(() => {
  initDefaults()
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
watch(
  () => [
    seedInput.value, dimension.value, zoom.value, center.x, center.z,
    layers.biome, layers.structures, layers.ores, layers.slime, layers.grid,
    layers.spawn, layers.terrain, layers.contours, layers.highlight,
    elevation.value, gameVersion.value, highlightedBiomes.value
  ],
  () => scheduleRender()
)
watch(
  () => [locale.value, Object.values(structureOn).join(','), Object.values(oreOn).join(',')],
  () => scheduleRender()
)
watch(
  () => layers.highlight,
  (val) => { if (!val) { highlightedBiomes.value = []; for (const k of Object.keys(biomeCheck)) biomeCheck[k] = false; } }
)
// 等高线自动启用地形层
watch(
  () => layers.contours,
  (val) => { if (val && terrainSupported.value) layers.terrain = true }
)
</script>

<style scoped>
.seedmap-tool {
  display: flex;
  flex-direction: column;
  gap: 12px;
  color: var(--text);
  min-height: 0;
}

/* ---------- 工具栏 ---------- */
.sm-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 10px;
}
.sm-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.sm-field-seed {
  min-width: 240px;
  flex: 1;
}
.sm-field-select {
  min-width: 110px;
}
.sm-label {
  font-size: 12px;
  color: var(--text-muted);
}
.sm-mono {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}
.sm-spacer {
  flex: 1;
}
.sm-seg {
  display: inline-flex;
  gap: 6px;
}
.sm-zoom-group {
  display: flex;
  align-items: center;
  gap: 6px;
}
.sm-zoom-text {
  min-width: 40px;
  text-align: center;
  font-size: 12px;
  color: var(--text-muted);
}
.sm-biome-search {
  width: 100%;
  margin-bottom: 6px;
}

/* ---------- 主体布局 ---------- */
.sm-main {
  display: flex;
  gap: 12px;
  min-height: 420px;
  height: 62vh;
}
.sm-canvas-wrap {
  position: relative;
  flex: 1;
  min-width: 0;
  border: 1px solid rgba(var(--border-rgb), 0.8);
  border-radius: 10px;
  overflow: hidden;
  background: rgba(var(--surface-rgb), 0.6);
}
.sm-canvas {
  display: block;
  width: 100%;
  height: 100%;
}
.sm-hover {
  position: absolute;
  left: 10px;
  bottom: 10px;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 9px;
  border-radius: 7px;
  font-size: 12px;
  color: var(--text);
  background: rgba(var(--surface-rgb), 0.85);
  border: 1px solid rgba(var(--border-rgb), 0.8);
  pointer-events: none;
}
.sm-dot,
.sm-swatch {
  display: inline-block;
  width: 10px;
  height: 10px;
  border-radius: 3px;
  border: 1px solid rgba(var(--border-rgb), 0.9);
}
.sm-bubble {
  position: absolute;
  width: 168px;
  padding: 8px 10px;
  border-radius: 9px;
  background: rgba(var(--surface-rgb), 0.96);
  border: 1px solid rgba(var(--border-rgb), 1);
  box-shadow: 0 8px 20px rgba(0, 0, 0, 0.35);
}
.sm-bubble-head {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 5px;
}
.sm-bubble-title {
  flex: 1;
  font-size: 13px;
}
.sm-bubble-close {
  font-size: 14px;
  line-height: 1;
}
.sm-bubble-row {
  font-size: 12px;
}
.sm-muted {
  color: var(--text-muted);
}
.sm-notice {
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
}

/* ---------- 侧栏 ---------- */
.sm-side {
  width: 270px;
  flex: 0 0 270px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  overflow-y: auto;
}
.sm-group {
  border: 1px solid rgba(var(--border-rgb), 0.8);
  border-radius: 10px;
  padding: 10px;
  background: rgba(var(--surface-alt-rgb), 0.5);
}
.sm-group-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
  color: var(--text-muted);
  margin-bottom: 8px;
}
.sm-mini-actions {
  display: flex;
  gap: 8px;
}
.sm-link {
  font-size: 12px;
}
.sm-check {
  padding: 3px 0;
}
.sm-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-height: 260px;
  overflow-y: auto;
}
.sm-list-row {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 3px 0;
  font-size: 13px;
  cursor: pointer;
}
.sm-list-name {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.sm-tiny {
  font-size: 11px;
}
.sm-empty {
  font-size: 12px;
  padding: 4px 0;
}
.sm-kv {
  display: flex;
  justify-content: space-between;
  font-size: 12px;
  margin-bottom: 8px;
}
.sm-row {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}

/* 群系高亮行 */
.sm-biome-active .sm-swatch {
  box-shadow: 0 0 0 2px var(--accent);
  border-radius: 5px;
}

/* 群系分组标题 */
.sm-cat-title {
  font-size: 11px;
  font-weight: 600;
  color: var(--text-muted);
  text-transform: uppercase;
  letter-spacing: 0.05em;
  padding: 4px 0 2px;
  border-top: 1px solid rgba(var(--border-rgb), 0.5);
  margin-top: 2px;
}
.sm-cat-title:first-child {
  border-top: none;
  margin-top: 0;
}

/* 种子历史 */
.sm-history-list {
  max-height: 160px;
}
.sm-history-item {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 4px;
  border-radius: 6px;
  cursor: pointer;
  font-size: 13px;
  transition: background 0.12s;
}
.sm-history-item:hover {
  background: rgba(var(--hover-rgb), 0.6);
}
.sm-h-seed {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
}
.sm-h-ver {
  font-size: 10px;
  flex-shrink: 0;
}
.sm-history-del {
  font-size: 14px;
  line-height: 1;
  margin: 0 4px;
  flex-shrink: 0;
  opacity: 0;
  transition: opacity 0.15s;
}
.sm-history-item:hover .sm-history-del {
  opacity: 1;
}

/* ---------- 状态栏 ---------- */
.sm-status {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 12px;
  border-top: 1px solid rgba(var(--border-rgb), 0.6);
  padding-top: 8px;
}
</style>
