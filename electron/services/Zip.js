import fs from 'fs/promises'
import path from 'path'
import zlib from 'zlib'

/**
 * 零依赖 ZIP 读写工具（仅依赖 Node 内置 zlib）。
 * 用于「整合包导入」与「世界备份/还原」：两者都不引入第三方 zip 依赖。
 *
 * 支持：store(0) / deflate(8) 两种压缩方式；忽略 zip64（启动器场景文件不会超过 4GB）。
 */

const SIG_EOCD = 0x06054b50
const SIG_CEN = 0x02014b50
const SIG_LOC = 0x04034b50

/* ================= CRC32 ================= */

let CRC_TABLE = null
function crcTable() {
  if (CRC_TABLE) return CRC_TABLE
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  CRC_TABLE = table
  return table
}

function crc32(buf) {
  const table = crcTable()
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = table[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/* ================= 读取 ================= */

/**
 * 读取 zip，返回 [{ name, data: Buffer, dir: boolean }]
 * @param {string} filePath
 */
export async function readZip(filePath) {
  const buf = await fs.readFile(filePath)
  const eocd = findEOCD(buf)
  if (eocd < 0) throw new Error('不是有效的 ZIP 文件（未找到中央目录）')

  const entryCount = buf.readUInt16LE(eocd + 10)
  let offset = buf.readUInt32LE(eocd + 16)
  const entries = []

  for (let i = 0; i < entryCount; i++) {
    if (buf.readUInt32LE(offset) !== SIG_CEN) break
    const method = buf.readUInt16LE(offset + 10)
    const crc = buf.readUInt32LE(offset + 16)
    const compressedSize = buf.readUInt32LE(offset + 20)
    const uncompressedSize = buf.readUInt32LE(offset + 24)
    const nameLen = buf.readUInt16LE(offset + 28)
    const extraLen = buf.readUInt16LE(offset + 30)
    const commentLen = buf.readUInt16LE(offset + 32)
    const localOffset = buf.readUInt32LE(offset + 42)
    const name = buf.toString('utf8', offset + 46, offset + 46 + nameLen)

    offset += 46 + nameLen + extraLen + commentLen

    const isDir = name.endsWith('/')
    if (isDir) {
      entries.push({ name, data: Buffer.alloc(0), dir: true })
      continue
    }

    // 本地文件头：跳过文件名与扩展区，读取压缩数据
    const locNameLen = buf.readUInt16LE(localOffset + 26)
    const locExtraLen = buf.readUInt16LE(localOffset + 28)
    const dataStart = localOffset + 30 + locNameLen + locExtraLen
    const raw = buf.subarray(dataStart, dataStart + compressedSize)

    let data
    if (method === 0) data = Buffer.from(raw)
    else if (method === 8) data = zlib.inflateRawSync(raw)
    else throw new Error(`不支持的压缩方式：${method}`)

    if (uncompressedSize && data.length !== uncompressedSize) {
      // 大小不符时以实际数据为准（部分打包器会写错）
      data = data.subarray(0, uncompressedSize)
    }
    entries.push({ name, data, dir: false, crc })
  }

  return entries
}

function findEOCD(buf) {
  const min = Math.max(0, buf.length - 22 - 65535)
  for (let i = buf.length - 22; i >= min; i--) {
    if (buf.readUInt32LE(i) === SIG_EOCD) return i
  }
  return -1
}

/* ================= 写入 ================= */

/**
 * 写出 zip。文件默认用 deflate 压缩，已压缩格式（png/jar/ogg 等）走 store。
 * @param {string} filePath
 * @param {Array<{name:string,data:Buffer}>} files
 */
export async function writeZip(filePath, files) {
  const chunks = []
  const central = []
  let offset = 0

  for (const f of files) {
    const nameBuf = Buffer.from(f.name, 'utf8')
    const data = Buffer.isBuffer(f.data) ? f.data : Buffer.from(f.data)
    const crc = crc32(data)

    const storeOnly = /\.(png|jpe?g|jar|zip|ogg|mp3|mp4|webp|gif|gz|xz|zst)$/i.test(f.name)
    const method = storeOnly ? 0 : 8
    const body = method === 0 ? data : zlib.deflateRawSync(data, { level: 6 })

    const local = Buffer.alloc(30)
    local.writeUInt32LE(SIG_LOC, 0)
    local.writeUInt16LE(20, 4) // version needed
    local.writeUInt16LE(0x0800, 6) // UTF-8 flag
    local.writeUInt16LE(method, 8)
    local.writeUInt16LE(0, 10) // time
    local.writeUInt16LE(0x21, 12) // date (1980-01-01)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(body.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(nameBuf.length, 26)
    local.writeUInt16LE(0, 28)

    chunks.push(local, nameBuf, body)

    const cen = Buffer.alloc(46)
    cen.writeUInt32LE(SIG_CEN, 0)
    cen.writeUInt16LE(20, 4)
    cen.writeUInt16LE(20, 6)
    cen.writeUInt16LE(0x0800, 8)
    cen.writeUInt16LE(method, 10)
    cen.writeUInt16LE(0, 12)
    cen.writeUInt16LE(0x21, 14)
    cen.writeUInt32LE(crc, 16)
    cen.writeUInt32LE(body.length, 20)
    cen.writeUInt32LE(data.length, 24)
    cen.writeUInt16LE(nameBuf.length, 28)
    cen.writeUInt16LE(0, 30)
    cen.writeUInt16LE(0, 32)
    cen.writeUInt16LE(0, 34)
    cen.writeUInt16LE(0, 36)
    cen.writeUInt32LE(0, 38)
    cen.writeUInt32LE(offset, 42)
    central.push(cen, nameBuf)

    offset += local.length + nameBuf.length + body.length
  }

  const cenBuf = Buffer.concat(central)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(SIG_EOCD, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(files.length, 8)
  eocd.writeUInt16LE(files.length, 10)
  eocd.writeUInt32LE(cenBuf.length, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20)

  await fs.mkdir(path.dirname(filePath), { recursive: true }).catch(() => {})
  await fs.writeFile(filePath, Buffer.concat([...chunks, cenBuf, eocd]))
}

export default { readZip, writeZip }
