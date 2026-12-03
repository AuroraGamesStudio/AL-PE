import fs from 'fs/promises'
import path from 'path'
import os from 'os'
import { GamePaths } from './GamePaths.js'

/**
 * 联机助手（LanService）
 *
 * 1. 列出本机所有对外 IPv4 地址（局域网 / 虚拟网卡）
 * 2. 从游戏日志中检测「对局域网开放」的端口
 * 3. 组合出好友可直接「直接连接」使用的地址
 *
 * 说明：跨公网联机需要用户自行做端口映射（UPnP / 内网穿透），
 *       启动器不会修改用户的网络设置。
 */

const LAN_PATTERNS = [
  /Started serving on (\d{2,5})/i,
  /Local game hosted on port (\d{2,5})/i,
  /Integrated server listening on .*?:(\d{2,5})/i,
  /Serving on port (\d{2,5})/i
]

export class LanService {
  /** 本机基础信息 */
  static async info() {
    const ifaces = os.networkInterfaces()
    const addresses = []
    for (const [name, list] of Object.entries(ifaces || {})) {
      for (const item of list || []) {
        if (item.family !== 'IPv4' && item.family !== 4) continue
        if (item.internal) continue
        addresses.push({ name, address: item.address, mac: item.mac || '' })
      }
    }

    // 优先常见局域网网段
    addresses.sort((a, b) => score(a.address) - score(b.address))

    return {
      success: true,
      host: os.hostname(),
      addresses,
      primary: addresses[0]?.address || '127.0.0.1'
    }
  }

  /**
   * 从游戏日志检测局域网端口
   * @param {string} instanceId 版本 / 实例 id
   */
  static async detect(instanceId) {
    const id = String(instanceId || '')
    const candidates = []
    if (id) {
      candidates.push(path.join(GamePaths.GameDirFor(id), 'logs', 'latest.log'))
      candidates.push(path.join(GamePaths.GameDirFor(id), 'logs', 'debug.log'))
    }
    candidates.push(path.join(GamePaths.MinecraftRoot, 'logs', 'latest.log'))
    candidates.push(path.join(GamePaths.MinecraftRoot, 'logs', 'debug.log'))

    for (const file of candidates) {
      const port = await this._scanPort(file)
      if (port) {
        const base = await this.info()
        return {
          success: true,
          found: true,
          port,
          host: base.host,
          primary: base.primary,
          addresses: base.addresses,
          connect: `${base.primary}:${port}`,
          source: file
        }
      }
    }

    const base = await this.info()
    return {
      success: true,
      found: false,
      port: null,
      host: base.host,
      primary: base.primary,
      addresses: base.addresses,
      connect: ''
    }
  }

  /** 组合出用于「直接连接」的地址 */
  static async buildAddress(payload = {}) {
    const base = await this.info()
    const ip = String(payload.ip || base.primary || '').trim()
    const port = String(payload.port || '').trim()
    if (!port) return { success: false, error: 'no-port', message: '请填写局域网端口' }
    return { success: true, connect: `${ip}:${port}`, ip, port, host: base.host, addresses: base.addresses }
  }

  /* ---------------- 内部 ---------------- */

  static async _scanPort(file) {
    let text
    try {
      const stat = await fs.stat(file)
      const maxTail = 256 * 1024
      const start = Math.max(0, stat.size - maxTail)
      const fh = await fs.open(file, 'r')
      try {
        const len = stat.size - start
        const buf = Buffer.alloc(len)
        await fh.read(buf, 0, len, start)
        text = buf.toString('utf8')
      } finally {
        await fh.close()
      }
    } catch {
      return null
    }

    // 取最后一次匹配（最近的开放记录）
    let last = null
    for (const re of LAN_PATTERNS) {
      const global = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g')
      let m
      while ((m = global.exec(text)) !== null) {
        const port = parseInt(m[1], 10)
        if (port >= 1024 && port <= 65535) last = port
      }
    }
    return last
  }
}

/** 常见家用网段优先排序 */
function score(address) {
  if (/^192\.168\./.test(address)) return 0
  if (/^10\./.test(address)) return 1
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(address)) return 2
  if (/^169\.254\./.test(address)) return 9
  return 5
}

export default LanService
