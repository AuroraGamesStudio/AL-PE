import path from 'path'
import fs from 'fs/promises'
import fsSync from 'fs'
import { spawn } from 'child_process'
import { GamePaths } from './GamePaths.js'
import DownloadService from './DownloadService.js'
import VersionService from './VersionService.js'

const IS_WINDOWS = process.platform === 'win32'

/**
 * 按 key 去重，重复项「后出现的覆盖先出现的」并保留首次出现的位置。
 * 用于让版本 JSON 的继承合并保持幂等：同一个库 / 同一条启动参数只保留一份。
 */
function dedupeLast(list, keyOf) {
  const map = new Map()
  for (const item of list) map.set(keyOf(item), item)
  return [...map.values()]
}

/**
 * 完整安装一个 Minecraft 版本：
 *  - 解析版本 JSON（含 inheritsFrom 继承链合并）
 *  - 下载客户端主 jar
 *  - 下载全部 libraries（含按规则筛选、natives 解压）
 *  - 下载资源索引与全部资源对象
 *  - 下载日志配置
 *
 * 所有阶段都会通过 progress 回调上报，供启动器展示进度条。
 */
export class VersionInstaller {
  constructor() {
    this.downloader = new DownloadService()
    this.versions = new VersionService()
  }

  /* ================= 规则判定 ================= */

  static rulesAllow(rules) {
    if (!rules || !rules.length) return true
    let allowed = false
    for (const rule of rules) {
      const action = rule.action === 'disallow' ? false : true
      let matched = true

      if (rule.os) {
        const osName = rule.os.name
        if (osName) {
          const current =
            process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'osx' : 'linux'
          if (osName !== current) matched = false
        }
        if (rule.os.arch && matched) {
          const arch = process.arch === 'arm64' ? 'arm64' : 'x86_64'
          if (!rule.os.arch.includes(arch) && !rule.os.arch.includes(process.arch)) matched = false
        }
        if (rule.os.version && matched) {
          try {
            if (!new RegExp(rule.os.version).test(process.getSystemVersion?.() || '')) matched = false
          } catch {
            /* 忽略非法正则 */
          }
        }
      }

      if (rule.features) {
        for (const key of Object.keys(rule.features)) {
          const want = rule.features[key]
          if (want === true) matched = false // 启动器默认不支持这些特性
        }
      }

      if (matched) allowed = action
    }
    return allowed
  }

  static nativesClassifier() {
    const arch = process.arch === 'arm64' ? 'arm64' : '64'
    return `natives-windows${arch === '64' ? '-${arch}' : ''}`
  }

  /* ================= 版本 JSON 合并 ================= */

  async resolveVersionJson(versionId, seen = new Set()) {
    if (seen.has(versionId)) throw new Error(`版本继承出现循环：${versionId}`)
    seen.add(versionId)

    const json = await this.versions.getVersionDetailAsync(versionId)
    if (!json.inheritsFrom) {
      return { ...json, id: versionId }
    }

    const parent = await this.resolveVersionJson(json.inheritsFrom, seen)

    // 合并：libraries 叠加，其余以子版本为准
    //
    // 重要：installAsync 会把合并结果写回 <versionId>.json，而本函数又从同一个文件读取，
    // 因此合并必须是「幂等」的——否则每次启动都会把父版本内容再叠加一遍，
    // 最终 classpath 膨胀到数万字符，触发 Windows 命令行长度上限（32767）导致启动失败。
    const merged = {
      ...parent,
      ...json,
      id: versionId,
      libraries: dedupeLast(
        [...(parent.libraries || []), ...(json.libraries || [])],
        (lib) => lib?.name || JSON.stringify(lib)
      ),
      arguments: {
        game: dedupeLast(
          [...(parent.arguments?.game || []), ...(json.arguments?.game || [])],
          (arg) => JSON.stringify(arg)
        ),
        jvm: dedupeLast(
          [...(parent.arguments?.jvm || []), ...(json.arguments?.jvm || [])],
          (arg) => JSON.stringify(arg)
        )
      }
    }
    // 保留父版本的资源索引与主 jar 下载信息
    merged.assetIndex = json.assetIndex || parent.assetIndex
    merged.assets = json.assets || parent.assets
    merged.downloads = { ...(parent.downloads || {}), ...(json.downloads || {}) }
    merged.mainClass = json.mainClass || parent.mainClass
    merged.javaVersion = json.javaVersion || parent.javaVersion
    merged.type = json.type || parent.type
    merged.releaseTime = json.releaseTime || parent.releaseTime
    merged.time = json.time || parent.time
    return merged
  }

  /* ================= 并发下载 ================= */

  async downloadAll(items, { concurrency = 8, onProgress = null, label = '补全文件' } = {}) {
    const total = items.length
    if (!total) {
      onProgress?.({ label, done: 0, total: 0, percent: 100 })
      return
    }
    let done = 0
    let index = 0
    let failed = null

    const worker = async () => {
      while (index < total) {
        if (failed) return
        const current = items[index++]
        try {
          await this.downloader.downloadAsync(
            current.url,
            current.dest,
            current.sha1 || null,
            current.size || 0,
            null,
            null
          )
        } catch (err) {
          // 资源对象失败不致命（游戏会自动补），其余记录
          if (!current.optional) failed = err
        }
        done++
        onProgress?.({ label, done, total, percent: Math.round((done / total) * 100) })
      }
    }

    await Promise.all(Array.from({ length: Math.min(concurrency, total) }, worker))
    if (failed) throw failed
  }

  /* ================= 主流程 ================= */

  /**
   * @param {string} versionId
   * @param {(p:{stage:string,stageIndex:number,percent:number,message:string})=>void} report
   */
  async installAsync(versionId, report = () => {}, options = {}) {
    const { withAssets = true, minecraftRoot = null } = options
    // 应用自定义 minecraft 根目录（不写磁盘，仅本次安装生效）
    if (minecraftRoot) {
      GamePaths.setMinecraftRoot(minecraftRoot)
    }

    report({ stage: 'install', stageIndex: 0, percent: 2, message: '准备安装' })

    const version = await this.resolveVersionJson(versionId)

    // 1) 保存合并后的版本 JSON
    const versionDir = GamePaths.VersionDir(versionId)
    await fs.mkdir(versionDir, { recursive: true })
    await fs.writeFile(
      GamePaths.VersionJsonPath(versionId),
      JSON.stringify({ ...version, id: versionId }, null, 2)
    )

    report({ stage: 'install', stageIndex: 0, percent: 5, message: '下载游戏本体' })

    // 2) 客户端主 jar
    const jarPath = GamePaths.VersionJarPath(versionId)
    const clientDownload = version.downloads?.client
    if (clientDownload?.url) {
      await this.downloader.downloadAsync(
        clientDownload.url,
        jarPath,
        clientDownload.sha1 || null,
        clientDownload.size || 0,
        null,
        null
      )
    } else if (version.inheritsFrom) {
      // 继承版本（Forge/Fabric）本身没有 jar，使用父版本 jar
      const parentJar = GamePaths.VersionJarPath(version.inheritsFrom)
      if (fsSync.existsSync(parentJar) && !fsSync.existsSync(jarPath)) {
        await fs.copyFile(parentJar, jarPath).catch(() => {})
      }
    }

    report({ stage: 'install', stageIndex: 0, percent: 8, message: '补全依赖库' })

    // 3) libraries
    const libItems = []
    const nativeItems = []
    for (const lib of version.libraries || []) {
      if (!VersionInstaller.rulesAllow(lib.rules)) continue
      const artifact = lib.downloads?.artifact
      if (artifact?.url) {
        const rel = artifact.path || this.artifactPathFromName(lib.name)
        libItems.push({
          url: artifact.url,
          dest: path.join(GamePaths.LibrariesRoot, rel),
          sha1: artifact.sha1,
          size: artifact.size
        })
      }
      const classifiers = lib.downloads?.classifiers
      if (classifiers) {
        const key = VersionInstaller.nativesClassifier()
        const native = classifiers[key] || classifiers['natives-windows']
        if (native?.url) {
          nativeItems.push({
            url: native.url,
            dest: path.join(GamePaths.LibrariesRoot, native.path || path.basename(native.url)),
            sha1: native.sha1,
            size: native.size,
            extract: lib.extract,
            optional: true
          })
        }
      }
      // 无 downloads 的库（如 fabric）用 maven 坐标推导
      if (!artifact?.url && lib.name && lib.url) {
        const rel = this.artifactPathFromName(lib.name)
        libItems.push({
          url: `${lib.url.replace(/\/$/, '')}/${rel}`,
          dest: path.join(GamePaths.LibrariesRoot, rel),
          optional: true
        })
      }
    }

    await this.downloadAll(libItems, {
      label: '补全依赖库',
      concurrency: 12,
      onProgress: (p) =>
        report({
          stage: 'install',
          stageIndex: 0,
          percent: 8 + Math.round(p.percent * 0.32),
          message: `补全依赖库 ${p.done}/${p.total}`
        })
    })

    // 4) assets
    if (withAssets && version.assetIndex?.url) {
      report({ stage: 'install', stageIndex: 0, percent: 42, message: '读取资源索引' })
      const indexDir = path.join(GamePaths.AssetsRoot, 'indexes')
      await fs.mkdir(indexDir, { recursive: true })
      const indexPath = path.join(indexDir, `${version.assetIndex.id}.json`)
      await this.downloader.downloadAsync(
        version.assetIndex.url,
        indexPath,
        version.assetIndex.sha1 || null,
        version.assetIndex.size || 0,
        null,
        null
      )

      const indexJson = JSON.parse(await fs.readFile(indexPath, 'utf-8'))
      const objectsDir = path.join(GamePaths.AssetsRoot, 'objects')
      const assetItems = Object.values(indexJson.objects || {}).map((obj) => {
        const hash = obj.hash
        return {
          url: `https://resources.download.minecraft.net/${hash.slice(0, 2)}/${hash}`,
          dest: path.join(objectsDir, hash.slice(0, 2), hash),
          sha1: hash,
          size: obj.size,
          optional: true
        }
      })
      await this.downloadAll(assetItems, {
        label: '补全资源文件',
        concurrency: 24,
        onProgress: (p) =>
          report({
            stage: 'install',
            stageIndex: 0,
            percent: 42 + Math.round(p.percent * 0.5),
            message: `补全资源文件 ${p.done}/${p.total}`
          })
      })
    }

    // 5) logging 配置
    const loggingFile = version.logging?.client?.file
    if (loggingFile?.url) {
      const logPath = path.join(GamePaths.AssetsRoot, 'log_configs', loggingFile.id)
      await this.downloader
        .downloadAsync(loggingFile.url, logPath, loggingFile.sha1 || null, loggingFile.size || 0, null, null)
        .catch(() => {})
    }

    // 6) 解压 natives
    report({ stage: 'extract', stageIndex: 1, percent: 94, message: '解压文件' })
    const nativesDir = GamePaths.NativesDir(versionId)
    await fs.mkdir(nativesDir, { recursive: true })
    for (const item of nativeItems) {
      try {
        await this.extractZip(item.dest, nativesDir, item.extract?.exclude || [])
      } catch {
        /* natives 解压失败不阻断 */
      }
    }

    report({ stage: 'extract', stageIndex: 1, percent: 100, message: '安装完成' })

    // 7) 创建游戏实例目录与 mods 文件夹
    //    版本隔离开启时游戏目录为 .minecraft/instances/<id>，
    //    这里确保安装完成后就存在 mods 目录，玩家可以直接放入模组。
    try {
      await fs.mkdir(GamePaths.ModsDirFor(versionId), { recursive: true })
    } catch {
      /* 目录创建失败不影响安装结果 */
    }

    return { version, versionDir }
  }

  artifactPathFromName(name) {
    // group:artifact:version[:classifier][@ext]
    const [coords, ext = 'jar'] = String(name).split('@')
    const parts = coords.split(':')
    const [group, artifact, ver, classifier] = parts
    const file = `${artifact}-${ver}${classifier ? '-' + classifier : ''}.${ext}`
    return `${group.replace(/\./g, '/')}/${artifact}/${ver}/${file}`
  }

  async extractZip(zipPath, destDir, exclude = []) {
    if (!fsSync.existsSync(zipPath)) return
    if (!IS_WINDOWS) return
    await new Promise((resolve, reject) => {
      const args = ['-xf', zipPath, '-C', destDir]
      const proc = spawn('tar', args, { windowsHide: true })
      proc.on('error', reject)
      proc.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`解压失败(${code})`))))
    })
    // 移除 META-INF（避免签名冲突）
    if (!exclude.includes('META-INF/')) {
      await fs.rm(path.join(destDir, 'META-INF'), { recursive: true, force: true }).catch(() => {})
    }
  }
}

export default VersionInstaller
