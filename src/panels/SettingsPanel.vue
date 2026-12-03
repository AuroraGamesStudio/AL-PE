<template>
  <div class="panel-settings">
    <div class="card settings-card">
      <div class="title-xl">{{ t('settings.title') }}</div>

      <!-- 界面语言 -->
      <div class="muted label">{{ t('settings.language') }}</div>
      <ComboBox
        class="full"
        :ItemsSource="LOCALES"
        DisplayMemberPath="native"
        SelectedValuePath="id"
        :SelectedValue="language"
        @SelectionChanged="onLanguageSel"
      />
      <div class="muted hint">{{ t('settings.languageHint') }}</div>

      <div class="divider"></div>

      <div class="muted label">{{ t('settings.gameDir') }}</div>
      <div class="row">
        <TextBox class="grow" :Text="minecraftRoot" @update:Text="minecraftRoot = $event" />
        <Button :Content="t('common.browse')" @Click="browseRoot" />
      </div>

      <div class="muted label">{{ t('settings.javaPath') }}</div>
      <div class="row">
        <TextBox class="grow" :Text="javaPath" :PlaceholderText="t('settings.javaPlaceholder')" @update:Text="javaPath = $event" />
        <Button :Content="t('common.browse')" @Click="browseJava" />
      </div>

      <CheckBox
        class="opt"
        :IsChecked="autoInstallJava"
        :Content="t('settings.autoJava')"
        @update:IsChecked="autoInstallJava = $event"
      />
      <div class="muted hint">{{ t('settings.autoJavaHint') }}</div>

      <div class="muted" style="margin:18px 0 6px">
        {{ t('settings.maxMemory') }}：<span class="mem-value">{{ maxMemory }} MB</span>
      </div>
      <Slider
        class="mem-slider"
        :Value="maxMemory"
        Minimum="512"
        Maximum="32768"
        StepFrequency="512"
        @update:Value="onMemoryInput"
      />

      <div class="divider"></div>

      <CheckBox class="opt" :IsChecked="useMirror" :Content="t('settings.useMirror')" @update:IsChecked="useMirror = $event" />
      <CheckBox class="opt" :IsChecked="versionIsolation" :Content="t('settings.versionIsolation')" @update:IsChecked="versionIsolation = $event" />
      <CheckBox class="opt" :IsChecked="memoryOptimize" :Content="t('settings.memoryOptimize')" @update:IsChecked="memoryOptimize = $event" />
      <div class="muted hint">{{ t('settings.memoryOptimizeHint') }}</div>

      <div class="divider"></div>

      <div class="muted label">{{ t('settings.downloadConcurrency') }}：<span class="mem-value">{{ downloadConcurrency }}</span></div>
      <Slider
        class="mem-slider"
        :Value="downloadConcurrency"
        Minimum="1"
        Maximum="8"
        StepFrequency="1"
        @update:Value="downloadConcurrency = Number($event)"
      />
      <div class="muted hint">{{ t('settings.downloadConcurrencyHint') }}</div>

      <div class="divider"></div>

      <!-- AI 报错解读 -->
      <CheckBox class="opt" :IsChecked="aiErrorAnalysis" :Content="t('settings.aiAnalysis')" @update:IsChecked="aiErrorAnalysis = $event" />
      <div class="muted hint">{{ t('settings.aiAnalysisHint') }}</div>

      <div class="divider"></div>

      <div class="muted label">{{ t('settings.clientId') }}</div>
      <TextBox class="full" :Text="clientId" PlaceholderText="Azure application (client) ID" @update:Text="clientId = $event" />

      <Button
        class="save-btn"
        Style="AccentButtonStyle"
        HorizontalAlignment="Left"
        :Content="t('settings.save')"
        @Click="save"
      />
      <div class="muted status">{{ status }}</div>
    </div>
  </div>
</template>

<script setup>
import { ref, watch } from 'vue'
import { store, persistSettings } from '../store/index.js'
import { t, LOCALES } from '../i18n.js'

const minecraftRoot = ref(store.settings.minecraftRoot || '')
const javaPath = ref(store.settings.javaPath || '')
const maxMemory = ref(store.settings.maxMemoryMb || 2048)
const useMirror = ref(store.settings.useMirror ?? true)
const versionIsolation = ref(store.settings.versionIsolation ?? true)
const memoryOptimize = ref(store.settings.memoryOptimizeOnLaunch === true)
const clientId = ref(store.settings.microsoftClientId || '')
const language = ref(store.settings.language || 'zh-CN')
const autoInstallJava = ref(store.settings.autoInstallJava !== false)
const aiErrorAnalysis = ref(store.settings.aiErrorAnalysis !== false)
const downloadConcurrency = ref(store.settings.downloadConcurrency || 3)
const status = ref('')

watch(maxMemory, (v) => {
  const clamped = Math.min(32768, Math.max(512, Math.round(v / 512) * 512))
  if (clamped !== v) maxMemory.value = clamped
})

/** CheckBox 的 IsChecked 可能以字符串形式回传，统一转成布尔 */
function toBool(v) {
  return v === true || v === 'true'
}

/** 内存滑块：按 512MB 步进吸附 */
function onMemoryInput(v) {
  const n = Number(v)
  if (Number.isFinite(n)) maxMemory.value = n
}

/** 下载并发数变更即时生效（Android） */
watch(downloadConcurrency, (n) => {
  window.electronAPI?.setDownloadConcurrency?.(Math.max(1, Math.min(8, n)))
})

/** 语言即时生效（无需点保存） */
async function onLanguageSel(e) {
  const item = e && Array.isArray(e.AddedItems) ? e.AddedItems[0] : undefined
  const id = item && typeof item === 'object' ? item.id : item
  if (!id || id === language.value) return
  language.value = id
  await persistSettings({ language: id })
}

async function browseRoot() {
  const dir = await window.electronAPI?.openDirectoryPicker()
  if (dir) minecraftRoot.value = Array.isArray(dir) ? dir[0] : dir
}
async function browseJava() {
  const files = await window.electronAPI?.openFilePicker([{ name: 'Java', extensions: ['exe'] }])
  if (files && files.length) javaPath.value = files[0]
}

async function save() {
  const ok = await persistSettings({
    language: language.value,
    minecraftRoot: minecraftRoot.value,
    javaPath: javaPath.value || null,
    maxMemoryMb: maxMemory.value,
    useMirror: useMirror.value,
    versionIsolation: versionIsolation.value,
    memoryOptimizeOnLaunch: memoryOptimize.value,
    microsoftClientId: clientId.value,
    autoInstallJava: autoInstallJava.value,
    aiErrorAnalysis: aiErrorAnalysis.value,
    downloadConcurrency: downloadConcurrency.value
  })
  status.value = ok === false ? t('settings.saveFailed') : t('settings.saved')
}
</script>

<style scoped>
.panel-settings { height: 100%; overflow-y: auto; }
.settings-card {
  max-width: 720px;
  display: flex;
  flex-direction: column;
}
.title-xl { color: var(--text-primary); }
.label { margin: 16px 0 6px; color: var(--text-secondary); }
.hint { font-size: 11px; margin-top: 4px; color: var(--text-tertiary, var(--text-secondary)); }
.row { display: flex; gap: 8px; align-items: center; }
.grow { flex: 1; min-width: 0; }
.full { width: 100%; }
.opt { margin-top: 12px; }
.mem-value { color: var(--text-primary); }
.mem-slider { width: 100%; }
.save-btn { margin-top: 24px; }
.status { font-size: 12px; margin-top: 18px; word-break: break-all; color: var(--text-secondary); }
.divider {
  height: 1px;
  background: var(--stroke-divider, #ffffff14);
  margin: 22px 0 4px;
}
.muted { color: var(--text-secondary); }
</style>
