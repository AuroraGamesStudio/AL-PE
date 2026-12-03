<template>
  <!-- ==================== 登录/注册模态框 ==================== -->
  <div v-if="showAuth" class="skinlib-auth-overlay" @click.self="closeAuth">
    <div class="skinlib-modal">
      <Button class="skinlib-close" Style="SubtleButtonStyle" Padding="4,2" Content="✕" @Click="closeAuth" />
      <div class="skinlib-modal-title">{{ isLogin ? '登录' : '注册账户' }}</div>

      <div v-if="authStatus" :class="['skinlib-toast', authStatusType]">{{ authStatus }}</div>

      <div class="skinlib-field">
        <label>用户名 / 邮箱</label>
        <TextBox
          :Text="authUsername"
          PlaceholderText="输入用户名或邮箱"
          @update:Text="authUsername = $event"
          @keyup.enter="isLogin ? doLogin() : doRegister()"
        />
      </div>
      <div class="skinlib-field">
        <label>密码</label>
        <PasswordBox
          :Password="authPassword"
          PlaceholderText="至少 6 位"
          @update:Password="authPassword = $event"
          @keyup.enter="isLogin ? doLogin() : doRegister()"
        />
      </div>

      <Button
        class="skinlib-btn-primary"
        Style="AccentButtonStyle"
        Padding="10,8"
        :IsEnabled="!authBusy"
        :Content="authBusy ? '处理中…' : (isLogin ? '登录' : '注册')"
        @Click="isLogin ? doLogin() : doRegister()"
      />

      <div class="skinlib-switch">
        {{ isLogin ? '还没有账户？' : '已有账户？' }}
        <a @click="isLogin ? (isLogin=false, authStatus=''): (isLogin=true, authStatus='')">
          {{ isLogin ? '去注册' : '去登录' }}
        </a>
      </div>
    </div>
  </div>

  <!-- ==================== 详情拟态框 ==================== -->
  <div v-if="showModal && item" class="skinlib-modal-overlay" @click.self="close">
    <div class="skinlib-modal">
      <Button class="skinlib-close" Style="SubtleButtonStyle" Padding="4,2" Content="✕" @Click="close" />

      <!-- 详情操作提示 -->
      <div v-if="detailStatus" :class="['skinlib-toast', detailStatusType]">{{ detailStatus }}</div>

      <!-- 3D 预览 -->
      <div class="skinlib-preview">
        <SkinViewer3D
          v-if="item.preview"
          :skin="capeItem ? activeSkin : item.preview"
          :cape="capeItem ? item.preview : ''"
          :model="capeItem ? activeModel : (item.model || 'classic')"
          :size="160"
          :action="currentAction"
          interactive
          auto-rotate
        />
        <div v-else class="skinlib-placeholder">🧣</div>
      </div>

      <!-- 动作切换 -->
      <div class="skinlib-actions-row">
        <Button
          v-for="a in ['idle','walk','hit']"
          :key="a"
          class="action-btn"
          :Style="currentAction === a ? 'AccentButtonStyle' : 'SubtleButtonStyle'"
          Padding="0,6"
          :Content="actionLabel(a)"
          @Click="currentAction = a"
        />
      </div>

      <!-- 信息区 -->
      <div class="skinlib-info">
        <div class="skinlib-name">{{ item.name }}</div>
        <div class="skinlib-meta">
          <span v-if="item.source === 'littleskin'" class="source-badge source-ls">LittleSkin</span>
          <span v-else class="source-badge source-custom">自定义库</span>
          <span v-if="item.model" class="muted meta-item">{{ item.model === 'slim' ? '纤细' : '经典' }}模型</span>
          <span class="meta-item">♥ {{ item.likes ?? 0 }}</span>
          <span v-if="item.price > 0" class="meta-item price-tag">{{ item.price }} 元</span>
          <span v-else class="meta-item free-tag">免费</span>
        </div>
        <div v-if="item.description" class="skinlib-desc">{{ item.description }}</div>
      </div>

      <!-- 操作区 -->
      <div class="skinlib-actions">
        <Button
          class="skinlib-btn-primary"
          Style="AccentButtonStyle"
          Padding="10,8"
          :IsEnabled="!downloading"
          :Content="downloading ? '下载中…' : (item.price > 0 ? `下载（${item.price} 元）` : '下载')"
          @Click="doDownload"
        />
        <Button
          Style="SubtleButtonStyle"
          Padding="16,8"
          :IsEnabled="!item.userLiked"
          :Content="item.userLiked ? '已点赞' : '点赞'"
          @Click="doLike"
        />
      </div>

      <!-- 上传区域（仅登录用户） -->
      <div v-if="isLoggedIn" class="skinlib-upload-section">
        <div class="skinlib-section-title">上传 {{ itemTypeLabel }}</div>
        <div class="skinlib-field">
          <label>名称</label>
          <TextBox :Text="uploadName" PlaceholderText="给这个 {{ itemTypeLabel }} 取个名字" @update:Text="uploadName = $event" />
        </div>
        <div class="skinlib-field">
          <label>描述</label>
          <TextBox :Text="uploadDesc" PlaceholderText="可选描述" @update:Text="uploadDesc = $event" />
        </div>
        <div class="skinlib-field">
          <label>价格（元，0 = 免费）</label>
          <NumberBox :Value="uploadPrice" Minimum="0" SmallChange="0.01" PlaceholderText="0" @update:Value="uploadPrice = Number($event) || 0" />
        </div>
        <div class="skinlib-field">
          <label>选择文件</label>
          <input type="file" accept="image/png,image/jpeg,image/webp" @change="onFileSelect" />
        </div>
        <Button
          class="skinlib-btn-primary"
          Style="AccentButtonStyle"
          Padding="10,8"
          :IsEnabled="!!uploadFile && !uploading"
          :Content="uploading ? '上传中…' : '上传'"
          @Click="doUpload"
        />
      </div>
      <div v-else class="skinlib-login-hint">
        <a @click="openAuth">登录后即可上传 {{ itemTypeLabel }}</a>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, computed } from 'vue'
import { store, persistSettings } from '../store/index.js'
import { t } from '../i18n.js'
import SkinViewer3D from '../components/SkinViewer3D.vue'

const emit = defineEmits(['close', 'downloaded'])

// ---------- 状态 ----------
const showModal = ref(false)
const showAuth  = ref(false)
const item      = ref(null)   // { tid, name, preview, model, likes, price, description, source, type }

const isLogin     = ref(true)
const authUsername = ref('')
const authPassword = ref('')
const authBusy     = ref(false)
const authStatus   = ref('')
const authStatusType = ref('')

const downloading = ref(false)
const uploading   = ref(false)
const uploadName  = ref('')
const uploadDesc  = ref('')
const uploadPrice = ref(0)
const uploadFile  = ref(null)
const detailStatus   = ref('')
const detailStatusType = ref('')

// ---------- 预览控制 ----------
const capeItem = computed(() => item.value?.type === 'cape' && !!item.value.preview)
const activeSkin = computed(() => store.settings.offlineSkinPath || '')
const activeModel = computed(() => store.settings.offlineSkinModel || 'classic')
const currentAction = ref('idle')
const itemTypeLabel = computed(() => {
  const t = item.value?.type
  return t === 'cape' ? '披风' : '皮肤'
})

function actionLabel(a) {
  return { idle: '站立', walk: '走路', hit: '受击' }[a] || a
}

// ---------- 计算属性 ----------
const isLoggedIn = computed(() => !!(store.settings.skinlibToken && store.settings.skinlibUser?.id))
const customApiUrl = computed(() => store.settings.skinlibApiUrl || '')

// ---------- 打开详情 ----------
function open(itemData) {
  item.value = itemData
  showModal.value = true
  uploadName.value = ''
  uploadDesc.value = ''
  uploadPrice.value = 0
  uploadFile.value = null
  currentAction.value = 'idle'
  detailStatus.value = ''
  detailStatusType.value = ''
  authUsername.value = ''
  authPassword.value = ''
  // 刷新登录态
  doMe().catch(() => {})
}
defineExpose({ open, openAuth })

function close() {
  showAuth.value = false
  showModal.value = false
  item.value = null
  currentAction.value = 'idle'
  detailStatus.value = ''
  detailStatusType.value = ''
}

function closeAuth() {
  showAuth.value = false
  authUsername.value = ''
  authPassword.value = ''
  authStatus.value = ''
}

function openAuth() {
  showAuth.value = true
  isLogin.value = true
  authUsername.value = ''
  authPassword.value = ''
  authStatus.value = ''
}

// ---------- 认证 ----------
async function doLogin() {
  authBusy.value = true
  authStatus.value = ''
  try {
    const data = await window.electronAPI.skinlibLogin({
      username: authUsername.value,
      password: authPassword.value
    })
    await persistSettings({
      skinlibToken: data.token,
      skinlibUser: data.user
    })
    authStatus.value = '登录成功！'
    authStatusType.value = 'success'
    setTimeout(() => { showAuth.value = false; authStatus.value = '' }, 1000)
  } catch (e) {
    authStatus.value = e.message || '登录失败'
    authStatusType.value = 'error'
  } finally {
    authBusy.value = false
  }
}

async function doRegister() {
  authBusy.value = true
  authStatus.value = ''
  try {
    const data = await window.electronAPI.skinlibRegister({
      username: authUsername.value,
      password: authPassword.value
    })
    await persistSettings({
      skinlibToken: data.token,
      skinlibUser: data.user
    })
    authStatus.value = '注册成功！'
    authStatusType.value = 'success'
    setTimeout(() => { showAuth.value = false; authStatus.value = '' }, 1000)
  } catch (e) {
    authStatus.value = e.message || '注册失败'
    authStatusType.value = 'error'
  } finally {
    authBusy.value = false
  }
}

async function doMe() {
  const data = await window.electronAPI.skinlibMe()
  if (data.ok && data.user) {
    await persistSettings({ skinlibUser: data.user })
  }
  return data
}

// ---------- 下载 ----------
async function doDownload() {
  if (!item.value) return
  downloading.value = true
  try {
    const isCape = item.value.type === 'cape'
    // 本地披风：preview 可能是 file:// URL 或原始 Windows 路径，直接应用，无需重新下载
    const isLocalCape = isCape && (item.value.preview.startsWith('file:///') || /^[A-Za-z]:\/[\\/]/.test(item.value.preview))
    if (isLocalCape) {
      const localPath = item.value.preview.startsWith('file:///')
        ? item.value.preview.replace(/^file:\/\//, '').replace(/\//g, '\\')
        : item.value.preview
      await persistSettings({ capePath: localPath })
      emit('downloaded', { type: 'cape', path: localPath })
      close()
      return
    }
    let result
    if (item.value.source === 'littleskin') {
      // 走原有 LittleSkin 下载路径
      result = isCape
        ? await window.electronAPI.downloadCape(item.value.tid, { name: item.value.name })
        : await window.electronAPI.downloadSkin(item.value.tid, { name: item.value.name })
    } else {
      // 自定义站：通过主进程代理下载
      result = await window.electronAPI.skinlibDownload(item.value.tid, item.value.type)
    }
    if (result?.path) {
      if (isCape) {
        await persistSettings({ capePath: result.path })
        emit('downloaded', { type: 'cape', path: result.path })
      } else {
        await persistSettings({
          offlineSkinPath: result.path,
          offlineSkinModel: result.model || item.value.model || 'classic'
        })
        emit('downloaded', { type: 'skin', path: result.path })
      }
      close()
    } else {
      detailStatus.value = '下载结果异常，未获取到本地路径'
      detailStatusType.value = 'error'
    }
  } catch (e) {
    detailStatus.value = '下载失败：' + (e?.message || String(e))
    detailStatusType.value = 'error'
  } finally {
    downloading.value = false
  }
}

// ---------- 点赞 ----------
async function doLike() {
  if (!item.value || !isLoggedIn.value) { openAuth(); return }
  try {
    await window.electronAPI.skinlibLike(item.value.type, item.value.tid)
    item.value.userLiked = true
    item.value.likes = (item.value.likes ?? 0) + 1
  } catch (e) {
    detailStatus.value = '点赞失败：' + (e?.message || String(e))
    detailStatusType.value = 'error'
    setTimeout(() => { detailStatus.value = '' }, 2000)
  }
}

// ---------- 上传 ----------
function onFileSelect(e) {
  uploadFile.value = e.target.files[0] || null
}

async function doUpload() {
  if (!uploadFile.value) return
  uploading.value = true
  try {
    const formData = new FormData()
    formData.append('file', uploadFile.value)
    formData.append('name', uploadName.value)
    formData.append('description', uploadDesc.value)
    formData.append('price', String(uploadPrice.value))
    if (item.value?.type === 'skin') formData.append('model', item.value.model || 'classic')

    const url = customApiUrl.value + '/' + item.value.type
    const token = store.settings.skinlibToken
    const res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: formData,
      signal: AbortSignal.timeout(30000)
    })
    const data = await res.json()
    if (!data.ok) throw new Error(data.error || `HTTP ${res.status}`)
    uploadName.value = ''
    uploadDesc.value = ''
    uploadPrice.value = 0
    uploadFile.value = null
    detailStatus.value = '上传成功！'
    detailStatusType.value = 'success'
    setTimeout(() => { detailStatus.value = '' }, 2000)
    emit('downloaded', { type: item.value.type, path: '' })
    close()
  } catch (e) {
    detailStatus.value = '上传失败：' + (e?.message || String(e))
    detailStatusType.value = 'error'
  } finally {
    uploading.value = false
  }
}
</script>

<style scoped>
.skinlib-auth-overlay {
  position: fixed;
  inset: 0;
  background: rgba(0,0,0,.65);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 10001;
  backdrop-filter: blur(4px);
}
.skinlib-modal-overlay {
  position: fixed;
  inset: 0;
  background: rgba(0,0,0,.65);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 9999;
  backdrop-filter: blur(4px);
}
.skinlib-modal {
  position: relative;
  width: 420px;
  max-width: 92vw;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 24px;
  color: var(--text);
  max-height: 90vh;
  overflow-y: auto;
}
.skinlib-modal > .skinlib-modal:first-child { padding-top: 36px; }
.skinlib-close {
  position: absolute;
  top: 10px; right: 12px;
  padding: 0;
  color: var(--text-muted);
  font-size: 16px; cursor: pointer;
  line-height: 1;
}
.skinlib-close:hover { color: var(--text); }
.skinlib-modal-title {
  font-size: 18px;
  font-weight: 600;
  margin-bottom: 16px;
  padding-right: 24px;
}
.skinlib-toast {
  padding: 8px 12px;
  border-radius: 6px;
  margin-bottom: 12px;
  font-size: 13px;
}
.skinlib-toast.success { background: rgba(76,175,80,.15); color: #81c784; }
.skinlib-toast.error   { background: rgba(244,67,54,.15); color: #e57373; }
.skinlib-field {
  margin-bottom: 12px;
}
.skinlib-field label {
  display: block;
  font-size: 12px;
  color: var(--text-muted);
  margin-bottom: 4px;
}
.skinlib-field .win-textbox,
.skinlib-field .win-password-box,
.skinlib-field .win-number-box {
  width: 100%;
  box-sizing: border-box;
}
.skinlib-field input[type=file] {
  font-size: 13px;
  color: var(--text-muted);
}
.skinlib-btn-primary {
  width: 100%;
  padding: 0;
  font-size: 14px; font-weight: 500;
  margin-top: 4px;
}
.skinlib-switch {
  text-align: center;
  font-size: 13px;
  color: var(--text-muted);
  margin-top: 12px;
}
.skinlib-switch a {
  color: var(--accent);
  cursor: pointer;
  text-decoration: none;
}
.skinlib-switch a:hover { text-decoration: underline; }

/* 详情拟态框 */
.skinlib-preview {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 180px;
  background: var(--surface-alt);
  border-radius: 8px;
  margin-bottom: 12px;
}
.skinlib-placeholder {
  font-size: 64px;
  line-height: 1;
}

/* 动作切换按钮 */
.skinlib-actions-row {
  display: flex;
  gap: 6px;
  margin-bottom: 12px;
}
.action-btn {
  flex: 1;
  padding: 0;
  font-size: 12px;
}

/* 信息区 */
.skinlib-name {
  font-size: 16px;
  font-weight: 600;
  margin-bottom: 6px;
}
.skinlib-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 8px;
}
.source-badge {
  font-size: 11px;
  padding: 2px 6px;
  border-radius: 4px;
  font-weight: 500;
}
.source-ls   { background: rgba(66,133,244,.15); color: #64b5f6; }
.source-custom { background: rgba(251,188,5,.12); color: #ffd54f; }
.meta-item { font-size: 12px; color: var(--text-muted); }
.price-tag { color: #ffd54f; font-weight: 500; }
.free-tag  { color: #81c784; }
.skinlib-desc {
  font-size: 13px;
  color: var(--text-muted);
  margin-bottom: 16px;
  line-height: 1.5;
}
.skinlib-actions {
  display: flex;
  gap: 8px;
  margin-bottom: 20px;
}
.skinlib-actions .skinlib-btn-primary { width: auto; flex: 1; }
.skinlib-section-title {
  font-size: 14px;
  font-weight: 600;
  margin-bottom: 12px;
  padding-top: 16px;
  border-top: 1px solid var(--border);
}
.skinlib-login-hint {
  text-align: center;
  font-size: 13px;
  color: var(--text-muted);
  padding-top: 12px;
  border-top: 1px solid var(--border);
}
.skinlib-login-hint a {
  color: var(--accent);
  cursor: pointer;
  text-decoration: none;
}
</style>
