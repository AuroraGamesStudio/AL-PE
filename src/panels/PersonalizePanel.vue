<template>
  <div class="panel-personalize">
    <div class="card personalize-card">
      <div class="title-xl">{{ L.title }}</div>
      <div class="muted" style="margin:4px 0 20px">{{ L.subtitle }}</div>

      <!-- ================= 主题 ================= -->
      <div class="group-head">
        <div class="title-md">{{ L.theme }}</div>
        <div class="line"></div>
        <Button Style="SubtleButtonStyle" Padding="10,4" FontSize="12" :Content="L.refreshThemes" @Click="refreshThemes" />
        <Button Style="SubtleButtonStyle" Padding="10,4" FontSize="12" :Content="L.openThemesFolder" @Click="openFolder" />
      </div>

      <div v-if="!themes.length" class="muted hint">{{ L.themesEmpty }}</div>
      <div v-else class="theme-grid">
        <Button
          v-for="th in themes"
          :key="th.id"
          class="theme-swatch"
          :class="{ active: themeId === th.id }"
          :style="swatchStyle(th)"
          :title="themeLabel(th)"
          Style="SubtleButtonStyle"
          @Click="pickTheme(th.id)"
        >
          <span class="bar" :style="{ background: th.colors && th.colors.accent }"></span>
          <FontIcon class="tick" Glyph="&#xE73E;" FontSize="12" />
          <span class="label">{{ themeLabel(th) }}</span>
        </Button>
      </div>

      <div class="muted hint">{{ L.themeHint }}</div>

      <div v-if="currentTheme" class="theme-meta">
        <span class="badge soft">{{ L.author }}：{{ currentTheme.author || '—' }}</span>
        <span class="badge soft">{{ L.windowStyle }}：{{ currentTheme.window && currentTheme.window.glass ? L.glassOn : L.glassOff }}</span>
        <span class="badge soft">{{ L.themeFile }}：{{ currentTheme.id }}.yml</span>
      </div>
      <div class="muted hint">{{ L.customThemeHint }}</div>

      <!-- ================= 显示模式 ================= -->
      <div class="group-head">
        <div class="title-md">{{ L.display }}</div>
        <div class="line"></div>
      </div>

      <div class="switch-row">
        <div>
          <CheckBox :IsChecked="oledMode" :Content="L.oled" @update:IsChecked="oledMode = $event" />
          <div class="desc">{{ L.oledHint }}</div>
        </div>
        <span class="badge soft">{{ oledMode ? 'ON' : 'OFF' }}</span>
      </div>

      <div class="accent-block">
        <div class="accent-head">
          <span class="muted">{{ L.accent }}</span>
          <Button
            Style="SubtleButtonStyle"
            Padding="10,4"
            FontSize="12"
            :IsEnabled="!!accentOverride"
            :Content="L.accentReset"
            @Click="resetAccent"
          />
        </div>
        <div class="row accent-row">
          <input v-model="accentOverride" class="color-input" type="color" />
          <TextBox
            class="hex-input"
            :Text="accentOverride"
            PlaceholderText="#4C8BF5"
            @update:Text="accentOverride = $event"
            @LostFocus="normalizeAccent"
          />
          <span class="swatch-preview" :style="{ background: accentPreview }"></span>
        </div>
        <div class="muted hint">{{ L.accentHint }}</div>
      </div>

      <div class="notice" style="margin-top:10px">
        <span class="dot"></span>
        <span>{{ L.noAds }}</span>
      </div>

      <!-- ================= 窗口效果 ================= -->
      <div class="group-head">
        <div class="title-md">{{ L.windowEffect }}</div>
        <div class="line"></div>
      </div>

      <div class="switch-row">
        <div>
          <CheckBox :IsChecked="glass" :Content="L.glass" @update:IsChecked="glass = $event" />
          <div class="desc">{{ L.glassHint }}</div>
        </div>
        <span class="badge soft">{{ glass ? glassOpacity + '%' : '—' }}</span>
      </div>

      <div class="strength">
        <div class="strength-head">
          <span class="muted">{{ L.strength }}</span>
          <span class="muted">{{ L.strengthHint }}</span>
        </div>
        <Slider
          class="strength-slider"
          :Value="glassOpacity"
          Minimum="30"
          Maximum="100"
          StepFrequency="5"
          :IsEnabled="glass"
          @update:Value="glassOpacity = Number($event)"
        />
      </div>

      <div class="alpha-preview">
        <div class="sample" :style="{ background: 'rgba(var(--bg-rgb), ' + previewAlpha + ')' }">
          {{ L.preview }} · {{ Math.round(previewAlpha * 100) }}%
        </div>
      </div>

      <!-- ================= 背景媒体 ================= -->
      <div class="group-head">
        <div class="title-md">{{ L.bgImage }}</div>
        <div class="line"></div>
      </div>
      <div class="row">
        <Button :Content="L.chooseImage" @Click="pick('backgroundImage', '图片', ['png','jpg','jpeg','gif','webp','bmp'])" />
        <Button Style="SubtleButtonStyle" :IsEnabled="!!store.settings.backgroundImage" :Content="L.removeBg" @Click="clear('backgroundImage')" />
      </div>

      <div
        class="bg-preview"
        :class="{ empty: !store.settings.backgroundImage }"
        :style="store.settings.backgroundImage ? { backgroundImage: 'url(' + toFileUrl(store.settings.backgroundImage) + ')' } : {}"
      >
        <template v-if="store.settings.backgroundImage">
          <span class="tag">{{ baseName(store.settings.backgroundImage) }}</span>
        </template>
        <template v-else>{{ L.noPreview }}</template>
      </div>

      <div class="group-head">
        <div class="title-md">{{ L.bgVideo }}</div>
        <div class="line"></div>
      </div>
      <div class="row">
        <Button :Content="L.chooseVideo" @Click="pick('backgroundVideo', '视频', ['mp4','webm','mkv','mov'])" />
        <Button Style="SubtleButtonStyle" :IsEnabled="!!store.settings.backgroundVideo" :Content="L.stopVideo" @Click="clear('backgroundVideo')" />
      </div>

      <div class="notice" :class="{ accent: hasMedia }" style="margin-top:10px">
        <span class="dot"></span>
        <span>{{ hasMedia ? L.mediaOn : L.mediaOff }}</span>
      </div>

      <!-- ================= 背景音乐 ================= -->
      <div class="group-head">
        <div class="title-md">{{ L.bgMusic }}</div>
        <div class="line"></div>
      </div>
      <div class="row">
        <Button :Content="L.chooseMusic" @Click="pick('backgroundMusic', '音频', ['mp3','wav','ogg','flac','m4a'])" />
        <Button Style="SubtleButtonStyle" :IsEnabled="!!store.settings.backgroundMusic" :Content="L.stopMusic" @Click="clear('backgroundMusic')" />
      </div>
      <div class="muted hint">
        {{ L.musicHint }}
        <span v-if="store.settings.backgroundMusic" class="ellipsis" style="display:block;margin-top:2px">
          {{ baseName(store.settings.backgroundMusic) }}
        </span>
      </div>

      <div class="foot-row">
        <Button Style="AccentButtonStyle" :Content="L.save" @Click="save" />
        <Button Style="SubtleButtonStyle" :Content="L.reset" @Click="reset" />
      </div>
      <div class="muted status">{{ status }}</div>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, watch, onMounted } from 'vue'
import {
  store,
  persistSettings,
  applyTheme,
  applyWindowChrome,
  applyOledMode,
  applyAccentOverride,
  clampGlassOpacity,
  loadThemes,
  findTheme,
  DEFAULT_THEME_ID
} from '../store/index.js'
import { t, locale } from '../i18n.js'

const themeId = ref(store.settings.themeId || DEFAULT_THEME_ID)
const glass = ref(!!store.settings.glassEffect)
const glassOpacity = ref(store.settings.glassOpacity ?? 88)
const oledMode = ref(!!store.settings.oledMode)
const accentOverride = ref(store.settings.accentOverride || '')
const status = ref('')

/** 主题列表（来自 {exe}/Allay-Launcher/themes/*.yml） */
const themes = computed(() => store.themes || [])

/** 文案：依赖 locale，语言切换后自动重算 */
const L = computed(() => {
  locale.value
  return {
    title: t('personalize.title'),
    subtitle: t('personalize.subtitle'),
    theme: t('personalize.theme'),
    themeHint: t('personalize.themeHint'),
    customThemeHint: t('personalize.customThemeHint'),
    display: t('personal.display'),
    oled: t('personal.oled'),
    oledHint: t('personal.oledHint'),
    accent: t('personal.accent'),
    accentHint: t('personal.accentHint'),
    accentReset: t('personal.accentReset'),
    noAds: t('personal.noAds'),
    refreshThemes: t('personalize.refreshThemes'),
    openThemesFolder: t('personalize.openThemesFolder'),
    themesEmpty: t('personalize.themesEmpty'),
    themesReloaded: t('personalize.themesReloaded'),
    author: t('personalize.author'),
    windowStyle: t('personalize.windowStyle'),
    themeFile: t('personalize.themeFile'),
    glassOn: t('personalize.glassOn'),
    glassOff: t('personalize.glassOff'),
    windowEffect: t('personalize.windowEffect'),
    glass: t('personalize.glass'),
    glassHint: t('personalize.glassHint'),
    strength: t('personalize.strength'),
    strengthHint: t('personalize.strengthHint'),
    preview: t('personalize.preview'),
    bgImage: t('personalize.bgImage'),
    chooseImage: t('personalize.chooseImage'),
    removeBg: t('personalize.removeBg'),
    bgVideo: t('personalize.bgVideo'),
    chooseVideo: t('personalize.chooseVideo'),
    stopVideo: t('personalize.stopVideo'),
    bgMediaHint: t('personalize.bgMediaHint'),
    mediaOn: t('personalize.mediaOn'),
    mediaOff: t('personalize.mediaOff'),
    bgMusic: t('personalize.bgMusic'),
    chooseMusic: t('personalize.chooseMusic'),
    stopMusic: t('personalize.stopMusic'),
    musicHint: t('personalize.musicHint'),
    noPreview: t('personalize.noPreview'),
    save: t('personalize.save'),
    reset: t('personalize.reset'),
    saved: t('personalize.saved'),
    resetDone: t('personalize.resetDone'),
    picked: t('personalize.picked', { path: '{path}' }),
    cleared: t('personalize.cleared'),
    saveFailed: t('personalize.saveFailed'),
    pickFailed: t('personalize.pickFailed', { msg: '{msg}' })
  }
})

/** 当前选中主题对象 */
const currentTheme = computed(() => findTheme(themeId.value))

/** 是否设置了背景图片 / 视频 */
const hasMedia = computed(() => !!(store.settings.backgroundImage || store.settings.backgroundVideo))

/** 窗口实际透明度（用于预览条） */
const previewAlpha = computed(() => {
  if (!glass.value) return 1
  return clampGlassOpacity(glassOpacity.value)
})

/** 自定义强调色的预览色：非法/为空时回退到当前主题强调色 */
const accentPreview = computed(() => {
  const hex = accentOverride.value
  if (/^#[0-9a-fA-F]{6}$/.test(hex)) return hex
  const th = findTheme(themeId.value)
  return (th && th.colors && th.colors.accent) || '#4C8BF5'
})

/** 输入框失焦时把强调色规整为合法 hex 或清空 */
function normalizeAccent() {
  const v = String(accentOverride.value || '').trim()
  if (!v) { accentOverride.value = ''; return }
  const m = /^#?([0-9a-fA-F]{6})$/.exec(v)
  accentOverride.value = m ? '#' + m[1].toLowerCase() : ''
}

/** 清除自定义强调色，回到主题强调色 */
function resetAccent() {
  accentOverride.value = ''
}

/** 主题色块样式：以主题背景色为底，选中时用强调色描边 */
function swatchStyle(th) {
  const c = (th && th.colors) || {}
  return {
    background: c.background || '#25262E',
    borderColor: themeId.value === th.id ? c.accent || '#4C8BF5' : '',
    boxShadow: themeId.value === th.id ? `0 0 0 3px ${c.accent || '#4C8BF5'}33` : ''
  }
}

/** 主题名称：英文界面优先用 nameEn */
function themeLabel(th) {
  if (!th) return ''
  if (locale.value === 'en-US' && th.nameEn) return th.nameEn
  return th.name || th.id
}

onMounted(async () => {
  if (!themes.value.length) await loadThemes()
  // 主题列表就绪后按持久化的 id 重新应用一次
  applyTheme(themeId.value)
  syncFromTheme()
})

/** 把主题里的窗口设置同步到本地控件 */
function syncFromTheme() {
  const th = findTheme(themeId.value)
  // v2 主题开关在顶层 glassEffect，v1 主题在 window.glass
  glass.value = th.version >= 2
    ? th.glassEffect === true || th.glassEffect === 'true'
    : !!(th.window && th.window.glass)
  glassOpacity.value = (th.window && th.window.opacity) || 88
}

// 主题实时预览：切换主题立即改变控件颜色、背景色与窗口样式，
// 并立即落盘，保证重启后自动恢复所选主题
watch(themeId, (v) => {
  store.settings.themeId = v
  applyTheme(v, { syncGlass: true })
  syncFromTheme()
  persistSettings({
    themeId: v,
    glassEffect: glass.value,
    glassOpacity: glassOpacity.value
  })
})

// 窗口效果实时预览（用户可在主题基础上微调）
watch([glass, glassOpacity], () => {
  store.settings.glassEffect = glass.value
  store.settings.glassOpacity = glassOpacity.value
  applyWindowChrome()
})

// OLED 纯黑模式实时预览
watch(oledMode, (v) => {
  store.settings.oledMode = !!v
  applyOledMode()
})

// 自定义强调色实时预览
watch(accentOverride, (v) => {
  store.settings.accentOverride = v || ''
  applyAccentOverride()
})

function pickTheme(id) {
  themeId.value = id
}

/** 重新扫描主题目录（用户自制主题后无需重启） */
async function refreshThemes() {
  await loadThemes()
  applyTheme(themeId.value)
  syncFromTheme()
  status.value = L.value.themesReloaded
}

/** 在文件管理器中打开主题目录 */
async function openFolder() {
  try {
    await window.electronAPI?.openThemesFolder?.()
  } catch (e) {
    status.value = L.value.pickFailed.replace('{msg}', e?.message || String(e))
  }
}

function toFileUrl(p) {
  if (!p) return ''
  let s = String(p)
  if (/^(https?|data|blob|alpe):/i.test(s)) return s
  if (window.__PLATFORM === 'android') {
    return /^file:/i.test(s) ? s : 'file:///' + s.replace(/\\/g, '/')
  }
  s = s.replace(/^file:\/{2,3}/i, '')
  const encoded = s.replace(/\\/g, '/').split('/').map(encodeURIComponent).join('/')
  return 'alpe://file/' + encoded
}

function baseName(p) {
  if (!p) return ''
  return String(p).split(/[\\/]/).pop()
}

async function pick(field, name, exts) {
  try {
    const files = await window.electronAPI?.openFilePicker([{ name, extensions: exts }])
    if (files && files.length) {
      store.settings[field] = files[0]
      // 立即生效并落盘，重启后自动恢复（此前不点保存就会丢失）
      applyTheme(store.settings.themeId)
      await persistSettings({ [field]: files[0] })
      status.value = L.value.picked.replace('{path}', files[0])
    }
  } catch (e) {
    status.value = L.value.pickFailed.replace('{msg}', e?.message || String(e))
  }
}

async function clear(field) {
  store.settings[field] = ''
  applyTheme(store.settings.themeId)
  await persistSettings({ [field]: '' })
  status.value = L.value.cleared
}

async function save() {
  const ok = await persistSettings({
    themeId: themeId.value,
    glassEffect: glass.value,
    glassOpacity: glassOpacity.value,
    oledMode: !!oledMode.value,
    accentOverride: accentOverride.value || '',
    backgroundImage: store.settings.backgroundImage || '',
    backgroundVideo: store.settings.backgroundVideo || '',
    backgroundMusic: store.settings.backgroundMusic || ''
  })
  status.value = ok === false ? L.value.saveFailed : L.value.saved
}

async function reset() {
  themeId.value = DEFAULT_THEME_ID
  oledMode.value = false
  accentOverride.value = ''
  store.settings.backgroundImage = ''
  store.settings.backgroundVideo = ''
  store.settings.backgroundMusic = ''
  applyTheme(DEFAULT_THEME_ID)
  applyOledMode()
  applyAccentOverride()
  syncFromTheme()
  applyWindowChrome()
  await save()
  status.value = L.value.resetDone
}
</script>

<style scoped>
.panel-personalize { height: 100%; overflow-y: auto; }
.personalize-card {
  max-width: 780px;
  display: flex;
  flex-direction: column;
}

/* ---------- 主题 ---------- */
.theme-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}
.theme-swatch {
  position: relative;
  width: 92px;
  height: 60px;
  border-radius: 8px;
  border: 1px solid var(--border);
  color: #fff;
  font-size: 11px;
  font-family: var(--font);
  cursor: pointer;
  transition: transform .12s ease, border-color .12s ease, box-shadow .12s ease;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: flex-end;
  padding: 0;
  text-shadow: 0 1px 2px rgba(0, 0, 0, .55);
  overflow: hidden;
}
.theme-swatch :deep(.win-button-content-presenter) {
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  align-items: center;
}
.theme-swatch:hover { transform: translateY(-2px); }
.theme-swatch .bar {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 6px;
}
.theme-swatch .tick {
  position: absolute;
  top: 8px;
  right: 8px;
  opacity: 0;
  transition: opacity .12s ease;
}
.theme-swatch.active .tick { opacity: 1; }
.theme-swatch .label { pointer-events: none; }

.theme-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 12px;
}

/* ---------- 窗口效果 ---------- */
.strength { margin-top: 14px; }
.strength-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  font-size: 12px;
  margin-bottom: 4px;
}
.strength-slider { width: 100%; }

/* ---------- 显示模式：自定义强调色 ---------- */
.accent-block { margin-top: 16px; }
.accent-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  font-size: 12px;
  margin-bottom: 8px;
}
.accent-row { align-items: center; }
.color-input {
  width: 44px;
  height: 32px;
  padding: 2px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  cursor: pointer;
}
.color-input::-webkit-color-swatch-wrapper { padding: 0; }
.color-input::-webkit-color-swatch { border: none; border-radius: 6px; }
.hex-input { width: 120px; }
.swatch-preview {
  width: 32px;
  height: 32px;
  border-radius: 8px;
  border: 1px solid var(--border);
  box-shadow: 0 0 0 3px var(--accent-soft);
}

/* ---------- 通用 ---------- */
.section { margin: 24px 0 8px; }
.row { display: flex; gap: 8px; }
.hint { font-size: 12px; margin-top: 10px; line-height: 1.7; }
.foot-row { display: flex; gap: 8px; margin-top: 28px; }
.status { font-size: 12px; margin-top: 14px; word-break: break-all; min-height: 16px; }
</style>
