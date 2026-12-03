<template>
  <div class="panel-toolbox">
    <div class="tb-head">
      <div>
        <div class="title-xl">{{ t('toolbox.title') }}</div>
        <div class="muted sub">{{ t('toolbox.subtitle') }}</div>
      </div>
      <Button Style="SubtleButtonStyle" Padding="10,4" FontSize="12" :IsEnabled="!busy" :Content="t('toolbox.refresh')" @Click="refresh" />
    </div>

    <!-- 标签页 -->
    <SelectorBar class="tabs" @SelectionChanged="onBarSel" @update:SelectedItem="onSelNode">
      <SelectorBarItem
        v-for="tab in TABS"
        :key="tab.id"
        :Text="t(tab.key)"
        :Tag="tab.id"
        :IsSelected="active === tab.id"
      />
    </SelectorBar>

    <div class="tb-body">
      <!-- ================= 实例管理 ================= -->
      <section v-if="active === 'instances'">
        <div class="group-head">
          <div class="title-md">{{ t('instances.list') }}</div>
          <div class="line"></div>
          <span class="muted tiny-text">{{ t('instances.count', { n: instances.length }) }}</span>
        </div>

        <div v-if="!instances.length" class="muted empty">{{ t('toolbox.empty') }}</div>
        <div v-else class="inst-list">
          <div
            v-for="ins in instances"
            :key="ins.id"
            class="inst-row"
            :class="{ active: selectedInstance === ins.id }"
            @click="selectInstance(ins.id)"
          >
            <div class="inst-main">
              <div class="inst-name">{{ ins.name }}</div>
              <div class="muted inst-meta">
                {{ ins.id }} · {{ t('instances.dir') }}：{{ ins.dir }}
              </div>
              <div class="muted inst-meta">
                mods {{ ins.mods }} · {{ t('instances.worlds') }} {{ ins.worlds }} ·
                {{ t('instances.lastPlayed') }}：{{ fmtTime(ins.lastPlayed) }}
              </div>
            </div>
            <div class="inst-actions">
              <Button Padding="10,4" FontSize="12" Style="SubtleButtonStyle" :Content="t('toolbox.openFolder')" @Click.stop="openInstance(ins.id)" />
              <Button Padding="10,4" FontSize="12" Style="SubtleButtonStyle" :Content="t('instances.clone')" @Click.stop="cloneInstance(ins)" />
              <Button Padding="10,4" FontSize="12" :Content="t('instances.remove')" @Click.stop="removeInstance(ins)" />
            </div>
          </div>
        </div>

        <div class="group-head" style="margin-top:22px">
          <div class="title-md">{{ t('instances.new') }}</div>
          <div class="line"></div>
        </div>
        <div class="form-grid">
          <div class="field">
            <span class="muted">{{ t('instances.id') }}</span>
            <TextBox :Text="newInstance.id" PlaceholderText="MyInstance" @update:Text="newInstance.id = $event" />
          </div>
          <div class="field">
            <span class="muted">{{ t('instances.name') }}</span>
            <TextBox :Text="newInstance.name" @update:Text="newInstance.name = $event" />
          </div>
          <div class="field">
            <span class="muted">{{ t('instances.note') }}</span>
            <TextBox :Text="newInstance.notes" @update:Text="newInstance.notes = $event" />
          </div>
        </div>
        <div class="row" style="margin-top:12px">
          <Button Style="AccentButtonStyle" :IsEnabled="!busy" :Content="t('instances.create')" @Click="createInstance" />
          <Button Style="SubtleButtonStyle" :IsEnabled="!busy && !!selectedInstance" :Content="t('instances.conflicts')" @Click="checkConflicts" />
        </div>

        <div v-if="conflicts" class="notice" :class="{ warn: conflicts.conflicts && conflicts.conflicts.length }" style="margin-top:12px">
          <span class="dot"></span>
          <span v-if="conflicts.conflicts && conflicts.conflicts.length">
            <span v-for="(c, i) in conflicts.conflicts" :key="i" style="display:block">
              {{ c.reason || c.type }} — {{ (c.files || []).join(', ') }}
            </span>
          </span>
          <span v-else>{{ t('crash.noMatch') }}</span>
        </div>
      </section>

      <!-- ================= 备份 / 还原 ================= -->
      <section v-else-if="active === 'backups'">
        <div class="group-head">
          <div class="title-md">{{ t('backups.create') }}</div>
          <div class="line"></div>
          <Button Padding="10,4" FontSize="12" Style="SubtleButtonStyle" :Content="t('toolbox.openFolder')" @Click="openBackupsFolder" />
        </div>

        <div class="form-grid">
          <div class="field">
            <span class="muted">{{ t('backups.kind') }}</span>
            <ComboBox
              :ItemsSource="backupKinds"
              DisplayMemberPath="label"
              SelectedValuePath="value"
              :SelectedValue="backupForm.kind"
              @SelectionChanged="onBackupKindSel"
            />
          </div>
          <div class="field">
            <span class="muted">{{ t('backups.target') }}</span>
            <ComboBox
              :ItemsSource="instanceOptions"
              DisplayMemberPath="label"
              SelectedValuePath="value"
              :SelectedValue="backupForm.instanceId"
              @SelectionChanged="onBackupTargetSel"
            />
          </div>
          <div v-if="backupForm.kind === 'world'" class="field">
            <span class="muted">{{ t('backups.world') }}</span>
            <ComboBox
              :ItemsSource="worldOptions"
              DisplayMemberPath="label"
              SelectedValuePath="value"
              :SelectedValue="backupForm.worldName"
              @SelectionChanged="onBackupWorldSel"
            />
          </div>
        </div>
        <div class="row" style="margin-top:12px">
          <Button Style="AccentButtonStyle" :IsEnabled="!busy" :Content="busy ? t('backups.creating') : t('backups.create')" @Click="createBackup" />
        </div>
        <div class="muted hint">{{ t('backups.hint') }}</div>

        <div class="group-head" style="margin-top:22px">
          <div class="title-md">{{ t('backups.list') }}</div>
          <div class="line"></div>
        </div>
        <div v-if="!backups.length" class="muted empty">{{ t('toolbox.empty') }}</div>
        <table v-else class="tb-table">
          <thead>
            <tr>
              <th>{{ t('backups.name') }}</th>
              <th>{{ t('backups.kind') }}</th>
              <th>{{ t('backups.size') }}</th>
              <th>{{ t('backups.time') }}</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="b in backups" :key="b.id">
              <td class="ellipsis">{{ b.name }}</td>
              <td>{{ b.kind }}</td>
              <td>{{ fmtSize(b.size) }}</td>
              <td>{{ fmtTime(b.created) }}</td>
              <td class="cell-actions">
                <Button Padding="10,4" FontSize="12" Style="SubtleButtonStyle" :Content="t('backups.restore')" @Click="restoreBackup(b)" />
                <Button Padding="10,4" FontSize="12" :Content="t('backups.remove')" @Click="removeBackup(b)" />
              </td>
            </tr>
          </tbody>
        </table>
      </section>

      <!-- ================= 崩溃分析 ================= -->
      <section v-else-if="active === 'crash'">
        <div class="group-head">
          <div class="title-md">{{ t('crash.list') }}</div>
          <div class="line"></div>
          <ComboBox
            class="mini-select"
            :ItemsSource="instanceOptions"
            DisplayMemberPath="label"
            SelectedValuePath="value"
            :SelectedValue="crashInstance"
            @SelectionChanged="onCrashInstanceSel"
          />
          <Button Padding="10,4" FontSize="12" Style="SubtleButtonStyle" :Content="t('crash.refresh')" @Click="loadCrashes" />
          <Button Padding="10,4" FontSize="12" Style="SubtleButtonStyle" :Content="t('toolbox.openFolder')" @Click="openCrashFolder" />
        </div>

        <div v-if="!crashes.length" class="muted empty">{{ t('crash.empty') }}</div>
        <div v-else class="crash-list">
          <Button
            v-for="c in crashes"
            :key="c.path"
            class="crash-item"
            :class="{ active: crashFile === c.path }"
            Style="SubtleButtonStyle"
            @Click="pickCrash(c)"
          >
            <span class="ellipsis">{{ c.name }}</span>
            <span class="muted tiny-text">{{ fmtSize(c.size) }} · {{ fmtTime(c.time) }}</span>
          </Button>
        </div>

        <div v-if="crashFile" class="row ai-actions" style="margin-top:14px">
          <Button Style="AccentButtonStyle" :IsEnabled="!busy" :Content="busy ? t('crash.analyzing') : t('crash.analyze')" @Click="analyzeCrash" />
          <CheckBox :IsChecked="useAi" :IsEnabled="!busy" :Content="t('crash.useAi')" @update:IsChecked="useAi = $event" />
        </div>

        <div v-if="diagnosis" class="diag">
          <div class="title-md" style="margin:16px 0 8px">{{ t('crash.diagnosis') }}</div>
          <div v-if="diagnosis.local && diagnosis.local.exception" class="muted mono">
            {{ diagnosis.local.exception }}
          </div>
          <div v-for="(it, i) in (diagnosis.local && diagnosis.local.items) || []" :key="i" class="diag-item">
            <div class="diag-reason">{{ it.reason }}</div>
            <div class="muted diag-sol">{{ it.solution }}</div>
          </div>
          <div v-if="diagnosis.ai && !diagnosis.ai.error" class="notice accent" style="margin-top:12px">
            <span class="dot"></span>
            <span class="pre-wrap">{{ diagnosis.ai.summary || diagnosis.ai.text || diagnosis.ai }}</span>
          </div>
        </div>

        <Expander
          v-if="crashText"
          class="log-box"
          Header="原始日志"
          :IsExpanded="logOpen"
          @Expanding="logOpen = true"
          @Collapsed="logOpen = false"
        >
          <pre class="mono log-pre">{{ crashText }}</pre>
        </Expander>
      </section>

      <!-- ================= 服务器列表 ================= -->
      <section v-else-if="active === 'servers'">
        <div class="group-head">
          <div class="title-md">{{ t('servers.list') }}</div>
          <div class="line"></div>
          <ComboBox
            class="mini-select"
            :ItemsSource="instanceOptions"
            DisplayMemberPath="label"
            SelectedValuePath="value"
            :SelectedValue="serverInstance"
            @SelectionChanged="onServerInstanceSel"
          />
          <Button Padding="10,4" FontSize="12" Style="SubtleButtonStyle" :Content="t('toolbox.openFolder')" @Click="openServersFolder" />
        </div>

        <div v-if="!servers.length" class="muted empty">{{ t('servers.empty') }}</div>
        <div v-else class="srv-list">
          <div v-for="s in servers" :key="s.index" class="srv-row">
            <div class="srv-main">
              <div class="inst-name">{{ s.name }}</div>
              <div class="muted inst-meta">{{ s.ip }}</div>
            </div>
            <div class="inst-actions">
              <Button Padding="10,4" FontSize="12" Style="SubtleButtonStyle" :Content="t('servers.quickJoin')" @Click="quickJoin(s)" />
              <Button Padding="10,4" FontSize="12" :Content="t('servers.remove')" @Click="removeServer(s)" />
            </div>
          </div>
        </div>

        <div class="group-head" style="margin-top:22px">
          <div class="title-md">{{ t('servers.add') }}</div>
          <div class="line"></div>
        </div>
        <div class="form-grid">
          <div class="field">
            <span class="muted">{{ t('servers.name') }}</span>
            <TextBox :Text="newServer.name" @update:Text="newServer.name = $event" />
          </div>
          <div class="field">
            <span class="muted">{{ t('servers.address') }}</span>
            <TextBox :Text="newServer.ip" PlaceholderText="play.example.com" @update:Text="newServer.ip = $event" />
          </div>
        </div>
        <div class="row" style="margin-top:12px">
          <Button Style="AccentButtonStyle" :IsEnabled="!busy" :Content="t('servers.save')" @Click="addServer" />
          <Button Style="SubtleButtonStyle" :IsEnabled="!busy && !!servers.length" :Content="t('servers.clear')" @Click="clearServers" />
        </div>
        <div class="muted hint">{{ t('servers.hint') }}</div>
        <div class="muted hint">{{ t('servers.quickJoinHint') }}</div>
      </section>

      <!-- ================= 整合包导入 ================= -->
      <section v-else-if="active === 'modpack'">
        <div class="group-head">
          <div class="title-md">{{ t('modpack.choose') }}</div>
          <div class="line"></div>
        </div>
        <div class="row">
          <Button :Content="t('modpack.choose')" @Click="pickModpack" />
          <span class="muted ellipsis file-path">{{ modpackPath || '—' }}</span>
        </div>

        <div v-if="modpackInfo" class="mp-info">
          <div class="title-md" style="margin:16px 0 8px">{{ t('modpack.info') }}</div>
          <div class="kv"><span class="muted">{{ t('modpack.format') }}</span><span>{{ modpackInfo.format }}</span></div>
          <div class="kv"><span class="muted">{{ t('modpack.name') }}</span><span>{{ modpackInfo.name }}</span></div>
          <div class="kv"><span class="muted">{{ t('modpack.version') }}</span><span>{{ modpackInfo.version || '—' }}</span></div>
          <div class="kv"><span class="muted">{{ t('modpack.gameVersion') }}</span><span>{{ modpackInfo.gameVersion || '—' }}</span></div>
          <div class="kv"><span class="muted">{{ t('modpack.loader') }}</span><span>{{ modpackInfo.loader }} {{ modpackInfo.loaderVersion }}</span></div>
          <div class="kv"><span class="muted">{{ t('modpack.files') }}</span><span>{{ (modpackInfo.files || []).length }}</span></div>

          <div class="form-grid" style="margin-top:14px">
            <div class="field">
              <span class="muted">{{ t('modpack.target') }}</span>
              <ComboBox
                :ItemsSource="instanceOptions"
                DisplayMemberPath="label"
                SelectedValuePath="value"
                :SelectedValue="modpackTarget"
                @SelectionChanged="onModpackTargetSel"
              />
            </div>
          </div>
          <CheckBox
            style="margin-top:10px"
            :IsChecked="modpackOptional"
            :Content="t('modpack.includeOptional')"
            @update:IsChecked="modpackOptional = $event"
          />

          <div class="row" style="margin-top:14px">
            <Button Style="AccentButtonStyle" :IsEnabled="!busy" :Content="busy ? t('modpack.importing') : t('modpack.import')" @Click="importModpack" />
          </div>
          <div v-if="progressText" class="muted hint">{{ progressText }}</div>
        </div>
        <div class="muted hint">{{ t('modpack.hint') }}</div>
      </section>

      <!-- ================= Java 管理 ================= -->
      <section v-else-if="active === 'java'">
        <div class="group-head">
          <div class="title-md">{{ t('java.detected') }}</div>
          <div class="line"></div>
          <Button Padding="10,4" FontSize="12" Style="SubtleButtonStyle" :IsEnabled="!busy" :Content="t('toolbox.refresh')" @Click="loadJava" />
        </div>
        <div v-if="!javas.length" class="muted empty">{{ t('java.none') }}</div>
        <table v-else class="tb-table">
          <thead>
            <tr>
              <th>{{ t('java.version') }}</th>
              <th>{{ t('java.path') }}</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="j in javas" :key="j.javaPath">
              <td>{{ j.major }}（{{ j.version }}）</td>
              <td class="ellipsis mono">{{ j.javaPath }}</td>
              <td class="cell-actions">
                <Button Padding="10,4" FontSize="12" Style="SubtleButtonStyle" :Content="t('java.select')" @Click="selectJava(j)" />
              </td>
            </tr>
          </tbody>
        </table>

        <div class="group-head" style="margin-top:22px">
          <div class="title-md">{{ t('java.ensure') }}</div>
          <div class="line"></div>
        </div>
        <div class="row">
          <NumberBox
            class="mini-input"
            :Value="javaMajor"
            Minimum="8"
            Maximum="24"
            SmallChange="1"
            @update:Value="javaMajor = Number($event)"
          />
          <Button Style="AccentButtonStyle" :IsEnabled="!busy" :Content="busy ? t('java.ensuring') : t('java.ensure')" @Click="ensureJava" />
        </div>
        <div class="muted hint">{{ t('java.hint') }}</div>
      </section>

      <!-- ================= 启动器更新 ================= -->
      <section v-else-if="active === 'update'">
        <div class="group-head">
          <div class="title-md">{{ t('update.check') }}</div>
          <div class="line"></div>
          <Button Padding="10,4" FontSize="12" Style="SubtleButtonStyle" :Content="t('toolbox.openFolder')" @Click="openUpdateFolder" />
        </div>
        <div class="kv"><span class="muted">{{ t('update.current') }}</span><span>{{ appVersion || '—' }}</span></div>

        <div class="muted label" style="margin-top:14px">{{ t('update.feedUrl') }}</div>
        <div class="row">
          <TextBox class="grow" :Text="feedUrl" PlaceholderText="https://.../latest.json" @update:Text="feedUrl = $event" />
          <Button :Content="t('update.save')" @Click="saveFeed" />
        </div>
        <div class="muted hint">{{ t('update.feedHint') }}</div>

        <div class="row" style="margin-top:16px">
          <Button Style="AccentButtonStyle" :IsEnabled="!busy" :Content="busy ? t('update.checking') : t('update.check')" @Click="checkUpdate" />
        </div>

        <div v-if="updateResult" class="notice" :class="{ accent: updateResult.hasUpdate }" style="margin-top:14px">
          <span class="dot"></span>
          <span v-if="!updateResult.configured">{{ t('update.notConfigured') }}</span>
          <span v-else-if="!updateResult.success">{{ updateResult.error }}</span>
          <span v-else-if="updateResult.hasUpdate">{{ t('update.available', { v: updateResult.latest }) }}</span>
          <span v-else>{{ t('update.upToDate') }}</span>
        </div>

        <div v-if="updateResult && updateResult.hasUpdate" style="margin-top:14px">
          <div v-if="updateResult.notes" class="pre-wrap muted notes">{{ updateResult.notes }}</div>
          <div class="row" style="margin-top:12px">
            <Button Style="AccentButtonStyle" :IsEnabled="!busy" :Content="busy ? t('update.downloading') : t('update.download')" @Click="downloadUpdate" />
            <Button :IsEnabled="!busy && !!updateFile" :Content="t('update.install')" @Click="installUpdate" />
          </div>
          <div v-if="progressText" class="muted hint">{{ progressText }}</div>
        </div>
      </section>
    </div>

    <div v-if="status" class="muted status-bar">{{ status }}</div>
  </div>
</template>

<script setup>
import { ref, reactive, computed, onMounted, onActivated, onUnmounted } from 'vue'
import { t, locale } from '../i18n.js'
import { store, persistSettings } from '../store/index.js'

const TABS = [
  { id: 'instances', key: 'toolbox.tab.instances' },
  { id: 'backups', key: 'toolbox.tab.backups' },
  { id: 'crash', key: 'toolbox.tab.crash' },
  { id: 'servers', key: 'toolbox.tab.servers' },
  { id: 'modpack', key: 'toolbox.tab.modpack' },
  { id: 'java', key: 'toolbox.tab.java' },
  { id: 'update', key: 'toolbox.tab.update' }
]

const active = ref('instances')
const busy = ref(false)
const status = ref('')
const progressText = ref('')
const logOpen = ref(false)

const instances = ref([])
const selectedInstance = ref('')
const worlds = ref([])
const conflicts = ref(null)

const newInstance = reactive({ id: '', name: '', notes: '' })

const backups = ref([])
const backupForm = reactive({ kind: 'world', instanceId: '', worldName: '' })

const crashes = ref([])
const crashInstance = ref('')
const crashFile = ref('')
const crashText = ref('')
const diagnosis = ref(null)
const useAi = ref(true)

const servers = ref([])
const serverInstance = ref('')
const newServer = reactive({ name: '', ip: '' })

const modpackPath = ref('')
const modpackInfo = ref(null)
const modpackTarget = ref('')
const modpackOptional = ref(false)

const javas = ref([])
const javaMajor = ref(17)

const appVersion = ref('')
const feedUrl = ref(store.settings.updateFeedUrl || '')
const updateResult = ref(null)
const updateFile = ref('')

const api = () => (typeof window !== 'undefined' ? window.electronAPI : null)

/* ---------------- 通用 ---------------- */
function fmtSize(n) {
  const v = Number(n) || 0
  if (v < 1024) return v + ' B'
  if (v < 1024 * 1024) return (v / 1024).toFixed(1) + ' KB'
  if (v < 1024 * 1024 * 1024) return (v / 1024 / 1024).toFixed(1) + ' MB'
  return (v / 1024 / 1024 / 1024).toFixed(2) + ' GB'
}
function fmtTime(ms) {
  const v = Number(ms) || 0
  if (!v) return t('instances.never')
  try {
    return new Date(v).toLocaleString(locale.value === 'en-US' ? 'en-US' : 'zh-CN')
  } catch {
    return '—'
  }
}
function ok(msg) {
  status.value = msg || t('toolbox.success')
}
function fail(err) {
  status.value = typeof err === 'string' ? err : err?.message || t('toolbox.failed')
}

/* ---------------- WinUI 控件事件适配 ---------------- */
/** 从 ComboBox 的 SelectionChanged 事件里取出选中项的 value */
function pickedValue(e) {
  const item = e && Array.isArray(e.AddedItems) ? e.AddedItems[0] : undefined
  if (item == null) return null
  return typeof item === 'object' && item !== null && 'value' in item ? item.value : item
}

const backupKinds = computed(() => {
  locale.value
  return [
    { label: t('backups.kind.world'), value: 'world' },
    { label: t('backups.kind.instance'), value: 'instance' },
    { label: t('backups.kind.version'), value: 'version' }
  ]
})

const instanceOptions = computed(() => {
  locale.value
  return [
    { label: '（默认 .minecraft）', value: '' },
    ...instances.value.map((i) => ({ label: i.name || i.id, value: i.id }))
  ]
})

const worldOptions = computed(() => {
  locale.value
  return [
    { label: '—', value: '' },
    ...worlds.value.map((w) => ({ label: w, value: w }))
  ]
})

function onBackupKindSel(e) {
  backupForm.kind = pickedValue(e) ?? 'world'
}
function onBackupTargetSel(e) {
  backupForm.instanceId = pickedValue(e) ?? ''
}
function onBackupWorldSel(e) {
  backupForm.worldName = pickedValue(e) ?? ''
}
function onCrashInstanceSel(e) {
  crashInstance.value = pickedValue(e) ?? ''
  loadCrashes()
}
function onServerInstanceSel(e) {
  serverInstance.value = pickedValue(e) ?? ''
  loadServers()
}
function onModpackTargetSel(e) {
  modpackTarget.value = pickedValue(e) ?? ''
}

/** SelectorBar 标签切换：优先 Tag，其次用 Text 反查 */
function pickTab(node) {
  if (!node) return
  const tag = node.Tag ?? node.props?.Tag
  if (tag) {
    switchTab(String(tag))
    return
  }
  const text = String(node.Text ?? node.props?.Text ?? '')
  const hit = TABS.find((tb) => t(tb.key) === text)
  if (hit) switchTab(hit.id)
}

function onBarSel(sel) {
  pickTab(sel?.SelectedItem ?? sel)
}

function onSelNode(node) {
  pickTab(node)
}

/* ---------------- 数据加载 ---------------- */
async function loadInstances() {
  try {
    instances.value = (await api()?.listInstances?.()) || []
    if (!selectedInstance.value && instances.value.length) selectedInstance.value = instances.value[0].id
  } catch (e) {
    instances.value = []
  }
}
async function loadWorlds() {
  if (!selectedInstance.value) {
    worlds.value = []
    return
  }
  try {
    worlds.value = (await api()?.instanceWorlds?.(selectedInstance.value)) || []
  } catch {
    worlds.value = []
  }
}
async function loadBackups() {
  try {
    backups.value = (await api()?.listBackups?.()) || []
  } catch {
    backups.value = []
  }
}
async function loadCrashes() {
  try {
    crashes.value = (await api()?.listCrashes?.(crashInstance.value)) || []
  } catch {
    crashes.value = []
  }
  crashFile.value = ''
  crashText.value = ''
  diagnosis.value = null
}
async function loadServers() {
  try {
    servers.value = (await api()?.listServers?.(serverInstance.value)) || []
  } catch {
    servers.value = []
  }
}
async function loadJava() {
  busy.value = true
  try {
    javas.value = (await api()?.detectJava?.()) || []
  } catch (e) {
    fail(e)
  } finally {
    busy.value = false
  }
}

async function refresh() {
  busy.value = true
  status.value = ''
  try {
    await loadInstances()
    await loadBackups()
    await loadCrashes()
    await loadServers()
    await loadWorlds()
    appVersion.value = (await api()?.getAppVersion?.()) || ''
  } finally {
    busy.value = false
  }
}

function switchTab(id) {
  active.value = id
  status.value = ''
  if (id === 'java' && !javas.value.length) loadJava()
  if (id === 'crash') loadCrashes()
  if (id === 'servers') loadServers()
  if (id === 'instances') loadWorlds()
}

/* ---------------- 实例 ---------------- */
function selectInstance(id) {
  selectedInstance.value = id
  conflicts.value = null
  loadWorlds()
}
async function openInstance(id) {
  try {
    await api()?.openInstanceFolder?.(id)
  } catch (e) {
    fail(e)
  }
}
async function createInstance() {
  const id = String(newInstance.id || '').trim()
  if (!id) return fail('实例 ID 不能为空')
  busy.value = true
  try {
    await api()?.createInstance?.(id, { name: newInstance.name || id, notes: newInstance.notes || '' })
    newInstance.id = ''
    newInstance.name = ''
    newInstance.notes = ''
    await loadInstances()
    ok(t('instances.created'))
  } catch (e) {
    fail(e)
  } finally {
    busy.value = false
  }
}
async function cloneInstance(ins) {
  const to = window.prompt(t('instances.id'), ins.id + '-copy')
  if (!to) return
  busy.value = true
  try {
    await api()?.cloneInstance?.(ins.id, to)
    await loadInstances()
    ok(t('instances.cloned'))
  } catch (e) {
    fail(e)
  } finally {
    busy.value = false
  }
}
async function removeInstance(ins) {
  if (!window.confirm(t('instances.confirmRemove', { name: ins.name }))) return
  busy.value = true
  try {
    await api()?.removeInstance?.(ins.id)
    await loadInstances()
    ok(t('instances.removed'))
  } catch (e) {
    fail(e)
  } finally {
    busy.value = false
  }
}
async function checkConflicts() {
  if (!selectedInstance.value) return
  busy.value = true
  try {
    conflicts.value = await api()?.detectModConflicts?.(selectedInstance.value)
  } catch (e) {
    fail(e)
  } finally {
    busy.value = false
  }
}

/* ---------------- 备份 ---------------- */
async function openBackupsFolder() {
  try {
    await api()?.openBackupsFolder?.()
  } catch (e) {
    fail(e)
  }
}
async function createBackup() {
  busy.value = true
  progressText.value = ''
  try {
    const res = await api()?.createBackup?.({
      instanceId: backupForm.instanceId,
      kind: backupForm.kind,
      worldName: backupForm.worldName
    })
    if (res && res.success === false) fail(res.error)
    else ok(t('backups.created'))
    await loadBackups()
  } catch (e) {
    fail(e)
  } finally {
    busy.value = false
  }
}
async function restoreBackup(b) {
  if (!window.confirm(t('backups.confirmRestore'))) return
  busy.value = true
  try {
    const res = await api()?.restoreBackup?.(b.id, { instanceId: b.instanceId })
    if (res && res.success === false) fail(res.error)
    else ok(t('backups.restored'))
  } catch (e) {
    fail(e)
  } finally {
    busy.value = false
  }
}
async function removeBackup(b) {
  busy.value = true
  try {
    await api()?.removeBackup?.(b.id)
    await loadBackups()
    ok(t('backups.removed'))
  } catch (e) {
    fail(e)
  } finally {
    busy.value = false
  }
}

/* ---------------- 崩溃 ---------------- */
async function openCrashFolder() {
  try {
    await api()?.openCrashFolder?.(crashInstance.value)
  } catch (e) {
    fail(e)
  }
}
async function pickCrash(c) {
  crashFile.value = c.path
  diagnosis.value = null
  try {
    const r = await api()?.readCrash?.(c.path)
    crashText.value = r && r.success ? r.text || '' : ''
  } catch {
    crashText.value = ''
  }
}
async function analyzeCrash() {
  if (!crashFile.value) return
  busy.value = true
  try {
    diagnosis.value = await api()?.analyzeCrash?.({ filePath: crashFile.value, useAi: useAi.value })
  } catch (e) {
    fail(e)
  } finally {
    busy.value = false
  }
}

/* ---------------- 服务器 ---------------- */
async function openServersFolder() {
  try {
    await api()?.openServersFolder?.(serverInstance.value)
  } catch (e) {
    fail(e)
  }
}
async function addServer() {
  if (!newServer.name || !newServer.ip) return fail(t('servers.address'))
  busy.value = true
  try {
    const res = await api()?.addServer?.(serverInstance.value, { name: newServer.name, ip: newServer.ip })
    if (res && res.success === false) fail(res.error)
    else {
      newServer.name = ''
      newServer.ip = ''
      await loadServers()
      ok(t('toolbox.success'))
    }
  } catch (e) {
    fail(e)
  } finally {
    busy.value = false
  }
}
async function removeServer(s) {
  busy.value = true
  try {
    await api()?.removeServer?.(serverInstance.value, s.index)
    await loadServers()
    ok(t('servers.removed'))
  } catch (e) {
    fail(e)
  } finally {
    busy.value = false
  }
}
async function clearServers() {
  if (!window.confirm(t('servers.clearConfirm'))) return
  busy.value = true
  try {
    await api()?.clearServers?.(serverInstance.value)
    await loadServers()
    ok(t('servers.removed'))
  } catch (e) {
    fail(e)
  } finally {
    busy.value = false
  }
}
async function quickJoin(s) {
  store.settings.quickJoinServer = s.ip
  try {
    await persistSettings({ quickJoinServer: s.ip })
  } catch {
    /* 忽略 */
  }
  ok(t('servers.quickJoin') + '：' + s.ip)
}

/* ---------------- 整合包 ---------------- */
async function pickModpack() {
  try {
    const files = await api()?.openFilePicker?.([{ name: 'Modpack', extensions: ['zip'] }])
    if (!files || !files.length) return
    modpackPath.value = files[0]
    busy.value = true
    modpackInfo.value = await api()?.inspectModpack?.(modpackPath.value)
  } catch (e) {
    fail(e)
  } finally {
    busy.value = false
  }
}
async function importModpack() {
  if (!modpackPath.value) return
  busy.value = true
  progressText.value = t('modpack.importing')
  try {
    const res = await api()?.importModpack?.({
      zipPath: modpackPath.value,
      instanceId: modpackTarget.value,
      includeOptional: modpackOptional.value
    })
    if (res && res.success === false) fail(res.error)
    else ok(t('modpack.imported'))
  } catch (e) {
    fail(e)
  } finally {
    busy.value = false
    progressText.value = ''
  }
}

/* ---------------- Java ---------------- */
async function selectJava(j) {
  busy.value = true
  try {
    await persistSettings({ javaPath: j.javaPath })
    store.settings.javaPath = j.javaPath
    ok(t('java.selected'))
  } catch (e) {
    fail(e)
  } finally {
    busy.value = false
  }
}
async function ensureJava() {
  busy.value = true
  try {
    const res = await api()?.ensureJava?.(Number(javaMajor.value) || 17)
    if (res && res.success === false) fail(res.error)
    else {
      await loadJava()
      ok(t('java.installed'))
    }
  } catch (e) {
    fail(e)
  } finally {
    busy.value = false
  }
}

/* ---------------- 更新 ---------------- */
async function openUpdateFolder() {
  try {
    await api()?.openUpdateFolder?.()
  } catch (e) {
    fail(e)
  }
}
async function saveFeed() {
  try {
    store.settings.updateFeedUrl = feedUrl.value
    await persistSettings({ updateFeedUrl: feedUrl.value })
    ok(t('update.saved'))
  } catch (e) {
    fail(e)
  }
}
async function checkUpdate() {
  busy.value = true
  try {
    updateResult.value = await api()?.checkUpdate?.()
  } catch (e) {
    fail(e)
  } finally {
    busy.value = false
  }
}
async function downloadUpdate() {
  const r = updateResult.value
  if (!r || !r.hasUpdate) return
  busy.value = true
  progressText.value = t('update.downloading')
  try {
    const res = await api()?.downloadUpdate?.({ url: r.url, sha1: r.sha1, size: r.size, version: r.latest })
    if (res && res.success === false) fail(res.error)
    else {
      updateFile.value = res?.file || ''
      ok(t('toolbox.success'))
    }
  } catch (e) {
    fail(e)
  } finally {
    busy.value = false
    progressText.value = ''
  }
}
async function installUpdate() {
  if (!updateFile.value) return
  try {
    await api()?.installUpdate?.(updateFile.value)
    ok(t('update.installed'))
  } catch (e) {
    fail(e)
  }
}

/* ---------------- 进度订阅 ---------------- */
let offInstall = null
let offDownload = null
function subscribe() {
  try {
    offInstall = api()?.onInstallProgress?.((p) => {
      if (p && p.message) progressText.value = p.message
    })
    offDownload = api()?.onDownloadProgress?.((p) => {
      if (p && p.title) progressText.value = p.title
    })
  } catch {
    /* 忽略 */
  }
}

onMounted(() => {
  refresh()
  subscribe()
})
onActivated(() => {
  refresh()
})
onUnmounted(() => {
  try {
    offInstall && offInstall()
    offDownload && offDownload()
  } catch {
    /* 忽略 */
  }
})
</script>

<style scoped>
.panel-toolbox {
  height: 100%;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding-bottom: 24px;
}
.tb-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}
.sub { font-size: 12px; margin-top: 4px; }
.tabs { align-self: flex-start; flex-wrap: wrap; }
.tb-body { flex: 1; min-height: 0; }
.group-head { display: flex; align-items: center; gap: 10px; margin-bottom: 12px; flex-wrap: wrap; }
.group-head .line { flex: 1; height: 1px; background: var(--border); }
.tiny-text { font-size: 11px; }
.empty { font-size: 12px; padding: 16px 0; }
.hint { font-size: 11px; margin-top: 8px; opacity: .78; line-height: 1.7; }
.label { margin: 14px 0 6px; font-size: 12px; }
.row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.mini-select { width: 180px; }
.mini-input { width: 110px; }
.grow { flex: 1; min-width: 180px; }
.status-bar { font-size: 12px; padding-top: 8px; }

.form-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
  gap: 12px;
}
.field { display: flex; flex-direction: column; gap: 6px; font-size: 12px; }
.file-path { max-width: 460px; }

.inst-list, .crash-list, .srv-list { display: flex; flex-direction: column; gap: 8px; }
.inst-row, .srv-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 14px;
  border-radius: 8px;
  border: 1px solid var(--border);
  background: var(--surface);
  cursor: pointer;
  transition: background .12s ease, border-color .12s ease;
}
.inst-row:hover, .srv-row:hover { background: var(--hover); }
.inst-row.active { border-color: var(--accent); background: var(--accent-soft); }
.inst-main, .srv-main { flex: 1; min-width: 0; }
.inst-name { font-size: 14px; font-weight: 600; }
.inst-meta { font-size: 11px; margin-top: 3px; word-break: break-all; }
.inst-actions { display: flex; gap: 6px; flex: 0 0 auto; }

.crash-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  border-radius: 8px;
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--text);
  font-family: var(--font);
  font-size: 13px;
  cursor: pointer;
  text-align: left;
}
.crash-item :deep(.win-button-content-presenter) {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  width: 100%;
  text-align: left;
}
.crash-item:hover { background: var(--hover); }
.crash-item.active { border-color: var(--accent); background: var(--accent-soft); }

.tb-table { width: 100%; border-collapse: collapse; font-size: 13px; }
.tb-table th {
  text-align: left;
  font-weight: 600;
  font-size: 12px;
  color: var(--text-muted);
  padding: 8px 10px;
  border-bottom: 1px solid var(--border);
}
.tb-table td { padding: 9px 10px; border-bottom: 1px solid var(--border); vertical-align: middle; }
.cell-actions { display: flex; gap: 6px; justify-content: flex-end; }
.mono { font-family: Consolas, "Courier New", monospace; font-size: 12px; }

.diag { margin-top: 4px; }
.diag-item {
  padding: 10px 12px;
  border-radius: 8px;
  background: var(--warn-soft);
  border: 1px solid var(--warn-line);
  margin-top: 8px;
}
.diag-reason { font-size: 13px; font-weight: 600; color: var(--warn-text); }
.diag-sol { font-size: 12px; margin-top: 4px; line-height: 1.7; }
.pre-wrap { white-space: pre-wrap; word-break: break-word; }
.notes { font-size: 12px; line-height: 1.7; }

.log-box { margin-top: 14px; }
.log-pre {
  max-height: 320px;
  overflow: auto;
  background: var(--surface-alt);
  border-radius: 8px;
  padding: 12px;
  font-size: 11px;
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-all;
  margin-top: 8px;
}
.mp-info { margin-top: 6px; }
.kv {
  display: flex;
  gap: 12px;
  font-size: 13px;
  padding: 6px 0;
  border-bottom: 1px solid var(--border);
}
.kv > .muted { min-width: 120px; }
</style>
