<template>
  <div class="rt-tool">
    <!-- ==================== 标题 ==================== -->
    <div class="rt-head">
      <div class="rt-title">{{ tt('lab.recipe.title') }}</div>
      <div class="rt-sub">{{ tt('lab.recipe.subtitle') }}</div>
    </div>

    <div class="rt-main">
      <!-- ==================== 左栏：配方定义 ==================== -->
      <section class="rt-side">
        <!-- 基础信息 -->
        <div class="rt-group">
          <label class="rt-field">
            <span class="rt-label">{{ tt('lab.recipe.type') }}</span>
            <ComboBox
              class="rt-input"
              :ItemsSource="recipeTypeOptions"
              DisplayMemberPath="label"
              SelectedValuePath="value"
              :SelectedValue="form.type"
              @SelectionChanged="onRecipeTypeSel"
            />
          </label>
          <div class="rt-grid2">
            <label class="rt-field">
              <span class="rt-label">{{ tt('lab.recipe.version') }}</span>
              <TextBox class="rt-input" :Text="form.gameVersion" PlaceholderText="1.21.1" @update:Text="form.gameVersion = $event" />
            </label>
            <label class="rt-field">
              <span class="rt-label">{{ tt('lab.recipe.namespace') }}</span>
              <TextBox class="rt-input" :Text="form.namespace" PlaceholderText="zenithpc" @update:Text="form.namespace = $event" />
            </label>
          </div>
          <label class="rt-field">
            <span class="rt-label">{{ tt('lab.recipe.name') }}</span>
            <TextBox class="rt-input" :Text="form.name" PlaceholderText="my_recipe" @update:Text="form.name = $event" />
          </label>
          <div class="rt-grid2">
            <label class="rt-field">
              <span class="rt-label">{{ tt('lab.recipe.group') }}</span>
              <TextBox class="rt-input" :Text="form.group" @update:Text="form.group = $event" />
            </label>
            <label class="rt-field">
              <span class="rt-label">{{ tt('lab.recipe.category') }}</span>
              <ComboBox
                class="rt-input"
                :IsEnabled="!!categoryOptions.length"
                :ItemsSource="categoryComboOptions"
                DisplayMemberPath="label"
                SelectedValuePath="value"
                :SelectedValue="form.category"
                @SelectionChanged="onCategorySel"
              />
            </label>
          </div>
          <label v-if="showNotifSupported" class="rt-check">
            <CheckBox
              :IsChecked="form.showNotification"
              :Content="tt('lab.recipe.showNotification')"
              @update:IsChecked="form.showNotification = $event === true"
            />
          </label>
        </div>

        <!-- 有序合成：网格 -->
        <div v-if="form.type === 'crafting_shaped'" class="rt-group">
          <div class="rt-group-head">
            <span class="rt-group-title">{{ tt('lab.recipe.grid') }}</span>
            <div class="rt-segmented">
              <Button
                class="rt-seg"
                :Style="gridSize === 2 ? 'AccentButtonStyle' : 'SubtleButtonStyle'"
                Content="2x2"
                @Click="setGridSize(2)"
              />
              <Button
                class="rt-seg"
                :Style="gridSize === 3 ? 'AccentButtonStyle' : 'SubtleButtonStyle'"
                Content="3x3"
                @Click="setGridSize(3)"
              />
            </div>
          </div>
          <div class="rt-craft">
            <div class="rt-craft-grid" :style="{ gridTemplateColumns: `repeat(${gridSize}, 1fr)` }">
              <button
                v-for="(cell, i) in visibleGrid"
                :key="i"
                class="rt-slot"
                :class="{ filled: cell.kind !== 'empty' }"
                :title="cellLabel(cell)"
                @click="openPicker('grid', i)"
              >
                <span class="rt-slot-text">{{ cellShort(cell) }}</span>
              </button>
            </div>
            <div class="rt-craft-arrow">&rarr;</div>
            <button class="rt-slot rt-slot-out" @click="openPicker('output', 0)">
              <span class="rt-slot-text">{{ cellShort(form.output) }}</span>
            </button>
          </div>
          <div class="rt-row">
            <Button class="rt-btn rt-btn-sm" Style="SubtleButtonStyle" :Content="tt('lab.recipe.slot.clear')" @Click="clearGrid" />
            <label class="rt-check">
              <CheckBox
                :IsChecked="keepWhitespace"
                :Content="tt('lab.recipe.keepWhitespace')"
                @update:IsChecked="keepWhitespace = $event === true"
              />
            </label>
          </div>
        </div>

        <!-- 无序合成：材料列表 -->
        <div v-else-if="form.type === 'crafting_shapeless'" class="rt-group">
          <div class="rt-group-head">
            <span class="rt-group-title">{{ tt('lab.recipe.shapelessList') }}</span>
          </div>
          <div class="rt-list">
            <div v-for="(cell, i) in form.shapeless" :key="i" class="rt-list-row">
              <button class="rt-slot rt-slot-inline" @click="openPicker('shapeless', i)">
                <span class="rt-slot-text">{{ cellShort(cell) }}</span>
              </button>
              <span class="rt-list-name">{{ cellLabel(cell) }}</span>
              <Button
                class="rt-icon-btn"
                Style="SubtleButtonStyle"
                :IsEnabled="form.shapeless.length > 1"
                Content="−"
                @Click="removeShapeless(i)"
              />
            </div>
          </div>
          <Button class="rt-btn rt-btn-sm" Style="SubtleButtonStyle" :Content="tt('lab.recipe.addIngredient')" @Click="addShapeless" />
          <div class="rt-craft rt-craft-simple">
            <div class="rt-craft-arrow">&rarr;</div>
            <button class="rt-slot rt-slot-out" @click="openPicker('output', 0)">
              <span class="rt-slot-text">{{ cellShort(form.output) }}</span>
            </button>
          </div>
        </div>

        <!-- 单输入类：切石 / 熔炼 / 高炉 / 烟熏 / 营火 -->
        <div v-else-if="isSingleInput" class="rt-group">
          <div class="rt-group-head">
            <span class="rt-group-title">{{ tt('lab.recipe.ingredients') }}</span>
          </div>
          <div class="rt-craft rt-craft-simple">
            <button class="rt-slot" @click="openPicker('single', 0)">
              <span class="rt-slot-text">{{ cellShort(form.single) }}</span>
            </button>
            <div class="rt-craft-arrow">&rarr;</div>
            <button class="rt-slot rt-slot-out" @click="openPicker('output', 0)">
              <span class="rt-slot-text">{{ cellShort(form.output) }}</span>
            </button>
          </div>
          <div v-if="isCooking" class="rt-grid2">
            <label class="rt-field">
              <span class="rt-label">{{ tt('lab.recipe.experience') }}</span>
              <NumberBox class="rt-input" :Value="form.experience" Minimum="0" SmallChange="0.05" @update:Value="onExperienceInput" />
            </label>
            <label class="rt-field">
              <span class="rt-label">{{ tt('lab.recipe.cookingTime') }}</span>
              <NumberBox class="rt-input" :Value="form.cookingTime" Minimum="1" @update:Value="onCookingTimeInput" />
            </label>
          </div>
        </div>

        <!-- 锻造类 -->
        <div v-else class="rt-group">
          <div class="rt-group-head">
            <span class="rt-group-title">{{ tt('lab.recipe.template') }}</span>
          </div>
          <div class="rt-smith">
            <label class="rt-field">
              <span class="rt-label">{{ tt('lab.recipe.template') }}</span>
              <button class="rt-slot rt-slot-wide" @click="openPicker('template', 0)">
                <span class="rt-slot-text">{{ cellShort(form.template) }}</span>
              </button>
            </label>
            <label class="rt-field">
              <span class="rt-label">{{ tt('lab.recipe.base') }}</span>
              <button class="rt-slot rt-slot-wide" @click="openPicker('base', 0)">
                <span class="rt-slot-text">{{ cellShort(form.base) }}</span>
              </button>
            </label>
            <label class="rt-field">
              <span class="rt-label">{{ tt('lab.recipe.addition') }}</span>
              <button class="rt-slot rt-slot-wide" @click="openPicker('addition', 0)">
                <span class="rt-slot-text">{{ cellShort(form.addition) }}</span>
              </button>
            </label>
          </div>
          <label v-if="trimPatternSupported" class="rt-field">
            <span class="rt-label">{{ tt('lab.recipe.trimPattern') }}</span>
            <TextBox
              class="rt-input"
              :Text="form.trimPattern"
              PlaceholderText="minecraft:coast"
              @update:Text="form.trimPattern = $event"
            />
          </label>
        </div>

        <!-- 产物数量 -->
        <div class="rt-group">
          <div class="rt-group-head">
            <span class="rt-group-title">{{ tt('lab.recipe.result') }}</span>
          </div>
          <div class="rt-row">
            <button class="rt-slot" @click="openPicker('output', 0)">
              <span class="rt-slot-text">{{ cellShort(form.output) }}</span>
            </button>
            <label class="rt-field rt-field-inline">
              <span class="rt-label">{{ tt('lab.recipe.count') }}</span>
              <NumberBox class="rt-input rt-input-num" :Value="form.count" Minimum="1" Maximum="64" @update:Value="onCountInput" />
            </label>
          </div>
          <div class="rt-hint">{{ tt('lab.recipe.tagHint') }}</div>
        </div>
      </section>

      <!-- ==================== 右栏：输出 ==================== -->
      <section class="rt-output-col">
        <div class="rt-group rt-group-grow">
          <div class="rt-group-head">
            <span class="rt-group-title">{{ tt('lab.recipe.output') }}</span>
            <div class="rt-row">
              <Button class="rt-btn rt-btn-sm" Style="SubtleButtonStyle" :Content="copied ? tt('lab.recipe.copied') : tt('lab.recipe.copy')" @Click="copyJson" />
              <Button class="rt-btn rt-btn-sm" Style="SubtleButtonStyle" :Content="tt('lab.recipe.download')" @Click="downloadJson" />
              <Button
                class="rt-btn rt-btn-sm"
                Style="AccentButtonStyle"
                :IsEnabled="!exporting && exportAvailable"
                :Content="exporting ? tt('lab.recipe.exporting') : tt('lab.recipe.exportPack')"
                @Click="exportPack"
              />
            </div>
          </div>
          <div v-if="buildError" class="rt-notice">{{ buildError }}</div>
          <TextBox class="rt-output" :Text="jsonText" IsReadOnly="true" />
          <div v-if="statusMsg" class="rt-status">{{ statusMsg }}</div>
          <div class="rt-hint">{{ tt('lab.recipe.hint') }}</div>
        </div>
      </section>
    </div>

    <!-- ==================== 物品 / 标签选择器 ==================== -->
    <div v-if="picker.open" class="rt-picker-mask" @click.self="closePicker">
      <div class="rt-picker">
        <div class="rt-picker-head">
          <span class="rt-picker-title">{{ tt('lab.recipe.pickItemTitle') }}</span>
          <Button class="rt-icon-btn" Style="SubtleButtonStyle" :Content="tt('lab.recipe.close')" @Click="closePicker" />
        </div>
        <TextBox
          ref="searchEl"
          class="rt-input"
          :Text="picker.query"
          :PlaceholderText="tt('lab.recipe.searchPlaceholder')"
          @update:Text="picker.query = $event"
        />
        <div class="rt-picker-tabs">
          <Button
            class="rt-seg"
            :Style="picker.tab === 'item' ? 'AccentButtonStyle' : 'SubtleButtonStyle'"
            :Content="tt('lab.recipe.item')"
            @Click="picker.tab = 'item'"
          />
          <Button
            class="rt-seg"
            :Style="picker.tab === 'tag' ? 'AccentButtonStyle' : 'SubtleButtonStyle'"
            :Content="tt('lab.recipe.tags')"
            @Click="picker.tab = 'tag'"
          />
          <Button class="rt-seg" Style="SubtleButtonStyle" :Content="tt('lab.recipe.slot.empty')" @Click="pickEmpty" />
        </div>
        <div class="rt-picker-body">
          <template v-if="picker.tab === 'item'">
            <button
              v-for="it in filteredItems"
              :key="it.id"
              class="rt-pick-row"
              @click="pickItem(it.id)"
            >
              <span class="rt-pick-icon">{{ (it.zh || it.en || '?').slice(0, 1) }}</span>
              <span class="rt-pick-zh">{{ it.zh }}</span>
              <span class="rt-pick-id">{{ it.id }}</span>
            </button>
            <div v-if="!filteredItems.length" class="rt-hint">{{ tt('lab.recipe.noResult') }}</div>
          </template>
          <template v-else>
            <button
              v-for="tg in filteredTags"
              :key="tg"
              class="rt-pick-row"
              @click="pickItem(tg)"
            >
              <span class="rt-pick-icon rt-pick-icon-tag">#</span>
              <span class="rt-pick-id">{{ tg }}</span>
            </button>
          </template>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
/**
 * 实验室 · 配方生成器
 *
 * 说明：
 *  - 自制 UI，自包含；文案优先取 locales/lab-text.js，找不到再回退 i18n.js。
 *  - 本地编译出标准配方 JSON 供预览 / 复制 / 下载；
 *  - 「导出数据包」复用现有 IPC lab:recipe-generate（签名见 RecipeService.generate），
 *    该服务支持 crafting_shaped / crafting_shapeless / stonecutting / 熔炼类，
 *    锻造类不在其支持范围内，导出时降级为提示复制/下载。
 */
import { ref, reactive, computed, watch, nextTick } from 'vue'
import { t, locale } from '../../i18n.js'
import { zh as labZh, en as labEn } from '../../locales/lab-text.js'
import { RECIPE_ITEMS } from '../../assets/recipe-items.js'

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

/* ---------- 常量 ---------- */
const RECIPE_TYPES = [
  'crafting_shaped',
  'crafting_shapeless',
  'smelting',
  'blasting',
  'smoking',
  'campfire_cooking',
  'stonecutting',
  'smithing_transform',
  'smithing_trim'
]
const COOKING_TYPES = ['smelting', 'blasting', 'smoking', 'campfire_cooking']
const SINGLE_INPUT_TYPES = [...COOKING_TYPES, 'stonecutting']
const SMITHING_TYPES = ['smithing_transform', 'smithing_trim']

/** 常用原版标签（≥30 条） */
const RECIPE_TAGS = [
  '#minecraft:planks',
  '#minecraft:logs',
  '#minecraft:logs_that_burn',
  '#minecraft:wooden_slabs',
  '#minecraft:wooden_stairs',
  '#minecraft:wooden_fences',
  '#minecraft:wooden_doors',
  '#minecraft:wooden_trapdoors',
  '#minecraft:wooden_buttons',
  '#minecraft:wooden_pressure_plates',
  '#minecraft:saplings',
  '#minecraft:leaves',
  '#minecraft:wool',
  '#minecraft:wool_carpets',
  '#minecraft:stone_bricks',
  '#minecraft:stone_brick_walls',
  '#minecraft:coals',
  '#minecraft:copper_ores',
  '#minecraft:iron_ores',
  '#minecraft:gold_ores',
  '#minecraft:diamond_ores',
  '#minecraft:coal_ores',
  '#minecraft:lapis_ores',
  '#minecraft:redstone_ores',
  '#minecraft:emerald_ores',
  '#minecraft:small_flowers',
  '#minecraft:tall_flowers',
  '#minecraft:flowers',
  '#minecraft:crops',
  '#minecraft:swords',
  '#minecraft:pickaxes',
  '#minecraft:axes',
  '#minecraft:shovels',
  '#minecraft:hoes',
  '#minecraft:music_discs',
  '#minecraft:fishes',
  '#minecraft:sand',
  '#minecraft:terracotta',
  '#minecraft:buttons',
  '#minecraft:doors',
  '#minecraft:trapdoors',
  '#minecraft:fences',
  '#minecraft:rails'
]

/* ============================================================
 * 版本引擎（对齐 Axolotl 配方引擎 recipe-engine / formatter / versions）
 * ============================================================ */

/** 版本元数据：pack_format 与 recipe 目录（1.21 起由 recipes 改为 recipe） */
const VERSION_META = [
  { id: '1.13', packFormat: 4, recipeDir: 'recipes' },
  { id: '1.14', packFormat: 4, recipeDir: 'recipes' },
  { id: '1.15', packFormat: 5, recipeDir: 'recipes' },
  { id: '1.16', packFormat: 6, recipeDir: 'recipes' },
  { id: '1.17', packFormat: 7, recipeDir: 'recipes' },
  { id: '1.18', packFormat: 9, recipeDir: 'recipes' },
  { id: '1.19', packFormat: 12, recipeDir: 'recipes' },
  { id: '1.20', packFormat: 41, recipeDir: 'recipes' },
  { id: '1.21', packFormat: 48, recipeDir: 'recipe' },
  { id: '1.21.2', packFormat: 57, recipeDir: 'recipe' },
  { id: '1.21.4', packFormat: 61, recipeDir: 'recipe' },
  { id: '1.21.5', packFormat: 71, recipeDir: 'recipe' },
  { id: '1.21.6', packFormat: 80, recipeDir: 'recipe' },
  { id: '1.21.7', packFormat: 81, recipeDir: 'recipe' },
  { id: '1.21.9', packFormat: [88, 0], recipeDir: 'recipe' },
  { id: '1.21.11', packFormat: [94, 1], recipeDir: 'recipe' },
  { id: '26.1', packFormat: [101, 1], recipeDir: 'recipe' },
  { id: '26.2', packFormat: [107, 1], recipeDir: 'recipe' }
]

const DEFAULT_COOKING_TIME = {
  smelting: 200,
  blasting: 100,
  smoking: 100,
  campfire_cooking: 100
}

function compareVersions(a, b) {
  const ap = String(a || '').split('.').map((n) => parseInt(n, 10) || 0)
  const bp = String(b || '').split('.').map((n) => parseInt(n, 10) || 0)
  for (let i = 0; i < Math.max(ap.length, bp.length); i += 1) {
    const d = (ap[i] || 0) - (bp[i] || 0)
    if (d !== 0) return d > 0 ? 1 : -1
  }
  return 0
}
function isAtLeast(version, min) {
  return compareVersions(version, min) >= 0
}

/** 把界面类型映射为引擎类型（Axolotl RecipeType） */
function engineType(type) {
  if (type === 'crafting_shaped' || type === 'crafting_shapeless') return 'crafting'
  if (type === 'stonecutting') return 'stonecutter'
  return type
}

/** 该版本是否支持分类字段 */
function supportsRecipeCategory(version, type) {
  return isAtLeast(version, '1.19') && !!getCategoryOptions(type)
}
/** 各配方类型可用的分类（对齐 Axolotl getRecipeCategoryOptions） */
function getCategoryOptions(type) {
  switch (type) {
    case 'crafting':
      return ['equipment', 'building', 'misc', 'redstone']
    case 'smelting':
      return ['food', 'blocks', 'misc']
    case 'blasting':
      return ['blocks', 'misc']
    case 'smoking':
    case 'campfire_cooking':
      return ['food']
    default:
      return null
  }
}
/** 该版本 / 类型是否支持 show_notification */
function supportsShowNotification(version, type, shapeless) {
  if (type === 'crafting') return isAtLeast(version, shapeless ? '26.1' : '1.19')
  return (
    isAtLeast(version, '26.1') &&
    [
      'smelting',
      'blasting',
      'smoking',
      'campfire_cooking',
      'stonecutter',
      'smithing_trim',
      'smithing_transform'
    ].includes(type)
  )
}
/** 盔甲纹饰 pattern 字段（≥1.21.5） */
function supportsSmithingTrimPattern(version) {
  return isAtLeast(version, '1.21.5')
}

/** 拆分引用：返回 { id, isTag }（tag 去掉前缀 #） */
function splitRef(raw) {
  let s = normalizeItem(raw)
  const isTag = s.startsWith('#')
  if (isTag) s = s.slice(1)
  return { id: s, isTag }
}

function withCount(value, count) {
  return typeof count === 'number' && count > 0 ? { ...value, count } : value
}

/**
 * 版本相关的 JSON 形状（对齐 Axolotl formatter.ts）
 *  1.12 / 1.13 → 裸类型名；1.14 起 → minecraft: 前缀
 *  1.20 起 → 产物由 { item } 改为 { id }
 *  1.21.2 起 → 材料由 { item } / { tag } 改为裸字符串 / "#tag"
 */
function createFormatter(version) {
  const v113 = {
    typeName: (b) => b,
    ingredient: (id, isTag) => (isTag ? { tag: id } : { item: id }),
    result: (id, count) => withCount({ item: id }, count),
    cookingResult: (id) => id,
    stonecutterResult: (id, count) => ({ result: id, count: count || 1 })
  }
  const v114 = { ...v113, typeName: (b) => `minecraft:${b}` }
  const v120 = {
    ...v114,
    result: (id, count) => withCount({ id }, count),
    cookingResult: (id, count) => withCount({ id }, count),
    stonecutterResult: (id, count) => ({ result: withCount({ id }, count) })
  }
  const v1212 = {
    ...v120,
    ingredient: (id, isTag) => (isTag ? `#${id}` : id)
  }
  if (compareVersions(version, '1.13') < 0) return { ...v113, typeName: (b) => b }
  if (compareVersions(version, '1.13') === 0) return v113
  if (isAtLeast(version, '1.21.2')) return v1212
  if (isAtLeast(version, '1.20')) return v120
  return v114
}

/* ---------- pattern 字符命名（Dinnerbone 风格） ---------- */
const PATTERN_CHARS = ['#', ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ', ...'abcdefghijklmnopqrstuvwxyz']
const DINNERBONE_RULES = [
  { char: '/', keywords: ['stick', 'rod', 'torch', 'arrow', 'bone'] },
  { char: '_', keywords: ['slab', 'carpet', 'paper', 'map'] },
  { char: '=', keywords: ['ingot', 'brick'] },
  { char: '.', keywords: ['nugget', 'dust', 'powder', 'seed', 'redstone'] },
  { char: 'o', keywords: ['diamond', 'emerald', 'quartz', 'shard', 'pearl', 'ball', 'egg'] },
  { char: '~', keywords: ['string', 'vine'] },
  { char: ')', keywords: ['bow'] },
  { char: 'u', keywords: ['bucket', 'bottle'] }
]
function dinnerboneChar(path, isTag) {
  if (isTag) return null
  const p = String(path).toLowerCase()
  for (const rule of DINNERBONE_RULES) {
    if (rule.keywords.some((k) => p.includes(k))) return rule.char
  }
  return null
}
function pickKeyName(id, usedKeys) {
  const isTag = String(id).startsWith('#')
  const bare = String(id).replace(/^#/, '').replace(/^[a-z0-9_.-]+:/, '')
  const candidates = [dinnerboneChar(bare, isTag)]
  for (const word of bare.match(/[a-zA-Z]+/g) || []) {
    candidates.push(word[0].toUpperCase(), word[0].toLowerCase())
  }
  for (const letter of bare.match(/[a-zA-Z]/g) || []) {
    candidates.push(letter.toUpperCase(), letter.toLowerCase())
  }
  for (const c of candidates) {
    if (c && !usedKeys.has(c)) return c
  }
  return PATTERN_CHARS.find((c) => !usedKeys.has(c)) || '?'
}

/** 裁剪 pattern：去掉空白行与空白列（对齐 Axolotl buildPattern） */
function trimPattern(rows) {
  const out = rows.slice()
  while (out.length && !out[0].trim()) out.shift()
  while (out.length && !out[out.length - 1].trim()) out.pop()
  if (!out.length) return out
  let minCol = Infinity
  let maxCol = 0
  for (const row of out) {
    let first = -1
    let last = -1
    for (let i = 0; i < row.length; i += 1) {
      if (row[i] === ' ') continue
      if (first === -1) first = i
      last = i
    }
    if (first === -1) continue
    minCol = Math.min(minCol, first)
    maxCol = Math.max(maxCol, last + 1)
  }
  return out.map((row) => row.slice(minCol, maxCol))
}

/* ---------- 空槽 / 单元格 ---------- */
function emptyCell() {
  return { kind: 'empty', id: '' }
}
function itemCell(id) {
  return { kind: String(id).startsWith('#') ? 'tag' : 'item', id }
}

/* ---------- 表单状态 ---------- */
const form = reactive({
  type: 'crafting_shaped',
  gameVersion: '1.21.1',
  namespace: 'zenithpc',
  name: 'my_recipe',
  group: '',
  category: 'none',
  grid: Array.from({ length: 9 }, () => emptyCell()),
  shapeless: [emptyCell()],
  single: emptyCell(),
  template: emptyCell(),
  base: emptyCell(),
  addition: emptyCell(),
  output: emptyCell(),
  count: 1,
  experience: 0.1,
  cookingTime: 200,
  trimPattern: '',
  showNotification: true
})
const gridSize = ref(3)
const keepWhitespace = ref(false)

const isCooking = computed(() => COOKING_TYPES.includes(form.type))
const isSingleInput = computed(() => SINGLE_INPUT_TYPES.includes(form.type))
const isSmithing = computed(() => SMITHING_TYPES.includes(form.type))

/* ---------- 版本 / 能力派生 ---------- */
const engine = computed(() => engineType(form.type))
const shapeless = computed(() => form.type === 'crafting_shapeless')

/** 分类下拉：仅在该版本 / 类型支持时给出可选项 */
const categoryOptions = computed(() => {
  if (!supportsRecipeCategory(form.gameVersion, engine.value)) return []
  return getCategoryOptions(engine.value) || []
})
const categorySelectOptions = computed(() => ['none', ...categoryOptions.value])

/* ---------- WinUI ComboBox / NumberBox 适配 ---------- */
const recipeTypeOptions = computed(() =>
  RECIPE_TYPES.map((v) => ({ label: tt('lab.recipe.type.' + v), value: v }))
)
const categoryComboOptions = computed(() =>
  categorySelectOptions.value.map((v) => ({ label: tt('lab.recipe.category.' + v), value: v }))
)

function pickComboValue(e) {
  const item = e && Array.isArray(e.AddedItems) ? e.AddedItems[0] : null
  return item && typeof item === 'object' && 'value' in item ? item.value : item
}
function onRecipeTypeSel(e) {
  const v = pickComboValue(e)
  if (v) form.type = v
}
function onCategorySel(e) {
  const v = pickComboValue(e)
  if (v) form.category = v
}
function onExperienceInput(v) {
  const n = Number(v)
  form.experience = Number.isFinite(n) && n >= 0 ? n : 0
}
function onCookingTimeInput(v) {
  const n = Math.round(Number(v))
  form.cookingTime = Number.isFinite(n) && n >= 1 ? n : 1
}
function onCountInput(v) {
  const n = Math.round(Number(v))
  form.count = Number.isFinite(n) ? Math.min(64, Math.max(1, n)) : 1
}

const showNotifSupported = computed(() =>
  supportsShowNotification(form.gameVersion, engine.value, shapeless.value)
)
const trimPatternSupported = computed(
  () => form.type === 'smithing_trim' && supportsSmithingTrimPattern(form.gameVersion)
)
/** 1.13 以下无数据包导出能力（对齐 Axolotl：1.12 无 pack_format） */
const exportAvailable = computed(() => isAtLeast(form.gameVersion, '1.13'))

/** 切换类型时同步默认值 */
watch(
  () => form.type,
  (nt) => {
    if (COOKING_TYPES.includes(nt)) {
      form.cookingTime = DEFAULT_COOKING_TIME[nt]
    }
    if (!categoryOptions.value.includes(form.category)) form.category = 'none'
  }
)
watch(categoryOptions, (opts) => {
  if (!opts.includes(form.category)) form.category = 'none'
})

/** 当前网格实际可见单元格数量 */
const visibleGrid = computed(() => {
  const n = gridSize.value
  const cells = form.grid.slice(0, n * n)
  while (cells.length < n * n) cells.push(emptyCell())
  return cells
})

function setGridSize(n) {
  gridSize.value = n
}

/* ---------- 单元格展示 ---------- */
function shortName(id) {
  if (!id) return ''
  if (String(id).startsWith('#')) return id.replace('#minecraft:', '#')
  const found = RECIPE_ITEMS.find((i) => i.id === id)
  if (found) return found.zh || found.en || id
  return id.replace('minecraft:', '')
}
function cellShort(cell) {
  if (!cell || cell.kind === 'empty' || !cell.id) return tt('lab.recipe.slot.empty')
  return shortName(cell.id)
}
function cellLabel(cell) {
  if (!cell || cell.kind === 'empty' || !cell.id) return tt('lab.recipe.slot.empty')
  return cell.id
}

/* ---------- 物品 / 标签选择器 ---------- */
const picker = reactive({
  open: false,
  target: '',
  index: 0,
  query: '',
  tab: 'item'
})
const searchEl = ref(null)

function openPicker(target, index) {
  picker.open = true
  picker.target = target
  picker.index = index
  picker.query = ''
  picker.tab = 'item'
  nextTick(() => {
    const el = searchEl.value
    if (!el) return
    if (typeof el.Focus === 'function') el.Focus()
    else if (typeof el.focus === 'function') el.focus()
  })
}
function closePicker() {
  picker.open = false
}
function currentCell() {
  if (picker.target === 'grid') return form.grid[picker.index]
  if (picker.target === 'shapeless') return form.shapeless[picker.index]
  if (picker.target === 'single') return form.single
  if (picker.target === 'template') return form.template
  if (picker.target === 'base') return form.base
  if (picker.target === 'addition') return form.addition
  if (picker.target === 'output') return form.output
  return null
}
function assignCell(cell) {
  if (picker.target === 'grid') form.grid[picker.index] = cell
  else if (picker.target === 'shapeless') form.shapeless[picker.index] = cell
  else if (picker.target === 'single') form.single = cell
  else if (picker.target === 'template') form.template = cell
  else if (picker.target === 'base') form.base = cell
  else if (picker.target === 'addition') form.addition = cell
  else if (picker.target === 'output') form.output = cell
}
function pickItem(id) {
  const cell = currentCell()
  if (cell) Object.assign(cell, itemCell(id))
  closePicker()
}
function pickEmpty() {
  const cell = currentCell()
  if (cell) Object.assign(cell, emptyCell())
  closePicker()
}

const filteredItems = computed(() => {
  const q = picker.query.trim().toLowerCase()
  const list = q
    ? RECIPE_ITEMS.filter(
        (i) =>
          i.id.toLowerCase().includes(q) ||
          (i.zh || '').includes(picker.query.trim()) ||
          (i.en || '').toLowerCase().includes(q)
      )
    : RECIPE_ITEMS
  return list.slice(0, 200)
})
const filteredTags = computed(() => {
  const q = picker.query.trim().toLowerCase()
  return q ? RECIPE_TAGS.filter((t) => t.toLowerCase().includes(q)) : RECIPE_TAGS
})

/* ---------- 无序材料增删 ---------- */
function addShapeless() {
  form.shapeless.push(emptyCell())
}
function removeShapeless(i) {
  if (form.shapeless.length <= 1) return
  form.shapeless.splice(i, 1)
}
function clearGrid() {
  form.grid = Array.from({ length: 9 }, () => emptyCell())
}

/* ---------- 配方编译 ---------- */
/** 物品归一化：字符串 → 命名空间 id（与 RecipeService.normalizeItem 语义一致） */
function normalizeItem(id) {
  if (!id) return ''
  const v = String(id).trim()
  if (!v) return ''
  if (v.startsWith('#')) return v
  return v.includes(':') ? v : `minecraft:${v}`
}

/** 生成有序合成的 pattern 与 key（对齐 Axolotl assignCraftingKeys + buildPattern） */
function buildShaped() {
  const n = gridSize.value
  const cells = []
  for (let i = 0; i < n * n; i += 1) {
    const cell = form.grid[i]
    cells.push(cell && cell.kind !== 'empty' && cell.id ? normalizeItem(cell.id) : null)
  }

  // 统计各材料出现次数，出现最多者用 '#'
  const counts = new Map()
  for (const id of cells) {
    if (!id) continue
    counts.set(id, (counts.get(id) || 0) + 1)
  }
  let primary = null
  let primaryCount = 0
  for (const [id, cnt] of counts) {
    if (cnt > primaryCount) {
      primary = id
      primaryCount = cnt
    }
  }

  const usedKeys = new Set(['#'])
  const keyOf = new Map()
  const key = {}
  for (const id of cells) {
    if (!id || keyOf.has(id)) continue
    const name = id === primary ? '#' : pickKeyName(id, usedKeys)
    keyOf.set(id, name)
    key[name] = id
    usedKeys.add(name)
  }

  let rows = []
  for (let r = 0; r < n; r += 1) {
    let row = ''
    for (let c = 0; c < n; c += 1) {
      const id = cells[r * n + c]
      row += id ? keyOf.get(id) || '#' : ' '
    }
    rows.push(row)
  }
  if (!keepWhitespace.value) rows = trimPattern(rows)
  return { pattern: rows, key }
}

/** 产物数量（为 1 时省略 count，与 Axolotl 一致） */
function countOrUndef() {
  const c = Math.min(64, Math.max(1, Number(form.count) || 1))
  return c > 1 ? c : undefined
}

/** 本地编译标准配方 JSON（版本相关，用于预览 / 复制 / 下载 / 导出） */
const recipeJson = computed(() => {
  const type = form.type
  const version = form.gameVersion
  const fmt = createFormatter(version)
  const ax = engineType(type)
  const group = form.group.trim() ? form.group.trim() : undefined
  const category =
    supportsRecipeCategory(version, ax) && form.category !== 'none' ? form.category : undefined
  const showNotif =
    supportsShowNotification(version, ax, type === 'crafting_shapeless') &&
    form.showNotification === false
      ? { show_notification: false }
      : {}
  const count = countOrUndef()
  const ing = (cell) => {
    const r = splitRef(cell && cell.id)
    return r.id ? fmt.ingredient(r.id, r.isTag) : {}
  }
  const outRef = () => splitRef(form.output.id)

  let recipe = null
  if (type === 'crafting_shaped') {
    const { pattern, key } = buildShaped()
    const keyOut = {}
    for (const k of Object.keys(key)) {
      const r = splitRef(key[k])
      keyOut[k] = fmt.ingredient(r.id, r.isTag)
    }
    const o = outRef()
    recipe = {
      type: fmt.typeName('crafting_shaped'),
      ...(category ? { category } : {}),
      ...showNotif,
      pattern,
      key: keyOut,
      ...(group ? { group } : {}),
      result: o.id ? fmt.result(o.id, count) : {}
    }
  } else if (type === 'crafting_shapeless') {
    const o = outRef()
    recipe = {
      type: fmt.typeName('crafting_shapeless'),
      ...(category ? { category } : {}),
      ...showNotif,
      ingredients: form.shapeless
        .filter((c) => c && c.kind !== 'empty' && c.id)
        .map((c) => ing(c)),
      ...(group ? { group } : {}),
      result: o.id ? fmt.result(o.id, count) : {}
    }
  } else if (type === 'stonecutting') {
    const o = outRef()
    recipe = {
      type: fmt.typeName('stonecutting'),
      ...(group ? { group } : {}),
      ...showNotif,
      ingredient: ing(form.single),
      ...fmt.stonecutterResult(o.id || 'minecraft:air', count)
    }
  } else if (COOKING_TYPES.includes(type)) {
    const o = outRef()
    recipe = {
      type: fmt.typeName(type),
      ...(category ? { category } : {}),
      ...(group ? { group } : {}),
      ...showNotif,
      experience: Number(form.experience) || 0,
      cookingtime: Math.max(1, Number(form.cookingTime) || DEFAULT_COOKING_TIME[type]),
      ingredient: ing(form.single),
      result: o.id ? fmt.cookingResult(o.id, count) : {}
    }
  } else if (type === 'smithing_transform') {
    const o = outRef()
    recipe = {
      type: fmt.typeName('smithing_transform'),
      ...showNotif,
      template: ing(form.template),
      base: ing(form.base),
      addition: ing(form.addition),
      result: o.id ? fmt.result(o.id) : {}
    }
  } else if (type === 'smithing_trim') {
    recipe = {
      type: fmt.typeName('smithing_trim'),
      ...showNotif,
      template: ing(form.template),
      base: ing(form.base),
      addition: ing(form.addition),
      ...(supportsSmithingTrimPattern(version) && form.trimPattern.trim()
        ? { pattern: form.trimPattern.trim() }
        : {})
    }
  }
  return recipe
})

const buildError = computed(() => {
  const r = recipeJson.value
  if (!r) return ''
  if (!normalizeItem(form.output.id) && String(r.type).indexOf('smithing_trim') === -1) {
    return tt('lab.recipe.missingOutput')
  }
  return ''
})

const jsonText = computed(() => JSON.stringify(recipeJson.value, null, 2))

/* ---------- 复制 / 下载 ---------- */
const copied = ref(false)
const statusMsg = ref('')
const exporting = ref(false)

function flash(msg) {
  statusMsg.value = msg
  setTimeout(() => {
    if (statusMsg.value === msg) statusMsg.value = ''
  }, 2600)
}
async function copyJson() {
  try {
    await navigator.clipboard.writeText(jsonText.value)
    copied.value = true
    setTimeout(() => (copied.value = false), 1600)
  } catch {
    flash(tt('lab.recipe.copyFailed'))
  }
}
function downloadJson() {
  try {
    const blob = new Blob([jsonText.value], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${(form.name || 'recipe').replace(/[^a-z0-9_\-.]/gi, '_')}.json`
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    flash(tt('lab.recipe.downloaded'))
  } catch {
    flash(tt('lab.recipe.exportFailed'))
  }
}

/* ---------- 导出数据包（复用现有 IPC） ---------- */
async function exportPack() {
  const api = window.electronAPI
  if (!api || typeof api.recipeGenerate !== 'function') {
    flash(tt('lab.recipe.unsupported'))
    return
  }
  if (!exportAvailable.value) {
    flash(tt('lab.recipe.unsupported'))
    return
  }
  if (buildError.value) {
    flash(buildError.value)
    return
  }
  exporting.value = true
  try {
    // 直接发送界面引擎编译好的配方 JSON，保证预览与导出结果完全一致
    const payload = {
      recipe: recipeJson.value,
      type: form.type,
      namespace: form.namespace,
      name: form.name,
      gameVersion: form.gameVersion
    }
    const res = await api.recipeGenerate(payload)
    if (res && res.success && res.file) {
      flash(tt('lab.recipe.exported', { file: res.file }))
    } else {
      flash((res && res.message) || tt('lab.recipe.exportFailed'))
    }
  } catch {
    flash(tt('lab.recipe.exportFailed'))
  } finally {
    exporting.value = false
  }
}
</script>

<style scoped>
.rt-tool {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.rt-head .rt-title {
  font-size: 18px;
  font-weight: 600;
  color: var(--text);
}
.rt-head .rt-sub {
  font-size: 12px;
  color: var(--text-muted);
  margin-top: 2px;
}
.rt-main {
  display: grid;
  grid-template-columns: minmax(320px, 1fr) minmax(320px, 1fr);
  gap: 12px;
  align-items: start;
}
@media (max-width: 900px) {
  .rt-main {
    grid-template-columns: 1fr;
  }
}
.rt-side,
.rt-output-col {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.rt-group {
  background: rgba(var(--surface-alt-rgb), 0.55);
  border: 1px solid rgba(var(--border-rgb), 0.6);
  border-radius: 10px;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.rt-group-grow {
  flex: 1;
}
.rt-group-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.rt-group-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--text);
}
.rt-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  flex: 1;
}
.rt-field-inline {
  flex: 0 0 auto;
}
.rt-label {
  font-size: 11px;
  color: var(--text-muted);
}
/* 输入类 WinUI 组件（TextBox/ComboBox/NumberBox）：外观交给组件库，仅保留布局 */
.rt-input {
  width: 100%;
  min-width: 0;
}
.rt-input-num {
  width: 72px;
}
.rt-grid2 {
  display: flex;
  gap: 8px;
}
.rt-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.rt-craft {
  display: flex;
  align-items: center;
  gap: 12px;
}
.rt-craft-simple {
  justify-content: center;
}
.rt-craft-grid {
  display: grid;
  gap: 4px;
}
.rt-craft-arrow {
  color: var(--text-muted);
  font-size: 18px;
}
.rt-slot {
  width: 44px;
  height: 44px;
  border-radius: 6px;
  border: 1px dashed rgba(var(--border-rgb), 0.9);
  background: rgba(var(--surface-rgb), 0.5);
  color: var(--text-muted);
  font-size: 10px;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 2px;
  cursor: pointer;
  overflow: hidden;
  text-align: center;
}
.rt-slot:hover {
  border-color: var(--accent);
}
.rt-slot.filled {
  border-style: solid;
  border-color: var(--accent-soft);
  color: var(--text);
  background: rgba(var(--hover-rgb), 0.6);
}
.rt-slot-out {
  border-color: var(--accent);
}
.rt-slot-wide {
  width: 100%;
  height: 40px;
}
.rt-slot-inline {
  width: 40px;
  height: 40px;
  flex: 0 0 auto;
}
.rt-slot-text {
  line-height: 1.15;
  word-break: break-all;
}
.rt-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.rt-list-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.rt-list-name {
  flex: 1;
  font-size: 12px;
  color: var(--text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.rt-smith {
  display: flex;
  gap: 8px;
}
/* 按钮类 WinUI 组件：仅保留布局 */
.rt-btn {
  font-size: 12px;
}
.rt-btn-sm {
  font-size: 11px;
}
.rt-icon-btn {
  width: 24px;
  min-width: 24px;
  height: 24px;
  min-height: 24px;
  flex: 0 0 auto;
  padding: 0;
}
.rt-segmented {
  display: inline-flex;
  border: 1px solid rgba(var(--border-rgb), 0.9);
  border-radius: 6px;
  overflow: hidden;
}
.rt-seg {
  padding: 4px 10px;
  font-size: 11px;
  border-radius: 0;
}
.rt-check {
  display: inline-flex;
  align-items: center;
  font-size: 12px;
  color: var(--text-muted);
}
.rt-hint {
  font-size: 11px;
  color: var(--text-muted);
}
.rt-notice {
  font-size: 12px;
  color: var(--accent);
}
.rt-status {
  font-size: 12px;
  color: var(--accent);
}
/* JSON 预览：WinUI TextBox（只读） */
.rt-output {
  flex: 1;
  min-height: 320px;
  font-family: Consolas, 'Courier New', monospace;
  font-size: 12px;
}
.rt-output :deep(textarea) {
  font-family: Consolas, 'Courier New', monospace;
  font-size: 12px;
  line-height: 1.5;
  height: 100%;
  min-height: 300px;
  resize: vertical;
}
.rt-picker-mask {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.45);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 50;
}
.rt-picker {
  width: min(520px, 92vw);
  max-height: 76vh;
  background: rgba(var(--surface-alt-rgb), 0.98);
  border: 1px solid rgba(var(--border-rgb), 0.9);
  border-radius: 12px;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.rt-picker-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.rt-picker-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--text);
}
.rt-picker-tabs {
  display: flex;
  gap: 6px;
}
.rt-picker-body {
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-height: 52vh;
}
.rt-pick-row {
  display: flex;
  align-items: center;
  gap: 8px;
  background: transparent;
  border: none;
  border-radius: 6px;
  padding: 6px 8px;
  color: var(--text);
  cursor: pointer;
  text-align: left;
}
.rt-pick-row:hover {
  background: rgba(var(--hover-rgb), 0.9);
}
.rt-pick-icon {
  width: 22px;
  height: 22px;
  border-radius: 4px;
  background: var(--accent-soft);
  color: var(--text);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  flex: 0 0 auto;
}
.rt-pick-icon-tag {
  background: rgba(var(--border-rgb), 0.9);
}
.rt-pick-zh {
  font-size: 13px;
  flex: 0 0 auto;
}
.rt-pick-id {
  font-size: 11px;
  color: var(--text-muted);
  margin-left: auto;
  font-family: Consolas, monospace;
}
</style>
