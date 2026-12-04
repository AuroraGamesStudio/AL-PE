<template>
  <div class="panel-account">
    <div class="card account-card">
      <div class="title-xl">{{ t('account.title') }}</div>

      <!-- 当前账户预览 -->
      <div class="current-account">
        <div class="avatar-wrap" @contextmenu.prevent="openAvatarMenu">
          <SkinHead ref="skinHeadRef" :skin="currentSkin" :size="56" :model="skinModel" />
          <div v-if="menuOpen" class="avatar-menu" @click.stop>
            <Button
              class="menu-btn"
              HorizontalAlignment="Stretch"
              :Content="t('account.avatarRefresh')"
              :IsEnabled="!avatarBusy"
              @Click="onMenuRefresh"
            />
            <Button
              class="menu-btn"
              HorizontalAlignment="Stretch"
              :Content="t('account.avatarSave')"
              :IsEnabled="!avatarBusy"
              @Click="saveAvatarFile"
            />
          </div>
        </div>
        <div class="acc-info">
          <div class="acc-name ellipsis">{{ store.account.playerName || 'Player' }}</div>
          <div class="acc-label muted">{{ accountLabel(store.account.source) }}</div>
          <div class="acc-skin muted ellipsis">{{ skinLabel }}</div>
          <div v-if="avatarStatus" class="acc-status muted ellipsis">{{ avatarStatus }}</div>
        </div>
      </div>

      <!-- 账户管理（多账户认证体系） -->
      <div class="title-md section">{{ tt('accmulti.title') }}</div>
      <div class="muted hint">{{ tt('accmulti.subtitle') }}</div>
      <div class="muted hint">{{ tt('accmulti.count', { count: accounts.length }) }}</div>

      <div v-if="!accounts.length" class="empty-state">
        <img class="empty-allay" :src="ALLAY.anim" alt="悦灵" />
        <div class="muted empty">{{ tt('accmulti.empty') }}</div>
      </div>
      <div v-else class="acc-list">
        <div
          v-for="a in accounts"
          :key="accountKey(a)"
          class="acc-item"
          :class="{ active: isCurrentAccount(a) }"
        >
          <div class="acc-row">
            <SkinViewer3D
              :skin="a.skinUrl || a.skinPath || ''"
              :model="a.model || 'classic'"
              :size="40"
            />
            <div class="acc-row-info">
              <div class="acc-row-name ellipsis">{{ a.name || 'Player' }}</div>
              <div class="muted meta">{{ accountSourceLabel(a.source) }}</div>
            </div>
            <span v-if="isCurrentAccount(a)" class="acc-badge">{{ tt('accmulti.current') }}</span>
            <div class="acc-row-actions">
              <Button
                Padding="10,4"
                FontSize="12"
                :IsEnabled="!accBusy && !isCurrentAccount(a)"
                :Content="tt('accmulti.switch')"
                @Click="switchAccount(a)"
              />
              <Button
                Padding="10,4"
                FontSize="12"
                :IsEnabled="!accBusy"
                :Content="tt('accmulti.refreshAvatar')"
                @Click="refreshAccount(a)"
              />
              <Button
                Padding="10,4"
                FontSize="12"
                :IsEnabled="!accBusy"
                :Content="tt('accmulti.remove')"
                @Click="askRemove(a)"
              />
            </div>
          </div>
          <div v-if="confirmKey === accountKey(a)" class="acc-confirm">
            <span class="muted">{{ tt('accmulti.removeConfirm', { name: a.name }) }}</span>
            <Button Padding="10,4" FontSize="12" :IsEnabled="!accBusy" :Content="tt('accmulti.confirm')" @Click="doRemove(a)" />
            <Button Padding="10,4" FontSize="12" :IsEnabled="!accBusy" :Content="tt('accmulti.cancel')" @Click="confirmKey = ''" />
          </div>
        </div>
      </div>

      <div class="row" style="margin-top:12px">
        <Button :IsEnabled="!accBusy" :Content="tt('accmulti.addMicrosoft')" @Click="addMicrosoftAccount" />
        <Button :IsEnabled="!accBusy" :Content="tt('accmulti.addLittleSkin')" @Click="toggleAddForm('littleskin')" />
        <Button :IsEnabled="!accBusy" :Content="tt('accmulti.addCustom')" @Click="toggleAddForm('custom')" />
        <Button
          v-if="settings.skinlibApiUrl"
          Style="AccentButtonStyle"
          :IsEnabled="!accBusy"
          :Content="isLoggedInSkinlib ? settings.skinlibUser?.name || '已登录' : tt('skinlib.login')"
          @Click="openSkinlibAuth"
        />
      </div>

      <div v-if="addForm" class="acc-add">
        <div class="muted label">{{ tt('accmulti.username') }}</div>
        <TextBox class="full" :Text="addUser" :PlaceholderText="tt('accmulti.username')" @update:Text="addUser = $event" />
        <div class="muted label">{{ tt('accmulti.password') }}</div>
        <PasswordBox class="full" :Password="addPass" :PlaceholderText="tt('accmulti.password')" @update:Password="addPass = $event" />
        <template v-if="addForm === 'custom'">
          <div class="muted label">{{ tt('accmulti.customServer') }}</div>
          <TextBox
            class="full"
            :Text="addServer"
            :PlaceholderText="tt('accmulti.customServerPlaceholder')"
            @update:Text="addServer = $event"
          />
        </template>
        <div class="row" style="margin-top:12px">
          <Button
            Style="AccentButtonStyle"
            :IsEnabled="!accBusy"
            :Content="accBusy ? tt('accmulti.busy') : tt('accmulti.confirm')"
            @Click="submitAdd"
          />
          <Button :IsEnabled="!accBusy" :Content="tt('accmulti.cancel')" @Click="addForm = ''" />
        </div>
      </div>
      <div v-if="accStatus" class="muted status">{{ accStatus }}</div>

      <!-- 离线账户 -->
      <div class="title-md section">{{ t('account.offline') }}</div>
      <div class="muted label">{{ t('account.nickname') }}</div>
      <TextBox class="full" :Text="offlineName" :PlaceholderText="t('account.nicknamePlaceholder')" @update:Text="offlineName = $event" />

      <div class="muted label">{{ t('account.skinModel') }}</div>
      <RadioButtons
        :ItemsSource="[t('account.classic'), t('account.slim')]"
        :SelectedIndex="skinModel === 'slim' ? 1 : 0"
        MaxColumns="2"
        @update:SelectedIndex="(i) => setModel(Number(i) === 1 ? 'slim' : 'classic')"
      />

      <div class="row" style="margin-top:12px">
        <Button :IsEnabled="!skinBusy" :Content="t('account.importSkin')" @Click="importSkinFile" />
        <Button :IsEnabled="!skinBusy" :Content="t('account.randomSteve')" @Click="randomSkin('classic')" />
        <Button :IsEnabled="!skinBusy" :Content="t('account.randomAlex')" @Click="randomSkin('slim')" />
      </div>
      <div class="muted hint">{{ t('account.hint') }}</div>
      <div v-if="skinStatus" class="muted status">{{ skinStatus }}</div>

      <Button style="margin-top:12px" HorizontalAlignment="Left" Style="AccentButtonStyle" :Content="t('account.applyOffline')" @Click="applyOffline" />
      <div v-if="authStatus" class="muted status">{{ authStatus }}</div>

      <!-- 我的皮肤 -->
      <div class="sec-head">
        <div class="title-md">{{ t('account.localSkins') }}</div>
        <RadioButtons
          :ItemsSource="[tt('acc3d.gridView'), tt('acc3d.listView')]"
          :SelectedIndex="viewMode === 'list' ? 1 : 0"
          MaxColumns="2"
          @update:SelectedIndex="(i) => setView(Number(i) === 1 ? 'list' : 'grid')"
        />
      </div>
      <div class="muted hint">{{ t('account.localHint') }}</div>

      <div v-if="!localSkins.length" class="muted empty">{{ t('account.noLocalSkins') }}</div>
      <div v-else-if="viewMode === 'list'" class="skin-list">
        <div
          v-for="s in localSkins"
          :key="s.path"
          class="skin-row"
          :class="{ active: s.cape ? s.path === settings.capePath : s.path === settings.offlineSkinPath }"
          @click="s.cape ? openCapeDetail(s) : applyLocalSkin(s)"
          style="cursor:pointer"
        >
          <div class="skin-row-view">
            <SkinViewer3D
              :skin="s.path"
              :model="s.model || 'classic'"
              :size="96"
              auto-rotate
            />
          </div>
          <div class="skin-row-info">
            <div class="name ellipsis">{{ s.name }}</div>
            <div class="muted meta">
              <template v-if="s.cape">{{ tt('acc3d.cape') }}</template>
              <template v-else>{{ s.model === 'slim' ? tt('acc3d.modelSlim') : tt('acc3d.modelClassic') }}</template>
            </div>
            <div class="skin-row-actions" @click.stop>
              <Button
                v-if="s.cape"
                Padding="10,4"
                FontSize="12"
                :IsEnabled="settings.capePath !== s.path"
                :Content="settings.capePath === s.path ? tt('acc3d.equipped') : tt('acc3d.equip')"
                @Click="equipCape(s)"
              />
              <Button v-else Padding="10,4" FontSize="12" :Content="tt('acc3d.apply')" @Click="applyLocalSkin(s)" />
              <Button Padding="10,4" FontSize="12" :Content="tt('acc3d.delete')" @Click="removeLocal(s)" />
            </div>
          </div>
        </div>
      </div>
      <div v-else class="skin-grid">
        <div
          v-for="s in localSkins"
          :key="s.path"
          class="skin-card"
          :class="{ active: s.cape ? s.path === settings.capePath : s.path === settings.offlineSkinPath }"
          :title="s.name"
          @click="s.cape ? openCapeDetail(s) : applyLocalSkin(s)"
          @contextmenu.prevent="removeLocal(s)"
        >
          <SkinViewer3D
            :skin="s.path"
            :model="s.model || 'classic'"
            :size="44"
          />
          <div class="name ellipsis">{{ s.name }}</div>
          <div v-if="s.cape" class="cape-badge">{{ tt('acc3d.cape') }}</div>
        </div>
      </div>

      <!-- 皮肤库 -->
      <div class="sec-head">
        <div class="title-md">{{ t('skinlib.title') }}</div>
        <RadioButtons
          :ItemsSource="[tt('acc3d.gridView'), tt('acc3d.listView')]"
          :SelectedIndex="viewMode === 'list' ? 1 : 0"
          MaxColumns="2"
          @update:SelectedIndex="(i) => setView(Number(i) === 1 ? 'list' : 'grid')"
        />
      </div>
      <div class="muted hint">{{ skinlibSubtitle }}</div>
      <template v-if="settings.skinlibApiUrl">
        <div class="muted label" style="margin-top:8px">自建皮肤库 API 地址</div>
        <TextBox
          class="full"
          :Text="settings.skinlibApiUrl"
          PlaceholderText="https://your-site.com/skinlib-api"
          @update:Text="settings.skinlibApiUrl = $event"
          @LostFocus="saveSkinlibUrl"
        />
      </template>

      <div class="lib-bar">
        <TextBox
          class="grow"
          :Text="keyword"
          :PlaceholderText="t('skinlib.searchPlaceholder')"
          @update:Text="keyword = $event"
        />
        <Button :Content="t('skinlib.search')" @Click="reloadLibrary" />
      </div>

      <div class="lib-bar">
        <RadioButtons
          :ItemsSource="[t('skinlib.filterSkin'), t('skinlib.filterCape')]"
          :SelectedIndex="filter === 'cape' ? 1 : 0"
          MaxColumns="2"
          @update:SelectedIndex="(i) => setFilter(Number(i) === 1 ? 'cape' : 'skin')"
        />
        <RadioButtons
          :ItemsSource="[t('skinlib.sortTime'), t('skinlib.sortLikes')]"
          :SelectedIndex="sort === 'likes' ? 1 : 0"
          MaxColumns="2"
          @update:SelectedIndex="(i) => setSort(Number(i) === 1 ? 'likes' : 'time')"
        />
      </div>

      <div v-if="libLoading" class="muted empty">{{ t('skinlib.loading') }}</div>
      <div v-else-if="libError" class="muted empty">{{ t('skinlib.failed', { msg: libError }) }}</div>
      <div v-else-if="!libItems.length" class="muted empty">{{ t('skinlib.empty') }}</div>
      <div v-else-if="viewMode === 'list'" class="skin-list">
        <div v-for="it in libItems" :key="it.tid" class="skin-row">
          <div class="skin-row-view">
            <SkinViewer3D :skin="it.preview" :model="it.model || 'classic'" :size="96" auto-rotate />
          </div>
          <div class="skin-row-info">
            <div class="name ellipsis">{{ it.name }}</div>
            <div class="muted meta">♥ {{ it.likes }}</div>
            <div class="skin-row-actions">
              <Button Padding="10,4" FontSize="12" :Content="tt('acc3d.apply')" @Click="openDetail(it)" />
            </div>
          </div>
        </div>
      </div>
      <div v-else class="skin-grid">
        <div
          v-for="it in libItems"
          :key="it.tid"
          class="skin-card"
          :title="it.name"
          @click="openDetail(it)"
        >
          <SkinViewer3D :skin="it.preview" :model="it.model || 'classic'" :size="44" />
          <div class="name ellipsis">{{ it.name }}</div>
          <div class="likes">♥ {{ it.likes }}</div>
        </div>
      </div>

      <div class="lib-foot">
        <Button Padding="8,4" Content="‹" :IsEnabled="libHasPrev && !libLoading" @Click="gotoPage(libPage - 1)" />
        <span class="muted">
          {{ t('skinlib.page', { n: libPage }) }} · {{ t('skinlib.total', { n: libTotal }) }}
        </span>
        <Button Padding="8,4" Content="›" :IsEnabled="libHasNext && !libLoading" @Click="gotoPage(libPage + 1)" />
      </div>
      <div v-if="libStatus" class="muted status">{{ libStatus }}</div>

      <SkinDetailModal ref="detailModalRef" @downloaded="onDetailDownloaded" />
    </div>
  </div>
</template>

<script setup>
import { ref, computed, onMounted, onBeforeUnmount } from 'vue'
import { store, accountLabel, persistSettings } from '../store/index.js'
import { t, locale } from '../i18n.js'
import { zh as accZh, en as accEn } from '../locales/account-ext.js'
import SkinHead from './SkinHead.vue'
import SkinViewer3D from '../components/SkinViewer3D.vue'
import SkinDetailModal from '../components/SkinDetailModal.vue'
import { ALLAY } from '../assets.js'

const settings = store.settings

/* 扩展文案：acc3d.* / accmulti.* 优先，找不到回退 i18n.js 的 t() */
function tt(key, params) {
  const dict = locale.value === 'en-US' ? accEn : accZh
  let text = dict[key]
  if (text == null) text = accZh[key]
  if (text == null) return t(key, params)
  if (params) {
    for (const k of Object.keys(params)) text = text.split(`{${k}}`).join(String(params[k]))
  }
  return text
}

const offlineName = ref(store.settings.offlineName || 'Player')
const authStatus = ref('')

/* ---------------- 皮肤 ---------------- */
const skinBusy = ref(false)
const skinStatus = ref('')
const localSkins = ref([])

const currentSkin = computed(() => {
  const s = store.settings
  if (s.accountSource && s.accountSource !== 'offline') {
    return s.accountSkinUrl || s.offlineSkinPath || ''
  }
  return s.offlineSkinPath || ''
})
const skinModel = computed(() => store.settings.offlineSkinModel || 'classic')
const skinLabel = computed(() => {
  const p = currentSkin.value
  if (!p) return t('account.noSkin')
  return String(p).split(/[\\/]/).pop()
})

/* ---------------- 头像（自动更新 + 右键菜单） ---------------- */
const skinHeadRef = ref(null)
const menuOpen = ref(false)
const avatarBusy = ref(false)
const avatarStatus = ref('')

function openAvatarMenu() {
  menuOpen.value = true
}
function closeMenu() {
  menuOpen.value = false
}
function onMenuRefresh() {
  closeMenu()
  refreshAvatar(false)
}

/** 拉取账户真实头像 / 皮肤（在线账户走远端，离线账户用本地皮肤） */
async function refreshAvatar(silent = false) {
  const s = store.settings
  const source = s.accountSource || 'offline'
  if (source === 'offline') {
    if (!silent) avatarStatus.value = t('account.avatarOffline')
    return
  }
  if (avatarBusy.value) return
  avatarBusy.value = true
  if (!silent) avatarStatus.value = t('account.avatarRefreshing')
  try {
    const info = await window.electronAPI?.refreshAvatar?.({
      source,
      uuid: s.accountUuid || '',
      name: s.accountName || s.playerName || '',
      accessToken: s.accountToken || '',
      apiRoot: s.accountApiRoot || s.yggdrasilApiRoot || ''
    })
    const patch = {}
    if (info?.skinPath) {
      patch.accountSkinUrl = info.skinPath
      patch.accountAvatarLocal = info.skinPath
    } else if (info?.skinUrl) {
      patch.accountSkinUrl = info.skinUrl
    }
    if (info?.uuid) patch.accountUuid = info.uuid
    if (info?.name) {
      patch.accountName = info.name
      patch.playerName = info.name
    }
    if (Object.keys(patch).length) await persistSettings(patch)
    avatarStatus.value = info?.error
      ? t('account.avatarRefreshFailed', { msg: info.error })
      : t('account.avatarRefreshed')
  } catch (e) {
    if (!silent) avatarStatus.value = t('account.avatarRefreshFailed', { msg: e?.message || e })
  } finally {
    avatarBusy.value = false
  }
}

/** 保存当前头像为 PNG 文件 */
async function saveAvatarFile() {
  closeMenu()
  const dataUrl = skinHeadRef.value?.toDataURL?.()
  if (!dataUrl) {
    avatarStatus.value = t('account.avatarSaveFailed', { msg: t('account.avatarNoImage') })
    return
  }
  try {
    const name = store.account.playerName || 'player'
    const res = await window.electronAPI?.saveAvatar?.(dataUrl, name)
    if (res?.saved) avatarStatus.value = t('account.avatarSaved', { path: res.path })
  } catch (e) {
    avatarStatus.value = t('account.avatarSaveFailed', { msg: e?.message || e })
  }
}

async function setModel(m) {
  await persistSettings({ offlineSkinModel: m === 'slim' ? 'slim' : 'classic' })
}

async function refreshLocal() {
  try {
    localSkins.value = (await window.electronAPI?.listLocalSkins?.()) || []
  } catch {
    localSkins.value = []
  }
}

async function importSkinFile() {
  const files = await window.electronAPI?.openFilePicker?.([
    { name: 'Skin', extensions: ['png', 'jpg', 'jpeg'] }
  ])
  if (!files || !files.length) return
  skinBusy.value = true
  skinStatus.value = ''
  try {
    const res = await window.electronAPI.importSkin(files[0], store.settings.offlineSkinModel || 'classic')
    if (res?.path) {
      await persistSettings({ offlineSkinPath: res.path, offlineSkinModel: res.model || 'classic' })
      skinStatus.value = t('account.skinImported', { name: res.name || '' })
      await refreshLocal()
    }
  } catch (e) {
    skinStatus.value = t('account.skinFailed', { msg: e?.message || String(e) })
  } finally {
    skinBusy.value = false
  }
}

async function randomSkin(model) {
  skinBusy.value = true
  skinStatus.value = ''
  try {
    const res = await window.electronAPI.randomSkin(model)
    if (res?.path) {
      await persistSettings({ offlineSkinPath: res.path, offlineSkinModel: res.model || model })
      skinStatus.value = t('account.skinRandom', { name: res.name || model })
      await refreshLocal()
    }
  } catch (e) {
    skinStatus.value = t('account.skinFailed', { msg: e?.message || String(e) })
  } finally {
    skinBusy.value = false
  }
}

async function applyLocalSkin(s) {
  await persistSettings({ offlineSkinPath: s.path, offlineSkinModel: s.model || 'classic' })
  skinStatus.value = t('account.skinApplied')
}

async function equipCape(s) {
  await persistSettings({ capePath: s.path })
  skinStatus.value = tt('acc3d.capeEquipped')
  await refreshLocal()
}

async function removeLocal(s) {
  try {
    await window.electronAPI.removeLocalSkin(s.path)
  } catch {
    /* 忽略 */
  }
  if (store.settings.offlineSkinPath === s.path) {
    await persistSettings({ offlineSkinPath: '' })
  }
  if (s.cape && store.settings.capePath === s.path) {
    await persistSettings({ capePath: '' })
  }
  await refreshLocal()
}

/* ---------------- 皮肤库 ---------------- */
const libItems = ref([])
const libLoading = ref(false)
const libError = ref('')
const libPage = ref(1)
const libHasPrev = ref(false)
const libHasNext = ref(false)
const libTotal = ref(0)
const libStatus = ref('')
const filter = ref('skin')
const sort = ref('time')
const keyword = ref('')

let libToken = 0

async function loadLibrary() {
  const my = ++libToken
  libLoading.value = true
  libError.value = ''
  try {
    const customUrl = settings.skinlibApiUrl || ''
    const customType = filter.value // 'skin' or 'cape'

    // 并发加载 LittleSkin + 自定义皮肤库
    const promises = [
      window.electronAPI.listSkins({
        filter: filter.value,
        sort: sort.value,
        page: libPage.value,
        perPage: 12,
        keyword: keyword.value
      }).catch((e) => ({ error: e })),
      customUrl
        ? window.electronAPI.skinlibList({
            type: customType,
            page: libPage.value,
            limit: 12,
            sort: sort.value,
            search: keyword.value
          }).catch((e) => ({ error: e }))
        : Promise.resolve(null)
    ]

    const [lsRes, customRes] = await Promise.allSettled(promises)
    if (my !== libToken) return

    let lsData = null
    if (lsRes.status === 'fulfilled' && !lsRes.value?.error) lsData = lsRes.value
    let customItems = []
    if (customRes?.status === 'fulfilled' && customRes.value) customItems = customRes.value.items || []

    // 以 LittleSkin 结果为主；若 LS 失败则用自定义源结果
    if (!lsData) {
      if (customItems.length) {
        // 自定义源成功但 LittleSkin 失败，仍标记错误（仅显示自定义结果）
        libError.value = t('skinlib.failed', { msg: 'LittleSkin 不可用' })
        libItems.value = customItems
        libPage.value = customRes.value.page || libPage.value
        libHasPrev.value = false
        libHasNext.value = false
        libTotal.value = customRes.value.total || customItems.length
        return
      }
      throw new Error(libError.value || '皮肤库加载失败')
    }

    // 合并：LittleSkin 为主，追加自定义项（去重）
    const seenTids = new Set(lsData.items.map((it) => it.tid))
    for (const it of customItems) {
      if (!seenTids.has(it.tid)) {
        it.source = 'custom'
        lsData.items.push(it)
      }
    }

    const items = lsData.items.map((it) => ({ ...it, preview: it.preview || '' }))
    libItems.value = items
    libPage.value = lsData.page || libPage.value
    libHasPrev.value = !!lsData.hasPrev
    libHasNext.value = !!lsData.hasNext
    libTotal.value = lsData.total || items.length
    fillPreviews(items, my)
  } catch (e) {
    if (my !== libToken) return
    libError.value = e?.message || String(e)
  } finally {
    if (my === libToken) libLoading.value = false
  }
}

/** 并发补全每个条目的预览图（纹理直链需要单独查询） */
async function fillPreviews(items, my) {
  const queue = [...items]
  const TIMEOUT = 8000
  const worker = async () => {
    while (queue.length) {
      const it = queue.shift()
      if (!it || my !== libToken) return
      try {
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), TIMEOUT)
        const meta = await window.electronAPI.getSkinTexture(it.tid, { signal: controller.signal }).catch(() => null)
        clearTimeout(timer)
        if (my !== libToken) return
        if (meta?.url) {
          const idx = libItems.value.findIndex((x) => x.tid === it.tid)
          if (idx >= 0) {
            libItems.value[idx] = {
              ...libItems.value[idx],
              preview: meta.url,
              model: meta.model || libItems.value[idx].model
            }
          }
        }
      } catch {
        /* 单个条目失败不影响其它 */
      }
    }
  }
  await Promise.all([worker(), worker(), worker()])
}

function reloadLibrary() {
  libPage.value = 1
  loadLibrary()
}
function gotoPage(p) {
  if (p < 1) return
  libPage.value = p
  loadLibrary()
}
function setFilter(f) {
  if (filter.value === f) return
  filter.value = f
  reloadLibrary()
}
function setSort(s) {
  if (sort.value === s) return
  sort.value = s
  reloadLibrary()
}


/* ---------------- 皮肤库拟态框 ---------------- */
const detailModalRef = ref(null)

function openDetail(it) {
  detailModalRef.value?.open(it)
}

function openCapeDetail(s) {
  const rawTid = (s.path.split('/').pop() || s.name).replace(/\.[^.]+$/, '')
  detailModalRef.value?.open({
    tid: rawTid,
    name: s.name,
    preview: s.path,
    model: 'classic',
    type: 'cape',
    source: 'custom',
    likes: 0,
    price: 0,
    description: ''
  })
}

async function onDetailDownloaded({ type, path }) {
  await refreshLocal()
}

/* ---------- 自建库登录入口 ---------- */
const isLoggedInSkinlib = computed(() => !!(store.settings.skinlibToken && store.settings.skinlibUser?.id))

function openSkinlibAuth() {
  detailModalRef.value?.openAuth()
}

function saveSkinlibUrl() {
  persistSettings({ skinlibApiUrl: settings.skinlibApiUrl }).catch(() => {})
}

/* 皮肤库副标题：根据是否配置自定义 API 动态显示 */
const skinlibSubtitle = computed(() => {
  if (settings.skinlibApiUrl) {
    return t('skinlib.subtitle') + ' · ' + t('skinlib.apiHint')
  }
  return t('skinlib.subtitle')
})

/* ---------------- 离线账户 / 登录 ---------------- */
async function applyOffline() {
  await persistSettings({
    offlineName: offlineName.value,
    playerName: offlineName.value,
    accountSource: 'offline',
    accountName: '',
    accountToken: ''
  })
  authStatus.value = t('account.appliedOffline')
}

/* ---------------- 3D 皮肤库视图切换 ---------------- */
const viewMode = ref(settings.skinLibView === 'list' ? 'list' : 'grid')
async function setView(mode) {
  viewMode.value = mode === 'list' ? 'list' : 'grid'
  try {
    await persistSettings({ skinLibView: viewMode.value })
  } catch {
    /* 忽略 */
  }
}

/* ---------------- 多账户认证体系 ---------------- */
const accounts = computed(() => (Array.isArray(settings.accounts) ? settings.accounts : []))
const accBusy = ref(false)
const accStatus = ref('')
const isAndroid = typeof window !== 'undefined' && window.__PLATFORM === 'android'
let offLoginProgress = null
const confirmKey = ref('')
const addForm = ref('') // '' | 'littleskin' | 'custom'
const addUser = ref('')
const addPass = ref('')
const addServer = ref('https://littleskin.cn/api/yggdrasil')

function uid() {
  return 'acc_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7)
}
function accountKey(a) {
  return `${a?.source || 'unknown'}:${a?.uuid || a?.name || ''}`
}
function accountSourceLabel(source) {
  const map = {
    microsoft: tt('accmulti.source.microsoft'),
    littleskin: tt('accmulti.source.littleskin'),
    custom: tt('accmulti.source.custom'),
    offline: tt('accmulti.source.offline')
  }
  return map[source] || accountLabel(source)
}
function isCurrentAccount(a) {
  const s = settings
  if (!s.accountSource) return false
  if (a.source !== s.accountSource) return false
  const aId = a.uuid || a.name || ''
  const sId = s.accountUuid || s.accountName || ''
  return !!aId && aId === sId
}
async function addAccountRecord(rec) {
  const list = accounts.value.slice()
  if (list.some((a) => accountKey(a) === accountKey(rec))) {
    accStatus.value = tt('accmulti.duplicate')
    return false
  }
  list.push(rec)
  await persistSettings({ accounts: list })
  accStatus.value = tt('accmulti.added', { name: rec.name })
  return true
}
async function switchAccount(a) {
  accBusy.value = true
  try {
    await persistSettings({
      accountSource: a.source,
      accountName: a.name || '',
      accountUuid: a.uuid || '',
      accountToken: a.token || '',
      accountClientToken: a.clientToken || '',
      accountUserType: a.userType || 'mojang',
      accountApiRoot: a.apiRoot || '',
      accountSkinUrl: a.skinUrl || '',
      playerName: a.name || store.settings.playerName
    })
    accStatus.value = tt('accmulti.switched', { name: a.name })
    await refreshAvatar(true)
  } catch (e) {
    accStatus.value = tt('accmulti.loginFailed') + '：' + (e?.message || e)
  } finally {
    accBusy.value = false
  }
}
function askRemove(a) {
  confirmKey.value = accountKey(a)
  accStatus.value = ''
}
async function doRemove(a) {
  accBusy.value = true
  try {
    const list = accounts.value.filter((x) => accountKey(x) !== accountKey(a))
    await persistSettings({ accounts: list })
    accStatus.value = tt('accmulti.removed', { name: a.name })
    confirmKey.value = ''
  } finally {
    accBusy.value = false
  }
}
async function refreshAccount() {
  await refreshAvatar(false)
}
function toggleAddForm(kind) {
  addForm.value = addForm.value === kind ? '' : kind
  accStatus.value = ''
  if (kind === 'custom') {
    addServer.value = settings.yggdrasilApiRoot || 'https://littleskin.cn/api/yggdrasil'
  }
}
// Android 设备码登录由原生后台完成，成功/失败通过 launch:progress 事件回传
let msLoginPending = false
async function addMicrosoftAccount() {
  accBusy.value = true
  accStatus.value = tt('accmulti.busy')
  try {
    const res = await window.electronAPI.microsoftLogin(settings.microsoftClientId || '')
    const acc = res?.account
    if (!acc && isAndroid) {
      // 原生已开始设备码流程，立即恢复按钮，用户可随时重试（重试会取消上一次）
      msLoginPending = true
      accStatus.value = '正在等待浏览器授权…'
      return
    }
    if (!acc) {
      accStatus.value = tt('accmulti.loginFailed')
      return
    }
    await saveMicrosoftAccount(acc)
  } catch (e) {
    accStatus.value = tt('accmulti.loginFailed') + '：' + (e?.message || e)
  } finally {
    accBusy.value = false
  }
}
async function saveMicrosoftAccount(acc) {
  await addAccountRecord({
    id: uid(),
    source: 'microsoft',
    name: acc.name,
    uuid: acc.uuid,
    token: acc.accessToken,
    skinUrl: acc.avatarUrl || '',
    model: 'classic'
  })
}
async function onNativeLoginSuccess() {
  if (!isAndroid) return
  msLoginPending = false
  const current = await window.electronAPI.getAccounts?.()
  if (current && current.name) await saveMicrosoftAccount(current)
}
async function submitAdd() {
  if (addForm.value !== 'littleskin' && addForm.value !== 'custom') return
  if (!addUser.value || !addPass.value) {
    accStatus.value = tt('accmulti.loginFailed')
    return
  }
  accBusy.value = true
  accStatus.value = tt('accmulti.busy')
  try {
    const serverUrl =
      addForm.value === 'custom' ? addServer.value : 'https://littleskin.cn/api/yggdrasil'
    const res = await window.electronAPI.littleSkinLogin({
      username: addUser.value,
      password: addPass.value,
      serverUrl
    })
    const acc = res?.account
    if (!acc) {
      accStatus.value = tt('accmulti.loginFailed')
      return
    }
    const ok = await addAccountRecord({
      id: uid(),
      source: addForm.value === 'custom' ? 'custom' : 'littleskin',
      name: acc.name,
      uuid: acc.id || '',
      token: acc.accessToken || '',
      clientToken: acc.clientToken || '',
      apiRoot: serverUrl,
      model: 'classic'
    })
    if (ok) {
      addForm.value = ''
      addUser.value = ''
      addPass.value = ''
    }
  } catch (e) {
    accStatus.value = tt('accmulti.loginFailed') + '：' + (e?.message || e)
  } finally {
    accBusy.value = false
  }
}

onMounted(() => {
  refreshLocal()
  loadLibrary()
  window.addEventListener('click', closeMenu)
  // 在线账户进入页面时自动刷新头像
  refreshAvatar(true)
  // 微软设备码登录的进度（含用户代码）实时显示在账户状态里
  try {
    offLoginProgress = window.electronAPI?.onLaunchProgress?.((p) => {
      if (!p || p.stage !== 'login' || !p.message) return
      accStatus.value = p.message
      if (/^登录成功/.test(p.message)) onNativeLoginSuccess()
      else if (/^登录失败/.test(p.message)) msLoginPending = false
    })
  } catch {
    /* 忽略 */
  }
})

onBeforeUnmount(() => {
  window.removeEventListener('click', closeMenu)
  if (typeof offLoginProgress === 'function') offLoginProgress()
})
</script>

<style scoped>
.panel-account { height: 100%; overflow-y: auto; }
.account-card {
  max-width: 720px;
  display: flex;
  flex-direction: column;
}
.full { width: 100%; }
.grow { flex: 1; min-width: 160px; }
.current-account {
  display: flex;
  align-items: center;
  gap: 14px;
  background: var(--surface-alt);
  border-radius: 12px;
  padding: 16px;
  margin: 16px 0 4px;
}
.acc-info { min-width: 0; flex: 1; }
.acc-name { font-size: 16px; font-weight: 600; }
.acc-label { font-size: 12px; margin-top: 4px; }
.acc-skin { font-size: 12px; margin-top: 2px; }
.acc-status { font-size: 12px; margin-top: 2px; }

/* 头像 + 右键菜单 */
.avatar-wrap { position: relative; flex: 0 0 auto; cursor: context-menu; }
.avatar-menu {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  min-width: 168px;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 4px;
  z-index: 60;
  box-shadow: 0 10px 26px rgba(0, 0, 0, .38);
}
.menu-btn { display: block; width: 100%; }

.section { margin: 24px 0 8px; }
.section:first-of-type { margin-top: 20px; }
.label { margin: 12px 0 6px; }
.row { display: flex; gap: 8px; margin-top: 2px; flex-wrap: wrap; align-items: center; }
.hint { font-size: 12px; margin: 8px 0 10px; line-height: 1.5; }
.status { font-size: 12px; margin-top: 10px; word-break: break-all; }
.empty { font-size: 12px; padding: 10px 0; }
.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 24px 0;
}
.empty-allay {
  width: 84px;
  height: 84px;
  object-fit: contain;
  image-rendering: pixelated;
  opacity: .9;
  animation: acc-allay-bob 3.2s ease-in-out infinite;
}
@keyframes acc-allay-bob {
  0%, 100% { transform: translateY(0); }
  50% { transform: translateY(-7px); }
}

/* 皮肤库工具条 */
.lib-bar { display: flex; gap: 8px; align-items: center; margin: 10px 0; flex-wrap: wrap; }
.lib-foot {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 14px;
  justify-content: center;
}

.skin-card .name { max-width: 100%; }
.skin-card .likes { font-size: 11px; color: var(--text-muted); }
.cape-badge { font-size: 10px; color: var(--text-muted); margin-top: 2px; }

/* 小节标题 + 视图切换 */
.sec-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin: 24px 0 8px;
  flex-wrap: wrap;
}
.sec-head .title-md { margin: 0; }

/* 3D 列表视图（皮肤库 / 我的皮肤） */
.skin-list { display: flex; flex-direction: column; gap: 10px; }
.skin-row {
  display: flex;
  align-items: center;
  gap: 14px;
  background: var(--surface-alt);
  border: 2px solid transparent;
  border-radius: 12px;
  padding: 10px 12px;
  transition: border-color .12s ease, background .12s ease;
}
.skin-row:hover { background: var(--accent-soft); }
.skin-row.active { border-color: var(--accent); background: var(--accent-soft); }
.skin-row-view {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: center;
}
.skin-row-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.skin-row-info .name { font-size: 13px; font-weight: 500; color: var(--text); }
.skin-row-info .meta { font-size: 12px; }
.skin-row-actions { display: flex; gap: 8px; margin-top: 4px; flex-wrap: wrap; }

/* 多账户列表 */
.acc-list { display: flex; flex-direction: column; gap: 10px; margin-top: 4px; }
.acc-item {
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--surface-alt);
  padding: 10px 12px;
  transition: border-color .12s ease, background .12s ease;
}
.acc-item.active { border-color: var(--accent); background: var(--accent-soft); }
.acc-row { display: flex; align-items: center; gap: 12px; }
.acc-row-info { flex: 1; min-width: 0; }
.acc-row-name { font-size: 14px; font-weight: 600; }
.acc-row-info .meta { font-size: 12px; margin-top: 2px; }
.acc-row-actions { display: flex; gap: 8px; flex: 0 0 auto; flex-wrap: wrap; }
.acc-badge {
  flex: 0 0 auto;
  font-size: 11px;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--accent-fill);
  color: #fff;
  white-space: nowrap;
}
.acc-confirm {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px solid var(--border);
  flex-wrap: wrap;
}
.acc-add {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin-top: 12px;
  padding: 12px;
  border-radius: 12px;
  background: var(--surface-alt);
  border: 1px solid var(--border);
}

@media (max-width: 720px) {
  .acc-row { flex-wrap: wrap; }
  .acc-row-actions { width: 100%; }
  .skin-row { flex-direction: column; align-items: flex-start; }
  .skin-row-view { align-self: center; }
}
</style>
