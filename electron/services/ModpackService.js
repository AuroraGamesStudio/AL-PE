import fs from 'fs/promises'
import path from 'path'
import { GamePaths } from './GamePaths.js'
import { readZip } from './Zip.js'

const CF_API = 'https://mod.mcimirror.top/curseforge/v1'
const UA = { 'User-Agent': 'AllayLauncher/1.0 (launcher)' }

/** 判定加载器名与版本 */
function normalizeLoader(deps = {}, modLoaders = []) {
  // Modrinth 依赖键
  if (deps['fabric-loader']) return { loader: 'fabric', loaderVersion: String(deps['fabric-loader']) }
  if (deps['quilt-loader']) return { loader: 'quilt', loaderVersion: String(deps['quilt-loader']) }
  if (deps.forge) return { loader: 'forge', loaderVersion: String(deps.forge) }
  if (deps.neoforge) return { loader: 'neoforge', loaderVersion: String(deps.neoforge) }

  // CurseForge modLoaders: "forge-47.2.0" / "fabric-0.14.21"
  const primary = (Array.isArray(modLoaders) ? modLoaders : []).find((m) => m?.primary) ||
    (Array.isArray(modLoaders) ? modLoaders[0] : null)
  if (primary?.id) {
    const [loader, ...rest] = String(primary.id).split('-')
    return { loader: loader.toLowerCase(), loaderVersion: rest.join('-') }
  }
  return { loader: 'vanilla', loaderVersion: '' }
}

async function cfFileUrl(projectId, fileId) {
  const res = await fetch(`${CF_API}/mods/${projectId}/files/${fileId}`, { headers: UA })
  if (!res.ok) throw new Error(`CurseForge HTTP ${res.status}`)
  const data = await res.json()
  const url = data?.data?.downloadUrl
  if (!url) throw new Error('CurseForge 未返回下载地址')
  return {
    url,
    filename: data.data.fileName || `${projectId}-${fileId}.jar`,
    size: data.data.fileLength || 0
  }
}

/**
 * 整合包导入服务。
 *
 * 支持三种格式：
 *  1. Modrinth 整合包（modrinth.index.json）
 *  2. CurseForge 整合包（manifest.json）
 *  3. 普通 zip（直接把里面的 jar 丢进 mods/）
 */
export class ModpackService {
  /**
   * 解析整合包，返回清单信息（不下载）。
   * @param {string} zipPath
   */
  static async inspect(zipPath) {
    const entries = await readZip(zipPath)
    const byName = new Map(entries.map((e) => [e.name.replace(/\\/g, '/'), e]))

    const modrinth = byName.get('modrinth.index.json')
    if (modrinth) {
      const index = JSON.parse(modrinth.data.toString('utf8'))
      const { loader, loaderVersion } = normalizeLoader(index.dependencies || {})
      return {
        format: 'modrinth',
        name: index.name || path.basename(zipPath),
        version: index.versionId || '',
        gameVersion: String(index.dependencies?.minecraft || ''),
        loader,
        loaderVersion,
        files: (index.files || []).map((f) => ({
          path: String(f.path || ''),
          url: (f.downloads || [])[0] || '',
          sha1: f.hashes?.sha1 || null,
          size: f.fileSize || 0
        })),
        overridesPrefixes: ['overrides/', 'client-overrides/'],
        entries
      }
    }

    const cf = byName.get('manifest.json')
    if (cf) {
      const manifest = JSON.parse(cf.data.toString('utf8'))
      const { loader, loaderVersion } = normalizeLoader({}, manifest.minecraft?.modLoaders)
      const overrideDir = String(manifest.overrides || 'overrides').replace(/\/$/, '') + '/'
      return {
        format: 'curseforge',
        name: manifest.name || path.basename(zipPath),
        version: manifest.version || '',
        gameVersion: String(manifest.minecraft?.version || ''),
        loader,
        loaderVersion,
        files: (manifest.files || []).map((f) => ({
          path: '',
          url: '',
          sha1: null,
          size: 0,
          projectId: f.projectID,
          fileId: f.fileID,
          required: f.required !== false
        })),
        overridesPrefixes: [overrideDir, 'client-overrides/'],
        entries
      }
    }

    // 普通 zip：所有 jar 视作模组
    const jars = entries.filter(
      (e) => !e.dir && /\.jar$/i.test(e.name) && !e.name.includes('__MACOSX')
    )
    return {
      format: 'plain',
      name: path.basename(zipPath, path.extname(zipPath)),
      version: '',
      gameVersion: '',
      loader: 'vanilla',
      loaderVersion: '',
      files: jars.map((e) => ({ path: `mods/${path.basename(e.name)}`, url: '', sha1: null, size: e.data.length, local: e })),
      overridesPrefixes: [],
      entries
    }
  }

  /**
   * 导入整合包到实例目录。
   * @param {string} zipPath
   * @param {object} opts { instanceId, includeOptional, onProgress }
   */
  static async importZip(zipPath, opts = {}) {
    const { instanceId = '', includeOptional = false, onProgress = () => {} } = opts
    const info = await this.inspect(zipPath)
    const targetDir = instanceId ? GamePaths.GameDirFor(instanceId) : GamePaths.MinecraftRoot
    await fs.mkdir(targetDir, { recursive: true })

    const installed = []
    const failed = []
    const skipped = []
    let done = 0

    // 1) 解压 overrides（配置文件 / 资源包 / 存档等）
    onProgress({ message: '解压整合包覆盖文件…', percent: 5 })
    for (const prefix of info.overridesPrefixes) {
      for (const entry of info.entries) {
        const name = entry.name.replace(/\\/g, '/')
        if (entry.dir || !name.startsWith(prefix)) continue
        const rel = name.slice(prefix.length)
        if (!rel) continue
        const dest = path.join(targetDir, rel)
        // 防目录穿越
        if (path.relative(targetDir, dest).startsWith('..')) continue
        await fs.mkdir(path.dirname(dest), { recursive: true })
        await fs.writeFile(dest, entry.data)
      }
    }

    // 2) 下载模组文件
    const { DownloadService } = await import('./DownloadService.js')
    const svc = new DownloadService()
    const files = info.files.filter((f) => includeOptional || f.required !== false)
    const total = files.length || 1

    for (const file of files) {
      const relPath = file.path || `mods/${file.filename || 'unknown.jar'}`
      const dest = path.join(targetDir, relPath)
      if (path.relative(targetDir, dest).startsWith('..')) continue
      try {
        await fs.mkdir(path.dirname(dest), { recursive: true })

        if (file.local) {
          // 普通 zip：直接落盘
          await fs.writeFile(dest, file.local.data)
          installed.push(relPath)
        } else {
          if (await exists(dest)) {
            skipped.push(relPath)
          } else {
            let url = file.url
            let sha1 = file.sha1
            let size = file.size
            if (!url && file.projectId != null && file.fileId != null) {
              const resolved = await cfFileUrl(file.projectId, file.fileId)
              url = resolved.url
              size = resolved.size
            }
            if (!url) {
              failed.push({ name: relPath, error: '无下载地址' })
            } else {
              await svc.downloadAsync(url, dest, sha1, size, null, null)
              installed.push(relPath)
            }
          }
        }
      } catch (err) {
        failed.push({ name: relPath, error: err?.message || String(err) })
      }
      done++
      onProgress({
        message: `下载整合包文件 ${done}/${total}`,
        percent: Math.min(98, 5 + Math.round((done / total) * 93))
      })
    }

    onProgress({ message: '整合包导入完成', percent: 100 })
    return {
      success: true,
      format: info.format,
      name: info.name,
      gameVersion: info.gameVersion,
      loader: info.loader,
      loaderVersion: info.loaderVersion,
      targetDir,
      installed,
      skipped,
      failed,
      total: installed.length + skipped.length
    }
  }
}

async function exists(p) {
  try {
    await fs.access(p)
    return true
  } catch {
    return false
  }
}

export default ModpackService
