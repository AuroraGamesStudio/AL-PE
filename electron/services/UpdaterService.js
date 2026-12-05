import fs from 'fs/promises'
import path from 'path'
import { spawn } from 'child_process'
import { GamePaths } from './GamePaths.js'

/**
 * 启动器自动更新（适配便携版 exe）。
 *
 * 便携版无法使用 electron-updater，这里使用仓库内置的更新源 update.json：
 * {
 *   "latest": {
 *     "version": "1.0.1.3",
 *     "notes": ["更新说明"],
 *     "downloads": { "windows": { "url": "...exe", "sha1": "…", "size": 123 } }
 *   }
 * }
 * 同时兼容旧版扁平格式 { version, notes, url, sha1, size, mandatory }。
 *
 * 读取时优先走镜像，最后回退 GitHub 官方；流程：
 * 检查 → 下载到 <LauncherRoot>/updates/ → 生成替换脚本并重启。
 */
export class UpdaterService {
  /** 内置更新源（仓库根目录 update.json） */
  static DEFAULT_FEED_URL = 'https://raw.githubusercontent.com/AuroraGamesStudio/Allay-Launcher/main/update.json'

  /** GitHub 直连不稳定时的镜像前缀（客户端先走镜像，最后回退官方） */
  static FEED_MIRRORS = ['https://gh-proxy.org/', 'https://gh-proxy.com/']

  static get UpdateDir() {
    return path.join(GamePaths.LauncherRoot, 'updates')
  }

  static async fetchFeedJson(url) {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'AllayLauncher/1.0', Accept: 'application/json' },
      signal: AbortSignal.timeout(12000)
    })
    if (!res.ok) throw new Error(`更新源返回 HTTP ${res.status}`)
    return res.json()
  }

  /** 读取更新源：GitHub 地址先尝试镜像，最后官方兜底 */
  static async readFeed(feedUrl) {
    const url = String(feedUrl || '').trim() || UpdaterService.DEFAULT_FEED_URL
    if (!/^https?:\/\//i.test(url)) throw new Error('更新源地址无效')
    const useMirrors = /^https:\/\/(raw\.githubusercontent\.com|github\.com)\//i.test(url)
    const candidates = useMirrors ? [...UpdaterService.FEED_MIRRORS.map((prefix) => prefix + url), url] : [url]
    let lastError = null
    for (const candidate of candidates) {
      try {
        return await this.fetchFeedJson(candidate)
      } catch (err) {
        lastError = err
      }
    }
    throw lastError || new Error('检查更新失败')
  }

  /** 版本号比较：a > b 返回 1，相等 0，小于 -1 */
  static compareVersion(a, b) {
    const pa = String(a || '').replace(/^v/i, '').split(/[.\-+]/).map((x) => parseInt(x, 10) || 0)
    const pb = String(b || '').replace(/^v/i, '').split(/[.\-+]/).map((x) => parseInt(x, 10) || 0)
    const len = Math.max(pa.length, pb.length)
    for (let i = 0; i < len; i++) {
      const x = pa[i] || 0
      const y = pb[i] || 0
      if (x > y) return 1
      if (x < y) return -1
    }
    return 0
  }

  /**
   * 检查更新。
   * @param {{feedUrl:string, currentVersion:string}} opts
   */
  static async check(opts = {}) {
    const { feedUrl = '', currentVersion = '0.0.0' } = opts
    try {
      const data = await this.readFeed(feedUrl)
      // 新格式：{ latest: { version, notes, downloads } }；旧格式为扁平字段
      const info = data && typeof data.latest === 'object' && data.latest ? data.latest : data
      const latest = String(info?.version || '').trim()
      if (!latest) return { success: false, error: '更新源缺少 version 字段' }
      const notesRaw = info.notes
      const notes = Array.isArray(notesRaw) ? notesRaw.join('\n') : String(notesRaw || '')
      const windows = info?.downloads?.windows
      const win = windows && windows.url
        ? windows
        : (info?.url ? { url: info.url, sha1: info.sha1, size: info.size } : null)
      const platformAvailable = !!(win && win.url)
      const newer = this.compareVersion(latest, currentVersion) > 0
      return {
        success: true,
        configured: true,
        currentVersion,
        latest,
        hasUpdate: newer && platformAvailable,
        platformAvailable,
        notes,
        url: win?.url || '',
        sha1: win?.sha1 || null,
        size: win?.size || 0,
        mandatory: !!(info.mandatory ?? data.mandatory)
      }
    } catch (err) {
      return { success: false, error: err?.message || '检查更新失败' }
    }
  }

  /**
   * 下载更新包。
   * @param {{url:string, sha1?:string, size?:number, version:string, onProgress?:Function}} opts
   */
  static async download(opts = {}) {
    const { url, sha1 = null, size = 0, version = '', onProgress = () => {} } = opts
    if (!url) return { success: false, error: '缺少下载地址' }
    await fs.mkdir(this.UpdateDir, { recursive: true })
    const safeVersion = String(version || 'latest').replace(/[^\w.\-]/g, '_')
    const dest = path.join(this.UpdateDir, `Allay-Launcher-${safeVersion}.exe`)

    const { DownloadService } = await import('./DownloadService.js')
    const svc = new DownloadService()
    await svc.downloadAsync(url, dest, sha1, size, (p) => {
      const pct = p.total > 0 ? Math.round((p.done / p.total) * 100) : 0
      onProgress({ percent: pct, done: p.done, total: p.total })
    })
    return { success: true, file: dest, version }
  }

  /**
   * 安装已下载的更新包：生成替换脚本，退出当前进程并重启。
   * @param {{file:string}} opts
   */
  static async install(opts = {}) {
    const { file } = opts
    if (!file) return { success: false, error: '缺少更新包路径' }
    try {
      await fs.access(file)
    } catch {
      return { success: false, error: '更新包不存在，请重新下载' }
    }

    const target = process.execPath
    if (process.platform !== 'win32') {
      return { success: false, error: '当前平台不支持自动替换，请手动更新', file, target }
    }

    const script = path.join(this.UpdateDir, 'apply-update.bat')
    const pid = process.pid
    // 等待当前进程退出 → 覆盖 exe → 重新启动 → 删除自身
    const bat = [
      '@echo off',
      'chcp 65001 >nul',
      'setlocal',
      ':waitloop',
      `tasklist /FI "PID eq ${pid}" 2>nul | find "${pid}" >nul`,
      'if not errorlevel 1 (',
      '  timeout /t 1 /nobreak >nul',
      '  goto waitloop',
      ')',
      `copy /y "${file}" "${target}" >nul`,
      `start "" "${target}"`,
      `del "%~f0"`,
      'endlocal'
    ].join('\r\n')
    await fs.writeFile(script, bat, 'utf8')

    const child = spawn('cmd.exe', ['/c', script], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true
    })
    child.unref()

    return { success: true, script, file, target }
  }

  /** 清理已下载的更新包 */
  static async cleanup() {
    try {
      await fs.rm(this.UpdateDir, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
    return { success: true }
  }
}

export default UpdaterService
