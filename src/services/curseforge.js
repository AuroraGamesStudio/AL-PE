/**
 * 渲染层 CurseForge 数据源封装
 *
 * 说明：
 *  - 本文件只做「薄封装」，真实请求由主进程 CurseForgeService 经 preload 暴露的
 *    window.electronAPI.curseforge* 方法完成（渲染层受 CORS 限制无法直连 CF API）。
 *  - 当前构建的 preload 可能尚未暴露 curseforge* 方法，因此这里对每个桥接方法都做
 *    存在性判断：缺失时返回安全空值或抛出可读中文错误，避免出现
 *    "undefined is not a function" 之类的崩溃。
 *  - 返回结构与 src/services/modrinth.js 对齐，便于下载面板统一渲染与融合排序。
 */

/** 安全取得 electronAPI */
function bridge() {
  return typeof window !== 'undefined' && window.electronAPI ? window.electronAPI : null
}

/** 判断某个桥接方法是否可用 */
function hasBridge(name) {
  const api = bridge()
  return !!api && typeof api[name] === 'function'
}

/** CurseForge 项目类型（key 与 modrinth.js 的 PROJECT_TYPES 对齐：mod/pack/resource/shader/data） */
export const CF_PROJECT_TYPES = {
  mod: { id: 'mod', classId: 6, label: '模组', folder: 'mods' },
  pack: { id: 'modpack', classId: 4471, label: '整合包', folder: 'mods' },
  resource: { id: 'resourcepack', classId: 12, label: '材质包', folder: 'resourcepacks' },
  shader: { id: 'shader', classId: 6552, label: '光影', folder: 'shaderpacks' },
  data: { id: 'datapack', classId: 6945, label: '数据包', folder: 'datapacks' }
}

/**
 * 根据项目类型取得 CF classId。
 * 既接受 CF_PROJECT_TYPES 的 key（mod/pack/...），也接受 Modrinth 的 project_type id。
 */
export function cfClassIdFor(type) {
  if (CF_PROJECT_TYPES[type]) return CF_PROJECT_TYPES[type].classId
  const found = Object.values(CF_PROJECT_TYPES).find((item) => item.id === type)
  return found ? found.classId : CF_PROJECT_TYPES.mod.classId
}

/** 加载器 slug 集合，用于从 CF 的 gameVersions 里过滤出加载器 */
const LOADER_SLUGS = new Set(['forge', 'neoforge', 'fabric', 'quilt', 'liteloader', 'cauldron'])

/** 把 CF 文件对象映射成与 modrinth.js getModVersions 相同的结构 */
function mapFileToVersion(file) {
  if (!file || typeof file !== 'object') return null
  const gameVersions = Array.isArray(file.gameVersions) ? file.gameVersions : []
  const loaders = gameVersions
    .map((v) => String(v).toLowerCase())
    .filter((v) => LOADER_SLUGS.has(v))
  return {
    id: String(file.id),
    name: file.displayName || file.fileName || '',
    versionNumber: file.displayName || file.fileName || '',
    gameVersions,
    loaders,
    releaseType: file.releaseType || 'release',
    dependencies: (file.dependencies || []).map((dep) => ({
      projectId: dep.modId,
      versionId: '',
      type: dep.relationType || 'required'
    })),
    files: [
      {
        url: file.downloadUrl || '',
        filename: file.fileName || '',
        size: file.fileLength || 0,
        primary: true
      }
    ]
  }
}

/**
 * 搜索 CurseForge 项目。
 * 桥接缺失时返回安全空值（unavailable=true），由 UI 提示当前不可用。
 */
export async function searchCurseForge(args = {}) {
  if (!hasBridge('curseforgeSearch')) {
    return {
      hits: [],
      total: 0,
      offset: Number(args.index || 0),
      limit: Number(args.pageSize || 20),
      unavailable: true
    }
  }
  return window.electronAPI.curseforgeSearch(args)
}

/** 获取单个项目详情 */
export async function getCurseForgeProject(id) {
  if (!hasBridge('curseforgeGetProject')) return null
  return window.electronAPI.curseforgeGetProject(id)
}

/**
 * 获取项目文件列表，并映射成与 Modrinth 相同的 files 结构。
 * 桥接缺失时返回空数组。
 */
export async function getCurseForgeFiles(projectId, opts = {}) {
  if (!hasBridge('curseforgeGetFiles')) return []
  const res = await window.electronAPI.curseforgeGetFiles(projectId, opts)
  const files = (res && res.files) || []
  return files.map((file) => mapFileToVersion(file)).filter(Boolean)
}

/** 获取分类列表 */
export async function getCurseForgeCategories(classId) {
  if (!hasBridge('curseforgeGetCategories')) return []
  return window.electronAPI.curseforgeGetCategories(classId)
}

/** 获取游戏版本列表 */
export async function getCurseForgeGameVersions() {
  if (!hasBridge('curseforgeGetGameVersions')) return []
  return window.electronAPI.curseforgeGetGameVersions()
}

/**
 * 能力探测。
 * 桥接缺失时返回 missing_key + available:false，提示 UI「当前构建未启用 CurseForge 桥接」。
 */
export async function getCurseForgeCapability() {
  if (!hasBridge('curseforgeCapability')) {
    return { status: 'missing_key', configured: false, mirror: '', available: false }
  }
  const res = await window.electronAPI.curseforgeCapability()
  return { ...(res || {}), available: true }
}

/** 设置 / 保存 API Key（仅传递给主进程，渲染层不做持久化） */
export async function setCurseForgeKey(key) {
  if (!hasBridge('curseforgeSetKey')) return false
  return window.electronAPI.curseforgeSetKey(key)
}

/** 获取文件下载直链（可能为空字符串，表示作者禁止第三方分发） */
export async function getCurseForgeDownloadUrl(projectId, fileId) {
  if (!hasBridge('curseforgeGetDownloadUrl')) return ''
  const url = await window.electronAPI.curseforgeGetDownloadUrl(projectId, fileId)
  return url || ''
}

/**
 * 安装 CurseForge 文件：先取直链，再复用现有 installProjectFile 通道。
 * 直链为空（作者禁止第三方分发）时不报错，返回 { needsManual:true, websiteUrl } 交由 UI 引导。
 * @param {{projectId:number|string, fileId:number|string, filename:string, size?:number,
 *          kind?:string, versionId?:string, websiteUrl?:string}} options
 */
export async function installCurseForgeFile({
  projectId,
  fileId,
  filename,
  size,
  kind,
  versionId,
  websiteUrl
} = {}) {
  if (!hasBridge('installProjectFile')) {
    return { success: false, error: '当前运行环境不支持文件安装桥接' }
  }

  let url = ''
  try {
    url = await getCurseForgeDownloadUrl(projectId, fileId)
  } catch (e) {
    return { success: false, error: (e && e.message) || '获取下载直链失败' }
  }

  if (!url) {
    return {
      needsManual: true,
      websiteUrl: websiteUrl || `https://www.curseforge.com/projects/${projectId}`
    }
  }

  const res = await window.electronAPI.installProjectFile({
    url,
    filename,
    size,
    kind: kind || 'mod',
    versionId
  })
  return res || { success: false, error: '安装未返回结果' }
}
