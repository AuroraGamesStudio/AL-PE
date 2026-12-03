import path from 'path'
import fs from 'fs/promises'
import fsSync from 'fs'
import { spawn } from 'child_process'
import { GamePaths } from './GamePaths.js'
import DownloadService from './DownloadService.js'
import { VersionInstaller } from './VersionInstaller.js'
import { JavaService } from './JavaService.js'

/**
 * 安装模组加载器（Fabric / Quilt / Forge / NeoForge）。
 *
 * - Fabric / Quilt：官方直接提供「版本 JSON」（含 inheritsFrom 指向原版），
 *   落盘到 versions/<id>/<id>.json 后，再交给 VersionInstaller 补全依赖库即可。
 * - Forge / NeoForge：官方只提供「安装器 jar」，需要下载后以 --installClient 方式运行，
 *   安装器会在 versions/ 下生成合并后的版本目录，最后再用 VersionInstaller 补全资源。
 * - OptiFine：数据来自 BMCLAPI 镜像，安装细节见 OptifineInstaller。
 */
export class LoaderInstaller {
  constructor() {
    this.downloader = new DownloadService()
  }

  /** 加载器版本在 versions/ 下的目录名（与官方/社区命名保持一致）。 */
  static buildVersionId(loader, loaderVersion, gameVersion) {
    switch (loader) {
      case 'fabric':
        return `fabric-loader-${loaderVersion}-${gameVersion}`
      case 'quilt':
        return `quilt-loader-${loaderVersion}-${gameVersion}`
      case 'forge':
        return `${gameVersion}-forge-${loaderVersion}`
      case 'neoforge':
        return `neoforge-${loaderVersion}`
      case 'optifine':
        return `${gameVersion}-Optifine_${LoaderInstaller.parseOptifineMeta(loaderVersion).edition}`
      default:
        return `${loader}-${loaderVersion}`
    }
  }

  static isLoaderSupported(loader) {
    return ['fabric', 'quilt', 'forge', 'neoforge', 'optifine'].includes(loader)
  }

  /**
   * 解析前端传来的 OptiFine 版本标识。
   * 前端以 JSON 字符串传递（含 type / patch / forge），也兼容只传 patch 的旧格式。
   */
  static parseOptifineMeta(raw) {
    let meta = {}
    try {
      meta = JSON.parse(String(raw))
    } catch {
      /* 纯文本 patch，按默认值处理 */
    }
    const type = String(meta?.type || 'HD_U').trim()
    const patch = String(meta?.patch || meta?.version || raw || '').trim()
    return { type, patch, forge: String(meta?.forge || '').trim(), edition: `${type}_${patch}` }
  }

  /**
   * @param {{loader:string, loaderVersion:string, gameVersion:string}} spec
   * @param {(p:{stage:string,stageIndex:number,percent:number,message:string})=>void} report
   * @param {{minecraftRoot:string|null}} [options]
   * @returns {Promise<{versionId:string, versionDir:string}>}
   */
  async installAsync(spec, report = () => {}, options = {}) {
    const { minecraftRoot = null } = options
    if (minecraftRoot) {
      GamePaths.setMinecraftRoot(minecraftRoot)
    }
    const loader = String(spec?.loader || '').toLowerCase()
    const loaderVersion = String(spec?.loaderVersion || '').trim()
    const gameVersion = String(spec?.gameVersion || '').trim()

    if (!loader || loader === 'vanilla') throw new Error('未选择模组加载器')
    if (!loaderVersion) throw new Error('未选择加载器版本')
    if (!gameVersion) throw new Error('未选择游戏版本')

    if (loader === 'optifine') {
      return this._installOptifine(loaderVersion, gameVersion, report)
    }
    if (!LoaderInstaller.isLoaderSupported(loader)) {
      throw new Error(`暂不支持安装加载器：${loader}`)
    }

    if (loader === 'fabric' || loader === 'quilt') {
      return this._installViaProfileJson(loader, loaderVersion, gameVersion, report)
    }
    return this._installViaInstallerJar(loader, loaderVersion, gameVersion, report)
  }

  /* ================= OptiFine：BMCLAPI 镜像 ================= */

  async _installOptifine(loaderVersion, gameVersion, report, options) {
    const meta = LoaderInstaller.parseOptifineMeta(loaderVersion)
    if (!meta.patch) throw new Error('未选择 OptiFine 版本')
    const { OptifineInstaller } = await import('./OptifineInstaller.js')
    return await new OptifineInstaller().installAsync(
      { gameVersion, type: meta.type, patch: meta.patch, forge: meta.forge },
      report,
      options
    )
  }

  /* ================= Fabric / Quilt：官方 profile JSON ================= */

  async _installViaProfileJson(loader, loaderVersion, gameVersion, report, options = {}) {
    const id = LoaderInstaller.buildVersionId(loader, loaderVersion, gameVersion)
    const url =
      loader === 'fabric'
        ? `https://meta.fabricmc.net/v2/versions/loader/${gameVersion}/${loaderVersion}/profile/json`
        : `https://meta.quiltmc.org/v3/versions/loader/${gameVersion}/${loaderVersion}/profile/json`
    const res = await fetch(url, {
      headers: { 'User-Agent': 'AllayLauncher/1.0', Accept: 'application/json' },
      signal: AbortSignal.timeout(20000)
    })
    if (!res.ok) throw new Error(`获取 ${loader} 版本信息失败：HTTP ${res.status}`)
    const json = await res.json()
    if (!json || !json.inheritsFrom) {
      throw new Error(`${loader} ${loaderVersion} 不支持游戏版本 ${gameVersion}`)
    }
    // 写入版本 JSON（含 inheritsFrom，由 VersionInstaller 合并父版本）
    const versionDir = GamePaths.VersionDir(id)
    await fs.mkdir(versionDir, { recursive: true })
    await fs.writeFile(GamePaths.VersionJsonPath(id), JSON.stringify({ ...json, id }, null, 2))

    report({ stage: 'files', stageIndex: 1, percent: 6, message: `安装 ${loader} 依赖库…` })
    const installer = new VersionInstaller()
    const out = await installer.installAsync(id, report, { withAssets: true, ...options })
    return { versionId: id, versionDir: out.versionDir }
  }

  /* ================= Forge / NeoForge：官方安装器 jar ================= */

  async _installViaInstallerJar(loader, loaderVersion, gameVersion, report, options = {}) {
    const id = LoaderInstaller.buildVersionId(loader, loaderVersion, gameVersion)
    const jarUrl =
      loader === 'forge'
        ? `https://maven.minecraftforge.net/net/minecraftforge/forge/${gameVersion}-${loaderVersion}/forge-${gameVersion}-${loaderVersion}-installer.jar`
        : `https://maven.neoforged.net/releases/net/neoforged/neoforge/${loaderVersion}/neoforge-${loaderVersion}-installer.jar`

    const javaPath = await this._resolveJava(report)

    // 安装器需要目标目录中存在对应的原版版本，先确保原版就绪（不重复下资源文件）
    report({ stage: 'files', stageIndex: 1, percent: 4, message: '准备原版游戏文件…' })
    try {
      const base = new VersionInstaller()
      await base.installAsync(gameVersion, report, { withAssets: false, ...options })
    } catch (err) {
      report({
        stage: 'files',
        stageIndex: 1,
        percent: 6,
        message: `原版准备未完成（继续尝试安装）：${err?.message || err}`
      })
    }

    const jarPath = path.join(GamePaths.RuntimeRoot, `installer-${loader}-${loaderVersion}.jar`)
    await fs.mkdir(path.dirname(jarPath), { recursive: true })
    report({ stage: 'files', stageIndex: 1, percent: 8, message: `下载 ${loader} 安装器…` })
    await this.downloader.downloadAsync(jarUrl, jarPath, null, 0, null, null)

    report({ stage: 'files', stageIndex: 1, percent: 12, message: `运行 ${loader} 安装器…` })
    await this._runInstaller(javaPath, jarPath, GamePaths.MinecraftRoot, report)

    // 安装器会生成版本 JSON；再用 VersionInstaller 补全资源与缺失库
    const versionJson = GamePaths.VersionJsonPath(id)
    if (fsSync.existsSync(versionJson)) {
      report({ stage: 'files', stageIndex: 1, percent: 80, message: '补全加载器依赖…' })
      const installer = new VersionInstaller()
      const out = await installer.installAsync(id, report, { withAssets: true, ...options })
      return { versionId: id, versionDir: out.versionDir }
    }
    return { versionId: id, versionDir: GamePaths.VersionDir(id) }
  }

  /** 安装器需要 Java；优先使用本机已检测到的最高版本，缺失时自动下载。 */
  async _resolveJava(report) {
    const all = await JavaService.detectAll().catch(() => [])
    if (all.length) return all[0].javaPath
    report({ stage: 'files', stageIndex: 1, percent: 3, message: '未检测到 Java，准备自动安装…' })
    return await JavaService.ensureJava(17, report)
  }

  /** 运行加载器安装器（--installClient <目标目录>）。 */
  _runInstaller(javaPath, jarPath, targetDir, report) {
    return new Promise((resolve, reject) => {
      const proc = spawn(javaPath, ['-jar', jarPath, '--installClient', targetDir], {
        cwd: path.dirname(jarPath),
        windowsHide: true
      })
      let tail = ''
      const onData = (buf) => {
        const text = buf.toString()
        tail = (tail + text).slice(-1500)
        const m = text.match(/(\d{1,3})%/)
        if (m) {
          const pct = Math.min(100, Number(m[1]))
          report({
            stage: 'files',
            stageIndex: 1,
            percent: 12 + Math.round(pct * 0.68),
            message: `安装加载器 ${pct}%`
          })
        }
      }
      proc.stdout?.on('data', onData)
      proc.stderr?.on('data', onData)
      proc.on('error', reject)
      proc.on('close', (code) => {
        if (code === 0) {
          resolve()
        } else {
          const detail = tail.trim().split('\n').slice(-3).join(' ').slice(0, 300)
          reject(new Error(`加载器安装器退出码 ${code}${detail ? `：${detail}` : ''}`))
        }
      })
    })
  }
}

export default LoaderInstaller
