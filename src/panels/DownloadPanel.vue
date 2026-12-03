<template>
  <div class="panel-download">
    <!-- 左：下载中心分类 -->
    <div class="card col-cats">
      <div class="title-lg" style="margin:0 0 12px 2px">{{ t('download.title') }}</div>
      <Button
        v-for="c in categories"
        :key="c.id"
        class="vnav"
        :class="{ active: category === c.id }"
        :Style="category === c.id ? 'AccentButtonStyle' : 'SubtleButtonStyle'"
        HorizontalContentAlignment="Left"
        :Content="c.label"
        @Click="switchCategory(c.id)"
      />
    </div>

    <div class="col-gap"></div>

    <!-- 右：内容 -->
    <div class="col-content">
      <!-- ===================== 游戏本体：版本列表 ===================== -->
      <div v-if="category === 'game' && view === 'list'" class="card pane">
        <div class="pane-top">
          <TextBox
            class="search-box"
            :Text="versionQuery"
            :PlaceholderText="t('download.versionSearch')"
            @update:Text="versionQuery = $event"
          />
          <div class="chips">
            <Button
              v-for="ch in versionChips"
              :key="ch.id"
              class="chip"
              :class="{ active: versionChip === ch.id }"
              :Style="versionChip === ch.id ? 'AccentButtonStyle' : 'SubtleButtonStyle'"
              :Content="ch.label"
              @Click="versionChip = ch.id"
            />
          </div>
        </div>
        <div class="muted count-text">{{ t('download.versionCount', { n: filteredVersions.length }) }}</div>

        <div class="pane-list list-wrap">
          <ListView
            v-if="versionRows.length"
            class="win-listview"
            :ItemsSource="versionRows"
            :IsItemClickEnabled="true"
            @ItemClick="onVersionItemClick"
          >
            <ListView.ItemTemplate>
              <div class="version-row">
                <img class="v-icon" :src="'{Binding icon}'" alt="" />
                <div class="v-body">
                  <div class="v-id ellipsis" :textContent="'{Binding id}'"></div>
                  <div class="muted v-sub" :textContent="'{Binding sub}'"></div>
                </div>
                <div class="v-install">{{ t('download.install') }}</div>
              </div>
            </ListView.ItemTemplate>
          </ListView>
          <div v-else class="listbox empty-box">
            <div class="empty-state">
              <img class="empty-allay" :src="ALLAY.anim" alt="悦灵" />
              <div class="muted empty-hint">{{ versionHint }}</div>
            </div>
          </div>
        </div>
      </div>

      <!-- ===================== 游戏本体：版本详情 ===================== -->
      <div v-else-if="category === 'game' && view === 'detail'" class="card pane">
        <Button class="back-btn" HorizontalAlignment="Left" :Content="t('download.backToList')" @Click="view = 'list'" />

        <div class="detail-head">
          <div class="detail-icon">
            <img :src="versionIcon(activeVersion)" alt="" />
          </div>
          <div class="detail-meta">
            <div class="detail-name">{{ activeVersion?.id }}</div>
            <div class="detail-tags">
              <span class="badge accent">{{ typeLabel(activeVersion?.type) }}</span>
              <span class="muted" style="font-size:12px;margin-left:12px">{{ formatDate(activeVersion?.releaseTime) }}</span>
            </div>
          </div>
        </div>

        <div class="pane-bottom">
          <Button
            Style="AccentButtonStyle"
            FontSize="16"
            HorizontalAlignment="Stretch"
            :IsEnabled="!installing && (loader === 'vanilla' || !!loaderVersion)"
            :Content="installing ? t('download.installing') : t('download.start')"
            @Click="installVersion"
          />
          <ProgressBar class="progress-gap" :Value="installProgress" Height="6" />
          <div class="muted status">{{ installStatus }}</div>
        </div>

        <div class="pane-scroll">
          <div class="title-md" style="margin:2px 0 12px">{{ t('download.selectLoader') }}</div>
          <div
            v-for="l in loaders"
            :key="l.id"
            class="loader-card"
            :class="{ active: loader === l.id }"
            @click="selectLoader(l.id)"
          >
            <div class="radio"><i></i></div>
            <div class="body">
              <div style="font-weight:600">{{ l.label }}</div>
              <div class="muted" style="font-size:12px;margin-top:3px">{{ l.desc }}</div>
              <div v-if="loader === l.id && l.id !== 'vanilla'" style="margin-top:10px" @click.stop>
                <div class="loader-pick">
                  <button
                    class="loader-pick-btn"
                    type="button"
                    @click.stop="toggleLoaderPick"
                  >
                    <span class="loader-pick-text">{{
                      loaderVersionLabel || loaderHint || t('common.none')
                    }}</span>
                    <span class="loader-pick-arrow">▾</span>
                  </button>
                  <Teleport to="body">
                    <div
                      v-if="loaderPickOpen"
                      class="loader-pick-list"
                      :style="loaderPickStyle"
                      @click.stop
                    >
                      <div
                        v-for="(opt, oi) in loaderVersionOptions"
                        :key="oi + '-' + opt.value"
                        class="loader-pick-item"
                        :class="{ active: opt.value === loaderVersion }"
                        @click.stop="pickLoaderVersion(opt)"
                      >
                        {{ opt.label }}
                      </div>
                    </div>
                  </Teleport>
                </div>
                <div v-if="l.id !== 'optifine'" class="muted loader-warn">{{ t('download.loaderHint') }}</div>
                <div v-else class="muted loader-warn">{{ t('download.loaderOptifineHint') }}</div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- ===================== 模组 / 整合包 / 材质包 / 光影 / 数据包：搜索列表 ===================== -->
      <div v-else-if="view === 'list'" class="pane-plain">
        <div class="pane-top">
          <TextBox
            class="search-box"
            :Text="modQuery"
            :PlaceholderText="t('download.searchHint')"
            @update:Text="modQuery = $event"
            @keydown.enter="searchMods(0)"
          />
          <Button class="search-btn" Style="AccentButtonStyle" HorizontalAlignment="Left" :Content="t('common.search')" @Click="searchMods(0)" />
          <div class="source-row">
            <span class="muted source-label">{{ tt('dl.cf.source') }}</span>
            <div class="segmented">
              <Button
                class="seg"
                :class="{ active: source === 'modrinth' }"
                :Style="source === 'modrinth' ? 'AccentButtonStyle' : 'SubtleButtonStyle'"
                :Content="tt('dl.cf.source.modrinth')"
                @Click="switchSource('modrinth')"
              />
              <Button
                class="seg"
                :class="{ active: source === 'curseforge' }"
                :Style="source === 'curseforge' ? 'AccentButtonStyle' : 'SubtleButtonStyle'"
                :Content="tt('dl.cf.source.curseforge')"
                @Click="switchSource('curseforge')"
              />
              <Button
                class="seg"
                :class="{ active: source === 'all' }"
                :Style="source === 'all' ? 'AccentButtonStyle' : 'SubtleButtonStyle'"
                :Content="tt('dl.cf.source.all')"
                @Click="switchSource('all')"
              />
            </div>
          </div>
          <div class="filter-row">
            <ComboBox
              :ItemsSource="gameVersionOptions"
              DisplayMemberPath="label"
              SelectedValuePath="value"
              :SelectedValue="modGameVersion"
              :PlaceholderText="t('download.byGameVersion')"
              @SelectionChanged="onModGameVersionSel"
            />
            <ComboBox
              :ItemsSource="loaderOptions"
              DisplayMemberPath="label"
              SelectedValuePath="value"
              :SelectedValue="modLoader"
              :PlaceholderText="t('download.byLoader')"
              @SelectionChanged="onModLoaderSel"
            />
          </div>
          <div class="muted count-text">{{ modStatus }}</div>
        </div>

        <!-- CurseForge 能力提示：未配置 Key 时可展开填写，未配置也能用镜像继续 -->
        <div v-if="showCfNotice" class="notice warn cf-notice">
          <span class="dot"></span>
          <div class="cf-notice-body">
            <div class="cf-notice-head">
              <span>{{ cfNoticeText }}</span>
              <Button
                v-if="cfCapability.available !== false"
                class="cf-notice-toggle"
                :Content="cfCapOpen ? tt('dl.cf.cap.hide') : tt('dl.cf.cap.configure')"
                @Click="cfCapOpen = !cfCapOpen"
              />
            </div>
            <template v-if="cfCapOpen && cfCapability.available !== false">
              <div class="cf-notice-form">
                <PasswordBox
                  class="cf-key-box"
                  :Password="cfKeyInput"
                  :PlaceholderText="tt('dl.cf.cap.keyPlaceholder')"
                  @update:Password="cfKeyInput = $event"
                />
                <Button Style="AccentButtonStyle" :IsEnabled="!cfKeySaving" :Content="tt('dl.cf.cap.save')" @Click="saveCfKey" />
              </div>
              <div class="muted cf-notice-hint">{{ tt('dl.cf.cap.keyHint') }}</div>
            </template>
          </div>
        </div>

        <div v-if="showChineseHint" class="muted cf-cn-hint">{{ chineseHintText }}</div>

        <div class="pane-bottom pager">
          <Button :Content="t('common.prev')" :IsEnabled="modPage > 0" @Click="searchMods(modPage - 1)" />
          <span class="muted">{{ modPage + 1 }} / {{ totalPages }}</span>
          <Button :Content="t('common.next')" :IsEnabled="modPage + 1 < totalPages" @Click="searchMods(modPage + 1)" />
        </div>

        <div class="pane-list list-wrap">
          <ListView
            v-if="modRows.length"
            class="win-listview"
            :ItemsSource="modRows"
            :IsItemClickEnabled="true"
            @ItemClick="onModItemClick"
          >
            <!-- ItemTemplate 内不能用 {{ }} / v-if（按项数据由组件库注入），
                 动态内容一律走 {Binding 字段} 字符串绑定 -->
            <ListView.ItemTemplate>
              <div class="mod-row">
                <div class="mod-icon">
                  <img :src="'{Binding iconUrl}'" alt="" />
                </div>
                <div class="mod-body">
                  <div class="mod-title ellipsis" :textContent="'{Binding title}'"></div>
                  <div class="muted mod-desc ellipsis" :textContent="'{Binding description}'"></div>
                  <div class="mod-sources">
                    <span class="badge accent" :textContent="'{Binding sourcesLabel}'"></span>
                  </div>
                  <div class="muted mod-stats ellipsis" :textContent="'{Binding statsText}'"></div>
                </div>
              </div>
            </ListView.ItemTemplate>
          </ListView>
          <div v-else class="listbox empty-box">
            <div class="muted empty-hint">{{ modStatus }}</div>
          </div>
        </div>
      </div>

      <!-- ===================== 项目详情 ===================== -->
      <div v-else class="card pane">
        <Button class="back-btn" HorizontalAlignment="Left" :Content="t('download.backToList')" @Click="view = 'list'" />

        <div class="detail-head">
          <div class="detail-icon">
            <img v-if="activeMod?.icon" :src="activeMod.icon" alt="" />
          </div>
          <div class="detail-meta">
            <div class="detail-name ellipsis">{{ activeMod?.title }}</div>
            <div class="muted" style="font-size:12px;margin-top:6px;line-height:1.5">{{ activeMod?.description }}</div>
          </div>
        </div>

        <div class="filter-row" style="margin-top:16px">
          <span class="muted" style="align-self:center">{{ t('download.byGameVersion') }}</span>
          <ComboBox
            :ItemsSource="gameVersionOptions"
            DisplayMemberPath="label"
            SelectedValuePath="value"
            :SelectedValue="detailGameVersion"
            :PlaceholderText="t('common.all')"
            @SelectionChanged="onDetailGameVersionSel"
          />
          <span class="muted" style="align-self:center">{{ t('download.byLoader') }}</span>
          <ComboBox
            :ItemsSource="loaderOptions"
            DisplayMemberPath="label"
            SelectedValuePath="value"
            :SelectedValue="detailLoader"
            :PlaceholderText="t('common.all')"
            @SelectionChanged="onDetailLoaderSel"
          />
        </div>

        <div class="filter-row" style="margin-top:12px">
          <span class="muted" style="align-self:center">{{ t('download.installTo') }}</span>
          <ComboBox
            :ItemsSource="targetOptions"
            DisplayMemberPath="label"
            SelectedValuePath="value"
            :SelectedValue="installTarget"
            :PlaceholderText="t('download.pickVersion')"
            @SelectionChanged="onInstallTargetSel"
          />
        </div>

        <div class="pane-bottom">
          <Button
            Style="AccentButtonStyle"
            FontSize="15"
            HorizontalAlignment="Stretch"
            :IsEnabled="!!activeFile && !busy"
            :Content="`${t('download.downloadSelected')} → ${folderName}`"
            @Click="installMod(false)"
          />
          <Button
            v-if="!isCurseForgeActive"
            class="sub-btn"
            HorizontalAlignment="Stretch"
            :IsEnabled="!!activeFile && !busy"
            :Content="t('download.downloadWithDeps')"
            @Click="installMod(true)"
          />
          <Button
            v-if="modManualUrl"
            class="sub-btn"
            HorizontalAlignment="Stretch"
            :Content="tt('dl.cf.openWebsite')"
            @Click="openManualUrl"
          />
          <ProgressBar class="progress-gap" :Value="modProgress" Height="6" />
          <div class="muted status">{{ modInstallStatus }}</div>
        </div>

        <div class="pane-list list-wrap">
          <ListView
            v-if="modFiles.length"
            class="win-listview"
            :ItemsSource="modFiles"
            SelectionMode="Single"
            v-model:SelectedItem="activeFile"
            @SelectionChanged="onFileSelection"
          >
            <ListView.ItemTemplate>
              <div class="file-row">
                <div class="ellipsis file-name" :textContent="'{Binding name}'"></div>
                <div class="muted file-sub" :textContent="'{Binding subline}'"></div>
                <div class="dep" :textContent="'{Binding depsLabel}'"></div>
              </div>
            </ListView.ItemTemplate>
          </ListView>
          <div v-else class="listbox empty-box">
            <div class="muted empty-hint">{{ t('download.noFiles') }}</div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, nextTick, onMounted, onActivated, onBeforeUnmount } from 'vue'
import { store, persistSettings } from '../store/index.js'
import { t, locale } from '../i18n.js'
import { IMG, ALLAY } from '../assets.js'
import { searchMods as apiSearchMods, getModVersions, getGameVersions, LOADERS, PROJECT_TYPES } from '../services/modrinth.js'
import {
  searchCurseForge,
  getCurseForgeFiles,
  getCurseForgeCapability,
  setCurseForgeKey,
  installCurseForgeFile,
  cfClassIdFor
} from '../services/curseforge.js'
import { mergeBrowseResults, computeChineseSearchScore } from '../services/browse-merge.js'
import { localizeCurseForgeCategoryLabels, translateQuery } from '../services/cf-category-i18n.js'
import { zh as dlCfZh, en as dlCfEn } from '../locales/download-cf.js'

/**
 * 本地文案查找：download-cf.js 的字典不会被自动合并进全局 messages，
 * 因此这里直接读取本文件字典，查不到再回退到全局 t()。
 * （与 src/components/lab/GradientTool.vue 的本地查找模式一致）
 */
function tt(key, params) {
  const dict = locale.value === 'en-US' ? dlCfEn : dlCfZh
  let text = dict[key]
  if (text == null) text = dlCfZh[key]
  if (text == null) return t(key, params)
  if (params) {
    for (const k of Object.keys(params)) text = text.split(`{${k}}`).join(String(params[k]))
  }
  return text
}

const categories = computed(() => [
  { id: 'game', label: t('download.cat.game') },
  { id: 'mod', label: t('download.cat.mod') },
  { id: 'pack', label: t('download.cat.pack') },
  { id: 'resource', label: t('download.cat.resource') },
  { id: 'shader', label: t('download.cat.shader') },
  { id: 'data', label: t('download.cat.data') }
])

const category = ref('game')
const view = ref('list')

/* ---------------- 数据源：Modrinth / CurseForge / 全部来源 ---------------- */
const source = ref('all')
/** 详情页加载器 slug → CurseForge modLoaderType */
const CF_LOADER_TYPES = { forge: 1, cauldron: 2, liteloader: 3, fabric: 4, quilt: 5, neoforge: 6 }
/** CurseForge 能力状态（未配置 Key 时使用免密钥镜像） */
const cfCapability = ref({ status: 'missing_key', configured: false, mirror: '', available: true })
const cfCapOpen = ref(false)
const cfKeyInput = ref('')
const cfKeySaving = ref(false)

/* ---------------- 游戏本体 ---------------- */
const manifest = ref([])
const versionQuery = ref('')
const versionChip = ref('release')
const versionHint = ref(t('common.loading'))

const versionChips = computed(() => [
  { id: 'release', label: t('download.chip.release') },
  { id: 'snapshot', label: t('download.chip.snapshot') },
  { id: 'old', label: t('download.chip.old') },
  { id: 'april', label: t('download.chip.april') }
])

const APRIL_FOOLS = new Set(['15w14a', '1.rv-pre1', '3D Shareware v1.34', '20w14infinite', '22w13oneblockatatime', '23w13a_or_b', '24w14potato', '25w14craftmine'])

const filteredVersions = computed(() => {
  const q = versionQuery.value.trim().toLowerCase()
  return manifest.value.filter((v) => {
    if (q && !v.id.toLowerCase().includes(q)) return false
    if (versionChip.value === 'release') return v.type === 'release'
    if (versionChip.value === 'snapshot') return v.type === 'snapshot'
    if (versionChip.value === 'old') return v.type === 'old_beta' || v.type === 'old_alpha'
    if (versionChip.value === 'april') return APRIL_FOOLS.has(v.id)
    return true
  })
})

const activeVersion = ref(null)
const loaders = computed(() => [
  { id: 'vanilla', label: t('download.loader.vanilla'), desc: t('download.loader.vanillaDesc') },
  { id: 'forge', label: t('download.loader.forge'), desc: t('download.loader.forgeDesc') },
  { id: 'neoforge', label: t('download.loader.neoforge'), desc: t('download.loader.neoforgeDesc') },
  { id: 'fabric', label: t('download.loader.fabric'), desc: t('download.loader.fabricDesc') },
  { id: 'quilt', label: t('download.loader.quilt'), desc: t('download.loader.quiltDesc') },
  { id: 'optifine', label: t('download.loader.optifine'), desc: t('download.loader.optifineDesc') }
])
const loader = ref('vanilla')
const loaderVersion = ref(null)
const loaderVersions = ref({})
const loaderHint = ref('')
const installing = ref(false)
const installProgress = ref(0)
const installStatus = ref(t('common.ready'))

const loaderVersionOptions = computed(() => loaderVersions.value[loader.value] || [])

/** 自绘下拉的展开状态（不使用 WinUI ComboBox，避免 WebView 内弹层布局死循环） */
const loaderPickOpen = ref(false)
const loaderPickPos = ref({ left: 0, top: 0, width: 0, maxHeight: 200 })
const loaderPickStyle = computed(() => ({
  left: loaderPickPos.value.left + 'px',
  top: loaderPickPos.value.top + 'px',
  width: loaderPickPos.value.width + 'px',
  maxHeight: loaderPickPos.value.maxHeight + 'px'
}))
const loaderVersionLabel = computed(() => {
  const cur = loaderVersion.value
  const hit = loaderVersionOptions.value.find((o) => o.value === cur)
  return hit ? hit.label : ''
})
function trace(msg) {
  if (!window.__DEBUG_TRACE) window.__DEBUG_TRACE = []
  window.__DEBUG_TRACE.push(msg)
  if (window.__DEBUG_TRACE.length > 200) window.__DEBUG_TRACE.shift()
  console.log('[TRACE] ' + msg)
}
function toggleLoaderPick(ev) {
  trace('toggleLoaderPick 进入, open=' + loaderPickOpen.value)
  if (loaderPickOpen.value) {
    loaderPickOpen.value = false
    return
  }
  // 直接从事件目标回溯到按钮，避免依赖模板 ref
  let el = ev?.currentTarget || null
  if (!(el instanceof Element) || !el.classList.contains('loader-pick-btn')) {
    el = document.querySelector('.loader-pick-btn')
  }
  if (!el) {
    trace('  -> 未找到按钮元素')
    return
  }
  // 用 fixed 浮层，避开滚动容器的 overflow 裁切
  const r = el.getBoundingClientRect()
  const gap = 4
  const below = window.innerHeight - r.bottom - gap - 8
  const above = r.top - gap - 8
  const useBelow = below >= 160 || below >= above
  const maxHeight = Math.max(120, Math.min(220, useBelow ? below : above))
  loaderPickPos.value = {
    left: r.left,
    top: useBelow ? r.bottom + gap : r.top - gap - maxHeight,
    width: r.width,
    maxHeight
  }
  trace('  -> open, below=' + Math.round(below) + ' maxH=' + Math.round(maxHeight))
  loaderPickOpen.value = true
  // 点击浮层外部关闭（浮层与选项均 stop 了冒泡，这里只会被外部点击触发）
  setTimeout(() => {
    document.addEventListener(
      'click',
      () => {
        loaderPickOpen.value = false
      },
      { once: true }
    )
  }, 0)
}
function pickLoaderVersion(opt) {
  trace('pickLoaderVersion ' + opt.label)
  loaderVersion.value = opt.value
  loaderPickOpen.value = false
}

function versionIcon(v) {
  if (!v) return IMG.grass
  if (v.type === 'snapshot') return IMG.command
  if (v.type === 'old_beta' || v.type === 'old_alpha') return IMG.cobblestone
  if (APRIL_FOOLS.has(v.id)) return IMG.gold
  return IMG.grass
}
function typeLabel(type) {
  if (type === 'snapshot') return t('download.chip.snapshot')
  if (type === 'old_beta' || type === 'old_alpha') return t('download.chip.old')
  return t('download.chip.release')
}
function formatDate(s) {
  if (!s) return '—'
  try {
    return new Date(s).toLocaleDateString()
  } catch {
    return '—'
  }
}

function switchCategory(id) {
  category.value = id
  view.value = 'list'
  if (id !== 'game') searchMods(0)
}

function openVersion(v) {
  activeVersion.value = v
  view.value = 'detail'
  loader.value = 'vanilla'
  loaderVersion.value = null
}
function selectLoader(id) {
  trace('selectLoader(' + id + ') 进入')
  loaderPickOpen.value = false
  loader.value = id
  loaderVersion.value = null
  trace('selectLoader 状态已写，准备 nextTick')
  // 放到渲染后的下一个 tick 再拉取，避免下拉挂载与点击事件在同一帧内互相触发
  if (id !== 'vanilla') nextTick(() => { trace('nextTick 回调'); fetchLoaderVersions(id) })
  trace('selectLoader 返回')
}

async function fetchLoaderVersions(id) {
  trace('fetchLoaderVersions(' + id + ')')
  const gv = activeVersion.value?.id
  if (!gv) {
    trace('  -> 返回：activeVersion 为空')
    return
  }
  loaderHint.value = t('common.loading')
  trace('  -> 已设置 loading，开始 await loadLoaderList')
  try {
    const list = await loadLoaderList(id, gv)
    trace('  -> loadLoaderList 返回 ' + list.length + ' 项')
    loaderVersions.value = { ...loaderVersions.value, [id]: list }
    trace('  -> loaderVersions 已写入')
    // 官方/社区接口均按「新 → 旧」返回，默认选中第一条（即该 MC 版本可用的最新加载器）
    loaderVersion.value = list[0]?.value ?? null
    trace('  -> loaderVersion 已写入')
    if (list.length) {
      loaderHint.value = ''
    } else {
      loaderHint.value =
        id === 'optifine' ? t('download.loaderOptifineHint') : t('common.none')
    }
    trace('  -> fetchLoaderVersions 完成')
  } catch {
    loaderVersions.value = { ...loaderVersions.value, [id]: [] }
    loaderHint.value = id === 'optifine' ? t('download.loaderOptifineHint') : t('common.none')
    trace('  -> fetchLoaderVersions 异常分支完成')
  }
}

/** NeoForge 版本号与原版 MC 版本的对应前缀：1.21 -> 21.0、1.21.1 -> 21.1、1.20.2 -> 20.2 */
function neoforgePrefix(gv) {
  const parts = String(gv || '').split('.')
  if (parts[0] === '1' && parts.length === 3) return `${parts[1]}.${parts[2]}`
  if (parts[0] === '1' && parts.length === 2) return `${parts[1]}.0`
  return String(gv || '')
}

/** 从 maven-metadata.xml 中解析出全部版本号 */
async function fetchMavenVersions(url) {
  const r = await fetch(url)
  const xml = await r.text()
  return [...xml.matchAll(/<version>([^<]+)<\/version>/g)].map((m) => m[1])
}

async function loadLoaderList(id, gv) {
  trace('loadLoaderList(' + id + ', ' + gv + '), PLATFORM=' + window.__PLATFORM)
  // Android：不走外网 fetch，直接走本地 bridge（electronAPI 适配层返回 Promise）
  if (window.__PLATFORM === 'android' || typeof window.AndroidBridge !== 'undefined') {
    trace('  -> 调用 bridge: get_loader_versions')
    const res = await window.electronAPI.get_loader_versions(id, gv)
    trace('  -> bridge 返回: ' + String(JSON.stringify(res)).slice(0, 120))
    const data = typeof res === 'string' ? JSON.parse(res) : res
    const list = (data?.gameVersions || [])
      .flatMap((gvObj) => (gvObj?.loaders || []).map((lv) => ({ label: lv.id, value: lv.id })))
    trace('  -> 解析出 ' + list.length + ' 个加载器版本')
    return list.slice(0, 40)
  }
  if (id === 'fabric') {
    const r = await fetch(`https://meta.fabricmc.net/v2/versions/loader/${gv}`)
    const j = await r.json()
    return (Array.isArray(j) ? j : [])
      .map((x) => x?.loader?.version)
      .filter(Boolean)
      .slice(0, 40)
      .map((v) => ({ label: v, value: v }))
  }
  if (id === 'quilt') {
    const r = await fetch(`https://meta.quiltmc.org/v3/versions/loader/${gv}`)
    const j = await r.json()
    return (Array.isArray(j) ? j : [])
      .map((x) => x?.loader?.version)
      .filter(Boolean)
      .slice(0, 40)
      .map((v) => ({ label: v, value: v }))
  }
  if (id === 'forge') {
    // promotions_slim 只有「推荐 / 最新」两条，完整列表需从 maven-metadata 获取
    const all = await fetchMavenVersions(
      'https://maven.minecraftforge.net/net/minecraftforge/forge/maven-metadata.xml'
    )
    const versions = all.filter((v) => v.startsWith(`${gv}-`)).reverse()
    if (!versions.length) return []
    let recommended = ''
    try {
      const r = await fetch(
        'https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json'
      )
      const j = await r.json()
      recommended = j.promos?.[`${gv}-recommended`] || ''
    } catch {
      /* 拿不到推荐版本不影响列表 */
    }
    return versions.slice(0, 40).map((v) => {
      const short = v.slice(gv.length + 1)
      return { label: short === recommended ? `${short} (推荐)` : short, value: short }
    })
  }
  if (id === 'neoforge') {
    const all = await fetchMavenVersions(
      'https://maven.neoforged.net/releases/net/neoforged/neoforge/maven-metadata.xml'
    )
    const prefix = neoforgePrefix(gv)
    const filtered = all
      .filter((v) => v.startsWith(`${prefix}.`) && !v.includes('-beta'))
      .reverse()
    return filtered.slice(0, 40).map((v) => ({ label: v, value: v }))
  }
  if (id === 'optifine') {
    // BMCLAPI 镜像：国内启动器通用方案，返回该 MC 版本全部 OptiFine 构建
    const r = await fetch(`https://bmclapi2.bangbang93.com/optifine/${encodeURIComponent(gv)}`)
    const j = await r.json()
    const list = (Array.isArray(j) ? j : [])
      .filter((x) => x && x.patch && x.type)
      .map((x) => ({
        type: String(x.type),
        patch: String(x.patch),
        forge: String(x.forge || '').trim(),
        preview: /pre/i.test(String(x.patch))
      }))
    // 稳定版在前、最新在上；预览版统一排到末尾
    list.sort((a, b) => {
      if (a.preview !== b.preview) return a.preview ? 1 : -1
      return optifineRank(b.patch) - optifineRank(a.patch)
    })
    return list.map((x) => {
      const tags = []
      if (x.forge) tags.push(`需搭配 ${x.forge}`)
      if (x.preview) tags.push('预览版')
      const label = tags.length ? `${x.patch}（${tags.join('，')}）` : x.patch
      return { label, value: JSON.stringify({ type: x.type, patch: x.patch, forge: x.forge }) }
    })
  }
  return []
}

/** OptiFine 版本后缀排序权重：H9 / I4 / J2_pre1 → 字母段越大越新，同字母数字越大越新 */
function optifineRank(patch) {
  const m = String(patch).match(/^([A-Za-z]*)(\d*)/)
  const letter = (m?.[1] || '').toUpperCase()
  const num = Number(m?.[2] || 0)
  const letterScore = letter
    .split('')
    .reduce((acc, ch) => acc * 26 + Math.max(1, ch.charCodeAt(0) - 64), 0)
  return letterScore * 1000 + num
}

/**
 * 游戏本体安装：交给后端完整的「补全文件 → 解压 → 资源」流程
 * （以前只下载一个裸 jar，既不进 versions 目录也不补库文件，所以必然报错）
 */
async function installVersion() {
  if (!activeVersion.value || installing.value) return
  const useLoader = loader.value && loader.value !== 'vanilla'
  // 选择了加载器但还没有可用版本时不允许安装
  if (useLoader && !loaderVersion.value) return
  installing.value = true
  installProgress.value = 2
  installStatus.value = t('download.preparing')
  try {
    const res = await window.electronAPI.installVersion(
      activeVersion.value.id,
      useLoader ? { loader: loader.value, loaderVersion: loaderVersion.value } : undefined
    )
    if (res?.success) {
      // 先结束安装态，避免残留的进度事件把「安装完成」覆盖回中间进度
      installing.value = false
      const shownId = res.versionId || activeVersion.value.id
      await refreshInstalled()
      installProgress.value = 100
      installStatus.value = t('download.installedOk', { id: shownId })
    } else {
      installProgress.value = 0
      installStatus.value = t('download.loadFailed', { msg: res?.error || '' })
    }
  } catch (e) {
    installProgress.value = 0
    installStatus.value = t('download.loadFailed', { msg: e?.message || e })
  } finally {
    installing.value = false
  }
}

async function refreshInstalled() {
  try {
    if (window.electronAPI?.getInstalledVersions) {
      store.versions = await window.electronAPI.getInstalledVersions()
      if (!store.selectedVersionId && store.versions.length) store.selectedVersionId = store.versions[0].id
    }
  } catch {
    /* 忽略 */
  }
}

/* ---------------- 模组 / 资源包 / 光影 / 数据包 ---------------- */
const modQuery = ref('')
const modGameVersion = ref(null)
const modLoader = ref(null)
const modResults = ref([])
const modStatus = ref(t('common.loading'))
const modPage = ref(0)
const modPageSize = 10
const modTotal = ref(0)
const gameVersionOptions = ref([])
const loaderOptions = LOADERS
const activeMod = ref(null)
const modFiles = ref([])
const detailGameVersion = ref(null)
const detailLoader = ref(null)
const activeFile = ref(null)
const modInstallStatus = ref('')
const modProgress = ref(0)
/** 作者禁止第三方分发时的项目网页地址 */
const modManualUrl = ref('')
const busy = ref(false)
const installTarget = ref(null)

const totalPages = computed(() => Math.max(1, Math.ceil(modTotal.value / modPageSize)))
const targetOptions = computed(() => store.versions.map((v) => ({ label: v.id, value: v.id })))

/** 从 WinUI ComboBox 的 SelectionChanged 事件里取出选中项的 value */
function pickedValue(e) {
  const item = e && Array.isArray(e.AddedItems) ? e.AddedItems[0] : undefined
  if (item == null) return null
  return typeof item === 'object' && 'value' in item ? item.value : item
}

function onLoaderVersionSel(e) {
  loaderVersion.value = pickedValue(e)
}
function onModGameVersionSel(e) {
  modGameVersion.value = pickedValue(e)
  searchMods(0)
}
function onModLoaderSel(e) {
  modLoader.value = pickedValue(e)
  searchMods(0)
}
function onDetailGameVersionSel(e) {
  detailGameVersion.value = pickedValue(e)
  loadModVersions()
}
function onDetailLoaderSel(e) {
  detailLoader.value = pickedValue(e)
  loadModVersions()
}
function onInstallTargetSel(e) {
  installTarget.value = pickedValue(e)
}

/** 当前分类对应的 Modrinth project_type */
const projectType = computed(() => PROJECT_TYPES[category.value]?.id || '')
/** 当前分类对应的目标文件夹名（仅用于展示） */
const folderName = computed(() => PROJECT_TYPES[category.value]?.folder || 'mods')

/** 当前分类对应的 CurseForge classId */
const cfClassId = computed(() => cfClassIdFor(category.value))
/** 详情页当前是否在浏览 CurseForge 项目 */
const isCurseForgeActive = computed(() => activeMod.value?.provider === 'curseforge')

/** CurseForge 能力提示：非 Modrinth 源且能力未就绪时显示 */
const showCfNotice = computed(() => source.value !== 'modrinth' && cfCapability.value.status !== 'ready')
const cfNoticeText = computed(() => {
  const cap = cfCapability.value
  let text
  if (cap.available === false) text = tt('dl.cf.cap.unavailable')
  else if (cap.status === 'unauthorized') text = tt('dl.cf.cap.unauthorized')
  else text = tt('dl.cf.cap.missingKey')
  if (cap.mirror) text += ` ${tt('dl.cf.cap.mirror', { mirror: cap.mirror })}`
  return text
})

/** 中文查询改写提示 */
const chineseRewrite = computed(() => translateQuery(modQuery.value.trim()))
const showChineseHint = computed(
  () => source.value !== 'modrinth' && chineseRewrite.value.matched.length > 0
)
const chineseHintText = computed(() =>
  tt('dl.cf.chineseHint', { terms: chineseRewrite.value.rewritten.slice(0, 3).join(', ') })
)
const hasChineseQuery = computed(() => /[\u3400-\u9fff\uf900-\ufaff]/.test(modQuery.value))

/** 结果项是否命中中文关键词（用于显示「中文匹配」标记） */
function isChineseMatch(m) {
  return hasChineseQuery.value && computeChineseSearchScore(modQuery.value, m) > 0
}
/** CurseForge 结果项的首个本地化分类名 */
function localizedCategory(m) {
  if (!m || m.provider !== 'curseforge') return ''
  const labels = localizeCurseForgeCategoryLabels(m.categories || [])
  return labels[0] || ''
}
/** 加载器 slug → CurseForge modLoaderType（未选返回 undefined） */
function cfLoaderType(slug) {
  return slug ? CF_LOADER_TYPES[slug] : undefined
}

async function searchMods(page = 0) {
  modPage.value = Math.max(0, page)
  modStatus.value = tt('dl.cf.searching')
  const rawQuery = modQuery.value.trim()
  // 中文查询改写：命中别名时用英文候选词检索，否则沿用原文
  const translated = translateQuery(rawQuery)
  const effectiveQuery = translated.rewritten.length ? translated.rewritten[0] : rawQuery
  const offset = modPage.value * modPageSize

  const runModrinth = () =>
    apiSearchMods({
      query: effectiveQuery,
      gameVersion: modGameVersion.value || '',
      loader: modLoader.value || '',
      projectType: projectType.value,
      offset,
      limit: modPageSize
    })

  const runCurseForge = () =>
    searchCurseForge({
      classId: cfClassId.value,
      searchFilter: effectiveQuery,
      gameVersion: modGameVersion.value || '',
      modLoaderType: cfLoaderType(modLoader.value),
      index: offset,
      pageSize: modPageSize
    })

  try {
    if (source.value === 'modrinth') {
      const res = await runModrinth()
      modResults.value = res.hits || []
      modTotal.value = res.total || 0
      modStatus.value = res.total ? t('download.results', { n: res.total }) : t('download.noResults')
      return
    }

    if (source.value === 'curseforge') {
      const res = await runCurseForge()
      modResults.value = res.hits || []
      modTotal.value = res.total || 0
      if (res.unavailable) modStatus.value = tt('dl.cf.unavailable')
      else modStatus.value = res.total ? t('download.results', { n: res.total }) : t('download.noResults')
      return
    }

    // 全部来源：并发请求两个源，再用中文加权融合排序
    const [mr, cf] = await Promise.all([runModrinth(), runCurseForge()])
    const merged = mergeBrowseResults({
      modrinthHits: mr.hits || [],
      curseForgeHits: cf.hits || [],
      query: rawQuery,
      limit: modPageSize
    })
    modResults.value = merged
    modTotal.value = (mr.total || 0) + (cf.total || 0)
    if (!merged.length) modStatus.value = tt('dl.cf.noResults')
    else modStatus.value = tt('dl.cf.mergedResults', { n: modTotal.value })
  } catch (e) {
    modResults.value = []
    modTotal.value = 0
    modStatus.value = t('download.loadFailed', { msg: e?.message || e })
  }
}

/** 切换数据源后回到第一页重新检索 */
function switchSource(next) {
  if (source.value === next) return
  source.value = next
  searchMods(0)
}

function openMod(m) {
  activeMod.value = m
  view.value = 'detail'
  detailGameVersion.value = null
  detailLoader.value = null
  modManualUrl.value = ''
  if (!installTarget.value) installTarget.value = store.selectedVersionId || null
  loadModVersions()
}

let modVerToken = 0
async function loadModVersions() {
  if (!activeMod.value) return
  const my = ++modVerToken
  modFiles.value = []
  activeFile.value = null
  modManualUrl.value = ''
  modInstallStatus.value = t('download.fetchingFiles')
  const isCf = activeMod.value.provider === 'curseforge'
  try {
    const list = isCf
      ? await getCurseForgeFiles(activeMod.value.id, {
          gameVersion: detailGameVersion.value || '',
          modLoaderType: cfLoaderType(detailLoader.value)
        })
      : await getModVersions(activeMod.value.id, {
          gameVersion: detailGameVersion.value || '',
          loader: detailLoader.value || ''
        })
    // 请求期间用户已切换模组时，丢弃旧结果避免张冠李戴
    if (my !== modVerToken) return
    modFiles.value = decorateFiles(list)
    // 选中项必须取 ItemsSource 里的对象（ListView 按引用比对选中态）
    activeFile.value = modFiles.value[0] || null
    if (list.length) {
      modInstallStatus.value = isCf
        ? tt('dl.cf.files', { n: list.length })
        : t('download.fileCount', { n: list.length })
    } else {
      modInstallStatus.value = isCf ? tt('dl.cf.noFiles') : t('download.noFiles')
    }
  } catch (e) {
    if (my !== modVerToken) return
    modInstallStatus.value = t('download.loadFailed', { msg: e?.message || e })
  }
}

async function installMod(withDeps) {
  if (!activeFile.value || busy.value) return
  const primary = activeFile.value.files.find((f) => f.primary) || activeFile.value.files[0]
  if (!primary) {
    modInstallStatus.value = t('download.noFiles')
    return
  }
  const target = installTarget.value || store.selectedVersionId
  if (!target) {
    modInstallStatus.value = t('download.noTarget')
    return
  }

  const kind = projectType.value || 'mod'

  // CurseForge：先取下载直链，再复用现有安装通道；直链为空时引导手动下载
  if (activeMod.value?.provider === 'curseforge') {
    busy.value = true
    modProgress.value = 5
    modManualUrl.value = ''
    modInstallStatus.value = tt('dl.cf.gettingUrl')
    try {
      const res = await installCurseForgeFile({
        projectId: activeMod.value.id,
        fileId: activeFile.value.id,
        filename: primary.filename,
        size: primary.size,
        kind,
        versionId: target,
        websiteUrl: activeMod.value.websiteUrl
      })
      if (res?.needsManual) {
        modProgress.value = 0
        modManualUrl.value = res.websiteUrl || ''
        modInstallStatus.value = tt('dl.cf.manual')
        return
      }
      if (!res?.success) throw new Error(res?.error || 'install failed')
      modProgress.value = 100
      modInstallStatus.value = tt('dl.cf.installed', { dir: res.dir || folderName.value })
    } catch (e) {
      modProgress.value = 0
      modInstallStatus.value = tt('dl.cf.installFailed', { msg: e?.message || e })
    } finally {
      busy.value = false
    }
    return
  }

  // Modrinth：仅模组支持「自动补齐前置」：通过 Modrinth 递归解析 required 依赖
  const useDeps = !!withDeps && kind === 'mod' && !!activeMod.value?.id

  busy.value = true
  modProgress.value = 5
  modInstallStatus.value = useDeps ? t('download.resolvingDeps') : t('download.preparing')
  try {
    const payload = useDeps
      ? {
          withDeps: true,
          kind: 'mod',
          versionId: target,
          projectId: activeMod.value.id,
          modVersionId: activeFile.value.id || '',
          gameVersion: detailGameVersion.value || modGameVersion.value || '',
          loader: detailLoader.value || modLoader.value || '',
          filename: primary.filename
        }
      : {
          url: primary.url,
          filename: primary.filename,
          size: primary.size,
          kind,
          versionId: target
        }
    const res = await window.electronAPI.installProjectFile(payload)
    if (!res?.success) throw new Error(res?.error || 'install failed')
    modProgress.value = 100
    const deps = (activeFile.value.dependencies || []).filter((d) => d.type === 'required').length
    modInstallStatus.value = useDeps
      ? t('download.withDeps', { name: res.filename || primary.filename, n: deps })
      : t('download.installedTo', { dir: res.dir })
  } catch (e) {
    modProgress.value = 0
    modInstallStatus.value = t('download.loadFailed', { msg: e?.message || e })
  } finally {
    busy.value = false
  }
}

/** 手动下载：在系统浏览器打开项目网页 */
function openManualUrl() {
  if (modManualUrl.value && window.electronAPI?.openExternal) {
    window.electronAPI.openExternal(modManualUrl.value)
  }
}

/** 探测 CurseForge 能力（是否配置 API Key / 免密钥镜像是否可用） */
async function refreshCapability() {
  try {
    cfCapability.value = await getCurseForgeCapability()
  } catch {
    cfCapability.value = { status: 'missing_key', configured: false, mirror: '', available: false }
  }
}

/** 保存 API Key：写入本地设置并同步给主进程，随后重新探测能力 */
async function saveCfKey() {
  const key = cfKeyInput.value.trim()
  cfKeySaving.value = true
  try {
    await persistSettings({ curseforgeApiKey: key })
    await setCurseForgeKey(key)
    cfKeyInput.value = ''
    cfCapOpen.value = false
    modInstallStatus.value = tt('dl.cf.cap.saved')
    await refreshCapability()
    if (source.value !== 'modrinth') searchMods(modPage.value)
  } catch (e) {
    modInstallStatus.value = t('download.loadFailed', { msg: e?.message || e })
  } finally {
    cfKeySaving.value = false
  }
}

function formatNum(n) {
  if (n == null) return '0'
  if (n >= 1e6) return (n / 1e6).toFixed(1) + 'M'
  if (n >= 1e3) return (n / 1e3).toFixed(1) + 'k'
  return String(n)
}
function rangeOf(list) {
  if (!list || !list.length) return t('common.all')
  if (list.length === 1) return list[0]
  return `${list[list.length - 1]} – ${list[0]}`
}

/** ListView 模板无法做条件渲染，把徽章/统计行拼成整段字符串按项绑定 */
const BLANK_PNG = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'
const modRows = computed(() =>
  modResults.value.map((m) => {
    const badges = [(m.sources || []).join(', ')]
    if (isChineseMatch(m)) badges.push(tt('dl.cf.chineseMatch'))
    const parts = [
      `↓ ${formatNum(m.downloads)}`,
      (m.loaders || []).join(', ') || t('common.all'),
      rangeOf(m.gameVersions)
    ]
    const category = localizedCategory(m)
    return {
      ...m,
      iconUrl: m.icon || BLANK_PNG,
      description: m.description || '',
      sourcesLabel: badges.filter(Boolean).join(' · '),
      statsText: (category ? `${category} · ` : '') + parts.join(' · ')
    }
  })
)

/** ListView ItemClick：事件参数形状按版本不同，逐个字段兜底取被点击项 */
function pickedClickedItem(args) {
  for (const a of args) {
    if (!a || typeof a !== 'object') continue
    if ('ClickedItem' in a && a.ClickedItem) return a.ClickedItem
    if ('clickedItem' in a && a.clickedItem) return a.clickedItem
    if ('Item' in a && a.Item) return a.Item
  }
  return null
}

function onModItemClick(...args) {
  const item = pickedClickedItem(args)
  if (item) openMod(item)
}

function onVersionItemClick(...args) {
  const item = pickedClickedItem(args)
  if (item) openVersion(item)
}

/** 版本行展示字段（模板内不能用 {{ }} 取按项数据，统一拼成绑定字段） */
const versionRows = computed(() =>
  filteredVersions.value.map((v) => ({
    ...v,
    icon: versionIcon(v),
    sub: `${typeLabel(v.type)} · ${formatDate(v.releaseTime)}`
  }))
)

/** 文件行的展示字段直接挂在原对象上，保持与 ItemsSource 的引用一致（选中态按引用比对） */
function decorateFiles(list) {
  for (const f of list) {
    f.subline = `${(f.gameVersions || []).join(', ')} · ${(f.loaders || []).join(', ')}`
    f.depsLabel = (f.dependencies || [])
      .filter((x) => x.type === 'required')
      .map((d) => `${t('download.requiredDep')}：${d.projectId || d.versionId}`)
      .join('\n')
  }
  return list
}

/** 文件选中：v-model 已处理常规路径，这里兜底 AddedItems 形状 */
function onFileSelection(...args) {
  for (const a of args) {
    if (!a || typeof a !== 'object') continue
    if (Array.isArray(a.AddedItems) && a.AddedItems.length) {
      activeFile.value = a.AddedItems[0]
      return
    }
    if (Array.isArray(a.SelectedItems) && a.SelectedItems.length) {
      activeFile.value = a.SelectedItems[0]
      return
    }
  }
}

/* ---------------- 生命周期 ---------------- */
let unsubscribe = null

onMounted(async () => {
  versionHint.value = t('common.loading')
  try {
    const m = await window.electronAPI.getManifest()
    manifest.value = m.versions || []
    versionHint.value = t('download.noResults')
  } catch (e) {
    versionHint.value = t('download.loadFailed', { msg: e?.message || e })
  }
  try {
    gameVersionOptions.value = (await getGameVersions()).map((v) => ({ label: v, value: v }))
  } catch {
    gameVersionOptions.value = []
  }
  // 探测 CurseForge 能力（未配置 Key 时使用镜像，不影响页面可用性）
  await refreshCapability()
  await refreshInstalled()
  installTarget.value = store.selectedVersionId || null

  // 安装进度：走独立的 installs:progress 通道（与「启动游戏」进度分离，文案不再串台）
  if (window.electronAPI?.onInstallProgress) {
    unsubscribe = window.electronAPI.onInstallProgress((msg) => {
      if (!msg || !installing.value) return
      if (msg.message) installStatus.value = msg.message
      if (msg.percent != null) installProgress.value = Math.max(0, Math.min(100, Math.round(msg.percent)))
    })
  }
})
// 面板被 keep-alive 缓存，切回时刷新已安装列表
onActivated(() => {
  refreshInstalled()
})
onBeforeUnmount(() => {
  if (typeof unsubscribe === 'function') unsubscribe()
})
</script>

<style scoped>
.panel-download {
  height: 100%;
  display: grid;
  grid-template-columns: 170px 16px 1fr;
}
.col-cats { display: flex; flex-direction: column; align-self: start; }
.col-content { min-width: 0; min-height: 0; }

.pane { height: 100%; display: flex; flex-direction: column; overflow: hidden; }
/* overflow 非 visible 时 flex 子项可被压扁到 0，矮窗口下按钮会变形，改为不收缩并依靠内部滚动 */
.pane > * { flex-shrink: 0; }
.pane-plain { height: 100%; display: flex; flex-direction: column; }
.pane-top { display: flex; flex-direction: column; }
.pane-list { flex: 1; min-height: 0; margin-top: 8px; }
.pane-bottom { margin-top: 16px; }
.pane-scroll { margin-top: 24px; overflow-y: auto; flex: 1; min-height: 0; }

.chips { display: flex; flex-wrap: wrap; margin-top: 10px; }
.count-text { font-size: 11px; margin: 0 0 8px 2px; }
.empty-hint { padding: 16px 10px; font-size: 12px; }
.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 28px 10px;
}
.empty-allay {
  width: 84px;
  height: 84px;
  object-fit: contain;
  image-rendering: pixelated;
  opacity: .9;
  animation: dl-allay-bob 3.2s ease-in-out infinite;
}
@keyframes dl-allay-bob {
  0%, 100% { transform: translateY(0) rotate(-2deg); }
  50% { transform: translateY(-8px) rotate(2deg); }
}
.loader-warn { font-size: 11px; margin-top: 6px; }

.version-row { display: flex; align-items: center; gap: 10px; }
.v-icon { width: 30px; height: 30px; object-fit: contain; image-rendering: pixelated; }
.v-body { flex: 1; min-width: 0; }
.v-id { font-weight: 600; font-size: 14px; }
.v-sub { font-size: 11px; margin-top: 3px; }
.v-install { font-size: 12px; color: var(--accent); opacity: .7; }
.listbox-item.selected .v-install { color: #fff; opacity: .9; }

.detail-head {
  display: flex;
  gap: 18px;
  margin-top: 16px;
  padding: 20px;
  border-radius: 12px;
  background: var(--surface-alt);
}
.detail-icon {
  width: 64px;
  height: 64px;
  flex: 0 0 64px;
  border-radius: 14px;
  background: var(--surface);
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
}
.detail-icon img { width: 52px; height: 52px; object-fit: contain; image-rendering: pixelated; }
.detail-meta { min-width: 0; }
.detail-name { font-size: 28px; font-weight: 700; }
.detail-tags { display: flex; align-items: center; margin-top: 10px; }

.filter-row {
  display: grid;
  grid-template-columns: auto 1fr 16px auto 1fr;
  gap: 8px;
  align-items: center;
  margin-top: 8px;
}
.filter-row > :nth-child(1) { grid-column: 1; }
.filter-row > :nth-child(2) { grid-column: 2; }
.filter-row > :nth-child(3) { grid-column: 4; }
.filter-row > :nth-child(4) { grid-column: 5; }

/* .mod-row / .mod-icon 等行内布局在 src/styles/launcher.css（ListView ItemTemplate
   的虚拟节点拿不到本组件的 data-v，scoped 样式无法命中） */
.empty-box { flex: 1; min-height: 0; display: flex; flex-direction: column; }
.list-wrap { display: flex; flex-direction: column; min-height: 0; }

.file-name { font-weight: 600; }
.file-sub { font-size: 11px; margin-top: 2px; }

.dep {
  margin-top: 3px;
  font-size: 10px;
  color: var(--warn);
  background: var(--warn-fill);
  border-radius: 3px;
  padding: 2px 6px;
  align-self: flex-start;
  display: inline-block;
  white-space: pre-line;
}
/* ListView 模板无法按项条件渲染：没有必需前置时绑定出空串，用 :empty 收掉 */
.dep:empty { display: none; }

.pager { display: flex; align-items: center; justify-content: center; gap: 14px; }
.status { font-size: 12px; margin-top: 12px; word-break: break-all; }

/* ---------------- 数据源切换 ---------------- */
.source-row { display: flex; align-items: center; gap: 10px; margin-top: 10px; }
.source-label { font-size: 12px; }

/* ---------------- CurseForge 能力提示 ---------------- */
.cf-notice { margin: 8px 0 0; }
.cf-notice-body { flex: 1; min-width: 0; }
.cf-notice-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.cf-notice-toggle { flex: 0 0 auto; padding: 3px 10px; font-size: 11px; }
.cf-notice-form { display: flex; gap: 8px; margin-top: 8px; }
.cf-notice-form .textbox { flex: 1; min-width: 0; }
.cf-notice-hint { font-size: 11px; margin-top: 6px; }
.cf-cn-hint { font-size: 11px; margin: 6px 0 0 2px; }

/* ---------------- WinUIonWeb 控件布局 ---------------- */
.search-box { width: 100%; }
.search-btn { margin-top: 8px; }
.back-btn { align-self: flex-start; }
.progress-gap { margin-top: 14px; }
.sub-btn { margin-top: 8px; width: 100%; }
.loader-combo { width: 100%; }

/* 自绘加载器版本下拉（替代 WinUI ComboBox，避免 WebView 内弹层布局卡死） */
.loader-pick { width: 100%; }
.loader-pick-btn {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 12px;
  border-radius: 6px;
  border: 1px solid var(--border-default, rgba(128, 128, 128, 0.35));
  background: var(--bg-card, rgba(128, 128, 128, 0.08));
  color: inherit;
  font: inherit;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}
.loader-pick-text {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.loader-pick-arrow { opacity: 0.7; font-size: 11px; }
.loader-pick-list {
  position: fixed;
  z-index: 9999;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
  border-radius: 6px;
  border: 1px solid var(--border-default, rgba(128, 128, 128, 0.45));
  background: var(--bg-card, rgba(30, 30, 30, 0.98));
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
  padding: 3px;
}
.loader-pick-item {
  padding: 7px 10px;
  border-radius: 4px;
  font-size: 13px;
  cursor: pointer;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.loader-pick-item:active { background: rgba(128, 128, 128, 0.22); }
.loader-pick-item.active { background: rgba(0, 120, 212, 0.28); }
.cf-key-box { flex: 1; min-width: 0; }
.pane .muted, .pane-plain .muted { color: var(--text-secondary); }
</style>
