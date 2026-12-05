<template>
  <div class="grad-tool">
    <!-- ==================== 标题 ==================== -->
    <div class="gt-head">
      <div class="gt-title">{{ tt('lab.grad.title') }}</div>
      <div class="gt-sub">{{ tt('lab.grad.subtitle') }}</div>
    </div>

    <!-- ==================== 输入区 ==================== -->
    <div class="gt-input-card">
      <div class="gt-field gt-field-grow">
        <span class="gt-label">{{ tt('lab.grad.input') }}</span>
        <TextBox
          class="gt-textarea"
          AcceptsReturn
          TextWrapping="Wrap"
          :Text="form.text"
          :PlaceholderText="tt('lab.grad.inputPlaceholder')"
          @update:Text="form.text = $event"
        />
      </div>
    </div>

    <!-- ==================== 主体 ==================== -->
    <div class="gt-main">
      <!-- 左栏：配色 / 预设 / 格式 / 选项 -->
      <section class="gt-side">
        <!-- 颜色条 -->
        <div class="gt-group">
          <div class="gt-group-title">{{ tt('lab.grad.colors') }}</div>
          <div class="gt-colors">
            <div v-for="(c, i) in form.colors" :key="i" class="gt-color-row">
              <input
                class="gt-color"
                type="color"
                :value="c"
                @input="onColorInput(i, $event)"
              />
              <TextBox
                class="gt-mono gt-hex"
                :Text="c"
                @update:Text="onHexChange(i, { target: { value: $event } })"
              />
              <Button
                class="gt-icon-btn"
                Padding="0"
                Content="&minus;"
                :IsEnabled="form.colors.length > 2"
                :title="tt('lab.grad.removeColor')"
                @Click="removeColor(i)"
              />
              <Button
                class="gt-icon-btn"
                Padding="0"
                Content="&larr;"
                :IsEnabled="i !== 0"
                :title="tt('lab.grad.moveLeft')"
                @Click="moveColor(i, -1)"
              />
              <Button
                class="gt-icon-btn"
                Padding="0"
                Content="&rarr;"
                :IsEnabled="i !== form.colors.length - 1"
                :title="tt('lab.grad.moveRight')"
                @Click="moveColor(i, 1)"
              />
            </div>
          </div>
          <div class="gt-row">
            <Button
              Padding="8,4"
              FontSize="12"
              Style="SubtleButtonStyle"
              :IsEnabled="form.colors.length < 12"
              :Content="tt('lab.grad.addColor')"
              @Click="addColor"
            />
            <Button
              Padding="8,4"
              FontSize="12"
              Style="SubtleButtonStyle"
              :Content="tt('lab.grad.random')"
              @Click="randomizeColors"
            />
          </div>
          <div v-if="form.colors.length < 2" class="gt-hint">
            {{ tt('lab.grad.colorRange') }}
          </div>
        </div>

        <!-- 预设 -->
        <div class="gt-group">
          <div class="gt-group-title">{{ tt('lab.grad.presets') }}</div>
          <div class="gt-presets">
            <Button
              v-for="p in GRADIENT_PRESETS"
              :key="p.id"
              class="gt-preset"
              :class="{ active: presetId === p.id }"
              @Click="applyPreset(p)"
            >
              <span class="gt-preset-strip">
                <span
                  v-for="(c, ci) in p.colors"
                  :key="ci"
                  class="gt-preset-chip"
                  :style="{ background: c }"
                ></span>
              </span>
              <span class="gt-preset-name">{{ tt('lab.grad.preset.' + p.id) }}</span>
            </Button>
          </div>
        </div>

        <!-- 文本格式 -->
        <div class="gt-group">
          <div class="gt-group-title">{{ tt('lab.grad.formats') }}</div>
          <div class="gt-formats">
            <CheckBox
              v-for="f in TEXT_FORMATS"
              :key="f"
              :IsChecked="form.formats.includes(f)"
              :Content="tt('lab.grad.format.' + f)"
              @update:IsChecked="toggleFormat(f)"
            />
          </div>
        </div>

        <!-- 输出选项 -->
        <div class="gt-group">
          <div class="gt-group-title">{{ tt('lab.grad.options') }}</div>
          <div v-if="showVanillaChar" class="gt-field">
            <span class="gt-label">{{ tt('lab.grad.vanillaChar') }}</span>
            <div class="gt-seg">
              <Button
                class="gt-seg-btn"
                :class="{ active: form.vanillaCharacter === '&' }"
                Content="&amp;"
                @Click="form.vanillaCharacter = '&'"
              />
              <Button
                class="gt-seg-btn"
                :class="{ active: form.vanillaCharacter === '§' }"
                Content="&#167;"
                @Click="form.vanillaCharacter = '§'"
              />
            </div>
          </div>
          <CheckBox
            v-if="showSimplify"
            :IsChecked="form.simplifyGradients"
            :Content="tt('lab.grad.simplify')"
            @update:IsChecked="form.simplifyGradients = $event === true"
          />
          <div v-if="showSimplify" class="gt-hint">{{ tt('lab.grad.simplifyHint') }}</div>
          <div v-if="!showVanillaChar && !showSimplify" class="gt-hint">
            {{ tt('lab.grad.hint') }}
          </div>
        </div>
      </section>

      <!-- 右栏：适配器 / 预览 / 输出 -->
      <section class="gt-content">
        <!-- 适配器网格 -->
        <div class="gt-group">
          <div class="gt-group-title">{{ tt('lab.grad.adapters') }}</div>
          <div class="gt-adapters">
            <Button
              v-for="a in GRADIENT_FORMATS"
              :key="a.id"
              class="gt-adapter"
              :class="{ active: adapterId === a.id }"
              @Click="adapterId = a.id"
            >
              <span class="gt-adapter-label">{{ a.label }}</span>
              <span class="gt-adapter-sample gt-mono">{{ a.sample }}</span>
            </Button>
          </div>
        </div>

        <!-- 实时预览 -->
        <div class="gt-group">
          <div class="gt-group-title">{{ tt('lab.grad.preview') }}</div>
          <div class="gt-font-row">
            <span class="gt-label">{{ tt('lab.grad.previewFont') }}</span>
            <div class="gt-seg gt-seg-wrap">
              <Button
                v-for="f in PREVIEW_FONTS"
                :key="f.id"
                class="gt-seg-btn"
                :class="{ active: previewFontId === f.id }"
                :style="f.isMinecraft ? { fontFamily: f.family } : null"
                :Content="tt('lab.grad.font.' + f.key)"
                @Click="previewFontId = f.id"
              />
            </div>
          </div>
          <div class="gt-preview" :style="{ fontFamily: previewFontFamily }">
            <template v-if="form.text">
              <template v-for="(c, i) in previewChars" :key="i">
                <br v-if="c.newline" />
                <span v-else :style="charStyle(c)">{{ previewChar(c) }}</span>
              </template>
            </template>
            <span v-else class="gt-muted">{{ tt('lab.grad.previewEmpty') }}</span>
          </div>
          <div class="gt-hint">{{ tt('lab.grad.fontHint') }}</div>
          <div class="gt-hint">{{ tt('lab.grad.hint') }}</div>
        </div>

        <!-- 输出 -->
        <div class="gt-group">
          <div class="gt-group-title">{{ tt('lab.grad.output') }}</div>
          <TextBox class="gt-textarea gt-output" AcceptsReturn TextWrapping="Wrap" IsReadOnly :Text="output" />
          <div class="gt-row">
            <Button Style="AccentButtonStyle" :Content="tt('lab.grad.copy')" @Click="doCopy" />
            <Button Style="SubtleButtonStyle" :Content="tt('lab.grad.download')" @Click="doDownload" />
          </div>
        </div>
      </section>
    </div>

    <!-- 提示条 -->
    <div v-if="notice" class="gt-notice">{{ notice }}</div>
  </div>
</template>

<script setup>
/**
 * GradientTool —— 渐变文字生成器（自制 UI，逻辑全部来自 textAdapters.js）
 *
 * 功能对标 Axolotl Launcher 的 gradient-text：
 *  - 多行文本输入，按非空白字符逐个分配渐变色
 *  - 2~12 个颜色，可增删 / 改色 / 左右排序 / 随机 / 一键套用预设
 *  - 粗体 / 斜体 / 下划线 / 删除线 / 混淆 多选格式
 *  - vanilla 字符 & / § 切换；支持简化的适配器可开启「简化渐变」
 *  - 19 种适配器网格选择，展示 label 与 sample
 *  - 逐字 <span> 实时预览，用 getMinecraftTextShadow 模拟 Minecraft 阴影
 *  - 只读输出框 + 复制 + 按适配器扩展名下载
 *
 * 说明：本组件自包含，无必需 props；可通过 defineExpose 取到当前输出。
 */
import { ref, reactive, computed, watch, onMounted, onBeforeUnmount } from 'vue'
import { t, locale } from '../../i18n.js'
import { zh as labZh, en as labEn } from '../../locales/lab-text.js'
import minecraftFontUrl from '../../assets/fonts/minecraft.ttf'
import minecraftAeFontUrl from '../../assets/fonts/minecraft-ae.ttf'
import {
  TEXT_FORMATS,
  GRADIENT_FORMATS,
  DEFAULT_GRADIENT_COLORS,
  GRADIENT_PRESETS,
  normalizeHexColor,
  randomGradientColor,
  getMinecraftTextShadow,
  buildGradientCharacters,
  generateGradientOutput
} from '../../services/textAdapters.js'

/* ---------- 预览字体（Minecraft 字体 + 玩家可选） ---------- */
const MC_FAMILY = 'ZpcMinecraft'
const MC_AE_FAMILY = 'ZpcMinecraftAE'

// 可选预览字体：默认 Minecraft 像素字体，可选全字符的 Minecraft AE 或通用字体
const PREVIEW_FONTS = [
  { id: 'minecraft', key: 'minecraft', family: `'${MC_FAMILY}', monospace`, isMinecraft: true, url: minecraftFontUrl },
  { id: 'minecraftAe', key: 'minecraftAe', family: `'${MC_AE_FAMILY}', monospace`, isMinecraft: true, url: minecraftAeFontUrl },
  { id: 'mono', key: 'mono', family: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', isMinecraft: false },
  { id: 'system', key: 'system', family: 'inherit', isMinecraft: false }
]
const FONT_STORAGE_KEY = 'zenithpc.grad.previewFont'
const loadedFonts = new Set()

// 按需加载字体文件，避免一次性加载体积较大的 Minecraft AE
function ensureFont(id) {
  const def = PREVIEW_FONTS.find((f) => f.id === id)
  if (!def || !def.url || loadedFonts.has(id)) return
  loadedFonts.add(id)
  try {
    const family = id === 'minecraftAe' ? MC_AE_FAMILY : MC_FAMILY
    const face = new FontFace(family, `url(${def.url})`, { style: 'normal', weight: '400' })
    face
      .load()
      .then((loaded) => {
        if (document.fonts && typeof document.fonts.add === 'function') document.fonts.add(loaded)
      })
      .catch(() => {})
  } catch (e) {
    /* 环境不支持 FontFace 时静默回退到 monospace */
  }
}

function readStoredFont() {
  try {
    const saved = localStorage.getItem(FONT_STORAGE_KEY)
    if (saved && PREVIEW_FONTS.some((f) => f.id === saved)) return saved
  } catch (e) {
    /* ignore */
  }
  return 'minecraft'
}

/* ---------- 组件接口 ---------- */
const props = defineProps({
  // 初始文本（可选）
  initialText: { type: String, default: 'AllayLauncher' },
  // 初始适配器 id（可选）
  initialAdapter: { type: String, default: 'vanilla' }
})
const emit = defineEmits(['update:output', 'generated'])

/* ---------- 本地文案（lab-text.js 优先，其次回退 i18n.js） ---------- */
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

/* ---------- 表单状态 ---------- */
const form = reactive({
  text: props.initialText || 'AllayLauncher',
  colors: DEFAULT_GRADIENT_COLORS.slice(),
  formats: [],
  vanillaCharacter: '&',
  simplifyGradients: false
})
const adapterId = ref(
  GRADIENT_FORMATS.some((a) => a.id === props.initialAdapter) ? props.initialAdapter : 'vanilla'
)
const presetId = ref('')
// 预览字体（玩家可选，默认 Minecraft 像素字体）
const previewFontId = ref(readStoredFont())

/* ---------- 派生 ---------- */
const adapter = computed(
  () => GRADIENT_FORMATS.find((a) => a.id === adapterId.value) || GRADIENT_FORMATS[0]
)
const showVanillaChar = computed(() => !!adapter.value.supportsVanillaCharacter)
const showSimplify = computed(() => !!adapter.value.supportsSimplify)

// 当前预览字体的 font-family（Minecraft 字体优先）
const previewFontFamily = computed(() => {
  const def = PREVIEW_FONTS.find((f) => f.id === previewFontId.value) || PREVIEW_FONTS[0]
  return def.family
})

const output = computed(() =>
  generateGradientOutput(form.text, form.colors, adapterId.value, {
    vanillaCharacter: form.vanillaCharacter,
    simplifyGradients: form.simplifyGradients,
    formats: form.formats
  })
)

// 预览用的逐字序列（复用同一套渐变分配逻辑，保证与输出一致）
const previewChars = computed(() => buildGradientCharacters(form.text, form.colors, form.formats))

/* ---------- 颜色编辑 ---------- */
function onColorInput(index, event) {
  const color = normalizeHexColor(event && event.target ? event.target.value : '')
  if (color) form.colors[index] = color
  presetId.value = ''
}

function onHexChange(index, event) {
  const raw = event && event.target ? event.target.value : ''
  const color = normalizeHexColor(raw)
  if (color) form.colors[index] = color
  // 非法输入回退到原值
  if (event && event.target) event.target.value = form.colors[index]
  presetId.value = ''
}

function addColor() {
  if (form.colors.length >= 12) return
  form.colors.push(randomGradientColor())
  presetId.value = ''
}

function removeColor(index) {
  if (form.colors.length <= 2) return
  form.colors.splice(index, 1)
  presetId.value = ''
}

function moveColor(index, direction) {
  const target = index + direction
  if (target < 0 || target >= form.colors.length) return
  const next = form.colors.slice()
  const tmp = next[index]
  next[index] = next[target]
  next[target] = tmp
  form.colors = next
  presetId.value = ''
}

function randomizeColors() {
  form.colors = form.colors.map(() => randomGradientColor())
  presetId.value = ''
}

function applyPreset(preset) {
  form.colors = preset.colors.map((c) => normalizeHexColor(c) || '#000000')
  presetId.value = preset.id
}

function toggleFormat(format) {
  const index = form.formats.indexOf(format)
  if (index >= 0) form.formats.splice(index, 1)
  else form.formats.push(format)
}

/* ---------- 预览渲染 ---------- */
const OBFUSCATION_POOL = 'ABCDEFGHJKLMNPQRSTUVWXYZ0123456789'

function isWhitespace(character) {
  return !character || /\s/u.test(character)
}

function previewChar(c) {
  if (c.formats.includes('obfuscated') && !isWhitespace(c.character)) {
    const code = c.character.codePointAt(0) || 0
    return OBFUSCATION_POOL[code % OBFUSCATION_POOL.length]
  }
  return c.character
}

function charStyle(c) {
  const style = {}
  if (c.color) {
    style.color = c.color
    style.textShadow = `2px 2px 0 ${getMinecraftTextShadow(c.color)}`
  }
  if (c.formats.includes('bold')) style.fontWeight = '700'
  if (c.formats.includes('italic')) style.fontStyle = 'italic'
  const decorations = []
  if (c.formats.includes('underlined')) decorations.push('underline')
  if (c.formats.includes('strikethrough')) decorations.push('line-through')
  if (decorations.length) style.textDecoration = decorations.join(' ')
  return style
}

/* ---------- 复制 / 下载 ---------- */
async function doCopy() {
  const text = output.value
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text)
    } else {
      const helper = document.createElement('textarea')
      helper.value = text
      helper.style.position = 'fixed'
      helper.style.opacity = '0'
      document.body.appendChild(helper)
      helper.select()
      document.execCommand('copy')
      document.body.removeChild(helper)
    }
    flash(tt('lab.grad.copied'))
  } catch (e) {
    flash(tt('lab.grad.copyFailed'))
  }
}

function doDownload() {
  try {
    const blob = new Blob([output.value], { type: adapter.value.mimeType || 'text/plain' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `gradient.${adapter.value.extension || 'txt'}`
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    URL.revokeObjectURL(url)
    flash(tt('lab.grad.downloaded'))
  } catch (e) {
    flash(tt('lab.grad.copyFailed'))
  }
}

/* ---------- 提示条 ---------- */
const notice = ref('')
let noticeTimer = 0
function flash(message) {
  notice.value = message
  clearTimeout(noticeTimer)
  noticeTimer = setTimeout(() => {
    notice.value = ''
  }, 2000)
}

/* ---------- 输出同步 ---------- */
function syncOutput() {
  emit('update:output', output.value)
  emit('generated', { adapter: adapterId.value, length: output.value.length })
}

/* ---------- 对外暴露 ---------- */
defineExpose({
  getOutput: () => output.value,
  getAdapter: () => adapterId.value
})

// 输出变化时同步事件（惰性，避免首帧空触发）
watch(output, syncOutput)

// 切换预览字体：按需加载对应字体文件并记忆选择
watch(previewFontId, (id) => {
  ensureFont(id)
  try {
    localStorage.setItem(FONT_STORAGE_KEY, id)
  } catch (e) {
    /* ignore */
  }
})

onMounted(() => {
  ensureFont(previewFontId.value)
})

onBeforeUnmount(() => {
  clearTimeout(noticeTimer)
})
</script>

<style scoped>
.grad-tool {
  display: flex;
  flex-direction: column;
  gap: 12px;
  color: var(--text);
  min-height: 0;
}

/* ---------- 标题 ---------- */
.gt-head {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.gt-title {
  font-size: 15px;
  font-weight: 600;
}
.gt-sub {
  font-size: 12px;
  color: var(--text-muted);
}

/* ---------- 输入区 ---------- */
.gt-input-card {
  display: flex;
  gap: 10px;
  padding: 10px;
  border: 1px solid rgba(var(--border-rgb), 0.8);
  border-radius: 10px;
  background: rgba(var(--surface-alt-rgb), 0.5);
}
.gt-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.gt-field-grow {
  flex: 1;
  min-width: 0;
}
.gt-label {
  font-size: 12px;
  color: var(--text-muted);
}
.gt-textarea {
  min-height: 72px;
}
.gt-mono {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}

/* ---------- 主体布局 ----------
   窄窗口（如手机端）下左右栏改为上下堆叠：
   原来的固定 300px 左栏会把右侧适配器区挤成几十像素的一条。 */
.gt-main {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: flex-start;
}
.gt-side {
  width: 300px;
  flex: 0 1 300px;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.gt-content {
  flex: 1 1 360px;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
@media (max-width: 900px) {
  .gt-side,
  .gt-content {
    width: 100%;
    flex: 1 1 100%;
  }
}
.gt-group {
  border: 1px solid rgba(var(--border-rgb), 0.8);
  border-radius: 10px;
  padding: 10px;
  background: rgba(var(--surface-alt-rgb), 0.5);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.gt-group-title {
  font-size: 12px;
  color: var(--text-muted);
}

/* ---------- 颜色条 ---------- */
.gt-colors {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 220px;
  overflow-y: auto;
}
.gt-color-row {
  display: flex;
  align-items: center;
  gap: 6px;
}
.gt-color {
  width: 30px;
  height: 28px;
  padding: 0;
  border: 1px solid rgba(var(--border-rgb), 0.8);
  border-radius: 6px;
  background: transparent;
  cursor: pointer;
}
.gt-hex {
  flex: 1;
  min-width: 0;
}
.gt-icon-btn {
  width: 26px;
  height: 28px;
  flex: 0 0 26px;
}

/* ---------- 按钮 ---------- */
.gt-row {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}

/* ---------- 预设 ---------- */
.gt-presets {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 6px;
}
.gt-presets :deep(.gt-preset) {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 6px;
  text-align: left;
  place-self: stretch !important;
  width: 100%;
}
.gt-presets :deep(.gt-preset.active) {
  background: var(--accent-soft);
}
.gt-preset-strip {
  display: flex;
  height: 8px;
  border-radius: 4px;
  overflow: hidden;
}
.gt-preset-chip {
  flex: 1;
}
.gt-preset-name {
  font-size: 12px;
}

/* ---------- 格式 / 复选 ---------- */
.gt-formats {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 14px;
}

/* ---------- 分段控件 ---------- */
.gt-seg {
  display: inline-flex;
  border: 1px solid rgba(var(--border-rgb), 0.8);
  border-radius: 8px;
  overflow: hidden;
  width: fit-content;
}
.gt-seg :deep(.gt-seg-btn) {
  background: transparent;
  border: none;
  color: var(--text-muted);
  padding: 6px 14px;
  cursor: pointer;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}
.gt-seg :deep(.gt-seg-btn.active) {
  background: var(--accent-soft);
  color: var(--text);
}
.gt-seg-wrap {
  flex-wrap: wrap;
}
.gt-font-row {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
.gt-font-row :deep(.gt-seg-btn) {
  padding: 6px 12px;
  font-size: 13px;
}

/* ---------- 适配器网格 ---------- */
.gt-adapters {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(160px, 1fr));
  gap: 6px;
  max-height: 260px;
  overflow-y: auto;
}
/* 组件库会替换 Button 根元素的类名与内联样式（place-self 等），
   scoped 的 .gt-adapter 选择器拿不到子组件根节点，必须通过父容器 :deep() 命中。 */
.gt-adapters :deep(.gt-adapter) {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 6px 8px;
  border: 1px solid rgba(var(--border-rgb), 0.8);
  border-radius: 8px;
  background: transparent;
  color: var(--text);
  cursor: pointer;
  text-align: left;
  overflow: hidden;
  min-height: 46px;
  place-self: stretch !important;
  width: 100%;
}
.gt-adapters :deep(.gt-adapter .win-button-content-presenter) {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  justify-content: center;
  gap: 1px;
  width: 100%;
  min-width: 0;
  height: auto;
  padding: 0;
}
.gt-adapters :deep(.gt-adapter.active) {
  border-color: var(--accent);
  background: var(--accent-soft);
}
.gt-adapter-label {
  display: block;
  width: 100%;
  font-size: 12px;
  line-height: 1.3;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.gt-adapter-sample {
  display: block;
  width: 100%;
  font-size: 10px;
  line-height: 1.3;
  color: var(--text-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* ---------- 预览 ---------- */
.gt-preview {
  min-height: 72px;
  padding: 14px 12px;
  border: 1px solid rgba(var(--border-rgb), 0.6);
  border-radius: 8px;
  background: rgba(var(--surface-rgb), 0.6);
  white-space: pre-wrap;
  word-break: break-word;
  line-height: 1.6;
  font-size: 20px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}

/* ---------- 输出 ---------- */
.gt-output {
  min-height: 130px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
}

/* ---------- 提示 ---------- */
.gt-hint {
  font-size: 11px;
  line-height: 1.4;
  color: var(--text-muted);
}
.gt-muted {
  color: var(--text-muted);
  font-size: 13px;
}
.gt-notice {
  position: fixed;
  bottom: 24px;
  left: 50%;
  transform: translateX(-50%);
  padding: 6px 14px;
  border-radius: 999px;
  font-size: 12px;
  background: var(--accent-soft);
  border: 1px solid var(--accent);
  color: var(--text);
  z-index: 50;
}
</style>
