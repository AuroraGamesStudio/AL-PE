/**
 * CurseForge v1 API 客户端（主进程侧）
 *
 * 说明：
 *  - 本文件运行在 Electron 主进程的 ESM 环境（electron/services/package.json 为 {"type":"module"}），
 *    因此只能使用 import / 全局 fetch，禁止 require。
 *  - 基址为官方 https://api.curseforge.com/v1；未配置 API Key 时自动切换到免密钥镜像
 *    https://mod.mcimirror.top/curseforge（可用环境变量 ZENITH_CF_MIRROR 覆盖）。
 *  - 本服务不硬编码任何 API Key：Key 由调用方（设置项）在运行时传入。
 *  - 归一化输出与渲染层 src/services/modrinth.js 的 hit 结构保持同构，便于前端统一渲染与融合排序。
 */

// 官方基址
const OFFICIAL_BASE = 'https://api.curseforge.com/v1'
// 免密钥镜像兜底（第三方代理，非官方）
const MIRROR_BASE = 'https://mod.mcimirror.top/curseforge/v1'
// 请求标识
const USER_AGENT = 'AllayLauncher/1.0'

/** Minecraft 在 CurseForge 中的游戏 ID */
export const GAME_ID = 432

/**
 * 项目类型 → CF classId。
 * 注意：这里只是兜底值，运行时优先使用 /v1/categories 返回的 classId 字段做匹配。
 */
export const CLASS_IDS = {
  mod: 6,
  modpack: 4471,
  resourcepack: 12,
  shader: 6552,
  datapack: 6945
}

/** classId → 内部项目类型 key（与 CLASS_IDS 反向对应） */
const REVERSE_CLASS_IDS = {
  6: 'mod',
  4471: 'modpack',
  12: 'resourcepack',
  6552: 'shader',
  6945: 'datapack'
}

/** 模组加载器 → CF modLoaderType */
export const MOD_LOADER_TYPES = {
  forge: 1,
  cauldron: 2,
  liteloader: 3,
  fabric: 4,
  quilt: 5,
  neoforge: 6
}

/** modLoaderType → 加载器 slug（用于归一化 loaders） */
const REVERSE_LOADER_TYPES = {
  1: 'forge',
  2: 'cauldron',
  3: 'liteloader',
  4: 'fabric',
  5: 'quilt',
  6: 'neoforge'
}

/** 排序字段 */
export const SORT_FIELDS = {
  featured: 1,
  popularity: 2,
  lastUpdated: 3,
  name: 4,
  totalDownloads: 6,
  releasedDate: 11
}

/** 发布类型 → 语义化字符串 */
export const RELEASE_TYPES = {
  1: 'release',
  2: 'beta',
  3: 'alpha'
}

/** 依赖关系类型 → 语义化字符串 */
export const RELATION_TYPES = {
  3: 'required',
  2: 'optional',
  5: 'incompatible',
  6: 'include'
}

// getCategories / getGameVersions 的内存缓存（TTL 30 分钟）
const CACHE_TTL = 30 * 60 * 1000
const memoryCache = new Map()

/** 生成去重后的数组（保持原顺序） */
function unique(list) {
  return [...new Set(list.filter((item) => item !== undefined && item !== null && item !== ''))]
}

export class CurseForgeService {
  /** 解析当前应使用的镜像基址 */
  static resolveMirror(mirror) {
    const override = mirror || process.env.ZENITH_CF_MIRROR
    return String(override || MIRROR_BASE).replace(/\/+$/, '')
  }

  /** 解析本次请求应使用的基址：有 Key 走官方，无 Key 走免密钥镜像 */
  static _resolveBase({ apiKey, mirror } = {}) {
    if (apiKey && String(apiKey).trim()) return OFFICIAL_BASE
    return CurseForgeService.resolveMirror(mirror)
  }

  /**
   * 能力探测：判断当前凭据 / 镜像是否可用。
   * @returns {Promise<{status:'ready'|'missing_key'|'unauthorized', configured:boolean, mirror:string}>}
   */
  static async getCapability({ apiKey, mirror } = {}) {
    const configured = Boolean(apiKey && String(apiKey).trim())
    const resolvedMirror = CurseForgeService.resolveMirror(mirror)

    // 有 Key 即认为就绪（真正的鉴权错误会在实际请求时以 401/403 抛出）
    if (configured) {
      return { status: 'ready', configured: true, mirror: resolvedMirror }
    }

    // 无 Key：探测免密钥镜像是否可用
    try {
      await CurseForgeService._request('/categories', { params: { gameId: 432 }, mirror })
      return { status: 'ready', configured: false, mirror: resolvedMirror }
    } catch (e) {
      if (e && (e.status === 401 || e.status === 403)) {
        return { status: 'unauthorized', configured: false, mirror: resolvedMirror }
      }
      return { status: 'missing_key', configured: false, mirror: resolvedMirror }
    }
  }

  /**
   * 统一的请求入口。
   * @param {string} path 以 / 开头的相对路径
   * @param {{params?:object, method?:string, body?:any, apiKey?:string, mirror?:string}} options
   */
  static async _request(path, { params, method = 'GET', body, apiKey, mirror } = {}) {
    const base = CurseForgeService._resolveBase({ apiKey, mirror })
    let url
    try {
      url = new URL(`${base}${path}`)
    } catch (e) {
      const err = new Error(`CurseForge 请求地址无效：${path}`)
      err.status = 0
      throw err
    }

    if (params && typeof params === 'object') {
      for (const [key, value] of Object.entries(params)) {
        if (value === undefined || value === null || value === '') continue
        if (Array.isArray(value)) {
          for (const item of value) {
            if (item !== undefined && item !== null && item !== '') {
              url.searchParams.append(key, String(item))
            }
          }
        } else {
          url.searchParams.set(key, String(value))
        }
      }
    }

    const headers = {
      'User-Agent': USER_AGENT,
      Accept: 'application/json'
    }
    if (apiKey && String(apiKey).trim()) headers['x-api-key'] = String(apiKey).trim()

    const init = { method, headers }
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json'
      init.body = JSON.stringify(body)
    }

    let res
    try {
      res = await fetch(url.toString(), init)
    } catch (e) {
      const err = new Error(`CurseForge 网络请求失败：${(e && e.message) || e}`)
      err.status = 0
      throw err
    }

    if (!res.ok) {
      let detail = ''
      try {
        const errJson = await res.json()
        detail = (errJson && (errJson.error || errJson.message)) || ''
      } catch {
        /* 响应体不是 JSON，忽略 */
      }
      const err = new Error(`CurseForge HTTP ${res.status}${detail ? `：${detail}` : ''}`)
      err.status = res.status
      throw err
    }

    if (res.status === 204) return null
    try {
      return await res.json()
    } catch {
      return null
    }
  }

  /** 带缓存地执行加载器 */
  static async _withCache(key, loader) {
    const now = Date.now()
    const hit = memoryCache.get(key)
    if (hit && now - hit.time < CACHE_TTL) return hit.value
    const value = await loader()
    memoryCache.set(key, { time: now, value })
    return value
  }

  /**
   * 图片地址兜底：CF 的 logo.thumbnailUrl 可能为空。
   * @returns {string} 空则返回 ''
   */
  static imageUrl(logo) {
    if (!logo) return ''
    if (typeof logo === 'string') return logo
    return logo.thumbnailUrl || logo.url || ''
  }

  /** 把 CF 的 mod 对象归一化成与 modrinth.js 同构的 hit */
  static _normalizeMod(mod) {
    if (!mod || typeof mod !== 'object') return null

    const indexList = Array.isArray(mod.latestFilesIndexes) ? mod.latestFilesIndexes : []
    const gameVersions = unique(indexList.map((item) => item && item.gameVersion))
    const loaders = unique(indexList.map((item) => item && REVERSE_LOADER_TYPES[item.modLoader]))
    const author =
      Array.isArray(mod.authors) && mod.authors.length ? mod.authors[0] && mod.authors[0].name : ''
    const categories = Array.isArray(mod.categories)
      ? mod.categories.map((c) => (c && (c.slug || c.name)) || '').filter(Boolean)
      : []

    return {
      id: String(mod.id),
      title: mod.name || '',
      description: mod.summary || '',
      icon: CurseForgeService.imageUrl(mod.logo),
      downloads: Number(mod.downloadCount || 0),
      projectType: REVERSE_CLASS_IDS[mod.classId] || '',
      loaders,
      gameVersions,
      categories,
      sources: ['CurseForge'],
      provider: 'curseforge',
      slug: mod.slug || '',
      author: author || '',
      dateModified: mod.dateModified || '',
      dateCreated: mod.dateCreated || '',
      websiteUrl: (mod.links && mod.links.websiteUrl) || '',
      allowModDistribution: mod.allowModDistribution !== false
    }
  }

  /** 归一化文件对象（保留 CF 原始字段，供渲染层映射成 Modrinth 结构） */
  static _normalizeFile(file) {
    if (!file || typeof file !== 'object') return null
    return {
      id: String(file.id),
      modId: String(file.modId),
      isAvailable: file.isAvailable !== false,
      displayName: file.displayName || file.fileName || '',
      fileName: file.fileName || '',
      releaseType: RELEASE_TYPES[file.releaseType] || 'release',
      fileDate: file.fileDate || '',
      fileLength: Number(file.fileLength || 0),
      hashes: Array.isArray(file.hashes) ? file.hashes : [],
      downloadUrl: file.downloadUrl || '',
      gameVersions: Array.isArray(file.gameVersions) ? file.gameVersions : [],
      dependencies: Array.isArray(file.dependencies)
        ? file.dependencies.map((dep) => ({
            modId: String(dep.modId),
            relationType: RELATION_TYPES[dep.relationType] || 'required'
          }))
        : []
    }
  }

  /**
   * 搜索项目
   * @param {{classId?:number, categoryId?:number, categoryIds?:number[], searchFilter?:string,
   *          gameVersion?:string, modLoaderType?:number, sortField?:number, sortOrder?:string,
   *          index?:number, pageSize?:number}} args
   */
  static async searchMods(args = {}, { apiKey, mirror } = {}) {
    const {
      classId,
      categoryId,
      categoryIds,
      searchFilter,
      gameVersion,
      modLoaderType,
      sortField,
      sortOrder,
      index = 0,
      pageSize = 20
    } = args

    const params = {
      gameId: GAME_ID,
      classId,
      categoryId,
      searchFilter: searchFilter ? String(searchFilter).trim() : undefined,
      gameVersion,
      modLoaderType,
      sortField,
      sortOrder,
      index,
      pageSize
    }
    if (Array.isArray(categoryIds) && categoryIds.length) params.categoryIds = categoryIds

    const json = await CurseForgeService._request('/mods/search', { params, apiKey, mirror })
    const data = (json && json.data) || []
    const pagination = (json && json.pagination) || {}
    const hits = data.map((mod) => CurseForgeService._normalizeMod(mod)).filter(Boolean)

    return {
      hits,
      offset: Number(pagination.index ?? index ?? 0),
      limit: Number(pagination.pageSize ?? pageSize ?? hits.length),
      total: Number(pagination.totalCount ?? hits.length)
    }
  }

  /** 获取单个项目详情 */
  static async getMod(id, { apiKey, mirror } = {}) {
    const json = await CurseForgeService._request(`/mods/${encodeURIComponent(id)}`, { apiKey, mirror })
    return CurseForgeService._normalizeMod(json && json.data)
  }

  /** 批量获取项目详情 */
  static async getMods(ids, { apiKey, mirror } = {}) {
    const list = (Array.isArray(ids) ? ids : []).filter((id) => id !== undefined && id !== null)
    if (!list.length) return []
    const json = await CurseForgeService._request('/mods', {
      method: 'POST',
      body: { modIds: list.map((id) => Number(id)).filter((n) => Number.isFinite(n)) },
      apiKey,
      mirror
    })
    const data = (json && json.data) || []
    return data.map((mod) => CurseForgeService._normalizeMod(mod)).filter(Boolean)
  }

  /** 获取项目描述（HTML 字符串） */
  static async getModDescription(id, { apiKey, mirror } = {}) {
    const json = await CurseForgeService._request(
      `/mods/${encodeURIComponent(id)}/description`,
      { apiKey, mirror }
    )
    return (json && json.data) || ''
  }

  /**
   * 获取项目的文件列表
   * @param {number|string} projectId
   * @param {{gameVersion?:string, modLoaderType?:number, index?:number, pageSize?:number}} options
   */
  static async getModFiles(projectId, { gameVersion, modLoaderType, index = 0, pageSize = 20 } = {}, { apiKey, mirror } = {}) {
    const params = { gameVersion, modLoaderType, index, pageSize }
    const json = await CurseForgeService._request(
      `/mods/${encodeURIComponent(projectId)}/files`,
      { params, apiKey, mirror }
    )
    const data = (json && json.data) || []
    const pagination = (json && json.pagination) || {}
    return {
      files: data.map((file) => CurseForgeService._normalizeFile(file)).filter(Boolean),
      pagination: {
        index: Number(pagination.index ?? index ?? 0),
        pageSize: Number(pagination.pageSize ?? pageSize ?? data.length),
        resultCount: Number(pagination.resultCount ?? data.length),
        totalCount: Number(pagination.totalCount ?? data.length)
      }
    }
  }

  /** 获取单个文件 */
  static async getModFile(projectId, fileId, { apiKey, mirror } = {}) {
    const json = await CurseForgeService._request(
      `/mods/${encodeURIComponent(projectId)}/files/${encodeURIComponent(fileId)}`,
      { apiKey, mirror }
    )
    return CurseForgeService._normalizeFile(json && json.data)
  }

  /** 获取文件下载直链（作者禁止第三方分发时可能返回 null） */
  static async getModFileDownloadUrl(projectId, fileId, { apiKey, mirror } = {}) {
    const json = await CurseForgeService._request(
      `/mods/${encodeURIComponent(projectId)}/files/${encodeURIComponent(fileId)}/download-url`,
      { apiKey, mirror }
    )
    return (json && json.data) || ''
  }

  /**
   * 获取分类列表（内存缓存 30 分钟）
   * @param {number} [classId] 传入时只返回该 classId 下的分类
   */
  static async getCategories(classId, { apiKey, mirror } = {}) {
    const cacheKey = `categories:${classId ?? 'all'}`
    return CurseForgeService._withCache(cacheKey, async () => {
      const params = { gameId: GAME_ID }
      if (classId !== undefined && classId !== null && classId !== '') params.classId = classId
      const json = await CurseForgeService._request('/categories', { params, apiKey, mirror })
      return (json && json.data) || []
    })
  }

  /** 获取游戏版本列表（内存缓存 30 分钟，尽力而为） */
  static async getGameVersions({ apiKey, mirror } = {}) {
    return CurseForgeService._withCache('gameVersions', async () => {
      const json = await CurseForgeService._request('/minecraft/version', { apiKey, mirror })
      const groups = (json && json.data) || []
      const versions = []
      for (const group of groups) {
        const list = (group && group.versions) || []
        for (const v of list) {
          if (typeof v === 'string' && /^\d+\.\d+/.test(v)) versions.push(v)
        }
      }
      return unique(versions)
    })
  }
}

export default CurseForgeService
