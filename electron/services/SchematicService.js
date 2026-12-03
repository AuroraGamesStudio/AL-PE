import fs from 'fs/promises'
import path from 'path'
import zlib from 'zlib'
import { GamePaths } from './GamePaths.js'

/**
 * 3D 投影工坊（SchematicService）
 *
 * 把「文字 / 图案」转换为像素投影，并导出为 Minecraft 可用的结构文件：
 *   - .nbt      结构方块（Structure Block）格式，使用方块命名空间 id，兼容性好
 *   - .schematic MCEdit 经典格式，可被 WorldEdit / Litematica 载入（使用旧版数字 id）
 *
 * 全程零依赖：NBT 写入器与 gzip 均使用 Node 内置模块实现。
 */

/* ==================== 5x7 像素字体 ==================== */
/** 每个字形 7 行，每行 5 位（bit4 = 最左列） */
const FONT = {
  A: [14, 17, 17, 31, 17, 17, 17],
  B: [30, 17, 17, 30, 17, 17, 30],
  C: [14, 17, 16, 16, 16, 17, 14],
  D: [30, 17, 17, 17, 17, 17, 30],
  E: [31, 16, 16, 30, 16, 16, 31],
  F: [31, 16, 16, 30, 16, 16, 16],
  G: [14, 17, 16, 23, 17, 17, 15],
  H: [17, 17, 17, 31, 17, 17, 17],
  I: [14, 4, 4, 4, 4, 4, 14],
  J: [7, 2, 2, 2, 2, 18, 12],
  K: [17, 18, 20, 24, 20, 18, 17],
  L: [16, 16, 16, 16, 16, 16, 31],
  M: [17, 27, 21, 21, 17, 17, 17],
  N: [17, 25, 21, 19, 17, 17, 17],
  O: [14, 17, 17, 17, 17, 17, 14],
  P: [30, 17, 17, 30, 16, 16, 16],
  Q: [14, 17, 17, 17, 21, 18, 13],
  R: [30, 17, 17, 30, 20, 18, 17],
  S: [15, 16, 16, 14, 1, 1, 30],
  T: [31, 4, 4, 4, 4, 4, 4],
  U: [17, 17, 17, 17, 17, 17, 14],
  V: [17, 17, 17, 17, 17, 10, 4],
  W: [17, 17, 17, 21, 21, 21, 10],
  X: [17, 17, 10, 4, 10, 17, 17],
  Y: [17, 17, 10, 4, 4, 4, 4],
  Z: [31, 1, 2, 4, 8, 16, 31],
  0: [14, 17, 19, 21, 25, 17, 14],
  1: [4, 12, 4, 4, 4, 4, 14],
  2: [14, 17, 1, 2, 4, 8, 31],
  3: [31, 2, 4, 2, 1, 17, 14],
  4: [2, 6, 10, 18, 31, 2, 2],
  5: [31, 16, 30, 1, 1, 17, 14],
  6: [14, 16, 16, 30, 17, 17, 14],
  7: [31, 1, 2, 4, 8, 8, 8],
  8: [14, 17, 17, 14, 17, 17, 14],
  9: [14, 17, 17, 15, 1, 1, 14],
  ' ': [0, 0, 0, 0, 0, 0, 0],
  '!': [4, 4, 4, 4, 4, 0, 4],
  '?': [14, 17, 1, 2, 4, 0, 4],
  '.': [0, 0, 0, 0, 0, 0, 4],
  ',': [0, 0, 0, 0, 0, 4, 8],
  '-': [0, 0, 0, 31, 0, 0, 0],
  '_': [0, 0, 0, 0, 0, 0, 31],
  ':': [0, 4, 0, 0, 0, 4, 0],
  ';': [0, 4, 0, 0, 0, 4, 8],
  '+': [0, 4, 4, 31, 4, 4, 0],
  '=': [0, 0, 31, 0, 31, 0, 0],
  '/': [1, 2, 2, 4, 8, 8, 16],
  '\\': [16, 8, 8, 4, 2, 2, 1],
  '*': [0, 10, 4, 31, 4, 10, 0],
  '#': [10, 10, 31, 10, 31, 10, 10],
  '@': [14, 17, 23, 21, 23, 16, 14],
  '<': [2, 4, 8, 16, 8, 4, 2],
  '>': [8, 4, 2, 1, 2, 4, 8],
  '(': [2, 4, 8, 8, 8, 4, 2],
  ')': [8, 4, 2, 2, 2, 4, 8],
  '[': [14, 8, 8, 8, 8, 8, 14],
  ']': [14, 2, 2, 2, 2, 2, 14],
  "'": [4, 4, 0, 0, 0, 0, 0],
  '"': [10, 10, 0, 0, 0, 0, 0]
}

/* ==================== 极简 NBT 写入器 ==================== */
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
  COMPOUND: 10
}

function nbStr(str) {
  const b = Buffer.from(String(str), 'utf8')
  const len = Buffer.alloc(2)
  len.writeUInt16BE(b.length, 0)
  return Buffer.concat([len, b])
}

function nbByte(v) {
  const b = Buffer.alloc(1)
  b.writeInt8(Number(v) | 0, 0)
  return b
}

function nbShort(v) {
  const b = Buffer.alloc(2)
  b.writeInt16BE(Number(v) | 0, 0)
  return b
}

function nbInt(v) {
  const b = Buffer.alloc(4)
  b.writeInt32BE(Number(v) | 0, 0)
  return b
}

function named(type, name, payload) {
  return Buffer.concat([Buffer.from([type]), nbStr(name), payload])
}

function compoundPayload(entries) {
  return Buffer.concat([...entries, Buffer.from([TAG.END])])
}

function tagByte(name, v) {
  return named(TAG.BYTE, name, nbByte(v))
}
function tagShort(name, v) {
  return named(TAG.SHORT, name, nbShort(v))
}
function tagInt(name, v) {
  return named(TAG.INT, name, nbInt(v))
}
function tagStr(name, v) {
  return named(TAG.STRING, name, nbStr(v))
}
function tagByteArray(name, arr) {
  const buf = Buffer.from(arr)
  return named(TAG.BYTE_ARRAY, name, Buffer.concat([nbInt(buf.length), buf]))
}
function tagListInt(name, arr) {
  return named(
    TAG.LIST,
    name,
    Buffer.concat([Buffer.from([TAG.INT]), nbInt(arr.length), ...arr.map(nbInt)])
  )
}
function tagListCompound(name, payloads) {
  return named(
    TAG.LIST,
    name,
    Buffer.concat([Buffer.from([TAG.COMPOUND]), nbInt(payloads.length), ...payloads])
  )
}
function tagCompound(name, entries) {
  return named(TAG.COMPOUND, name, compoundPayload(entries))
}

/* ==================== 旧版数字 id 映射（.schematic 用） ==================== */
const LEGACY_ID = {
  'minecraft:air': 0,
  'minecraft:stone': 1,
  'minecraft:granite': 1,
  'minecraft:polished_granite': 1,
  'minecraft:diorite': 1,
  'minecraft:andesite': 1,
  'minecraft:grass_block': 2,
  'minecraft:dirt': 3,
  'minecraft:cobblestone': 4,
  'minecraft:oak_planks': 5,
  'minecraft:spruce_planks': 5,
  'minecraft:birch_planks': 5,
  'minecraft:jungle_planks': 5,
  'minecraft:acacia_planks': 5,
  'minecraft:dark_oak_planks': 5,
  'minecraft:bedrock': 7,
  'minecraft:water': 9,
  'minecraft:lava': 11,
  'minecraft:sand': 12,
  'minecraft:gravel': 13,
  'minecraft:gold_block': 41,
  'minecraft:iron_block': 42,
  'minecraft:bricks': 45,
  'minecraft:bookshelf': 47,
  'minecraft:mossy_cobblestone': 48,
  'minecraft:obsidian': 49,
  'minecraft:diamond_block': 57,
  'minecraft:crafting_table': 58,
  'minecraft:furnace': 61,
  'minecraft:snow_block': 80,
  'minecraft:clay': 82,
  'minecraft:netherrack': 87,
  'minecraft:glowstone': 89,
  'minecraft:emerald_block': 133,
  'minecraft:redstone_block': 152,
  'minecraft:quartz_block': 155,
  'minecraft:coal_block': 173,
  'minecraft:lapis_block': 22,
  'minecraft:white_concrete': 251,
  'minecraft:orange_concrete': 251,
  'minecraft:magenta_concrete': 251,
  'minecraft:light_blue_concrete': 251,
  'minecraft:yellow_concrete': 251,
  'minecraft:lime_concrete': 251,
  'minecraft:pink_concrete': 251,
  'minecraft:gray_concrete': 251,
  'minecraft:light_gray_concrete': 251,
  'minecraft:cyan_concrete': 251,
  'minecraft:purple_concrete': 251,
  'minecraft:blue_concrete': 251,
  'minecraft:brown_concrete': 251,
  'minecraft:green_concrete': 251,
  'minecraft:red_concrete': 251,
  'minecraft:black_concrete': 251
}

/* ==================== 版本 -> DataVersion ==================== */
const DATA_VERSION = {
  '1.16': 2586,
  '1.17': 2724,
  '1.18': 2865,
  '1.19': 3105,
  '1.20': 3463,
  '1.20.1': 3465,
  '1.20.2': 3578,
  '1.20.4': 3700,
  '1.20.6': 3839,
  '1.21': 3953,
  '1.21.1': 3955,
  '1.21.4': 4189
}

function dataVersionFor(version) {
  const key = String(version || '').trim()
  if (DATA_VERSION[key]) return DATA_VERSION[key]
  // 前缀匹配，例如 1.20.3 -> 1.20.2
  const parts = key.split('.')
  while (parts.length > 1) {
    parts.pop()
    const k = parts.join('.')
    if (DATA_VERSION[k]) return DATA_VERSION[k]
  }
  return 3465
}

/* ==================== 服务实现 ==================== */
export class SchematicService {
  static get LabRoot() {
    return path.join(GamePaths.LauncherRoot, 'lab')
  }

  static get ExportDir() {
    return path.join(this.LabRoot, 'schematics')
  }

  static async ensureDirs() {
    await fs.mkdir(this.ExportDir, { recursive: true }).catch(() => {})
  }

  /**
   * 生成像素网格（不落盘）
   * @param {{mode?:string,text?:string,pattern?:string,scale?:number,palette?:Array}} payload
   */
  static async generate(payload = {}) {
    const mode = payload.mode === 'pattern' ? 'pattern' : 'text'
    const scale = Math.min(4, Math.max(1, Number(payload.scale) || 1))
    const palette = this._normalizePalette(payload.palette)

    let grid
    if (mode === 'pattern') {
      grid = this._gridFromPattern(String(payload.pattern || ''), scale)
    } else {
      grid = this._gridFromText(String(payload.text || ''), scale)
    }

    if (!grid.length || !grid[0]?.length) {
      return { success: false, error: 'empty' }
    }

    const height = grid.length
    const width = grid[0].length

    // 逐列按调色板取色（横向渐变）
    const cells = []
    let blockCount = 0
    const colored = grid.map((row, y) =>
      row.map((filled, x) => {
        if (!filled) return -1
        const idx = width > 1 ? Math.min(palette.length - 1, Math.floor((x / width) * palette.length)) : 0
        blockCount++
        cells.push({ x, y, index: idx })
        return idx
      })
    )

    return {
      success: true,
      width,
      height,
      blockCount,
      palette,
      grid: colored
    }
  }

  /**
   * 导出结构文件
   * @param {{mode?:string,text?:string,pattern?:string,scale?:number,palette?:Array,format?:string,name?:string,gameVersion?:string}} payload
   */
  static async exportStructure(payload = {}) {
    const built = await this.generate(payload)
    if (!built.success) return built

    await this.ensureDirs()
    const format = payload.format === 'schematic' ? 'schematic' : 'nbt'
    const safeName = String(payload.name || 'allaylauncher-投影')
      .replace(/[\\/:*?"<>|]/g, '_')
      .trim()
      .slice(0, 60) || 'allaylauncher-schematic'

    const { width, height, palette } = built

    let buffer
    let ext
    if (format === 'schematic') {
      if (width > 128 || height > 128) {
        return { success: false, error: 'too-large', message: '经典 .schematic 最大 128x128，请改用 .nbt' }
      }
      buffer = this._buildSchematic(built)
      ext = 'schematic'
    } else {
      buffer = this._buildStructure(built, dataVersionFor(payload.gameVersion))
      ext = 'nbt'
    }

    const file = path.join(this.ExportDir, `${safeName}.${ext}`)
    await fs.writeFile(file, buffer)

    return {
      success: true,
      file,
      format: ext,
      width,
      height,
      blockCount: built.blockCount,
      palette
    }
  }

  static async openFolder() {
    await this.ensureDirs()
    return this.ExportDir
  }

  /* ---------------- 内部 ---------------- */

  static _normalizePalette(input) {
    const list = Array.isArray(input) ? input : []
    const out = list
      .map((p) => {
        if (typeof p === 'string') return { block: p, color: '#8a8f98' }
        return { block: String(p?.block || 'minecraft:stone'), color: String(p?.color || '#8a8f98') }
      })
      .filter((p) => p.block)
    if (!out.length) out.push({ block: 'minecraft:stone', color: '#8a8f98' })
    return out.slice(0, 8)
  }

  static _gridFromText(text, scale) {
    const upper = String(text || '').toUpperCase()
    if (!upper.trim()) return []
    const glyphs = [...upper].map((ch) => FONT[ch] || FONT['?'])
    const glyphW = 5
    const gap = 1
    const totalW = glyphs.length * glyphW + (glyphs.length - 1) * gap
    const rows = 7
    const grid = Array.from({ length: rows * scale }, () => Array(totalW * scale).fill(0))

    glyphs.forEach((rowsBits, gi) => {
      const baseX = gi * (glyphW + gap)
      for (let y = 0; y < rows; y++) {
        const bits = rowsBits[y] || 0
        for (let x = 0; x < glyphW; x++) {
          const on = (bits >> (glyphW - 1 - x)) & 1
          if (!on) continue
          for (let sy = 0; sy < scale; sy++) {
            for (let sx = 0; sx < scale; sx++) {
              grid[y * scale + sy][baseX * scale + x * scale + sx] = 1
            }
          }
        }
      }
    })
    return grid
  }

  static _gridFromPattern(pattern, scale) {
    const lines = String(pattern || '')
      .replace(/\r/g, '')
      .split('\n')
    // 去掉首尾空行
    while (lines.length && !lines[0].trim()) lines.shift()
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop()
    if (!lines.length) return []

    const filled = (ch) => (ch !== ' ' && ch !== '.' && ch !== '_' && ch !== '0' ? 1 : 0)
    const maxW = Math.max(...lines.map((l) => l.length))
    const grid = Array.from({ length: lines.length * scale }, () => Array(maxW * scale).fill(0))

    lines.forEach((line, y) => {
      for (let x = 0; x < maxW; x++) {
        const on = filled(line[x] || ' ')
        if (!on) continue
        for (let sy = 0; sy < scale; sy++) {
          for (let sx = 0; sx < scale; sx++) {
            grid[y * scale + sy][x * scale + sx] = 1
          }
        }
      }
    })
    return grid
  }

  /** 结构方块 .nbt */
  static _buildStructure(built, dataVersion) {
    const { width, height, palette, grid } = built
    // 调色板：index 0 = air，其余为方块
    const paletteEntries = [compoundPayload([tagStr('Name', 'minecraft:air')])]
    const nameToIndex = new Map([['minecraft:air', 0]])
    palette.forEach((p) => {
      if (!nameToIndex.has(p.block)) {
        nameToIndex.set(p.block, paletteEntries.length)
        paletteEntries.push(compoundPayload([tagStr('Name', p.block)]))
      }
    })

    const blocks = []
    // z = 0，y 轴向下为正，这里按「从上到下」映射为 y 递增
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = grid[y][x]
        if (idx < 0) continue
        const block = palette[idx]?.block || 'minecraft:stone'
        const state = nameToIndex.get(block) ?? 1
        blocks.push(compoundPayload([tagListInt('pos', [x, height - 1 - y, 0]), tagInt('state', state)]))
      }
    }

    const entries = [
      tagInt('DataVersion', dataVersion),
      tagListInt('size', [width, height, 1]),
      tagListCompound('palette', paletteEntries),
      tagListCompound('blocks', blocks),
      tagListCompound('entities', [])
    ]

    const raw = Buffer.concat([Buffer.from([TAG.COMPOUND]), nbStr(''), compoundPayload(entries)])
    return zlib.gzipSync(raw, { level: 6 })
  }

  /** MCEdit .schematic */
  static _buildSchematic(built) {
    const { width, height, palette, grid } = built
    const blocks = Buffer.alloc(width * height)
    const data = Buffer.alloc(width * height)
    const idOf = (block) => LEGACY_ID[block] ?? 1

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = grid[y][x]
        if (idx < 0) continue
        const block = palette[idx]?.block || 'minecraft:stone'
        const i = (height - 1 - y) * width + x
        blocks[i] = idOf(block) & 0xff
      }
    }

    const entries = [
      tagShort('Width', width),
      tagShort('Height', height),
      tagShort('Length', 1),
      tagStr('Materials', 'Alpha'),
      tagByteArray('Blocks', blocks),
      tagByteArray('Data', data),
      tagListInt('WEOriginX', [0]),
      tagListInt('WEOriginY', [0]),
      tagListInt('WEOriginZ', [0]),
      tagListInt('WEOffsetX', [0]),
      tagListInt('WEOffsetY', [0]),
      tagListInt('WEOffsetZ', [0])
    ]

    const raw = Buffer.concat([Buffer.from([TAG.COMPOUND]), nbStr(''), compoundPayload(entries)])
    return zlib.gzipSync(raw, { level: 6 })
  }
}

export default SchematicService
