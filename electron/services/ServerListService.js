import fs from 'fs/promises'
import path from 'path'
import zlib from 'zlib'
import { GamePaths } from './GamePaths.js'

/**
 * 服务器列表服务（servers.dat，Minecraft 的 NBT 格式）。
 *
 * 结构：
 *   TAG_Compound("") {
 *     TAG_List("servers"): [
 *       TAG_Compound { name:String, ip:String, icon:String?, acceptTextures:Byte? }
 *     ]
 *   }
 */

const TAG = {
  END: 0,
  BYTE: 1,
  SHORT: 2,
  INT: 3,
  LONG: 4,
  FLOAT: 5,
  DOUBLE: 6,
  BYTE_ARRAY: 7,
  STRING: 8,
  LIST: 9,
  COMPOUND: 10,
  INT_ARRAY: 11,
  LONG_ARRAY: 12
}

class Reader {
  constructor(buf) {
    this.buf = buf
    this.pos = 0
  }
  u8() {
    return this.buf.readUInt8(this.pos++)
  }
  i8() {
    return this.buf.readInt8(this.pos++)
  }
  i16() {
    const v = this.buf.readInt16BE(this.pos)
    this.pos += 2
    return v
  }
  u16() {
    const v = this.buf.readUInt16BE(this.pos)
    this.pos += 2
    return v
  }
  i32() {
    const v = this.buf.readInt32BE(this.pos)
    this.pos += 4
    return v
  }
  i64() {
    const v = this.buf.readBigInt64BE(this.pos)
    this.pos += 8
    return Number(v)
  }
  f32() {
    const v = this.buf.readFloatBE(this.pos)
    this.pos += 4
    return v
  }
  f64() {
    const v = this.buf.readDoubleBE(this.pos)
    this.pos += 8
    return v
  }
  str() {
    const len = this.u16()
    const s = this.buf.toString('utf8', this.pos, this.pos + len)
    this.pos += len
    return s
  }
  bytes(len) {
    const b = this.buf.subarray(this.pos, this.pos + len)
    this.pos += len
    return Buffer.from(b)
  }
}

function readPayload(r, type) {
  switch (type) {
    case TAG.BYTE:
      return r.i8()
    case TAG.SHORT:
      return r.i16()
    case TAG.INT:
      return r.i32()
    case TAG.LONG:
      return r.i64()
    case TAG.FLOAT:
      return r.f32()
    case TAG.DOUBLE:
      return r.f64()
    case TAG.BYTE_ARRAY: {
      const len = r.i32()
      return r.bytes(len)
    }
    case TAG.STRING:
      return r.str()
    case TAG.LIST: {
      const itemType = r.u8()
      const len = r.i32()
      const out = []
      for (let i = 0; i < len; i++) out.push(readPayload(r, itemType))
      return out
    }
    case TAG.COMPOUND: {
      const out = {}
      for (;;) {
        const t = r.u8()
        if (t === TAG.END) break
        const name = r.str()
        out[name] = readPayload(r, t)
      }
      return out
    }
    case TAG.INT_ARRAY: {
      const len = r.i32()
      const out = []
      for (let i = 0; i < len; i++) out.push(r.i32())
      return out
    }
    case TAG.LONG_ARRAY: {
      const len = r.i32()
      const out = []
      for (let i = 0; i < len; i++) out.push(r.i64())
      return out
    }
    default:
      throw new Error(`未知的 NBT 标签类型: ${type}`)
  }
}

function parseNbt(buf) {
  const r = new Reader(buf)
  const type = r.u8()
  if (type !== TAG.COMPOUND) throw new Error('NBT 根标签不是 Compound')
  r.str() // 根名称（通常为空）
  return readPayload(r, TAG.COMPOUND)
}

/* ---------------- 写入 ---------------- */

function encodeString(s) {
  const b = Buffer.from(String(s ?? ''), 'utf8')
  const head = Buffer.alloc(2)
  head.writeUInt16BE(b.length, 0)
  return Buffer.concat([head, b])
}

function encodePayload(type, value) {
  switch (type) {
    case TAG.BYTE: {
      const b = Buffer.alloc(1)
      b.writeInt8(Number(value) || 0, 0)
      return b
    }
    case TAG.SHORT: {
      const b = Buffer.alloc(2)
      b.writeInt16BE(Number(value) || 0, 0)
      return b
    }
    case TAG.INT: {
      const b = Buffer.alloc(4)
      b.writeInt32BE(Number(value) || 0, 0)
      return b
    }
    case TAG.STRING:
      return encodeString(value)
    case TAG.LIST: {
      const itemType = TAG.COMPOUND
      const head = Buffer.alloc(5)
      head.writeUInt8(itemType, 0)
      head.writeInt32BE(value.length, 1)
      return Buffer.concat([head, ...value.map((v) => encodePayload(itemType, v))])
    }
    case TAG.COMPOUND: {
      const parts = []
      for (const [k, v] of Object.entries(value)) {
        const t = tagTypeOf(v)
        if (t === TAG.END) continue
        parts.push(Buffer.from([t]), encodeString(k), encodePayload(t, v))
      }
      parts.push(Buffer.from([TAG.END]))
      return Buffer.concat(parts)
    }
    default:
      throw new Error(`不支持的写入类型: ${type}`)
  }
}

function tagTypeOf(value) {
  if (typeof value === 'string') return TAG.STRING
  if (typeof value === 'number') return Number.isInteger(value) ? TAG.INT : TAG.DOUBLE
  if (typeof value === 'boolean') return TAG.BYTE
  if (Array.isArray(value)) return TAG.LIST
  if (value && typeof value === 'object') return TAG.COMPOUND
  return TAG.END
}

function writeNbt(rootName, root) {
  const head = Buffer.from([TAG.COMPOUND])
  return Buffer.concat([head, encodeString(rootName), encodePayload(TAG.COMPOUND, root)])
}

/* ---------------- 服务 ---------------- */

export class ServerListService {
  /** 服务器列表所在文件（版本隔离模式下位于实例目录，否则位于 .minecraft） */
  static fileFor(instanceId = '') {
    const dir = instanceId ? GamePaths.GameDirFor(instanceId) : GamePaths.MinecraftRoot
    return path.join(dir, 'servers.dat')
  }

  /** 旧版服务器列表 */
  static legacyFileFor(instanceId = '') {
    const dir = instanceId ? GamePaths.GameDirFor(instanceId) : GamePaths.MinecraftRoot
    return path.join(dir, 'servers.dat_old')
  }

  static async list(instanceId = '') {
    const file = this.fileFor(instanceId)
    try {
      const raw = await fs.readFile(file)
      const data = zlib.gunzipSync(raw)
      const nbt = parseNbt(data)
      const servers = Array.isArray(nbt.servers) ? nbt.servers : []
      return servers.map((s, i) => ({
        index: i,
        name: String(s.name ?? ''),
        ip: String(s.ip ?? ''),
        icon: s.icon ? String(s.icon) : '',
        acceptTextures: s.acceptTextures === undefined ? true : !!s.acceptTextures
      }))
    } catch {
      return []
    }
  }

  static async save(instanceId = '', servers = []) {
    const file = this.fileFor(instanceId)
    await fs.mkdir(path.dirname(file), { recursive: true })
    const list = (Array.isArray(servers) ? servers : []).map((s) => {
      const entry = {
        name: String(s.name ?? ''),
        ip: String(s.ip ?? ''),
        acceptTextures: s.acceptTextures === false ? 0 : 1
      }
      if (s.icon) entry.icon = String(s.icon)
      return entry
    })
    const raw = writeNbt('', { servers: list })
    const gz = zlib.gzipSync(raw)
    await fs.writeFile(file, gz)
    return { success: true, file, count: list.length }
  }

  static async add(instanceId = '', server = {}) {
    const list = await this.list(instanceId)
    const name = String(server.name || '').trim()
    const ip = String(server.ip || '').trim()
    if (!name || !ip) return { success: false, error: '名称与地址不能为空' }
    list.push({
      name,
      ip,
      icon: server.icon || '',
      acceptTextures: server.acceptTextures !== false
    })
    await this.save(instanceId, list)
    return { success: true, servers: list }
  }

  static async update(instanceId = '', index = -1, patch = {}) {
    const list = await this.list(instanceId)
    const i = Number(index)
    if (!Number.isInteger(i) || i < 0 || i >= list.length) {
      return { success: false, error: '服务器不存在' }
    }
    list[i] = { ...list[i], ...patch }
    await this.save(instanceId, list)
    return { success: true, servers: list }
  }

  static async remove(instanceId = '', index = -1) {
    const list = await this.list(instanceId)
    const i = Number(index)
    if (!Number.isInteger(i) || i < 0 || i >= list.length) {
      return { success: false, error: '服务器不存在' }
    }
    list.splice(i, 1)
    await this.save(instanceId, list)
    return { success: true, servers: list }
  }

  static async clear(instanceId = '') {
    await this.save(instanceId, [])
    return { success: true, servers: [] }
  }

  /**
   * 生成「快捷加入」用的连接信息。
   * 启动器可在启动参数中追加 --server <ip> --port <port> 直接进入服务器。
   */
  static quickJoinArgs(server = {}) {
    const ip = String(server.ip || '').trim()
    if (!ip) return []
    const [host, port] = ip.includes(':') ? ip.split(':') : [ip, '']
    const args = ['--server', host]
    if (port) args.push('--port', port)
    return args
  }
}

export default ServerListService
