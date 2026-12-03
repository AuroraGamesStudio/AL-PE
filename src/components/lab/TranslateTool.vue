<template>
  <div class="tr-tool">
    <!-- ==================== 标题 ==================== -->
    <div class="tr-head">
      <div class="tr-title">{{ tt('lab.tr.title') }}</div>
      <div class="tr-sub">{{ tt('lab.tr.subtitle') }}</div>
    </div>

    <!-- ==================== 翻译来源 ==================== -->
    <section class="tr-card">
      <div class="tr-card-title">{{ tt('lab.tr.source') }}</div>
      <div class="tr-row">
        <Button
          Style="SubtleButtonStyle"
          FontSize="12"
          Padding="10,4"
          :IsEnabled="!busy"
          :Content="tt('lab.tr.pickJar')"
          @Click="pickJars"
        />
        <Button
          Style="SubtleButtonStyle"
          FontSize="12"
          Padding="10,4"
          :IsEnabled="!busy"
          :Content="tt('lab.tr.pickDir')"
          @Click="pickDir"
        />
        <span v-if="sourceLabel" class="tr-path mono">{{ sourceLabel }}</span>
      </div>
      <div class="tr-hint">{{ tt('lab.tr.sourceHint') }}</div>
      <div v-if="scanError" class="tr-status bad">{{ scanError }}</div>
    </section>

    <!-- ==================== 扫描结果 ==================== -->
    <section v-if="scans.length" class="tr-card">
      <div class="tr-card-title">
        {{ tt('lab.tr.scanDone') }}
        <span class="tr-count">×{{ scans.length }}</span>
      </div>
      <div class="tr-table-wrap">
        <table class="tr-table">
          <thead>
            <tr>
              <th>{{ tt('lab.tr.file') }}</th>
              <th>{{ tt('lab.tr.modid') }}</th>
              <th>{{ tt('lab.tr.entryCount') }}</th>
              <th>{{ tt('lab.tr.locale') }}</th>
              <th>{{ tt('lab.tr.zhCoverage') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="(s, i) in scans"
              :key="i"
              class="tr-scan-row"
              :class="{ active: i === activeIndex }"
              @click="selectScan(i)"
            >
              <td class="tr-file">{{ s.name }}</td>
              <td class="mono">{{ s.ok ? s.modid : '-' }}</td>
              <td>{{ s.ok ? s.count : '-' }}</td>
              <td class="mono">{{ s.ok ? (s.locales || []).join(', ') : '-' }}</td>
              <td>
                <span v-if="!s.ok" class="tr-status bad">{{ s.message || tt('lab.tr.scanFailed') }}</span>
                <span v-else :class="s.hasChinese ? 'tr-tag ok' : 'tr-tag'">
                  {{ s.hasChinese ? tt('lab.tr.hasChinese') : tt('lab.tr.noChinese') }}
                </span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <!-- ==================== 待翻译条目预览 ==================== -->
    <section v-if="activeScan && activeScan.ok" class="tr-card">
      <div class="tr-card-title">
        {{ tt('lab.tr.entriesPreview') }}
        <span class="tr-count">×{{ rows.length }}</span>
      </div>
      <div v-if="!rows.length" class="tr-empty">{{ tt('lab.tr.noEntries') }}</div>
      <div v-else class="tr-preview">
        <div v-for="row in previewRows" :key="row.key" class="tr-preview-row">
          <span class="tr-key mono">{{ row.key }}</span>
          <span class="tr-src">{{ row.source }}</span>
        </div>
        <HyperlinkButton
          v-if="rows.length > previewLimit"
          Padding="0"
          FontSize="12"
          :Content="showAll ? tt('lab.tr.showLess') : tt('lab.tr.showMore')"
          @Click="showAll = !showAll"
        />
      </div>
    </section>

    <!-- ==================== 翻译选项 ==================== -->
    <section v-if="rows.length" class="tr-card">
      <div class="tr-card-title">{{ tt('lab.tr.options') }}</div>
      <div class="tr-opts">
        <label class="tr-opt">
          <span>{{ tt('lab.tr.batchSize') }}</span>
          <NumberBox
            class="tr-input tr-num"
            :Value="options.batchSize"
            Minimum="1"
            Maximum="200"
            @update:Value="options.batchSize = Number($event) || 1"
          />
        </label>
        <label class="tr-opt">
          <span>{{ tt('lab.tr.concurrency') }}</span>
          <NumberBox
            class="tr-input tr-num"
            :Value="options.concurrency"
            Minimum="1"
            Maximum="5"
            @update:Value="options.concurrency = Number($event) || 1"
          />
        </label>
        <label class="tr-opt">
          <span>{{ tt('lab.tr.retry') }}</span>
          <NumberBox
            class="tr-input tr-num"
            :Value="options.retry"
            Minimum="0"
            Maximum="5"
            @update:Value="options.retry = Number($event) || 0"
          />
        </label>
        <CheckBox
          class="tr-check"
          :IsChecked="options.skipExisting"
          :Content="tt('lab.tr.skipExisting')"
          @update:IsChecked="options.skipExisting = $event === true"
        />
        <CheckBox
          class="tr-check"
          :IsChecked="options.onlyMissing"
          :Content="tt('lab.tr.onlyMissing')"
          @update:IsChecked="options.onlyMissing = $event === true"
        />
      </div>

      <div v-if="!hasAiKey" class="tr-status warn">{{ tt('lab.tr.noKeyHint') }}</div>

      <div class="tr-actions">
        <Button
          Style="AccentButtonStyle"
          FontSize="12"
          Padding="10,4"
          :IsEnabled="!(busy || task.status === 'running')"
          :Content="tt('lab.tr.start')"
          @Click="startTranslate"
        />
        <Button
          v-if="task.status === 'running'"
          Style="SubtleButtonStyle"
          FontSize="12"
          Padding="10,4"
          :Content="tt('lab.tr.pause')"
          @Click="pauseTranslate"
        />
        <Button
          v-else-if="task.status === 'paused'"
          Style="SubtleButtonStyle"
          FontSize="12"
          Padding="10,4"
          :Content="tt('lab.tr.resume')"
          @Click="resumeTranslate"
        />
        <Button
          v-if="task.status === 'running' || task.status === 'paused'"
          Style="SubtleButtonStyle"
          FontSize="12"
          Padding="10,4"
          :Content="tt('lab.tr.cancel')"
          @Click="cancelTranslate"
        />
      </div>
    </section>

    <!-- ==================== 进度 ==================== -->
    <section v-if="rows.length" class="tr-card">
      <div class="tr-card-title">{{ tt('lab.tr.progress') }}</div>
      <div class="tr-bar">
        <div class="tr-bar-fill" :style="{ width: progressPercent + '%' }"></div>
      </div>
      <div class="tr-stats">
        <span>{{ tt('lab.tr.status') }}：{{ statusText }}</span>
        <span>{{ tt('lab.tr.total') }}：{{ task.total }}</span>
        <span>{{ tt('lab.tr.done') }}：{{ task.done }}</span>
        <span>{{ tt('lab.tr.failed') }}：{{ task.failed }}</span>
        <span>{{ tt('lab.tr.eta') }}：{{ etaText }}</span>
      </div>
    </section>

    <!-- ==================== 翻译明细 ==================== -->
    <section v-if="rows.length" class="tr-card">
      <div class="tr-card-title">{{ tt('lab.tr.rows') }}</div>
      <div class="tr-table-wrap tall">
        <table class="tr-table">
          <thead>
            <tr>
              <th class="w-key">Key</th>
              <th>{{ tt('lab.tr.source2') }}</th>
              <th>{{ tt('lab.tr.target') }}</th>
              <th class="w-state">{{ tt('lab.tr.reason') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in rows" :key="row.key">
              <td class="tr-key mono">{{ row.key }}</td>
              <td class="tr-src">{{ row.source }}</td>
              <td>
                <TextBox
                  class="tr-input tr-target"
                  :Text="row.target"
                  @update:Text="row.target = $event; row.status = row.target ? 'done' : 'pending'"
                />
              </td>
              <td>
                <span v-if="row.status === 'failed'" class="tr-status bad">{{ row.reason }}</span>
                <span v-else-if="row.status === 'done'" class="tr-tag ok">OK</span>
                <span v-else class="tr-muted">-</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <!-- ==================== 导出 / 导入 ==================== -->
    <section v-if="rows.length" class="tr-card">
      <div class="tr-card-title">{{ tt('lab.tr.export') }}</div>
      <div class="tr-opts">
        <label class="tr-opt grow">
          <span>{{ tt('lab.tr.packName') }}</span>
          <TextBox class="tr-input" :Text="pack.packName" @update:Text="pack.packName = $event" />
        </label>
        <label class="tr-opt grow">
          <span>{{ tt('lab.tr.packDesc') }}</span>
          <TextBox class="tr-input" :Text="pack.packDesc" @update:Text="pack.packDesc = $event" />
        </label>
        <label class="tr-opt">
          <span>{{ tt('lab.tr.gameVersion') }}</span>
          <TextBox class="tr-input tr-num" :Text="pack.gameVersion" @update:Text="pack.gameVersion = $event" />
        </label>
      </div>
      <div class="tr-actions">
        <Button
          Style="AccentButtonStyle"
          FontSize="12"
          Padding="10,4"
          :IsEnabled="!(busy || !filledCount)"
          :Content="tt('lab.tr.export')"
          @Click="exportPack"
        />
        <HyperlinkButton
          FontSize="12"
          :IsEnabled="!busy"
          :Content="tt('lab.tr.exportJson')"
          @Click="exportJson"
        />
        <HyperlinkButton
          FontSize="12"
          :IsEnabled="!busy"
          :Content="tt('lab.tr.exportExternal')"
          @Click="exportExternal"
        />
        <HyperlinkButton
          FontSize="12"
          :IsEnabled="!busy"
          :Content="tt('lab.tr.importResult')"
          @Click="triggerImport"
        />
        <HyperlinkButton FontSize="12" :Content="tt('lab.tr.openFolder')" @Click="openFolder" />
      </div>
      <div class="tr-hint">{{ tt('lab.tr.exportHint') }}</div>
      <input ref="importInput" class="tr-hidden-file" type="file" accept=".json,.csv,.txt" @change="onImportFile" />
      <div v-if="exportStatus" class="tr-status" :class="exportOk ? 'ok' : 'bad'">{{ exportStatus }}</div>
    </section>

    <!-- ==================== 质量提示 ==================== -->
    <section class="tr-card quiet">
      <div class="tr-card-title">{{ tt('lab.tr.quality') }}</div>
      <ul class="tr-quality">
        <li>{{ tt('lab.tr.qualitySignature') }}</li>
        <li>{{ tt('lab.tr.qualityOfficial') }}</li>
        <li>{{ tt('lab.tr.qualityPersonal') }}</li>
      </ul>
    </section>
  </div>
</template>

<script setup>
/**
 * TranslateTool —— 模组翻译工具（自制 UI）
 *
 * 功能对标 Axolotl Launcher 的 mod 翻译工具：
 *  - 选择单个/多个模组 jar，或整个 mods 目录，扫描其中的语言文件
 *  - 展示每种语言、条目数、是否已含中文
 *  - 批量调用已配置的 AI（复用设置里的 aiApiUrl / aiApiKey / aiModel，不新增 IPC）
 *    进行翻译；支持每批条数、并发、失败重试、跳过已有中文、仅翻译缺失项、暂停/继续/取消
 *  - 实时进度（总数 / 已完成 / 失败 / 预计剩余）与逐条「原文 → 译文」明细
 *  - 导出为汉化资源包（复用 lab:translate-export），或导出 JSON 覆盖文件
 *  - 无 AI 密钥时，提供「导出待翻译文件（外部 AI）」+「导入翻译结果」的降级流程
 *
 * 说明：
 *  - 渲染进程受 CORS 限制无法直连部分 AI 服务，失败时会给出可读提示并引导使用导出/导入流程。
 *  - 本组件自包含，不修改任何只读文件；所有文案走 tt()（locales/lab-community.js 优先）。
 */
import { ref, reactive, computed } from 'vue'
import { t, locale } from '../../i18n.js'
import { zh as labZh, en as labEn } from '../../locales/lab-community.js'
import { store } from '../../store/index.js'

/* ---------- 本地文案（lab-community.js 优先，其次回退 i18n.js） ---------- */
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

/* ---------- 桥接 ---------- */
function api() {
  return typeof window !== 'undefined' ? window.electronAPI : null
}

/* ---------- 状态 ---------- */
const busy = ref(false)
const scanError = ref('')
const sourceLabel = ref('')
const scans = ref([])
const activeIndex = ref(-1)
const showAll = ref(false)
const previewLimit = 60

const rows = ref([])
const options = reactive({
  batchSize: 20,
  concurrency: 1,
  skipExisting: true,
  onlyMissing: true,
  retry: 1
})
const pack = reactive({
  packName: 'AllayLauncher 汉化',
  packDesc: '由 AllayLauncher 模组翻译工具生成',
  gameVersion: '1.21.1'
})

const task = reactive({
  status: 'idle',
  total: 0,
  done: 0,
  failed: 0,
  startedAt: 0,
  elapsed: 0
})

const exportStatus = ref('')
const exportOk = ref(false)
const importInput = ref(null)

/* ---------- 派生 ---------- */
const activeScan = computed(() => (activeIndex.value >= 0 ? scans.value[activeIndex.value] : null))
const previewRows = computed(() => (showAll.value ? rows.value : rows.value.slice(0, previewLimit)))
const filledCount = computed(() => rows.value.filter((r) => r.target && r.target.trim()).length)
const hasAiKey = computed(() => Boolean(String(store.settings.aiApiKey || '').trim()))
const progressPercent = computed(() => {
  if (!task.total) return 0
  return Math.min(100, Math.round(((task.done + task.failed) / task.total) * 100))
})
const statusText = computed(() => {
  switch (task.status) {
    case 'running':
      return tt('lab.tr.statusRunning')
    case 'paused':
      return tt('lab.tr.statusPaused')
    case 'done':
      return tt('lab.tr.statusDone')
    case 'cancelled':
      return tt('lab.tr.statusCancelled')
    default:
      return tt('lab.tr.statusIdle')
  }
})
const etaText = computed(() => {
  if (task.status !== 'running' || task.done <= 0) return '-'
  const per = task.elapsed / Math.max(1, task.done + task.failed)
  const remain = Math.max(0, task.total - task.done - task.failed)
  const sec = Math.round((per * remain) / 1000)
  if (sec <= 0) return '-'
  const mm = Math.floor(sec / 60)
  const ss = sec % 60
  return tt('lab.tr.etaValue', { time: mm > 0 ? `${mm}m${ss}s` : `${ss}s` })
})

/* ---------- 运行控制 ---------- */
let cancelled = false
let paused = false
let timer = null

/* ---------- 扫描 ---------- */
async function pickJars() {
  try {
    const files = await api()?.openFilePicker?.([{ name: 'Minecraft Mod', extensions: ['jar'] }])
    if (!files || !files.length) return
    sourceLabel.value = files.length === 1 ? files[0] : `${files.length} 个文件`
    await scanPaths(files.map((p) => ({ path: p, name: baseName(p) })))
  } catch (e) {
    scanError.value = e?.message || String(e)
  }
}

async function pickDir() {
  try {
    const dir = await api()?.openDirectoryPicker?.()
    if (!dir) return
    sourceLabel.value = dir
    if (typeof api()?.translateScanDir === 'function') {
      busy.value = true
      scanError.value = ''
      const res = await api().translateScanDir(dir)
      busy.value = false
      if (!res || res.success === false) {
        scanError.value = res?.message || tt('lab.tr.scanFailed')
        return
      }
      scans.value = (res.jars || []).map(normalizeScan)
      activeIndex.value = scans.value.findIndex((s) => s.ok)
      if (activeIndex.value < 0 && scans.value.length) activeIndex.value = 0
      buildRows()
      if (!scans.value.length) scanError.value = tt('lab.tr.scanEmpty')
      return
    }
    scanError.value = '当前构建未启用目录扫描桥接，请改用「选择模组文件」'
  } catch (e) {
    busy.value = false
    scanError.value = e?.message || String(e)
  }
}

async function scanPaths(items) {
  busy.value = true
  scanError.value = ''
  const out = []
  for (const item of items) {
    try {
      const res = await api()?.translateInspect?.(item.path)
      out.push(normalizeScan({ ...(res || {}), name: item.name, path: item.path }))
    } catch (e) {
      out.push({ ok: false, name: item.name, path: item.path, message: e?.message || String(e) })
    }
  }
  busy.value = false
  scans.value = out
  activeIndex.value = out.findIndex((s) => s.ok)
  if (activeIndex.value < 0 && out.length) activeIndex.value = 0
  buildRows()
  if (!out.some((s) => s.ok)) scanError.value = tt('lab.tr.scanEmpty')
}

function normalizeScan(res) {
  if (!res || res.success === false) {
    return { ok: false, name: res?.name || baseName(res?.path || ''), path: res?.path || '', message: res?.message || tt('lab.tr.scanFailed') }
  }
  return {
    ok: true,
    name: res.name || baseName(res.path || res.sourceFile || ''),
    path: res.path || '',
    modid: res.modid || '',
    modids: res.modids || [],
    locales: res.locales || [],
    hasChinese: !!res.hasChinese,
    sourceFile: res.sourceFile || '',
    count: res.count || (res.entries || []).length,
    entries: res.entries || []
  }
}

function selectScan(i) {
  activeIndex.value = i
  buildRows()
}

function buildRows() {
  const scan = activeScan.value
  if (!scan || !scan.ok) {
    rows.value = []
    return
  }
  rows.value = (scan.entries || []).map((e) => ({
    key: e.key,
    source: e.source,
    target: '',
    modid: scan.modid || '',
    status: 'pending',
    reason: ''
  }))
  task.status = 'idle'
  task.total = rows.value.length
  task.done = 0
  task.failed = 0
}

function baseName(p) {
  const s = String(p || '')
  const parts = s.split(/[\\/]/)
  return parts[parts.length - 1] || s
}

/* ---------- 翻译主流程 ---------- */
function pendingRows() {
  return rows.value.filter((r) => {
    if (options.onlyMissing && r.target && r.target.trim()) return false
    if (options.skipExisting && r.target && r.target.trim()) return false
    return r.status !== 'done'
  })
}

async function startTranslate() {
  if (!rows.value.length) {
    scanError.value = tt('lab.tr.needScan')
    return
  }
  if (!hasAiKey.value) {
    exportStatus.value = tt('lab.tr.noKeyHint')
    exportOk.value = false
    return
  }
  cancelled = false
  paused = false
  task.status = 'running'
  task.startedAt = Date.now()
  task.elapsed = 0
  task.total = rows.value.length
  task.done = rows.value.filter((r) => r.status === 'done').length
  task.failed = 0
  startTimer()

  const queue = pendingRows()
  const batchSize = Math.max(1, Number(options.batchSize) || 20)
  const concurrency = Math.max(1, Math.min(5, Number(options.concurrency) || 1))

  const batches = []
  for (let i = 0; i < queue.length; i += batchSize) batches.push(queue.slice(i, i + batchSize))

  let cursor = 0
  const workers = new Array(Math.min(concurrency, batches.length || 1)).fill(0).map(async () => {
    for (;;) {
      if (cancelled || paused) return
      const idx = cursor
      cursor += 1
      if (idx >= batches.length) return
      await runBatch(batches[idx])
    }
  })
  await Promise.all(workers)

  stopTimer()
  if (cancelled) {
    task.status = 'cancelled'
  } else if (paused) {
    task.status = 'paused'
  } else {
    task.status = 'done'
  }
}

async function runBatch(batch) {
  const retry = Math.max(0, Number(options.retry) || 0)
  let attempt = 0
  for (;;) {
    try {
      const map = await callAi(batch)
      for (const row of batch) {
        const val = map[row.key]
        if (typeof val === 'string' && val.trim()) {
          row.target = val.trim()
          row.status = 'done'
          row.reason = ''
        } else {
          row.status = 'failed'
          row.reason = 'AI 未返回该条目'
        }
      }
      break
    } catch (e) {
      if (attempt >= retry) {
        for (const row of batch) {
          row.status = 'failed'
          row.reason = e?.message || String(e)
        }
        break
      }
      attempt += 1
      await sleep(600 * attempt)
    }
  }
  for (const row of batch) {
    if (row.status === 'done') task.done += 1
    else if (row.status === 'failed') task.failed += 1
  }
}

/* ---------- AI 调用（复用设置中的 OpenAI 兼容接口，不新增 IPC） ---------- */
const SYSTEM_PROMPT =
  '你是 Minecraft 模组本地化专家。把给定的 JSON 对象的每个值翻译成简体中文，' +
  '保持 Minecraft 术语（如 Redstone 红石、Crafting Table 工作台）与占位符（%s、%1$s、{0}、\\n）原样不变，' +
  '不要翻译 key。只返回一个 JSON 对象，key 与输入完全一致，值为译文，不要输出任何解释或代码块标记。'

async function callAi(batch) {
  const url = String(store.settings.aiApiUrl || 'https://apihub.agnes-ai.com/v1/chat/completions').trim()
  const key = String(store.settings.aiApiKey || '').trim()
  const model = String(store.settings.aiModel || 'agnes-2.5-flash').trim()

  const obj = {}
  for (const row of batch) obj[row.key] = row.source

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${key}`
    },
    body: JSON.stringify({
      model,
      temperature: 0.2,
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: JSON.stringify(obj) }
      ]
    }),
    signal: AbortSignal.timeout(90000)
  })
  if (!res.ok) throw new Error(`AI 接口返回 HTTP ${res.status}`)
  const json = await res.json()
  const text = json?.choices?.[0]?.message?.content || ''
  const parsed = extractJson(text)
  if (!parsed || typeof parsed !== 'object') throw new Error('AI 返回内容无法解析为 JSON')
  return parsed
}

function extractJson(text) {
  const raw = String(text || '').trim()
  try {
    return JSON.parse(raw)
  } catch {
    /* 继续尝试从代码块或大括号中提取 */
  }
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i)
  if (fenced) {
    try {
      return JSON.parse(fenced[1].trim())
    } catch {
      /* 忽略 */
    }
  }
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start >= 0 && end > start) {
    try {
      return JSON.parse(raw.slice(start, end + 1))
    } catch {
      return null
    }
  }
  return null
}

/* ---------- 暂停 / 继续 / 取消 ---------- */
function pauseTranslate() {
  paused = true
  task.status = 'paused'
}
function resumeTranslate() {
  paused = false
  startTranslate()
}
function cancelTranslate() {
  cancelled = true
  paused = false
}

function startTimer() {
  stopTimer()
  timer = setInterval(() => {
    task.elapsed = Date.now() - task.startedAt
  }, 500)
}
function stopTimer() {
  if (timer) {
    clearInterval(timer)
    timer = null
  }
}
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/* ---------- 导出 / 导入 ---------- */
async function exportPack() {
  const filled = rows.value.filter((r) => r.target && r.target.trim())
  if (!filled.length) {
    exportStatus.value = tt('lab.tr.buildFailed')
    exportOk.value = false
    return
  }
  busy.value = true
  try {
    const res = await api()?.translateExport?.({
      entries: filled.map((r) => ({ key: r.key, value: r.target, modid: r.modid })),
      modid: activeScan.value?.modid,
      packName: pack.packName,
      packDesc: pack.packDesc,
      gameVersion: pack.gameVersion
    })
    if (res && res.success === false) {
      exportOk.value = false
      exportStatus.value = res.message || tt('lab.tr.buildFailed')
    } else {
      exportOk.value = true
      exportStatus.value = tt('lab.tr.built', { file: res?.file || '' })
    }
  } catch (e) {
    exportOk.value = false
    exportStatus.value = e?.message || String(e)
  } finally {
    busy.value = false
  }
}

function exportJson() {
  const filled = rows.value.filter((r) => r.target && r.target.trim())
  const obj = {}
  for (const r of filled) obj[r.key] = r.target
  downloadBlob(JSON.stringify(obj, null, 2), `${activeScan.value?.modid || 'lang'}_zh_cn.json`)
}

function exportExternal() {
  const obj = {}
  for (const r of rows.value) obj[r.key] = r.source
  downloadBlob(JSON.stringify(obj, null, 2), `${activeScan.value?.modid || 'lang'}_todo.json`)
}

function downloadBlob(text, filename) {
  try {
    const blob = new Blob([text], { type: 'application/json;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    setTimeout(() => URL.revokeObjectURL(url), 2000)
  } catch (e) {
    exportOk.value = false
    exportStatus.value = e?.message || String(e)
  }
}

function triggerImport() {
  importInput.value?.click()
}

async function onImportFile(event) {
  const file = event?.target?.files?.[0]
  if (!file) return
  try {
    const text = await file.text()
    const map = parseImport(text)
    if (!map) {
      exportOk.value = false
      exportStatus.value = tt('lab.tr.importFailed')
      return
    }
    let count = 0
    for (const row of rows.value) {
      const val = map[row.key]
      if (typeof val === 'string' && val.trim()) {
        row.target = val.trim()
        row.status = 'done'
        row.reason = ''
        count += 1
      }
    }
    task.done = rows.value.filter((r) => r.status === 'done').length
    exportOk.value = true
    exportStatus.value = tt('lab.tr.importDone', { count })
  } catch (e) {
    exportOk.value = false
    exportStatus.value = e?.message || tt('lab.tr.importFailed')
  } finally {
    if (event?.target) event.target.value = ''
  }
}

function parseImport(text) {
  const raw = String(text || '').trim()
  if (!raw) return null
  if (raw.startsWith('{')) {
    try {
      return JSON.parse(raw)
    } catch {
      return null
    }
  }
  // CSV / TSV：key,value 或 key<TAB>value
  const map = {}
  const lines = raw.split(/\r?\n/)
  for (const line of lines) {
    if (!line.trim()) continue
    const sep = line.includes('\t') ? '\t' : ','
    const idx = line.indexOf(sep)
    if (idx <= 0) continue
    const key = line.slice(0, idx).trim().replace(/^"|"$/g, '')
    const value = line.slice(idx + 1).trim().replace(/^"|"$/g, '')
    if (key) map[key] = value
  }
  return Object.keys(map).length ? map : null
}

async function openFolder() {
  try {
    await api()?.openLabFolder?.('resourcepacks')
  } catch (e) {
    exportOk.value = false
    exportStatus.value = e?.message || String(e)
  }
}

defineExpose({
  get rows() {
    return rows.value
  },
  startTranslate
})
</script>

<style scoped>
.tr-tool {
  display: flex;
  flex-direction: column;
  gap: 12px;
  color: var(--text);
  min-height: 0;
}
.tr-head {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.tr-title {
  font-size: 15px;
  font-weight: 600;
}
.tr-sub {
  font-size: 12px;
  color: var(--text-muted);
}

.tr-card {
  border: 1px solid rgba(var(--border-rgb), 0.6);
  border-radius: 10px;
  padding: 12px;
  background: rgba(var(--surface-alt-rgb), 0.4);
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.tr-card.quiet {
  background: transparent;
  border-style: dashed;
}
.tr-card-title {
  font-size: 13px;
  font-weight: 600;
  display: flex;
  align-items: center;
  gap: 6px;
}
.tr-count {
  font-size: 11px;
  color: var(--text-muted);
  font-weight: 400;
}

.tr-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.tr-path {
  font-size: 11px;
  color: var(--text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 100%;
}

.tr-input {
  min-width: 0;
}
.tr-num {
  width: 72px;
}

.tr-opts {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: center;
}
.tr-opt {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--text-muted);
}
.tr-opt.grow {
  flex: 1;
  min-width: 160px;
}
.tr-opt.grow .tr-input {
  flex: 1;
}
.tr-check {
  font-size: 12px;
  color: var(--text-muted);
  padding: 2px 0;
}
.tr-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.tr-table-wrap {
  overflow: auto;
  max-height: 260px;
  border: 1px solid rgba(var(--border-rgb), 0.4);
  border-radius: 8px;
}
.tr-table-wrap.tall {
  max-height: 420px;
}
.tr-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
}
.tr-table th {
  position: sticky;
  top: 0;
  background: rgba(var(--surface-alt-rgb), 0.95);
  text-align: left;
  padding: 6px 8px;
  font-weight: 600;
  color: var(--text-muted);
  border-bottom: 1px solid rgba(var(--border-rgb), 0.6);
  white-space: nowrap;
}
.tr-table td {
  padding: 5px 8px;
  border-bottom: 1px solid rgba(var(--border-rgb), 0.25);
  vertical-align: middle;
}
.tr-scan-row {
  cursor: pointer;
}
.tr-scan-row:hover {
  background: rgba(var(--hover-rgb), 0.5);
}
.tr-scan-row.active {
  background: var(--accent-soft, rgba(var(--hover-rgb), 0.7));
}
.tr-file {
  max-width: 220px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.tr-key {
  font-size: 11px;
  color: var(--text-muted);
  max-width: 200px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.tr-src {
  color: var(--text);
  max-width: 300px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.tr-target {
  width: 100%;
}
.w-key {
  width: 22%;
}
.w-state {
  width: 18%;
}

.tr-preview {
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-height: 220px;
  overflow: auto;
}
.tr-preview-row {
  display: flex;
  gap: 10px;
  font-size: 12px;
  border-bottom: 1px solid rgba(var(--border-rgb), 0.2);
  padding-bottom: 3px;
}
.tr-preview-row .tr-key {
  flex: 0 0 40%;
}
.tr-preview-row .tr-src {
  flex: 1;
}

.tr-bar {
  height: 8px;
  border-radius: 6px;
  background: rgba(var(--border-rgb), 0.5);
  overflow: hidden;
}
.tr-bar-fill {
  height: 100%;
  background: var(--accent);
  transition: width 0.25s ease;
}
.tr-stats {
  display: flex;
  flex-wrap: wrap;
  gap: 14px;
  font-size: 12px;
  color: var(--text-muted);
}

.tr-hint {
  font-size: 11px;
  color: var(--text-muted);
}
.tr-muted {
  color: var(--text-muted);
}
.tr-empty {
  font-size: 12px;
  color: var(--text-muted);
  padding: 8px 0;
}
.tr-status {
  font-size: 12px;
}
.tr-status.ok {
  color: var(--accent);
}
.tr-status.bad {
  color: #e06c75;
}
.tr-status.warn {
  color: #d9a441;
}
.tr-tag {
  display: inline-block;
  font-size: 11px;
  padding: 1px 7px;
  border-radius: 999px;
  border: 1px solid rgba(var(--border-rgb), 0.8);
  color: var(--text-muted);
}
.tr-tag.ok {
  color: var(--accent);
  border-color: var(--accent);
}
.tr-quality {
  margin: 0;
  padding-left: 18px;
  font-size: 12px;
  color: var(--text-muted);
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.tr-hidden-file {
  display: none;
}
.mono {
  font-family: 'Cascadia Mono', Consolas, monospace;
}
</style>
