import path from 'path'
import fs from 'fs/promises'
import fsSync from 'fs'
import { spawn } from 'child_process'
import { GamePaths } from './GamePaths.js'
import DownloadService from './DownloadService.js'
import { VersionInstaller } from './VersionInstaller.js'
import { JavaService } from './JavaService.js'

/**
 * BMCLAPI 的 OptiFine 镜像接口（HMCL / PCL2 等主流启动器均在使用）。
 *  - 列表：GET https://bmclapi2.bangbang93.com/optifine/{mcVersion}
 *  - 下载：GET https://bmclapi2.bangbang93.com/optifine/{mcVersion}/{type}/{patch}
 */
const BMCL_API = 'https://bmclapi2.bangbang93.com/optifine'

/**
 * OptiFine 安装。
 *
 * 分两条路线：
 *  1) 原版直装（BMCLAPI 返回的 forge 字段为空）：
 *     解出安装包内的 launchwrapper-of，运行 `optifine.Patcher` 生成补丁 jar，
 *     再写一个 mainClass = net.minecraft.launchwrapper.Launch、
 *     --tweakClass optifine.OptiFineTweaker 的版本 JSON。
 *  2) 需要搭配 Forge（forge 字段非空）：
 *     先确保对应 Forge 已安装，再把 OptiFine jar 作为模组放进该 Forge 版本的 mods 目录。
 *
 * 注意：Fabric / Quilt 不能直接装 OptiFine，需要 OptiFabric，因此不在自动安装范围内。
 */
export class OptifineInstaller {
  constructor() {
    this.downloader = new DownloadService()
  }

  /* ================= 版本列表 ================= */

  /**
   * 查询某个原版 MC 版本可用的 OptiFine 列表（已排序：稳定版最新在前，预览版在末尾）。
   * @param {string} gameVersion
   * @returns {Promise<Array<{type:string,patch:string,mcversion:string,filename:string,forge:string,preview:boolean}>>}
   */
  static async listVersions(gameVersion) {
    const gv = String(gameVersion || '').trim()
    if (!gv) return []
    const res = await fetch(`${BMCL_API}/${encodeURIComponent(gv)}`, {
      headers: { 'User-Agent': 'AllayLauncher/1.0', Accept: 'application/json' },
      signal: AbortSignal.timeout(15000)
    })
    if (!res.ok) throw new Error(`获取 OptiFine 列表失败：HTTP ${res.status}`)
    const arr = await res.json()
    return (Array.isArray(arr) ? arr : [])
      .filter((it) => it && it.patch && it.type)
      .map((it) => ({
        type: String(it.type),
        patch: String(it.patch),
        mcversion: String(it.mcversion || gv),
        filename: String(it.filename || `OptiFine_${it.mcversion}_${it.type}_${it.patch}.jar`),
        forge: String(it.forge || '').trim(),
        preview: /pre/i.test(String(it.patch))
      }))
      .sort(OptifineInstaller._compare)
  }

  /** 稳定版在前；同为稳定版时按字母 + 数字倒序（最新在最上） */
  static _compare(a, b) {
    if (a.preview !== b.preview) return a.preview ? 1 : -1
    const diff = OptifineInstaller._rank(b) - OptifineInstaller._rank(a)
    return diff !== 0 ? diff : b.patch.localeCompare(a.patch)
  }

  /** 把 H9 / I4 / J2_pre1 这类后缀换算成可比较的数值（字母段越大越新，同字母数字越大越新） */
  static _rank(patch) {
    const m = String(patch).match(/^([A-Za-z]*)(\d*)/)
    const letter = (m?.[1] || '').toUpperCase()
    const num = Number(m?.[2] || 0)
    const letterScore = letter
      .split('')
      .reduce((acc, ch) => acc * 26 + Math.max(1, ch.charCodeAt(0) - 64), 0)
    return letterScore * 1000 + num
  }

  /* ================= 安装 ================= */

  /**
   * @param {{gameVersion:string, type:string, patch:string, forge?:string}} spec
   * @param {(p:{stage:string,stageIndex:number,percent:number,message:string})=>void} report
   * @returns {Promise<{versionId:string, versionDir:string}>}
   */
  async installAsync(spec, report = () => {}, options = {}) {
    const { minecraftRoot = null } = options
    if (minecraftRoot) {
      GamePaths.setMinecraftRoot(minecraftRoot)
    }
    const gameVersion = String(spec?.gameVersion || '').trim()
    const type = String(spec?.type || 'HD_U').trim()
    const patch = String(spec?.patch || '').trim()
    const forge = String(spec?.forge || '').trim()

    if (!gameVersion) throw new Error('未选择游戏版本')
    if (!patch) throw new Error('未选择 OptiFine 版本')

    const editionRelease = `${type}_${patch}`

    // 1) 原版必须就绪（OptiFine 是在原版基础上打补丁）
    report({ stage: 'files', stageIndex: 1, percent: 3, message: '准备原版游戏文件…' })
    const base = new VersionInstaller()
    await base.installAsync(gameVersion, report, { withAssets: false, minecraftRoot })

    // 2) 下载 OptiFine 安装包
    const jarPath = path.join(GamePaths.RuntimeRoot, `optifine-${gameVersion}-${editionRelease}.jar`)
    await fs.mkdir(path.dirname(jarPath), { recursive: true })
    report({ stage: 'files', stageIndex: 1, percent: 8, message: `下载 OptiFine ${editionRelease}…` })
    await this.downloader.downloadAsync(
      `${BMCL_API}/${gameVersion}/${type}/${patch}`,
      jarPath,
      null,
      0,
      null,
      null
    )
    if (!fsSync.existsSync(jarPath)) throw new Error('OptiFine 安装包下载失败')

    // 3) 需要搭配 Forge 的版本，走模组安装路线
    if (forge) {
      return await this._installWithForge(gameVersion, forge, jarPath, editionRelease, report)
    }

    // 4) 原版直装
    return await this._installStandalone(gameVersion, jarPath, editionRelease, report)
  }

  /* ================= 原版直装（optifine.Patcher） ================= */

  async _installStandalone(gameVersion, jarPath, editionRelease, report) {
    const id = `${gameVersion}-Optifine_${editionRelease}`
    const helper = new VersionInstaller()

    // 解出安装包内容，取出 launchwrapper-of
    const extractDir = path.join(GamePaths.RuntimeRoot, `optifine-${id}-files`)
    await fs.rm(extractDir, { recursive: true, force: true }).catch(() => {})
    await fs.mkdir(extractDir, { recursive: true })
    report({ stage: 'files', stageIndex: 1, percent: 16, message: '解析 OptiFine 安装包…' })
    await helper.extractZip(jarPath, extractDir)

    const libraries = []
    const lwVer = await OptifineInstaller._readLaunchWrapperVersion(extractDir)
    if (lwVer) {
      const lwRel = helper.artifactPathFromName(`optifine:launchwrapper-of:${lwVer}`)
      const lwDest = path.join(GamePaths.LibrariesRoot, lwRel)
      await fs.mkdir(path.dirname(lwDest), { recursive: true })
      await fs.copyFile(path.join(extractDir, `launchwrapper-of-${lwVer}.jar`), lwDest)
      libraries.push({ name: `optifine:launchwrapper-of:${lwVer}` })
    } else {
      // 老版本 OptiFine 不自带 launchwrapper，回退到官方 launchwrapper 1.12
      libraries.push({ name: 'net.minecraft:launchwrapper:1.12', url: 'https://libraries.minecraft.net/' })
    }

    // 运行 optifine.Patcher 生成补丁后的 OptiFine jar
    const outJar = path.join(
      GamePaths.LibrariesRoot,
      helper.artifactPathFromName(`optifine:Optifine:${gameVersion}_${editionRelease}`)
    )
    await fs.mkdir(path.dirname(outJar), { recursive: true })
    const mcJar = GamePaths.VersionJarPath(gameVersion)
    if (!fsSync.existsSync(mcJar)) throw new Error('未找到原版客户端 jar，无法安装 OptiFine')

    report({ stage: 'files', stageIndex: 1, percent: 28, message: '生成 OptiFine 补丁文件…' })
    await this._runPatcher(gameVersion, jarPath, mcJar, outJar, report)
    libraries.push({ name: `optifine:Optifine:${gameVersion}_${editionRelease}` })

    // 写入版本 JSON（继承原版，改用 launchwrapper 启动）
    const versionJson = {
      id,
      inheritsFrom: gameVersion,
      type: 'release',
      mainClass: 'net.minecraft.launchwrapper.Launch',
      libraries,
      arguments: { game: ['--tweakClass', 'optifine.OptiFineTweaker'] }
    }
    await fs.mkdir(GamePaths.VersionDir(id), { recursive: true })
    await fs.writeFile(GamePaths.VersionJsonPath(id), JSON.stringify(versionJson, null, 2))

    report({ stage: 'files', stageIndex: 1, percent: 62, message: '补全 OptiFine 依赖…' })
    const installer = new VersionInstaller()
    const out = await installer.installAsync(id, report, { withAssets: true, minecraftRoot })
    return { versionId: id, versionDir: out.versionDir }
  }

  /** 读取安装包里的 launchwrapper-of.txt（缺失或对应 jar 不存在时返回空串） */
  static async _readLaunchWrapperVersion(extractDir) {
    try {
      const txtPath = path.join(extractDir, 'launchwrapper-of.txt')
      if (!fsSync.existsSync(txtPath)) return ''
      const ver = String(await fs.readFile(txtPath, 'utf-8'))
        .trim()
        .split(/\s+/)[0]
      if (!ver) return ''
      if (!fsSync.existsSync(path.join(extractDir, `launchwrapper-of-${ver}.jar`))) return ''
      return ver
    } catch {
      return ''
    }
  }

  /* ================= Forge 搭配（OptiFine 作为模组） ================= */

  async _installWithForge(gameVersion, forge, jarPath, editionRelease, report) {
    const forgeVer = (String(forge).match(/(\d+\.\d+(?:\.\d+){0,2})/) || [])[1] || ''
    if (!forgeVer) throw new Error(`无法解析 OptiFine 所需的 Forge 版本：${forge}`)
    const forgeId = `${gameVersion}-forge-${forgeVer}`

    if (!fsSync.existsSync(GamePaths.VersionJsonPath(forgeId))) {
      report({
        stage: 'files',
        stageIndex: 1,
        percent: 10,
        message: `OptiFine ${editionRelease} 需搭配 Forge ${forgeVer}，正在安装 Forge…`
      })
      const { LoaderInstaller } = await import('./LoaderInstaller.js')
      await new LoaderInstaller().installAsync(
        { loader: 'forge', loaderVersion: forgeVer, gameVersion },
        (p) =>
          report({
            stage: 'files',
            stageIndex: 1,
            percent: Math.min(80, 10 + Math.round((Number(p?.percent) || 0) * 0.7)),
            message: p?.message || `安装 Forge ${forgeVer}…`
          }),
        { minecraftRoot }
      )
    }

    // OptiFine 的 jar 本身就是可被 Forge 识别的模组，直接放进 mods 目录即可
    const modsDir = GamePaths.ModsDirFor(forgeId)
    await fs.mkdir(modsDir, { recursive: true })
    const dest = path.join(modsDir, path.basename(jarPath))
    await fs.copyFile(jarPath, dest)

    report({
      stage: 'files',
      stageIndex: 1,
      percent: 100,
      message: `OptiFine 已作为模组装入 Forge ${forgeVer}`
    })
    return { versionId: forgeId, versionDir: GamePaths.VersionDir(forgeId) }
  }

  /* ================= 运行 optifine.Patcher ================= */

  /**
   * OptiFine 的安装器对 Java 版本比较挑剔（老版本要 Java 8，新版本要 17/21），
   * 这里按目标 MC 版本推荐的主版本排序依次尝试，任何一个成功即返回。
   */
  async _runPatcher(gameVersion, installerJar, mcJar, outJar, report) {
    const candidates = await this._javaCandidates(gameVersion, report)
    let lastErr = null
    for (const javaPath of candidates.slice(0, 4)) {
      try {
        await this._spawnPatcher(javaPath, installerJar, mcJar, outJar)
        return
      } catch (err) {
        lastErr = err
        report({
          stage: 'files',
          stageIndex: 1,
          percent: 32,
          message: `Java ${path.basename(path.dirname(javaPath))} 执行失败，尝试其它版本…`
        })
      }
    }
    throw new Error(`OptiFine 补丁生成失败：${lastErr?.message || lastErr}`)
  }

  _spawnPatcher(javaPath, installerJar, mcJar, outJar) {
    return new Promise((resolve, reject) => {
      const proc = spawn(
        javaPath,
        ['-cp', installerJar, 'optifine.Patcher', mcJar, installerJar, outJar],
        { cwd: path.dirname(installerJar), windowsHide: true }
      )
      let tail = ''
      const onData = (buf) => {
        tail = (tail + buf.toString()).slice(-1200)
      }
      proc.stdout?.on('data', onData)
      proc.stderr?.on('data', onData)
      proc.on('error', reject)
      proc.on('close', (code) => {
        if (code === 0 && fsSync.existsSync(outJar)) return resolve()
        const detail = tail.trim().split('\n').slice(-4).join(' ').slice(0, 300)
        reject(new Error(`Patcher 退出码 ${code}${detail ? `：${detail}` : ''}`))
      })
    })
  }

  /** 按目标 MC 版本推荐的主版本排序候选 Java（差距越小越靠前） */
  async _javaCandidates(gameVersion, report) {
    const preferred = OptifineInstaller.preferredJavaMajor(gameVersion)
    const all = await JavaService.detectAll().catch(() => [])
    const ordered = [...all]
      .sort((a, b) => Math.abs((a.major || 0) - preferred) - Math.abs((b.major || 0) - preferred))
      .map((j) => j.javaPath)
    if (ordered.length) return ordered

    report({ stage: 'files', stageIndex: 1, percent: 14, message: '未检测到 Java，准备自动安装…' })
    try {
      return [await JavaService.ensureJava(preferred, report)]
    } catch (err) {
      throw new Error(`OptiFine 安装需要 Java ${preferred}：${err?.message || err}`)
    }
  }

  /** 目标 MC 版本对应的推荐 Java 主版本 */
  static preferredJavaMajor(gameVersion) {
    const m = String(gameVersion || '').match(/^1\.(\d+)(?:\.(\d+))?/)
    if (!m) return 8
    const minor = Number(m[1])
    const patch = Number(m[2] || 0)
    if (minor > 20 || (minor === 20 && patch >= 5)) return 21
    if (minor >= 17) return 17
    return 8
  }
}

export default OptifineInstaller
