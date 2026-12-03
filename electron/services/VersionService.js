import fs from 'fs/promises'
import path from 'path'
import { MirrorService } from './MirrorService.js'
import { GamePaths } from './GamePaths.js'

/**
 * 负责获取版本清单与单个版本的详细 JSON
 */
export class VersionService {
  constructor(httpClient = null) {
    this.httpClient = httpClient
  }

  static createClient() {
    return fetch
  }

  async getManifestAsync() {
    const candidates = MirrorService.manifestCandidates()
    let lastError = null

    for (const url of candidates) {
      try {
        const res = await fetch(url, {
          headers: { 'User-Agent': 'AllayLauncher/1.0' },
          signal: AbortSignal.timeout(15000)
        })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const json = await res.text()
        
        // 写入缓存
        try {
          await fs.mkdir(GamePaths.MinecraftRoot, { recursive: true })
          await fs.writeFile(GamePaths.ManifestCachePath, json)
        } catch { /* 缓存失败不影响主流程 */ }

        return JSON.parse(json)
      } catch (err) {
        lastError = err
      }
    }
    throw lastError || new Error('No available manifest source')
  }

  /**
   * 获取版本 JSON。
   * 重要：从网络拉取到的原版 JSON 只会写入独立的缓存目录（.minecraft/cache/versions），
   * 绝不写入 versions/<id>/<id>.json —— 否则解析 Fabric/Quilt 的 inheritsFrom 父版本时
   * 会在 versions 目录里留下一个只有 JSON、没有 jar 的“幽灵版本”，
   * 被 getInstalledVersions() 当成已安装版本列出。
   *
   * @param {string} versionId
   * @param {{persist?: boolean}} options persist=false 时不写任何磁盘缓存
   */
  async getVersionDetailAsync(versionId, options = {}) {
    const { persist = true } = options

    // 1) 已安装版本：直接读取 versions/<id>/<id>.json
    const cachePath = GamePaths.VersionJsonPath(versionId)
    try {
      const cached = await fs.readFile(cachePath, 'utf-8')
      return JSON.parse(cached)
    } catch {
      // 未安装，继续
    }

    // 2) 网络 JSON 缓存（与已安装版本目录隔离）
    const netCachePath = path.join(GamePaths.MinecraftRoot, 'cache', 'versions', `${versionId}.json`)
    try {
      const cached = await fs.readFile(netCachePath, 'utf-8')
      return JSON.parse(cached)
    } catch {
      // 缓存不存在，从网络获取
    }

    // 3) 从清单中查找
    const manifest = await this.getManifestAsync()
    const version = manifest.versions?.find(v => v.id === versionId)
    if (!version) throw new Error(`Version ${versionId} not found in manifest`)

    const url = MirrorService.rewrite(version.url)
    const res = await fetch(url, {
      headers: { 'User-Agent': 'AllayLauncher/1.0' },
      signal: AbortSignal.timeout(15000)
    })
    
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${url}`)
    const json = await res.text()

    // 写入独立缓存目录（不污染 versions 目录）
    if (persist) {
      try {
        await fs.mkdir(path.dirname(netCachePath), { recursive: true })
        await fs.writeFile(netCachePath, json)
      } catch { /* 缓存失败不影响主流程 */ }
    }

    return JSON.parse(json)
  }

  async getInstalledVersions() {
    const versions = []
    try {
      const versionDirs = await fs.readdir(GamePaths.VersionsRoot, { withFileTypes: true })
      for (const dir of versionDirs) {
        if (!dir.isDirectory()) continue
        const jsonPath = GamePaths.VersionJsonPath(dir.name)
        let data
        try {
          const content = await fs.readFile(jsonPath, 'utf-8')
          data = JSON.parse(content)
        } catch {
          continue // 忽略无效版本文件
        }

        // 只收录“真正安装完成”的版本：
        //  - 有对应主 jar，或
        //  - 属于继承版本（Fabric/Forge 等 loader，本体 jar 由父版本提供）
        let hasJar = false
        try {
          await fs.access(GamePaths.VersionJarPath(dir.name))
          hasJar = true
        } catch {
          hasJar = false
        }
        if (!hasJar && !data.inheritsFrom) continue

        versions.push({
          id: dir.name,
          type: data.type || 'release',
          time: data.time,
          releaseTime: data.releaseTime
        })
      }
    } catch { /* 目录不存在 */ }
    return versions.sort((a, b) => new Date(b.time) - new Date(a.time))
  }
}

export default VersionService
