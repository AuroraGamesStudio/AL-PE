/**
 * 种子地图纯计算模块（seedmap）
 *
 * 目标：把「Java 版种子地图」里与渲染无关的计算逻辑集中到这里，供组件调用。
 * 特点：
 *  - 零依赖，仅使用浏览器 / Node 通用 API（BigInt、Math、String）
 *  - 结构定位复刻 Java 版「区域 + 间距 + 分离」的候选点算法（确定性）
 *  - 群系与矿物为「确定性近似模型」，用于可视化预览，不是原版世界生成算法
 *  - 包含地形估算、等高线、群系高亮、分享链接、种子历史等 Axolotl 移植功能
 *
 * 坐标约定：
 *  - 结构定位返回的 { x, z } 一律为「方块坐标」（区块中心：cx*16+8）
 *  - biomeAt / oreDensityAt 接收的 x, z 同样为方块坐标
 */

/* ==================== Java 版随机数 ==================== */

// java.util.Random 的 48 位线性同余参数
const MASK48 = (1n << 48n) - 1n
const LCG_MULT = 0x5DEECE66Dn
const LCG_ADD = 0xBn

/**
 * 复刻 Java String.hashCode()，用于把文本种子转成数字种子
 * @param {string} str 文本
 * @returns {number} 32 位有符号整数
 */
export function javaStringHash(str) {
  const s = String(str == null ? '' : str)
  let h = 0
  for (let i = 0; i < s.length; i++) {
    h = (Math.imul(31, h) + s.charCodeAt(i)) | 0
  }
  return h
}

/**
 * 创建与 java.util.Random 语义一致的随机数发生器（48 位 LCG）
 * @param {number|string|bigint} seed 种子
 */
export function makeJavaRandom(seed) {
  let s = (toBigInt(seed) ^ LCG_MULT) & MASK48
  return {
    /** 取高 bits 位，等价 Random.next(bits) */
    next(bits) {
      s = (s * LCG_MULT + LCG_ADD) & MASK48
      return Number(s >> BigInt(48 - bits))
    },
    /** 等价 Random.nextLong() */
    nextLong() {
      const hi = BigInt(this.next(32) | 0)
      const lo = BigInt(this.next(32) | 0)
      return (hi << 32n) + lo
    },
    /** 等价 Random.nextInt(bound)（含拒绝采样与 2 的幂特化分支） */
    nextInt(bound) {
      const b = Math.floor(bound)
      if (b <= 0) return 0
      if ((b & -b) === b) return Number((BigInt(b) * BigInt(this.next(31))) >> 31n)
      let bits
      let val
      do {
        bits = this.next(31)
        val = bits % b
      } while (bits - val + (b - 1) < 0)
      return val
    },
    /** 等价 Random.nextDouble() */
    nextDouble() {
      const hi = BigInt(this.next(26))
      const lo = BigInt(this.next(27))
      return Number((hi << 27n) + lo) / 9007199254740992
    },
    /** 等价 Random.setSeed(seed) */
    setSeed(v) {
      s = (toBigInt(v) ^ LCG_MULT) & MASK48
    }
  }
}

/**
 * 把任意种子输入转成 BigInt：
 *  - 纯数字字符串 / 数字 -> 直接转换
 *  - 其他文本 -> Java String.hashCode
 */
function toBigInt(v) {
  if (typeof v === 'bigint') return v
  if (typeof v === 'number') return BigInt(Math.trunc(v))
  const s = String(v == null ? '' : v).trim()
  if (/^-?\d+$/.test(s)) return BigInt(s)
  return BigInt(javaStringHash(s))
}

/**
 * 归一化种子（供组件复用），返回 BigInt
 * @param {number|string|bigint} input
 * @returns {bigint}
 */
export function normalizeSeed(input) {
  return toBigInt(input)
}

/* ==================== 确定性噪声工具 ==================== */

/** 32 位整数哈希：混合种子、坐标与盐 */
function hash2i(seed, x, y, salt) {
  const low = Number(BigInt.asUintN(32, BigInt(seed)))
  const high = Number(BigInt.asUintN(32, BigInt(seed) >> 32n))
  let h = (Math.imul(low, 0x27d4eb2d) ^ Math.imul(high, 0x165667b1) ^ Math.imul(salt | 0, 0x9e3779b1)) | 0
  h = Math.imul(h ^ (x | 0), 0x85ebca6b) | 0
  h = Math.imul(h ^ (y | 0), 0xc2b2ae35) | 0
  h ^= h >>> 15
  h = Math.imul(h, 0x2545f491) | 0
  h ^= h >>> 13
  return h >>> 0
}

/** 哈希转 [0,1) */
function rand01(h) {
  return h / 4294967296
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v
}

/** 单层二维 value noise（双线性 + smoothstep 插值） */
function valueNoise2D(seed, x, z, scale, salt) {
  const fx = x / scale
  const fz = z / scale
  const x0 = Math.floor(fx)
  const z0 = Math.floor(fz)
  const tx = fx - x0
  const tz = fz - z0
  const sx = tx * tx * (3 - 2 * tx)
  const sz = tz * tz * (3 - 2 * tz)
  const v00 = rand01(hash2i(seed, x0, z0, salt))
  const v10 = rand01(hash2i(seed, x0 + 1, z0, salt))
  const v01 = rand01(hash2i(seed, x0, z0 + 1, salt))
  const v11 = rand01(hash2i(seed, x0 + 1, z0 + 1, salt))
  const a = v00 + (v10 - v00) * sx
  const b = v01 + (v11 - v01) * sx
  return a + (b - a) * sz
}

/** 多层叠加噪声（fBm），返回 [0,1] */
function fbm(seed, x, z, baseScale, octaves, salt) {
  let amp = 0.5
  let freq = 1
  let sum = 0
  let norm = 0
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise2D(seed, x, z, baseScale / freq, (salt + i * 101) | 0)
    norm += amp
    amp *= 0.5
    freq *= 2
  }
  return norm > 0 ? sum / norm : 0
}

/* ==================== 群系表 ==================== */

/**
 * 群系表（≥16 种）
 * 每项：{ id, zh, en, color, dimension, category }
 * 颜色为可视化近似色，非游戏内实际颜色。
 * category 用于群系选择器的分组显示。
 */
export const BIOMES = [
  { id: 'ocean',          zh: '海洋',          en: 'Ocean',          color: '#3D5C99', dimension: 'overworld',  category: 'ocean' },
  { id: 'frozen_ocean',   zh: '冻洋',          en: 'Frozen Ocean',   color: '#5E7FA8', dimension: 'overworld',  category: 'ocean' },
  { id: 'river',          zh: '河流',          en: 'River',          color: '#3E86C0', dimension: 'overworld',  category: 'river' },
  { id: 'plains',         zh: '平原',          en: 'Plains',         color: '#7FB347', dimension: 'overworld',  category: 'plains' },
  { id: 'snowy_plains',   zh: '雪原',          en: 'Snowy Plains',   color: '#D6E4EE', dimension: 'overworld',  category: 'ice' },
  { id: 'forest',         zh: '森林',          en: 'Forest',         color: '#3F8C3A', dimension: 'overworld',  category: 'forest' },
  { id: 'dark_forest',    zh: '黑森林',        en: 'Dark Forest',    color: '#26522A', dimension: 'overworld',  category: 'forest' },
  { id: 'taiga',          zh: '针叶林',        en: 'Taiga',          color: '#4C7A5A', dimension: 'overworld',  category: 'taiga' },
  { id: 'desert',         zh: '沙漠',          en: 'Desert',         color: '#D9C77A', dimension: 'overworld',  category: 'desert' },
  { id: 'savanna',        zh: '热带草原',      en: 'Savanna',        color: '#B6A24E', dimension: 'overworld',  category: 'savanna' },
  { id: 'jungle',         zh: '丛林',          en: 'Jungle',         color: '#2E9E4F', dimension: 'overworld',  category: 'jungle' },
  { id: 'swamp',          zh: '沼泽',          en: 'Swamp',          color: '#5C7B4A', dimension: 'overworld',  category: 'swamp' },
  { id: 'badlands',       zh: '恶地',          en: 'Badlands',       color: '#B85C32', dimension: 'overworld',  category: 'mesa' },
  { id: 'mountains',      zh: '山地',          en: 'Mountains',      color: '#9AA0A6', dimension: 'overworld',  category: 'mountains' },
  { id: 'mushroom_fields',zh: '蘑菇岛',        en: 'Mushroom Fields',color: '#C08FC0', dimension: 'overworld',  category: 'mushroom' },
  { id: 'lush_caves',     zh: '繁茂洞穴',      en: 'Lush Caves',     color: '#35A06B', dimension: 'overworld',  category: 'cave' },
  { id: 'nether_wastes',  zh: '下界荒地',      en: 'Nether Wastes',  color: '#7A2F2F', dimension: 'nether',     category: 'nether' },
  { id: 'soul_sand_valley',zh: '灵魂沙峡谷',   en: 'Soul Sand Valley',color: '#4E4038', dimension: 'nether',    category: 'nether' },
  { id: 'crimson_forest', zh: '绯红森林',      en: 'Crimson Forest', color: '#8E2B3E', dimension: 'nether',     category: 'nether' },
  { id: 'warped_forest',  zh: '诡异森林',      en: 'Warped Forest',  color: '#2E7A72', dimension: 'nether',     category: 'nether' },
  { id: 'basalt_deltas',  zh: '玄武岩三角洲',  en: 'Basalt Deltas',  color: '#4A4A55', dimension: 'nether',     category: 'nether' },
  { id: 'the_end',        zh: '末地',          en: 'The End',        color: '#232336', dimension: 'end',        category: 'end' },
  { id: 'end_highlands',  zh: '末地高地',      en: 'End Highlands',  color: '#3A3A52', dimension: 'end',        category: 'end' }
]

/** 群系分组（供选择器使用） */
export const BIOME_CATEGORIES = ['ocean', 'river', 'plains', 'forest', 'taiga', 'ice',
  'desert', 'savanna', 'jungle', 'swamp', 'mesa', 'mountains', 'mushroom', 'cave', 'nether', 'end']

/** 按 id 取群系定义 */
export function biomeById(id) {
  return BIOMES.find((b) => b.id === id) || null
}

/** 取某维度可用群系 */
export function biomesForDimension(dimId) {
  return BIOMES.filter((b) => b.dimension === (dimId || 'overworld'))
}

/** 按分类取群系 */
export function biomesByCategory(categoryId, dimId = 'overworld') {
  return BIOMES.filter((b) => b.category === categoryId && b.dimension === (dimId || 'overworld'))
}

/** 群系分组结构（category + biomes） */
export function biomeGroups(dimId = 'overworld') {
  const dims = dimId || 'overworld'
  return BIOME_CATEGORIES.map((cat) => {
    const items = BIOMES.filter((b) => b.category === cat && b.dimension === dims)
    if (items.length === 0) return null
    return { category: cat, biomes: items }
  }).filter(Boolean)
}

/* ==================== 群系近似模型 ==================== */

/** 下界群系近似 */
function netherBiomeAt(seed, x, z) {
  const t = fbm(seed, x, z, 1200, 3, 211)
  const h = fbm(seed, x, z, 1500, 3, 233)
  if (h > 0.72 && t > 0.5) return biomeById('crimson_forest')
  if (h > 0.72) return biomeById('warped_forest')
  if (h < 0.3 && t > 0.55) return biomeById('basalt_deltas')
  if (t < 0.35) return biomeById('soul_sand_valley')
  return biomeById('nether_wastes')
}

/** 末地群系近似 */
function endBiomeAt(seed, x, z) {
  const t = fbm(seed, x, z, 1400, 3, 311)
  return biomeById(t > 0.6 ? 'end_highlands' : 'the_end')
}

/**
 * 近似群系查询
 *
 * 说明：这是「近似模型，非原版算法」。原版群系由多层气候噪声（温度 / 湿度 /
 * 大陆度 / 侵蚀 / 怪异度）叠加后查表得到，此处用确定性 fBm 噪声做简化分类，
 * 只保证「同种子同坐标结果恒定」，不保证与原版完全一致。
 *
 * @param {number|string|bigint} seed 种子
 * @param {number} x 方块坐标 X
 * @param {number} z 方块坐标 Z
 * @param {'overworld'|'nether'|'end'} [dimension] 维度
 * @returns {{id:string, zh:string, en:string, color:string, dimension:string}}
 */
export function biomeAt(seed, x, z, dimension = 'overworld') {
  const s = toBigInt(seed)
  if (dimension === 'nether') return netherBiomeAt(s, x, z)
  if (dimension === 'end') return endBiomeAt(s, x, z)

  const cont = fbm(s, x, z, 1400, 4, 11) // 大陆度
  const temp = fbm(s, x, z, 2600, 4, 31) // 温度
  const humid = fbm(s, x, z, 1900, 4, 53) // 湿度
  const river = fbm(s, x, z, 620, 3, 71) // 河流带
  const weird = fbm(s, x, z, 900, 3, 97) // 怪异度（恶地 / 蘑菇岛）
  const lush = fbm(s, x, z, 700, 2, 131) // 繁茂洞穴

  if (cont < 0.3) return biomeById(temp < 0.32 ? 'frozen_ocean' : 'ocean')
  if (Math.abs(river - 0.5) < 0.018) return biomeById('river')
  if (lush > 0.955) return biomeById('lush_caves')
  if (weird > 0.93 && cont > 0.45) return biomeById('mushroom_fields')
  if (cont > 0.8) return biomeById('mountains')
  if (weird > 0.82 && temp > 0.55 && humid < 0.45) return biomeById('badlands')
  if (temp < 0.28) return biomeById(humid > 0.5 ? 'taiga' : 'snowy_plains')
  if (temp > 0.72 && humid < 0.34) return biomeById('desert')
  if (humid < 0.36) return biomeById('savanna')
  if (humid > 0.74 && temp > 0.6) return biomeById('jungle')
  if (humid > 0.7) return biomeById('swamp')
  if (humid > 0.58 && temp > 0.42) return biomeById('dark_forest')
  if (humid > 0.44) return biomeById('forest')
  return biomeById('plains')
}

/* ==================== 矿物层表 ==================== */

/**
 * 矿物层表（10 种）
 * 每项：{ id, zh, en, color, yRange:[min,max], salt }
 * yRange 为近似可生成高度区间（用于图例展示，非精确分布）。
 */
export const ORE_LAYERS = [
  { id: 'coal', zh: '煤', en: 'Coal', color: '#3A3A3A', yRange: [0, 319], salt: 401 },
  { id: 'iron', zh: '铁', en: 'Iron', color: '#D8AF93', yRange: [-64, 319], salt: 409 },
  { id: 'copper', zh: '铜', en: 'Copper', color: '#C06A3A', yRange: [-16, 112], salt: 419 },
  { id: 'gold', zh: '金', en: 'Gold', color: '#F8C627', yRange: [-64, 32], salt: 421 },
  { id: 'redstone', zh: '红石', en: 'Redstone', color: '#D13A2A', yRange: [-64, 15], salt: 431 },
  { id: 'lapis', zh: '青金石', en: 'Lapis', color: '#2C4FA0', yRange: [-64, 64], salt: 433 },
  { id: 'diamond', zh: '钻石', en: 'Diamond', color: '#4FD6D6', yRange: [-64, 16], salt: 439 },
  { id: 'emerald', zh: '绿宝石', en: 'Emerald', color: '#35C65A', yRange: [-16, 256], salt: 443 },
  { id: 'quartz', zh: '下界石英', en: 'Nether Quartz', color: '#E8E2D8', yRange: [8, 119], salt: 449 },
  { id: 'netherite', zh: '远古残骸', en: 'Ancient Debris', color: '#6B5A55', yRange: [8, 119], salt: 457 }
]

/** 按 id 取矿物定义 */
export function oreById(id) {
  return ORE_LAYERS.find((o) => o.id === id) || null
}

/** 取某维度可用矿物 */
export function oresForDimension(dimId) {
  const dim = dimId || 'overworld'
  if (dim === 'nether') return ORE_LAYERS.filter((o) => o.id === 'gold' || o.id === 'quartz' || o.id === 'netherite')
  if (dim === 'end') return []
  return ORE_LAYERS.filter((o) => !['quartz', 'netherite'].includes(o.id))
}

/**
 * 近似矿物密度（0~1），确定性
 *
 * 说明：为近似模型。原版矿物按「矿脉 + 高度分布 + 群系」生成，
 * 此处仅用二维 fBm 噪声给出地表投影的富集概率，用于可视化参考。
 *
 * @param {number|string|bigint} seed 种子
 * @param {number} x 方块坐标 X
 * @param {number} z 方块坐标 Z
 * @param {string} oreId 矿物 id
 * @returns {number} 0~1
 */
export function oreDensityAt(seed, x, z, oreId) {
  const def = oreById(oreId)
  if (!def) return 0
  const scale = 40 + (def.yRange[1] - def.yRange[0]) * 0.6
  const v = fbm(toBigInt(seed), x, z, scale, 3, def.salt)
  return clamp01(Math.pow(v, 1.6))
}

/* ==================== 结构表 ==================== */

/**
 * 结构表（≥18 种）
 * 每项：{ id, zh, en, spacing, separation, salt, color, dimension }
 *  - spacing / separation 为「区块」单位的区域间距与分离（近似原版）
 *  - salt 用于把世界种子混淆为结构专属种子（近似做法）
 *  - color 为地图标记颜色（参考 AL 视觉表）
 *  - biomeFilter: 可选，群系白名单（结构只能在此群系生成）
 */
export const STRUCTURES = [
  { id: 'village',            zh: '村庄',            en: 'Village',            spacing: 34,  separation: 8,  salt: 10387312,   color: '#D58B35', dimension: 'overworld' },
  { id: 'pillager_outpost',   zh: '掠夺者前哨站',    en: 'Pillager Outpost',   spacing: 32,  separation: 8,  salt: 165745296,  color: '#C94B52', dimension: 'overworld' },
  { id: 'woodland_mansion',   zh: '林地府邸',        en: 'Woodland Mansion',   spacing: 80,  separation: 20, salt: 10387319,   color: '#8C67C5', dimension: 'overworld' },
  { id: 'desert_pyramid',     zh: '沙漠神殿',        en: 'Desert Pyramid',     spacing: 32,  separation: 8,  salt: 14357617,   color: '#D0A23E', dimension: 'overworld', biomeFilter: ['desert'] },
  { id: 'jungle_temple',      zh: '丛林神庙',        en: 'Jungle Temple',      spacing: 32,  separation: 8,  salt: 14357619,   color: '#4B9A56', dimension: 'overworld', biomeFilter: ['jungle'] },
  { id: 'witch_hut',          zh: '女巫小屋',        en: 'Witch Hut',          spacing: 32,  separation: 8,  salt: 14357620,   color: '#6A8D58', dimension: 'overworld' },
  { id: 'igloo',              zh: '雪屋',            en: 'Igloo',              spacing: 32,  separation: 8,  salt: 14357618,   color: '#80B6CA', dimension: 'overworld', biomeFilter: ['snowy_plains', 'snowy_taiga', 'ice_spikes', 'taiga'] },
  { id: 'ocean_monument',     zh: '海底神殿',        en: 'Ocean Monument',     spacing: 32,  separation: 5,  salt: 10387313,   color: '#34A99A', dimension: 'overworld', biomeFilter: ['ocean', 'frozen_ocean'] },
  { id: 'ocean_ruin',         zh: '海底废墟',        en: 'Ocean Ruin',         spacing: 20,  separation: 8,  salt: 14357621,   color: '#4F9EAB', dimension: 'overworld', biomeFilter: ['ocean', 'frozen_ocean'] },
  { id: 'shipwreck',          zh: '沉船',            en: 'Shipwreck',          spacing: 24,  separation: 4,  salt: 165745295,  color: '#3B9CC6', dimension: 'overworld' },
  { id: 'buried_treasure',    zh: '埋藏的宝藏',      en: 'Buried Treasure',    spacing: 8,   separation: 4,  salt: 14357622,   color: '#E0B84E', dimension: 'overworld', biomeFilter: ['beach', 'desert', 'snowy_plains'] },
  { id: 'ruined_portal',      zh: '废弃传送门',      en: 'Ruined Portal',      spacing: 40,  separation: 15, salt: 34222645,   color: '#C95B92', dimension: 'overworld' },
  { id: 'ancient_city',       zh: '远古城市',        en: 'Ancient City',       spacing: 24,  separation: 8,  salt: 20083232,   color: '#6677D9', dimension: 'overworld' },
  { id: 'trail_ruins',        zh: '古迹废墟',        en: 'Trail Ruins',        spacing: 34,  separation: 8,  salt: 83469867,   color: '#C96F3C', dimension: 'overworld' },
  { id: 'trial_chambers',     zh: '试炼密室',        en: 'Trial Chambers',     spacing: 34,  separation: 12, salt: 94251327,   color: '#4DAE72', dimension: 'overworld' },
  { id: 'mineshaft',          zh: '废弃矿井',        en: 'Mineshaft',          spacing: 8,   separation: 2,  salt: 72380111,   color: '#9B7657', dimension: 'overworld' },
  { id: 'stronghold',         zh: '要塞',            en: 'Stronghold',         spacing: 0,   separation: 0,  salt: 0,          color: '#8793A4', dimension: 'overworld' },
  { id: 'slime_chunk',        zh: '史莱姆区块',      en: 'Slime Chunk',        spacing: 1,   separation: 0,  salt: 0,          color: '#83B735', dimension: 'overworld' },
  { id: 'nether_fortress',    zh: '下界要塞',        en: 'Nether Fortress',    spacing: 27,  separation: 4,  salt: 30084232,   color: '#A94A51', dimension: 'nether' },
  { id: 'bastion_remnant',    zh: '堡垒遗迹',        en: 'Bastion Remnant',    spacing: 27,  separation: 4,  salt: 30084233,   color: '#7E6658', dimension: 'nether' },
  { id: 'end_city',           zh: '末地城',          en: 'End City',           spacing: 20,  separation: 11, salt: 10387313,   color: '#A57BC5', dimension: 'end' }
]

/** 按 id 取结构定义 */
export function structureById(id) {
  return STRUCTURES.find((s) => s.id === id) || null
}

/** 取某维度可用结构 */
export function structuresForDimension(dimId) {
  return STRUCTURES.filter((s) => s.dimension === (dimId || 'overworld'))
}

/* ==================== 结构定位 ==================== */

/** 计算某区域内候选结构的区块坐标（复刻原版区域算法） */
function structureChunkPos(seed, regionX, regionZ, spacing, separation) {
  const r = makeJavaRandom(seed)
  const l = r.nextLong()
  const m = r.nextLong()
  const n = (BigInt(regionX) * l) ^ (BigInt(regionZ) * m) ^ BigInt(seed)
  r.setSeed(n)
  const k = r.nextInt(spacing - separation)
  const j = r.nextInt(spacing - separation)
  return { cx: regionX * spacing + k, cz: regionZ * spacing + j }
}

/** 要塞：环带算法（全局生成，忽略区域参数） */
function strongholdPositions(seed) {
  const out = []
  const rings = 5
  for (let ring = 0; ring < rings; ring++) {
    const count = 3 * (ring + 1) // 每环数量：3 / 6 / 9 ...
    const radius = 1408 + ring * 3072 // 每环基础半径
    const r = makeJavaRandom(seed ^ BigInt(0x5eed00 + ring))
    const offset = r.nextDouble() * Math.PI * 2
    for (let i = 0; i < count; i++) {
      const angle = offset + (i * Math.PI * 2) / count + (r.nextDouble() - 0.5) * 0.15
      const rad = radius + (r.nextDouble() - 0.5) * 400
      out.push({ x: Math.round(Math.cos(angle) * rad), z: Math.round(Math.sin(angle) * rad) })
    }
  }
  return out
}

/**
 * 检查候选坐标是否通过群系过滤（如雪屋只在雪系生成）
 * @param {bigint} seed 世界种子
 * @param {number} wx 方块坐标 X
 * @param {number} wz 方块坐标 Z
 * @param {string[]} allowedBiomes 允许的群系 id 列表
 * @returns {boolean}
 */
function passesBiomeFilter(seed, wx, wz, allowedBiomes) {
  if (!allowedBiomes || allowedBiomes.length === 0) return true
  const b = biomeAt(seed, wx, wz, 'overworld')
  return allowedBiomes.includes(b.id)
}

/**
 * 计算某结构在指定区域内的候选坐标
 *
 * 坐标说明：返回的 { x, z } 为**方块坐标**（区块中心 cx*16+8）。
 * 特殊结构：
 *  - stronghold：忽略 regionX / regionZ，返回全局环带上的要塞坐标
 *  - slime_chunk：把 regionX / regionZ 视作**区块坐标**，命中则返回该区块中心
 *  - 带有 biomeFilter 的结构会检查候选坐标所在群系是否符合要求
 *
 * @param {number|string|bigint} seed 种子
 * @param {string} structureId 结构 id
 * @param {{regionX?:number, regionZ?:number, spacingOverride?:number, separationOverride?:number}} [opts]
 * @returns {{x:number, z:number}[]}
 */
export function structurePositions(seed, structureId, opts = {}) {
  const def = structureById(structureId)
  if (!def) return []
  const s = toBigInt(seed)

  if (structureId === 'stronghold') return strongholdPositions(s)

  const regionX = Number(opts.regionX) || 0
  const regionZ = Number(opts.regionZ) || 0

  if (structureId === 'slime_chunk') {
    return isSlimeChunk(s, regionX, regionZ) ? [{ x: regionX * 16 + 8, z: regionZ * 16 + 8 }] : []
  }

  const spacing = Number(opts.spacingOverride) || def.spacing
  const separation = Number(opts.separationOverride) || def.separation
  const mixed = s ^ BigInt(def.salt)
  const { cx, cz } = structureChunkPos(mixed, regionX, regionZ, spacing, separation)
  const wx = cx * 16 + 8
  const wz = cz * 16 + 8

  // 群系过滤：雪屋、沙漠神殿等结构只能在特定群系生成
  if (def.biomeFilter && !passesBiomeFilter(s, wx, wz, def.biomeFilter)) return []

  return [{ x: wx, z: wz }]
}

/**
 * 史莱姆区块判定（复刻原版公式）
 *
 * 原版：Random(seed + x*x*4987142 + x*5947611 + z*z*4392871 + z*78271111).nextInt(10) === 0
 *
 * @param {number|string|bigint} seed 种子
 * @param {number} chunkX 区块坐标 X
 * @param {number} chunkZ 区块坐标 Z
 * @returns {boolean}
 */
export function isSlimeChunk(seed, chunkX, chunkZ) {
  const s = toBigInt(seed)
  const x = BigInt(Math.trunc(chunkX))
  const z = BigInt(Math.trunc(chunkZ))
  let l = s
  l += x * x * 4987142n + x * 5947611n
  l += z * z * 4392871n + z * 78271111n
  return makeJavaRandom(l).nextInt(10) === 0
}

/* ==================== 地形估算（Axolotl 移植）==================== */

/**
 * 估算地形高度（0~255，对应 Minecraft Y 轴）
 * 用多层噪声叠加生成高度图，用于地形估算层和等高线。
 * @param {bigint} seed 世界种子
 * @param {number} x 方块坐标 X
 * @param {number} z 方块坐标 Z
 * @param {number} elevation 观测高度层（128/16/-32）
 * @returns {number} 0~1 的高度归一值（0=海平面，1=最高点）
 */
export function terrainHeight(seed, x, z, elevation = 128) {
  const s = typeof seed === 'bigint' ? seed : toBigInt(seed)
  // 海拔噪声（低频大陆轮廓 + 高频地形细节）
  const continent = fbm(s, x, z, 1600, 3, 2001)
  const detail = fbm(s, x, z, 300,  4, 2047)
  const altitude = continent * 0.65 + detail * 0.35
  // 根据观测高度层给出不同视觉倾向
  // 高空层（128）：海洋偏暗，陆地明亮；低空层（-32）：突出地下结构
  const elevationFactor = elevation === -32 ? 1.3 : elevation === 16 ? 1.0 : 0.85
  return clamp01(altitude * elevationFactor)
}

/* ==================== 群系高亮过滤（Axolotl 移植）==================== */

/**
 * 判断某个群系是否在指定的高亮列表中
 * @param {string} biomeId 群系 id
 * @param {string[]} highlightIds 高亮群系 id 列表
 * @returns {boolean}
 */
export function isBiomeHighlighted(biomeId, highlightIds) {
  if (!highlightIds || highlightIds.length === 0) return false
  return highlightIds.includes(biomeId)
}

/**
 * 根据高亮配置调整群系颜色：
 *  - 高亮群系：原始颜色不变
 *  - 非高亮群系：降低饱和度（变灰）
 * @param {string} color 原始 hex 颜色
 * @param {boolean} highlighted 是否高亮
 * @returns {string} 处理后的 hex 颜色
 */
export function applyBiomeHighlight(color, highlighted) {
  if (highlighted) return color
  // 转为 HSL，降低饱和度 60%
  const r = parseInt(color.slice(1, 3), 16) / 255
  const g = parseInt(color.slice(3, 5), 16) / 255
  const b = parseInt(color.slice(5, 7), 16) / 255
  const max = Math.max(r, g, b), min = Math.min(r, g, b)
  const l = (max + min) / 2
  const s = max === min ? 0 : (max - min) / (1 - Math.abs(2 * l - 1))
  const saturatedS = Math.max(0.05, s * 0.4)
  const h = max === r ? ((g - b) / (max - min)) :
            max === g ? (2 + (b - r) / (max - min)) :
                        (4 + (r - g) / (max - min))
  const hue = ((h * 60) + 360) % 360
  // HSL -> RGB
  const q = l < 0.5 ? l * (1 + saturatedS) : l + saturatedS - l * saturatedS
  const p = 2 * l - q
  const hrgb = (k) => {
    const hk = ((hue / 360) + k) % 1
    const t = hk < 1/6 ? p + (q - p) * hk * 6 :
              hk < 0.5 ? q :
              hk < 2/3 ? p + (q - p) * (2/3 - hk) * 6 : p
    return Math.round(t * 255)
  }
  return `#${hrgb(0).toString(16).padStart(2,'0')}${hrgb(1/3).toString(16).padStart(2,'0')}${hrgb(2/3).toString(16).padStart(2,'0')}`
}

/* ==================== 分享链接（Axolotl 移植）==================== */

/**
 * 构建可分享的种子地图 URL 参数
 * @param {object} workspace 工作区状态
 * @returns {Record<string,string>} URL 参数对象
 */
export function buildSeedMapShareQuery(workspace) {
  return {
    seed: String(workspace.seed ?? ''),
    dimension: workspace.dimension || 'overworld',
    mode: workspace.displayMode || 'structures',
    x: String(Math.round(workspace.center?.x ?? 0)),
    z: String(Math.round(workspace.center?.z ?? 0)),
    zoom: String(workspace.zoom ?? 1),
    terrain: workspace.terrainEstimation ? '1' : '0',
    contours: workspace.contourLines ? '1' : '0',
    highlight: (workspace.highlightedBiomes || []).join(','),
    ores: (workspace.selectedOres || []).join(','),
    yMin: workspace.oreYMin == null ? '' : String(workspace.oreYMin),
    yMax: workspace.oreYMax == null ? '' : String(workspace.oreYMax)
  }
}

/**
 * 从 URL 参数恢复工作区状态
 * @param {Record<string,string>} query URL 参数
 * @param {object} fallback 默认值
 * @returns {object} 工作区状态
 */
export function parseSeedMapShareQuery(query, fallback = {}) {
  const num = (v, def) => {
    const n = Number(v)
    return Number.isFinite(n) ? n : def
  }
  const bool = (v) => v === '1' || v === 'true'
  return {
    seed: typeof query.seed === 'string' ? query.seed : fallback.seed || '',
    dimension: ['overworld', 'nether', 'end'].includes(query.dimension) ? query.dimension : (fallback.dimension || 'overworld'),
    displayMode: query.mode === 'ores' ? 'ores' : 'structures',
    center: { x: num(query.x, fallback.center?.x || 0), z: num(query.z, fallback.center?.z || 0) },
    zoom: num(query.zoom, fallback.zoom || 1),
    terrainEstimation: bool(query.terrain),
    contourLines: bool(query.contours),
    highlightedBiomes: typeof query.highlight === 'string' && query.highlight
      ? query.highlight.split(',').filter(Boolean) : (fallback.highlightedBiomes || []),
    selectedOres: typeof query.ores === 'string' && query.ores
      ? query.ores.split(',').filter(Boolean) : (fallback.selectedOres || []),
    oreYMin: query.yMin === '' ? null : num(query.yMin, fallback.oreYMin ?? null),
    oreYMax: query.yMax === '' ? null : num(query.yMax, fallback.oreYMax ?? null)
  }
}

/* ==================== 种子历史（Axolotl 移植）==================== */

const HISTORY_KEY = 'zenith.seed-map.history.v1'
const HISTORY_LIMIT = 60

export function loadSeedMapHistory() {
  if (typeof localStorage === 'undefined') return []
  try {
    const raw = localStorage.getItem(HISTORY_KEY)
    return raw ? JSON.parse(raw) : []
  } catch { return [] }
}

export function saveSeedMapHistory(entries) {
  if (typeof localStorage === 'undefined') return
  try { localStorage.setItem(HISTORY_KEY, JSON.stringify(entries)) } catch {}
}

/**
 * 记录一次种子查看
 * @param {object} draft { seed, edition, gameVersion, source, instanceName?, worldName? }
 * @param {number} now 时间戳
 * @returns {object[]} 更新后的历史列表
 */
export function recordSeedMapHistory(draft, now = Date.now()) {
  const seed = String(draft.seed || '').trim().slice(0, 256)
  if (!seed) return loadSeedMapHistory()
  const entries = loadSeedMapHistory()
  const id = `${draft.edition || 'java'}:${seed}`
  const existing = entries.find((e) => e.id === id)
  const next = {
    id,
    seed,
    edition: draft.edition || 'java',
    gameVersion: draft.gameVersion || '',
    source: draft.source || 'manual',
    instanceName: draft.instanceName,
    worldName: draft.worldName,
    firstViewedAt: existing?.firstViewedAt ?? now,
    lastViewedAt: now,
    completedFeatures: draft.completedFeatures ?? existing?.completedFeatures ?? [],
    completedOres: draft.completedOres ?? existing?.completedOres ?? []
  }
  const merged = [next, ...entries.filter((e) => e.id !== id)].slice(0, HISTORY_LIMIT)
  saveSeedMapHistory(merged)
  return merged
}

export function removeSeedMapHistoryEntry(id) {
  const entries = loadSeedMapHistory().filter((e) => e.id !== id)
  saveSeedMapHistory(entries)
  return entries
}

export function clearSeedMapHistory() {
  saveSeedMapHistory([])
  return []
}

/* ==================== 维度 ==================== */

/**
 * 维度表：每项含该维度可用的结构 / 群系 / 矿物 id 过滤
 */
export const DIMENSIONS = [
  {
    id: 'overworld',
    zh: '主世界',
    en: 'Overworld',
    structureIds: structuresForDimension('overworld').map((s) => s.id),
    biomeIds: biomesForDimension('overworld').map((b) => b.id),
    oreIds: oresForDimension('overworld').map((o) => o.id)
  },
  {
    id: 'nether',
    zh: '下界',
    en: 'Nether',
    structureIds: structuresForDimension('nether').map((s) => s.id),
    biomeIds: biomesForDimension('nether').map((b) => b.id),
    oreIds: oresForDimension('nether').map((o) => o.id)
  },
  {
    id: 'end',
    zh: '末地',
    en: 'End',
    structureIds: structuresForDimension('end').map((s) => s.id),
    biomeIds: biomesForDimension('end').map((b) => b.id),
    oreIds: oresForDimension('end').map((o) => o.id)
  }
]

/** 取某维度定义 */
export function dimensionById(id) {
  return DIMENSIONS.find((d) => d.id === id) || DIMENSIONS[0]
}

/**
 * 支持的版本列表（近似 Axolotl 的 fallback versions，供选择器使用）
 * 按最新版本优先排序。
 */
export const SEED_MAP_VERSIONS = [
  '1.21.8', '1.21.6', '1.21.5', '1.21.4', '1.21.3', '1.21.1',
  '1.20.4', '1.20.2', '1.20.1', '1.20',
  '1.19.4', '1.19.2',
  '1.18.2', '1.18.1', '1.18',
  '1.17.1', '1.17',
  '1.16.5', '1.16.4',
  '1.15.2',
  '1.14.4',
  '1.13.2',
  '1.12.2',
  '1.11.2',
  '1.10.2',
  '1.9.4',
  '1.8.9'
]

/**
 * 按语言取名称（结构 / 群系 / 矿物通用）
 * @param {{zh?:string, en?:string}} item
 * @param {string} localeId 'zh-CN' | 'en-US'
 */
export function nameOf(item, localeId) {
  if (!item) return ''
  return localeId === 'en-US' ? item.en || item.id : item.zh || item.id
}
