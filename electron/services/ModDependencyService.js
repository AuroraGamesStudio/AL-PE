import fs from 'fs/promises'
import path from 'path'
import { GamePaths } from './GamePaths.js'

const MODRINTH = 'https://api.modrinth.com/v2'
const UA = { 'User-Agent': 'AllayLauncher/1.0 (launcher)' }

/**
 * 模组依赖解析与自动补齐（Modrinth）。
 *
 * 目标：下载某个模组时，自动把它「缺失的前置（required dependencies）」一并下载，
 * 并递归补齐前置的前置；已存在于 mods 目录的文件会跳过。
 * 同时提供简单的冲突检测（同一前置被多个文件重复提供 / 重复安装）。
 */
export class ModDependencyService {
  constructor(downloadService = null) {
    this.downloadService = downloadService
  }

  static async _json(url) {
    const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(20000) })
    if (!res.ok) throw new Error(`Modrinth HTTP ${res.status}`)
    return await res.json()
  }

  /** 按 Modrinth 版本 id 获取版本详情 */
  static async getVersion(versionId) {
    return await ModDependencyService._json(`${MODRINTH}/version/${versionId}`)
  }

  /** 按项目 id 获取项目详情（标题 / 图标） */
  static async getProject(projectId) {
    return await ModDependencyService._json(`${MODRINTH}/project/${projectId}`)
  }

  /**
   * 为某个项目挑选与目标游戏版本 / 加载器匹配的最新版本。
   */
  static async pickVersion(projectId, gameVersion = '', loader = '') {
    const params = new URLSearchParams()
    if (gameVersion) params.set('game_versions', JSON.stringify([gameVersion]))
    if (loader) params.set('loaders', JSON.stringify([loader]))
    const list = await ModDependencyService._json(
      `${MODRINTH}/project/${projectId}/version?${params}`
    )
    if (!Array.isArray(list) || !list.length) return null
    // release 优先，其次任意
    return list.find((v) => v.version_type === 'release') || list[0]
  }

  static _primaryFile(version) {
    if (!version?.files?.length) return null
    return version.files.find((f) => f.primary) || version.files[0]
  }

  /**
   * 递归解析并安装某个 Modrinth 版本及其缺失前置。
   *
   * @param {object} opts
   * @param {string} opts.versionId      根 Modrinth 版本 id（可选）
   * @param {string} opts.projectId      根项目 id（可选，与 versionId 二选一）
   * @param {string} opts.gameVersion    目标游戏版本（用于为依赖挑选版本）
   * @param {string} opts.loader          目标加载器
   * @param {string} opts.targetVersionId 安装到哪个启动器实例（决定 mods 目录）
   * @param {boolean} opts.includeOptional 是否也安装可选前置
   * @param {function} opts.onProgress    进度回调 ({message, percent})
   */
  async installWithDependencies(opts = {}) {
    const {
      versionId = '',
      projectId = '',
      gameVersion = '',
      loader = '',
      targetVersionId = '',
      includeOptional = false,
      onProgress = () => {}
    } = opts

    const modsDir = GamePaths.DirForKind('mod', targetVersionId || '')
    await fs.mkdir(modsDir, { recursive: true })

    const installed = []
    const skipped = []
    const failed = []
    const visited = new Set() // 去重：已处理过的 Modrinth 项目
    const queue = []

    // 根版本
    let rootVersion = null
    if (versionId) rootVersion = await ModDependencyService.getVersion(versionId)
    else if (projectId) rootVersion = await ModDependencyService.pickVersion(projectId, gameVersion, loader)
    if (!rootVersion) throw new Error('找不到要安装的模组版本')

    queue.push({ version: rootVersion, isRoot: true, from: '' })

    const total = { n: 0 }
    let done = 0

    while (queue.length) {
      const item = queue.shift()
      const version = item.version
      if (!version) continue

      const rootProject = version.project_id
      if (!item.isRoot) {
        if (visited.has(rootProject)) continue
        visited.add(rootProject)
      } else {
        visited.add(rootProject)
      }

      const file = ModDependencyService._primaryFile(version)
      if (file) {
        total.n++
        const dest = path.join(modsDir, path.basename(file.filename))
        const label = `${item.isRoot ? '本体' : '前置'} ${file.filename}`
        onProgress({
          message: `正在下载${label}…`,
          percent: Math.min(95, 10 + done * 10)
        })
        try {
          // 已存在（同名文件）则跳过，避免重复下载
          if (await fileExists(dest)) {
            skipped.push({ name: file.filename, reason: '已存在' })
          } else {
            await this._download(file, dest, (pct) => {
              onProgress({ message: `正在下载${label}… ${pct}%`, percent: Math.min(95, 10 + done * 10) })
            })
            installed.push({
              name: file.filename,
              title: version.name || file.filename,
              projectId: rootProject,
              isRoot: item.isRoot
            })
          }
        } catch (err) {
          failed.push({ name: file.filename, error: err?.message || String(err) })
        }
        done++
      }

      // 收集依赖
      const deps = Array.isArray(version.dependencies) ? version.dependencies : []
      for (const dep of deps) {
        const type = dep.dependency_type
        if (type !== 'required' && !(includeOptional && type === 'optional')) continue
        if (dep.project_id && visited.has(dep.project_id)) continue
        try {
          let depVersion = null
          if (dep.version_id) {
            depVersion = await ModDependencyService.getVersion(dep.version_id)
          } else if (dep.project_id) {
            depVersion = await ModDependencyService.pickVersion(dep.project_id, gameVersion, loader)
          }
          if (depVersion) queue.push({ version: depVersion, isRoot: false, from: version.name })
        } catch {
          /* 单个依赖解析失败不影响整体 */
        }
      }
    }

    onProgress({ message: '依赖补齐完成', percent: 100 })
    return { success: true, modsDir, installed, skipped, failed, total: installed.length + skipped.length }
  }

  async _download(file, dest, onProgress) {
    const svc = this.downloadService || new (await import('./DownloadService.js')).default()
    await svc.downloadAsync(
      file.url,
      dest,
      file.hashes?.sha1 || null,
      file.size || 0,
      (p) => {
        if (onProgress && p.total > 0) onProgress(Math.round((p.done / p.total) * 100))
      }
    )
  }

  /**
   * 简单的模组冲突检测：
   *  - 同一 Modrinth 项目被安装了两份（文件名规范化后重复）
   *  - 前置缺失（.jar 的 dependencies 无法在本地校验，这里只做重复/空文件检测）
   */
  static async detectConflicts(targetVersionId = '') {
    const modsDir = GamePaths.DirForKind('mod', targetVersionId || '')
    let names = []
    try {
      names = (await fs.readdir(modsDir)).filter((n) => n.toLowerCase().endsWith('.jar'))
    } catch {
      return { modsDir, conflicts: [], count: 0 }
    }

    const norm = (n) =>
      n
        .toLowerCase()
        .replace(/\.jar$/, '')
        .replace(/[-_ ]?\d+(\.\d+)*.*$/, '')
        .replace(/[-_ ]?(fabric|forge|neoforge|quilt)$/, '')

    const groups = new Map()
    for (const n of names) {
      const key = norm(n)
      if (!groups.has(key)) groups.set(key, [])
      groups.get(key).push(n)
    }

    const conflicts = []
    for (const [key, list] of groups) {
      if (list.length > 1) {
        conflicts.push({ kind: 'duplicate', key, files: list })
      }
    }

    // 空文件（下载中断残留）
    for (const n of names) {
      try {
        const st = await fs.stat(path.join(modsDir, n))
        if (st.size === 0) conflicts.push({ kind: 'empty', key: n, files: [n] })
      } catch {
        /* 忽略 */
      }
    }

    return { modsDir, conflicts, count: names.length }
  }
}

async function fileExists(p) {
  try {
    await fs.access(p)
    return true
  } catch {
    return false
  }
}

export default ModDependencyService
