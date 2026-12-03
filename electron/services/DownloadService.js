import https from 'https'
import http from 'http'
import fs from 'fs/promises'
import fsSync from 'fs'
import crypto from 'crypto'
import os from 'os'
import path from 'path'
import { fileURLToPath } from 'url'
import { MirrorService } from './MirrorService.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

/** 分片下载的最小文件大小（低于此值走单连接，避免小文件多线程反而更慢） */
const MIN_CHUNK_SIZE = 100 * 1024
/** 每个分片的最小大小，避免碎片过多 */
const MIN_PART_SIZE = 64 * 1024

/**
 * 下载控制令牌：支持取消 / 暂停 / 继续 / 限速。
 * 通过 fetch 的 signal 实现取消，通过读取循环中的 await 门闸实现真正的暂停与限速
 * （暂停时不读取流，TCP 背压会让服务器暂停发送，不浪费流量）。
 */
export class DownloadControl {
  constructor() {
    this.aborted = false
    this.paused = false
    /** 每秒允许的字节数，0 表示不限速 */
    this.rateLimit = 0
    this._ac = new AbortController()
    this.signal = this._ac.signal
    this._waiters = []
    this._throttleStart = 0
    this._throttleBytes = 0
  }

  /** 取消下载（不可恢复） */
  abort() {
    this.aborted = true
    this.paused = false
    this._flush()
    try {
      this._ac.abort()
    } catch {
      /* ignore */
    }
  }

  /** 暂停下载 */
  pause() {
    if (this.aborted) return
    this.paused = true
  }

  /** 继续下载 */
  resume() {
    if (this.aborted) return
    this.paused = false
    this._flush()
  }

  /** 设置限速（字节/秒），0 表示不限速 */
  setRateLimit(bytesPerSec) {
    this.rateLimit = Math.max(0, Number(bytesPerSec) || 0)
    this._throttleStart = Date.now()
    this._throttleBytes = 0
  }

  _flush() {
    const waiters = this._waiters
    this._waiters = []
    for (const resolve of waiters) resolve()
  }

  /** 暂停门闸：暂停时挂起，取消时抛错 */
  async gate() {
    if (this.aborted) throw new Error('Download cancelled')
    while (this.paused && !this.aborted) {
      await new Promise((resolve) => this._waiters.push(resolve))
    }
    if (this.aborted) throw new Error('Download cancelled')
  }

  /** 限速：按累计字节与耗时进行节流 */
  async throttle(bytes) {
    if (!this.rateLimit) return
    const now = Date.now()
    if (!this._throttleStart) {
      this._throttleStart = now
      this._throttleBytes = 0
    }
    this._throttleBytes += bytes
    const elapsed = now - this._throttleStart
    const expected = (this._throttleBytes / this.rateLimit) * 1000
    if (expected > elapsed) {
      await new Promise((resolve) => setTimeout(resolve, Math.min(1000, Math.ceil(expected - elapsed))))
    }
    if (Date.now() - this._throttleStart > 1000) {
      this._throttleStart = Date.now()
      this._throttleBytes = 0
    }
  }
}

/**
 * 下载文件到本地，支持 SHA1/大小校验、多线程（分片）下载、自动重试。
 * 与 PCL 一致：对支持 Range 的服务器启用多线程分片下载，显著提速。
 */
export class DownloadService {
  constructor(httpClient = null, threads = 0) {
    this.httpClient = httpClient
    // 默认按 CPU 核心数取 4~16 线程（提高上限以提升下载速度）
    this.threads = threads > 0 ? threads : Math.min(16, Math.max(4, os.cpus()?.length || 4))
  }

  static createClient() {
    // Node.js 原生 HTTP 客户端
    return {
      get: (url, options = {}) => new Promise((resolve, reject) => {
        const client = url.startsWith('https') ? https : http
        const parsed = new URL(url)
        const reqOptions = {
          hostname: parsed.hostname,
          port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
          path: parsed.pathname + parsed.search,
          method: 'GET',
          headers: {
            'User-Agent': 'AllayLauncher/1.0',
            ...options.headers
          }
        }
        const req = client.request(reqOptions, (res) => {
          if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
            resolve({ redirect: res.headers.location, statusCode: res.statusCode })
          } else {
            resolve(res)
          }
        })
        req.on('error', reject)
        req.setTimeout(30000, () => {
          req.destroy(new Error('Request timeout'))
        })
      }),
      post: (url, body, options = {}) => new Promise((resolve, reject) => {
        const client = url.startsWith('https') ? https : http
        const parsed = new URL(url)
        const reqOptions = {
          hostname: parsed.hostname,
          port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
          path: parsed.pathname + parsed.search,
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'User-Agent': 'AllayLauncher/1.0',
            ...options.headers
          }
        }
        const req = client.request(reqOptions, (res) => resolve(res))
        req.on('error', reject)
        req.write(body)
        req.end()
      })
    }
  }

  /**
   * 下载 url 到 dest。跳过判断优先级：文件大小匹配 > SHA1 匹配
   */
  async downloadAsync(url, dest, sha1 = null, size = 0, progress = null, ct = null) {
    // 快速跳过：大小匹配即信任
    try {
      const stat = await fs.stat(dest)
      if (size > 0 && stat.size === size) return
      if (size <= 0 && sha1) {
        const currentSha1 = await this.computeSha1(dest)
        if (currentSha1.toLowerCase() === sha1.toLowerCase()) return
      }
    } catch {
      // 文件不存在，继续下载
    }

    const mirrored = MirrorService.rewrite(url)
    const candidates = mirrored === url ? [url] : [mirrored, url]
    const maxRetries = 2

    let lastError = null
    for (const candidateUrl of candidates) {
      for (let attempt = 1; attempt <= maxRetries; attempt++) {
        try {
          await this.downloadOnce(candidateUrl, dest, sha1, size, progress, ct)
          return
        } catch (err) {
          lastError = err
          if (ct?.aborted) throw new Error('Download cancelled')
        }
      }
    }
    throw lastError
  }

  /**
   * 单次下载：优先多线程分片，服务器不支持 Range 时回退单连接。
   */
  async downloadOnce(url, dest, sha1, size = 0, progress = null, ct = null) {
    const destDir = path.dirname(dest)
    await fs.mkdir(destDir, { recursive: true })

    // 已知是小文件时无需探测，直接单连接下载（避免多余的一次请求）
    if (size > 0 && size < MIN_CHUNK_SIZE) {
      await this._downloadSingle(url, dest, size, progress, ct)
      if (sha1) {
        const computed = await this.computeSha1(dest)
        if (computed.toLowerCase() !== sha1.toLowerCase()) {
          await fs.unlink(dest).catch(() => {})
          throw new Error(`SHA1 mismatch for ${dest}`)
        }
      }
      return
    }

    // 探测是否支持 Range，以及文件总大小
    let probe = { range: false, total: 0 }
    try {
      probe = await this._probe(url, ct)
    } catch (err) {
      // 探测失败（如服务器不支持 Range 探测）时直接走单连接
      if (ct?.aborted) throw err
      probe = { range: false, total: 0 }
    }

    const total = probe.total
    const useParallel =
      probe.range &&
      total >= MIN_CHUNK_SIZE &&
      this.threads > 1 &&
      Math.floor(total / this.threads) >= MIN_PART_SIZE

    if (useParallel) {
      await this._downloadParallel(url, dest, total, progress, ct)
    } else {
      await this._downloadSingle(url, dest, total, progress, ct)
    }

    // SHA1 校验
    if (sha1) {
      const computed = await this.computeSha1(dest)
      if (computed.toLowerCase() !== sha1.toLowerCase()) {
        await fs.unlink(dest).catch(() => {})
        throw new Error(`SHA1 mismatch for ${dest}`)
      }
    }
  }

  /* ================= 探测 ================= */

  async _probe(url, ct) {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'AllayLauncher/1.0', Range: 'bytes=0-0' },
      signal: ct?.signal
    })
    if (!res.ok && res.status !== 206) {
      if (res.status === 404 || res.status === 403) {
        throw new Error(`File not found (HTTP ${res.status}): ${url}`)
      }
      throw new Error(`HTTP ${res.status}: ${url}`)
    }

    let range = false
    let total = 0
    if (res.status === 206) {
      range = true
      const cr = res.headers.get('content-range') || ''
      const m = cr.match(/\/(\d+)\s*$/)
      total = m ? parseInt(m[1], 10) : parseInt(res.headers.get('content-length') || '0', 10) || 0
    } else {
      range = String(res.headers.get('accept-ranges') || '').toLowerCase() === 'bytes'
      total = parseInt(res.headers.get('content-length') || '0', 10) || 0
    }

    try {
      await res.body?.cancel()
    } catch {
      /* ignore */
    }
    return { range, total, status: res.status }
  }

  /* ================= 单连接下载 ================= */

  async _downloadSingle(url, dest, knownTotal, progress, ct) {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'AllayLauncher/1.0' },
      signal: ct?.signal
    })
    if (!res.ok) {
      if (res.status === 404 || res.status === 403) {
        throw new Error(`File not found (HTTP ${res.status}): ${url}`)
      }
      throw new Error(`HTTP ${res.status}: ${url}`)
    }

    const total = knownTotal || parseInt(res.headers.get('content-length') || '0', 10) || 0
    const fh = await fs.open(dest, 'w')
    let downloaded = 0
    try {
      const reader = res.body.getReader()
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        if (ct?.aborted) throw new Error('Download cancelled')
        if (ct?.gate) await ct.gate()
        await fh.write(value)
        downloaded += value.length
        if (progress) progress({ done: downloaded, total })
        if (ct?.throttle) await ct.throttle(value.length)
      }
    } finally {
      await fh.close()
    }
  }

  /* ================= 多线程分片下载 ================= */

  async _downloadParallel(url, dest, total, progress, ct) {
    const count = this.threads
    const partSize = Math.ceil(total / count)
    const ranges = []
    for (let i = 0; i < count; i++) {
      const start = i * partSize
      const end = Math.min(total - 1, start + partSize - 1)
      if (start > end) break
      ranges.push({ start, end })
    }

    const fh = await fs.open(dest, 'w')
    const doneArr = new Array(ranges.length).fill(0)
    const report = () => {
      if (!progress) return
      let sum = 0
      for (const n of doneArr) sum += n
      progress({ done: sum, total })
    }

    try {
      await Promise.all(
        ranges.map((r, idx) => this._downloadRangeWithRetry(url, fh, r, (n) => {
          doneArr[idx] = n
          report()
        }, ct))
      )
    } finally {
      await fh.close()
    }
  }

  async _downloadRangeWithRetry(url, fh, range, onBytes, ct) {
    let lastError = null
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await this._downloadRange(url, fh, range, onBytes, ct)
        return
      } catch (err) {
        lastError = err
        if (ct?.aborted) throw new Error('Download cancelled')
        onBytes(0)
      }
    }
    throw lastError
  }

  async _downloadRange(url, fh, { start, end }, onBytes, ct) {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'AllayLauncher/1.0', Range: `bytes=${start}-${end}` },
      signal: ct?.signal
    })
    if (res.status !== 206 && res.status !== 200) {
      throw new Error(`HTTP ${res.status}: ${url}`)
    }

    const expect = end - start + 1
    const reader = res.body.getReader()
    let pos = start
    let got = 0
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (ct?.aborted) throw new Error('Download cancelled')
      if (ct?.gate) await ct.gate()
      await fh.write(value, 0, value.length, pos)
      pos += value.length
      got += value.length
      onBytes(got)
      if (ct?.throttle) await ct.throttle(value.length)
    }

    if (got !== expect) {
      throw new Error(`Range incomplete: expected ${expect} got ${got}`)
    }
  }

  /* ================= 校验 ================= */

  async computeSha1(filePath) {
    return new Promise((resolve, reject) => {
      const hash = crypto.createHash('sha1')
      const stream = fsSync.createReadStream(filePath)
      stream.on('data', (d) => hash.update(d))
      stream.on('end', () => resolve(hash.digest('hex')))
      stream.on('error', reject)
    })
  }
}

export default DownloadService
