import { spawn } from 'child_process'
import path from 'path'
import fs from 'fs/promises'
import fsSync from 'fs'
import { GamePaths } from './GamePaths.js'
import DownloadService from './DownloadService.js'

const IS_WINDOWS = process.platform === 'win32'

/** 从版本字符串中解析主版本号（兼容 1.8.0_401 与 17.0.8） */
export function parseMajorVersion(versionText) {
  const text = String(versionText || '')
  const modern = text.match(/\b(?:version\s+)?["']?(\d+)(?:\.(\d+))?/)
  if (!modern) return 0
  let major = parseInt(modern[1], 10) || 0
  // 1.8 / 1.7 这种老格式
  if (major === 1 && modern[2]) major = parseInt(modern[2], 10) || 0
  return major
}

/**
 * 探测 Java 运行时，并在缺失时自动下载安装（PCL 风格）
 */
export class JavaService {
  static downloader = null

  static _dl() {
    if (!this.downloader) this.downloader = new DownloadService()
    return this.downloader
  }

  static async detectAll() {
    const candidates = new Set()

    // JAVA_HOME
    const javaHome = process.env.JAVA_HOME
    if (javaHome) candidates.add(path.join(javaHome, 'bin', 'java.exe'))

    // PATH
    const pathVar = process.env.PATH || ''
    for (const dir of pathVar.split(path.delimiter)) {
      if (!dir) continue
      try {
        const javaPath = path.join(dir, 'java.exe')
        const stat = await fs.stat(javaPath).catch(() => null)
        if (stat?.isFile()) candidates.add(javaPath)
      } catch {
        /* 忽略非法路径 */
      }
    }

    // 常见安装目录 + 启动器自带运行时目录
    const commonPaths = [
      'C:\\Program Files\\Java',
      'C:\\Program Files (x86)\\Java',
      'C:\\Program Files\\Eclipse Adoptium',
      'C:\\Program Files\\Microsoft',
      'C:\\Program Files\\Zulu',
      'C:\\Program Files\\BellSoft',
      'C:\\Program Files\\Amazon Corretto',
      GamePaths.RuntimeRoot
    ]
    for (const root of commonPaths) {
      try {
        if (!fsSync.existsSync(root)) continue
        const entries = await fs.readdir(root, { recursive: true, withFileTypes: true }).catch(() => [])
        for (const entry of entries) {
          if (entry.name === 'java.exe' || entry.name === 'java') {
            const base = entry.parentPath || entry.path || ''
            candidates.add(path.join(base, entry.name))
          }
        }
      } catch {
        /* 忽略 */
      }
    }

    // 验证每个候选
    const results = []
    const seen = new Set()
    for (const javaPath of candidates) {
      if (seen.has(javaPath)) continue
      seen.add(javaPath)
      try {
        const version = await this.getJavaVersion(javaPath)
        results.push({ javaPath, version, major: parseMajorVersion(version) })
      } catch {
        /* 无效 Java */
      }
    }
    // 主版本从大到小排序，优先使用新版本
    results.sort((a, b) => b.major - a.major)
    return results
  }

  static async getJavaVersion(javaPath) {
    return new Promise((resolve, reject) => {
      const proc = spawn(javaPath, ['-XshowSettings:properties', '-version'], { windowsHide: true })
      let output = ''
      proc.stdout?.on('data', (data) => {
        output += data.toString()
      })
      proc.stderr.on('data', (data) => {
        output += data.toString()
      })
      proc.on('close', (code) => {
        if (code === 0) {
          // openjdk version "17.0.8" / java version "1.8.0_401"
          const match =
            output.match(/openjdk version "([^"]+)"/) || output.match(/java version "([^"]+)"/)
          resolve(match ? match[1] : 'unknown')
        } else {
          reject(new Error(`Java version check failed: ${javaPath}`))
        }
      })
      proc.on('error', reject)
    })
  }

  /**
   * 找到满足要求主版本号的 Java；找不到返回 null
   */
  static async findSuitableJava(requiredVersion) {
    const required = parseMajorVersion(requiredVersion) || 17
    const all = await this.detectAll()
    const exact = all.find((j) => j.major >= required)
    return exact || null
  }

  /** 精确按主版本号查找（用于判断是否需要补装） */
  static async hasJavaFor(requiredVersion) {
    return (await this.findSuitableJava(requiredVersion)) !== null
  }

  /**
   * 确保存在满足要求的 Java；缺失时自动下载安装。
   * @param {number} majorVersion 需要的 Java 主版本（8 / 17 / 21）
   * @param {(p:{percent:number,message:string,stage?:string,stageIndex?:number})=>void} report
   * @returns {Promise<string>} java.exe 绝对路径
   */
  static async ensureJava(majorVersion, report = () => {}) {
    const required = Number(majorVersion) || 17

    const existing = await this.findSuitableJava(required)
    if (existing) {
      report({ percent: 100, message: `已找到 Java ${existing.version}`, stageIndex: 1, stage: 'files' })
      return existing.javaPath
    }

    report({ percent: 2, message: `未检测到 Java ${required}，准备自动安装`, stageIndex: 1, stage: 'files' })

    const targetDir = path.join(GamePaths.RuntimeRoot, `java-${required}`)
    await fs.mkdir(targetDir, { recursive: true })

    const archive = await this._resolveDownloadUrl(required)
    const zipPath = path.join(GamePaths.RuntimeRoot, archive.name)

    report({ percent: 6, message: `开始下载 Java ${required}（${(archive.size / 1048576).toFixed(0)} MB）`, stageIndex: 1, stage: 'files' })

    await this._dl().downloadAsync(
      archive.url,
      zipPath,
      null,
      archive.size || 0,
      (p) => {
        const pct = p.total > 0 ? Math.min(100, Math.round((p.done / p.total) * 100)) : 0
        report({
          percent: 6 + Math.round(pct * 0.62),
          message: `下载 Java ${required} ${pct}%`,
          stageIndex: 1,
          stage: 'files'
        })
      },
      null
    )

    report({ percent: 70, message: '解压 Java 运行时', stageIndex: 2, stage: 'extract' })
    await this._extractZip(zipPath, targetDir)

    report({ percent: 92, message: '校验 Java 可执行文件', stageIndex: 2, stage: 'extract' })
    const javaExe = await this._locateJavaExe(targetDir)
    if (!javaExe) throw new Error('Java 安装失败：未找到 java.exe')

    // 校验可运行
    await this.getJavaVersion(javaExe).catch(() => {
      throw new Error('Java 安装后无法运行，请手动在设置中指定 Java 路径')
    })

    await fs.rm(zipPath, { force: true }).catch(() => {})
    report({ percent: 100, message: 'Java 安装完成', stageIndex: 2, stage: 'extract' })
    return javaExe
  }

  /** 通过 Adoptium API 解析下载地址，失败时回退到 Mojang 官方 Java 运行时 */
  static async _resolveDownloadUrl(majorVersion) {
    const arch = process.arch === 'arm64' ? 'aarch64' : 'x64'
    const osName = IS_WINDOWS ? 'windows' : process.platform === 'darwin' ? 'mac' : 'linux'
    const api =
      `https://api.adoptium.net/v3/assets/latest/${majorVersion}/hotspot` +
      `?architecture=${arch}&image_type=jre&os=${osName}&vendor=eclipse`

    try {
      const res = await fetch(api, { headers: { Accept: 'application/json' } })
      if (res.ok) {
        const list = await res.json()
        const pkg = list?.[0]?.binary?.package
        if (pkg?.link) {
          return { url: pkg.link, name: pkg.name || `java-${majorVersion}.zip`, size: pkg.size || 0 }
        }
      }
    } catch {
      /* 回退 */
    }

    // 回退：Mojang 官方 Java 运行时清单
    const mojang = await this._resolveMojangRuntime(majorVersion)
    if (mojang) return mojang

    throw new Error(`无法获取 Java ${majorVersion} 的下载地址，请检查网络后重试`)
  }

  static async _resolveMojangRuntime(majorVersion) {
    const ALL =
      'https://launchermeta.mojang.com/v1/products/java-runtime/2ec0cc96c44e5a76b9c8b7c39df7210883d12871/all.json'
    const platform = IS_WINDOWS ? 'windows-x64' : process.platform === 'darwin' ? 'mac-os' : 'linux'
    const component =
      majorVersion >= 17
        ? 'java-runtime-gamma'
        : majorVersion >= 16
          ? 'java-runtime-alpha'
          : 'jre-legacy'
    try {
      const res = await fetch(ALL)
      if (!res.ok) return null
      const data = await res.json()
      const entry = data?.[platform]?.[component]?.[0]?.manifest
      if (!entry?.url) return null
      // Mojang 运行时是逐文件清单，这里返回清单地址由调用方识别
      return { url: entry.url, name: `${component}-manifest.json`, size: entry.size || 0, mojangManifest: true }
    } catch {
      return null
    }
  }

  static async _extractZip(zipPath, destDir) {
    await new Promise((resolve, reject) => {
      const proc = spawn('tar', ['-xf', zipPath, '-C', destDir], { windowsHide: true })
      proc.on('error', reject)
      proc.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`解压 Java 失败(${code})`))))
    })
  }

  static async _locateJavaExe(root) {
    const direct = path.join(root, 'bin', 'java.exe')
    if (fsSync.existsSync(direct)) return direct

    const entries = await fs.readdir(root, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const nested = path.join(root, entry.name, 'bin', 'java.exe')
      if (fsSync.existsSync(nested)) return nested
      const deeper = await this._locateJavaExe(path.join(root, entry.name))
      if (deeper) return deeper
    }
    return null
  }
}

export default JavaService
