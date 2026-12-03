import path from 'path'
import fs from 'fs/promises'
import fsSync from 'fs'
import { GamePaths } from './GamePaths.js'

/**
 * 管理 authlib-injector：第三方（Yggdrasil / LittleSkin）登录要在游戏内生效，
 * 必须通过 -javaagent 把 authlib-injector.jar 注入游戏进程，并传入认证服务器地址。
 *
 * 与 PCL / 原 C# 实现一致：Jar 统一存放在 启动器数据目录/runtime/authlib-injector.jar。
 */
export class AuthlibInjectorService {
  /** 本启动器存放 authlib-injector 的路径。 */
  static get JarPath() {
    return path.join(GamePaths.RuntimeRoot, 'authlib-injector.jar')
  }

  /** 官方提供的“最新版本”清单地址。 */
  static get LatestJson() {
    return 'https://authlib-injector.yushi.moe/artifact/latest.json'
  }

  /** 正常 jar 约 1.5MB，低于该阈值视为损坏 / 下载未完成。 */
  static get MinJarSize() {
    return 64 * 1024
  }

  /**
   * 校验本地 jar 是否为可用的 ZIP/JAR 文件。
   * 说明：authlib-injector 是「与 Minecraft 版本无关」的通用 javaagent，
   * 不需要按 MC 版本分别下载；真正需要保证的是「本地 jar 没有损坏 / 下载未完成」。
   * 之前只要文件存在就直接复用，一旦残留了 0 字节或半截文件，注入会静默失败。
   */
  static isValidJar(file) {
    try {
      const st = fsSync.statSync(file)
      if (!st.isFile() || st.size < this.MinJarSize) return false
      const fd = fsSync.openSync(file, 'r')
      try {
        const buf = Buffer.alloc(4)
        fsSync.readSync(fd, buf, 0, 4, 0)
        // ZIP 魔数：PK\x03\x04
        return buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04
      } finally {
        fsSync.closeSync(fd)
      }
    } catch {
      return false
    }
  }

  /**
   * 确保 authlib-injector.jar 存在且完好，返回其路径。
   * @param {object|null} downloader DownloadService 实例（可空，为空时内部创建）
   * @param {(msg:string)=>void|null} status 进度回调
   * @param {AbortController|null} ct
   * @param {boolean} force 为 true 时忽略本地缓存，强制重新下载最新版
   */
  static async ensureAsync(downloader = null, status = null, ct = null, force = false) {
    if (!force && this.isValidJar(this.JarPath)) return this.JarPath

    status?.('下载 authlib-injector…')

    let url = ''
    try {
      const res = await fetch(this.LatestJson, {
        headers: { 'User-Agent': 'AllayLauncher/1.0', Accept: 'application/json' },
        signal: ct?.signal
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = await res.json()
      url = data?.download_url || ''
    } catch (err) {
      // 网络失败时，若本地已有（哪怕是旧版）可用 jar，则降级复用，保证游戏仍能启动
      if (this.isValidJar(this.JarPath)) return this.JarPath
      throw new Error(`无法获取 authlib-injector 下载地址：${err?.message || err}`)
    }
    if (!url) {
      if (this.isValidJar(this.JarPath)) return this.JarPath
      throw new Error('无法获取 authlib-injector 下载地址。')
    }

    await fs.mkdir(path.dirname(this.JarPath), { recursive: true })

    const dl =
      downloader ||
      new (await import('./DownloadService.js')).default()

    // 先下到临时文件，校验通过后再原子替换，避免半截文件被当成可用 jar
    const tmpPath = `${this.JarPath}.tmp`
    try {
      await dl.downloadAsync(url, tmpPath, null, 0, null, ct)
      if (!this.isValidJar(tmpPath)) throw new Error('下载的 authlib-injector 文件不完整')
      await fs.rename(tmpPath, this.JarPath)
    } catch (err) {
      await fs.rm(tmpPath, { force: true }).catch(() => {})
      if (this.isValidJar(this.JarPath)) return this.JarPath
      throw err
    }
    return this.JarPath
  }

  /**
   * 为第三方认证生成需要附加的 JVM 参数：
   *   -javaagent:<jar>=<apiRoot>
   * @param {object|null} downloader
   * @param {string} apiRoot Yggdrasil 认证根地址
   * @param {(msg:string)=>void|null} status
   * @param {AbortController|null} ct
   */
  static async buildJavaAgentArgAsync(downloader, apiRoot, status = null, ct = null) {
    const jar = await this.ensureAsync(downloader, status, ct)
    const root = String(apiRoot || '').trim().replace(/\/+$/, '')
    return `-javaagent:${jar}=${root}`
  }
}

export default AuthlibInjectorService
