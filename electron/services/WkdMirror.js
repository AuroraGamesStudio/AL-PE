import fs from 'fs'
import fsp from 'fs/promises'
import path from 'path'
import crypto from 'crypto'

/**
 * WkdMirror —— 内嵌「3D 世界探索」的本机中转与缓存
 *
 * 把 https://wkd.gg/minecraft/world-explorer/ 这套页面通过 alpe://wkd/… 提供给
 * 渲染进程：同源、可跨源隔离，并且把小于阈值的静态资源落到本机缓存，第二次
 * 打开无需再走网络；超过阈值的文件仍然实时向 wkd.gg 请求（不落盘）。
 *
 * 只缓存用户自己访问页面时实际用到的文件，缓存目录在用户数据目录下，
 * 不随安装包分发。
 */

const UPSTREAM_ORIGIN = 'https://wkd.gg'
const MAX_CACHED_FILE = 8 * 1024 * 1024 // 超过 8MB 直接走网络，不写缓存
const MAX_CACHE_TOTAL = 300 * 1024 * 1024 // 缓存目录上限

const MIME_BY_EXT = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8'
}

function mimeOf(urlPath, fallback) {
  if (fallback && fallback !== 'application/octet-stream') return fallback
  const ext = path.extname(String(urlPath).split('?')[0]).toLowerCase()
  return MIME_BY_EXT[ext] || 'application/octet-stream'
}

/** 页面文档需要的头：可被跨源嵌入 + 自身处于跨源隔离 */
const DOCUMENT_HEADERS = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp'
}

const COMMON_HEADERS = {
  'Cross-Origin-Resource-Policy': 'cross-origin',
  'Cache-Control': 'no-cache'
}

function isDocument(urlPath, contentType) {
  if (String(contentType || '').includes('text/html')) return true
  const clean = String(urlPath).split('?')[0]
  return clean.endsWith('/') || clean.endsWith('.html')
}

export function createWkdMirror({ cacheRoot, log = () => {} }) {
  let totalBytes = null

  async function dirSize() {
    if (totalBytes !== null) return totalBytes
    let sum = 0
    try {
      const files = await fsp.readdir(cacheRoot)
      for (const name of files) {
        if (name.endsWith('.json')) continue
        try {
          const st = await fsp.stat(path.join(cacheRoot, name))
          if (st.isFile()) sum += st.size
        } catch {
          /* 忽略单个文件错误 */
        }
      }
    } catch {
      sum = 0
    }
    totalBytes = sum
    return sum
  }

  async function clearCache() {
    try {
      const files = await fsp.readdir(cacheRoot)
      for (const name of files) await fsp.rm(path.join(cacheRoot, name), { force: true })
    } catch {
      /* 忽略 */
    }
    totalBytes = 0
  }

  function keyOf(url) {
    return crypto.createHash('sha1').update(url).digest('hex')
  }

  async function readCache(url) {
    const key = keyOf(url)
    try {
      const meta = JSON.parse(await fsp.readFile(path.join(cacheRoot, `${key}.json`), 'utf8'))
      const buf = await fsp.readFile(path.join(cacheRoot, key))
      return { buf, meta }
    } catch {
      return null
    }
  }

  async function writeCache(url, key, buf, meta) {
    await fsp.mkdir(cacheRoot, { recursive: true })
    const size = await dirSize()
    if (size + buf.length > MAX_CACHE_TOTAL) {
      await clearCache()
    }
    const tmp = path.join(cacheRoot, `${key}.tmp`)
    await fsp.writeFile(tmp, buf)
    await fsp.rename(tmp, path.join(cacheRoot, key))
    await fsp.writeFile(path.join(cacheRoot, `${key}.json`), JSON.stringify(meta), 'utf8')
    totalBytes = (totalBytes || 0) + buf.length
  }

  function responseHeaders(urlPath, contentType) {
    const headers = {
      ...COMMON_HEADERS,
      'Content-Type': mimeOf(urlPath, contentType)
    }
    if (isDocument(urlPath, contentType)) Object.assign(headers, DOCUMENT_HEADERS)
    return headers
  }

  return async function handleWkdRequest(request) {
    let target
    try {
      target = new URL(request.url)
    } catch {
      return new Response('Bad Request', { status: 400 })
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Method Not Allowed', { status: 405 })
    }

    const upstreamUrl = UPSTREAM_ORIGIN + target.pathname + target.search

    // 1) 命中本地缓存
    const cached = await readCache(upstreamUrl)
    if (cached) {
      return new Response(cached.buf, {
        status: 200,
        headers: {
          ...responseHeaders(target.pathname, cached.meta.contentType),
          'Content-Length': String(cached.buf.length)
        }
      })
    }

    // 2) 回源
    let upstream
    try {
      upstream = await fetch(upstreamUrl, {
        method: 'GET',
        redirect: 'follow',
        headers: { 'User-Agent': 'AllayLauncher/1.0 (embedded world explorer)' },
        signal: AbortSignal.timeout(30000)
      })
    } catch (e) {
      log('[wkd] 回源失败：' + upstreamUrl + ' ' + (e && e.message ? e.message : e))
      return new Response('Bad Gateway', { status: 502 })
    }
    if (!upstream.ok) {
      log('[wkd] 上游返回 ' + upstream.status + '：' + upstreamUrl)
      return new Response(`Upstream ${upstream.status}`, { status: upstream.status })
    }

    let buf
    try {
      buf = Buffer.from(await upstream.arrayBuffer())
    } catch (e) {
      log('[wkd] 读取响应失败：' + (e && e.message ? e.message : e))
      return new Response('Bad Gateway', { status: 502 })
    }

    const contentType = upstream.headers.get('content-type') || ''
    const headers = {
      ...responseHeaders(target.pathname, contentType),
      'Content-Length': String(buf.length)
    }

    // 3) 小文件落盘，方便下次秒开；大文件只透传
    if (buf.length <= MAX_CACHED_FILE) {
      try {
        await writeCache(upstreamUrl, keyOf(upstreamUrl), buf, {
          contentType,
          savedAt: Date.now()
        })
      } catch (e) {
        log('[wkd] 写入缓存失败：' + (e && e.message ? e.message : e))
      }
    }

    return new Response(buf, { status: 200, headers })
  }
}
