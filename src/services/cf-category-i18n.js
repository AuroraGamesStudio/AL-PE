/**
 * CurseForge 分类 / 标签的中文本地化与中文查询改写
 *
 * 说明：
 *  - CF_NAME_TRANSLATIONS 逐条移植自 Axolotl 的 curseforge-category-map.ts（约 310 条 slug → 中文），
 *    用于把 CurseForge 返回的英文分类名 / slug 展示成中文。
 *  - 另新增 CF_QUERY_ALIASES（中文名 → 英文关键词候选）与 translateQuery()，用于「中文搜索改写」：
 *    当用户输入中文时，改写成对应的英文关键词再发给数据源检索。
 *  - 本文件为纯 JS，无第三方依赖。
 */

export const CF_EXTRA_CATEGORY_HEADER = 'cf-extra'
export const CF_CATEGORY_VALUE_PREFIX = 'cf:'

/** Modrinth 分类 slug → CurseForge 分类 slug 候选（运行时仍优先精确匹配线上 CF 分类） */
const MODRINTH_TO_CURSEFORGE_SLUGS = {
  adventure: ['adventure-rpg', 'adventure-and-rpg', 'adventure'],
  atmosphere: ['fantasy', 'realistic'],
  audio: ['sound'],
  blocks: ['world-gen'],
  bloom: ['realistic', 'fantasy'],
  cartoon: ['traditional', 'fantasy'],
  challenging: ['hardcore', 'expert'],
  combat: ['armor-weapons-tools', 'combat-pvp'],
  'core-shaders': ['realistic', 'fantasy'],
  cursed: ['mc-miscellaneous', 'miscellaneous'],
  decoration: ['cosmetic'],
  economy: ['economy'],
  entities: ['world-mobs', 'mobs'],
  environment: ['world-gen', 'world-biomes'],
  equipment: ['armor-weapons-tools'],
  fantasy: ['fantasy', 'magic', 'adventure-and-rpg'],
  foliage: ['world-biomes', 'world-gen'],
  fonts: ['font-packs'],
  food: ['mc-food', 'food'],
  'game-mechanics': ['mc-miscellaneous', 'mechanics'],
  gui: ['map-information'],
  items: ['armor-weapons-tools'],
  'kitchen-sink': ['extra-large', 'multiplayer'],
  library: ['library-api', 'library'],
  lightweight: ['small-light', 'performance', 'vanilla'],
  locale: ['font-packs'],
  magic: ['magic'],
  management: ['server-utility', 'admin-tools'],
  minigame: ['mini-game', 'fun'],
  mobs: ['world-mobs', 'mobs'],
  modded: ['mod-support'],
  models: ['cosmetic'],
  multiplayer: ['multiplayer'],
  optimization: ['performance'],
  'path-tracing': ['realistic', 'photo-realistic'],
  pve: ['adventure-and-rpg', 'adventure-rpg', 'hardcore'],
  pvp: ['combat-pvp', 'armor-weapons-tools'],
  quests: ['quests', 'adventure-and-rpg'],
  realistic: ['realistic', 'photo-realistic'],
  simplistic: ['traditional', 'vanilla', 'small-light'],
  social: ['multiplayer', 'chat-related'],
  storage: ['storage'],
  technology: ['technology', 'tech'],
  themed: ['steampunk', 'medieval', 'modern'],
  transportation: ['technology-player-transport', 'tech', 'technology'],
  tweaks: ['utility-qol', 'vanilla'],
  utility: ['utility-qol', 'utility'],
  'vanilla-like': ['vanilla', 'traditional', 'small-light'],
  worldgen: ['world-gen', 'exploration']
}

/** CurseForge 分类 slug / 英文名 → 简体中文（key 为归一化后的 slug） */
export const CF_NAME_TRANSLATIONS = {
  addon: '附加内容',
  addons: '附加内容',
  advanced: '进阶',
  adventure: '冒险',
  ae2: '应用能源 2',
  aether: '天境',
  age: '时代',
  ages: '时代',
  agriculture: '农业',
  anarchy: '无政府',
  animated: '动态',
  api: 'API',
  atm: 'ATM 系列',
  atmosphere: '氛围',
  atmospheric: '氛围',
  audio: '音频',
  automation: '自动化',
  beginner: '新手友好',
  beginners: '新手友好',
  biomes: '生物群系',
  blocks: '方块',
  bloom: '泛光',
  botania: '植物魔法',
  builders: '建筑',
  building: '建筑',
  bukkit: 'Bukkit',
  bungeecord: 'BungeeCord',
  campaign: '战役',
  cartoon: '卡通',
  categories: '分类',
  category: '分类',
  cave: '洞穴',
  caves: '洞穴',
  challenge: '挑战',
  challenging: '高挑战',
  chat: '聊天',
  cobblemon: '宝可梦',
  colored: '彩色',
  combat: '战斗',
  community: '社区',
  coop: '合作',
  cosmetic: '装饰',
  cosmetics: '装饰',
  crafttweaker: 'CraftTweaker',
  create: '机械动力',
  creative: '创造',
  ctm: '连接纹理',
  cursed: '诅咒',
  customization: '自定义',
  datapack: '数据包',
  datapacks: '数据包',
  decoration: '装饰',
  difficult: '困难',
  difficulty: '难度',
  dimension: '维度',
  dimensions: '维度',
  easy: '简单',
  economy: '经济',
  education: '教育',
  emi: 'EMI',
  end: '末地',
  energy: '能源',
  enigmatica: 'Enigmatica',
  entities: '实体',
  equipment: '装备',
  expert: '专家难度',
  exploration: '探索',
  fabric: 'Fabric',
  fantasy: '奇幻',
  farming: '农业',
  fixed: '固定',
  fonts: '字体',
  food: '食物',
  forestry: '林业',
  forge: 'Forge',
  ftb: 'FTB',
  fun: '娱乐',
  galacticraft: '星系',
  gamestages: '游戏阶段',
  general: '通用',
  genetics: '基因',
  gregtech: '格雷科技',
  gtnh: 'GTNH',
  gui: '界面',
  hard: '困难',
  hardcore: '极限',
  heavy: '重度',
  high: '高配',
  horror: '恐怖',
  hqm: '极限任务',
  hybrid: '混合',
  ic2: '工业 2',
  immersive: '沉浸工程',
  industrial: '工业',
  information: '信息',
  informational: '信息',
  integration: '集成',
  intermediate: '中等',
  items: '物品',
  jei: 'JEI',
  kubejs: 'KubeJS',
  lan: '局域网',
  languages: '语言',
  large: '大型',
  library: '支持库',
  light: '轻量',
  lightweight: '轻量',
  liteloader: 'LiteLoader',
  locales: '语言',
  localization: '本地化',
  magic: '魔法',
  mechanics: '机制',
  medieval: '中世纪',
  medium: '中型',
  mega: '大型',
  mekanism: '通用机械',
  minigame: '小游戏',
  minigames: '小游戏',
  misc: '杂项',
  miscellaneous: '杂项',
  mixed: '综合',
  mobs: '生物',
  mod: '模组',
  modded: '模组化',
  models: '模型',
  modern: '现代',
  modpack: '整合包',
  modpacks: '整合包',
  mods: '模组',
  multiplayer: '多人',
  neoforge: 'NeoForge',
  nether: '下界',
  nomifactory: '诺米工厂',
  oceanblock: '海岛',
  official: '官方',
  op: '超模',
  optimization: '优化',
  options: '选项',
  ores: '矿石',
  overpowered: '超模',
  paper: 'Paper',
  pbr: 'PBR',
  performance: '性能优化',
  photorealistic: '写实',
  pixelmon: '神奇宝贝',
  plugin: '插件',
  plugins: '插件',
  plugman: '插件管理',
  potato: '低配',
  processing: '加工',
  progression: '进度导向',
  prominence: 'Prominence',
  protection: '保护',
  purpur: 'Purpur',
  pve: 'PvE',
  pvp: 'PvP',
  qol: '生活质量',
  quest: '任务',
  quests: '任务',
  quilt: 'Quilt',
  realistic: '写实',
  redstone: '红石',
  rei: 'REI',
  resourcepacks: '资源包',
  rift: 'Rift',
  rlcraft: 'RLCraft',
  roleplay: '角色扮演',
  rpg: 'RPG',
  science: '科学',
  scifi: '科幻',
  server: '服务器',
  shader: '光影',
  shaders: '光影',
  simplistic: '简约',
  singleplayer: '单人',
  skyblock: '空岛',
  skyfactory: '天空工厂',
  small: '小型',
  smp: '多人生存',
  sound: '音效',
  space: '太空',
  spigot: 'Spigot',
  steampunk: '蒸汽朋克',
  stoneblock: '石块空岛',
  storage: '存储',
  story: '剧情',
  structures: '结构',
  survival: '生存',
  tech: '科技',
  technology: '科技',
  teleportation: '传送',
  thaumcraft: '神秘时代',
  themed: '主题',
  thermal: '热力系列',
  tinkers: '匠魂',
  traditional: '传统',
  transport: '运输',
  transportation: '交通',
  tweaks: '微调',
  twilight: '暮色',
  twitch: 'Twitch',
  ultra: '极致',
  utility: '实用',
  valhelsia: 'Valhelsia',
  vanilla: '原版+',
  velocity: 'Velocity',
  waterfall: 'Waterfall',
  world: '世界',
  worldgen: '世界生成',
  worlds: '世界',
  '128x': '128x',
  '16x': '16x',
  '256x': '256x',
  '32x': '32x',
  '512x': '512x',
  '512x-and-higher': '512x+',
  '512x-plus': '512x+',
  '64x': '64x',
  'admin-tools': '管理工具',
  'adventure-and-rpg': '冒险与 RPG',
  'adventure-maps': '冒险地图',
  'adventure-rpg': '冒险与 RPG',
  'adventure-worlds': '冒险世界',
  'all-the-mods': 'ATM 系列',
  'anti-griefing': '反破坏',
  'anti-griefing-tools': '反破坏',
  'api-and-library': '支持库与 API',
  'applied-energistics-2': '应用能源 2',
  'armor-tools-and-weapons': '盔甲、工具与武器',
  'armor-tools-weapons': '盔甲、工具与武器',
  'armor-weapons-tools': '盔甲、工具与武器',
  'better-minecraft': 'Better Minecraft',
  'blood-magic': '血魔法',
  'bug-fix': '漏洞修复',
  'bug-fixes': '漏洞修复',
  'co-op': '合作',
  'colored-lighting': '彩色光照',
  'combat-pvp': '战斗 / PvP',
  'connected-textures': '连接纹理',
  'core-shaders': '核心光影',
  'create-based': '机械动力向',
  'creation-worlds': '创造世界',
  'data-packs': '数据包',
  'data-packs-and-scripts': '数据包与脚本',
  'developer-tools': '开发工具',
  'divine-journey': '神圣之旅',
  'economy-plugins': '经济插件',
  'exploration-adventure': '探索冒险',
  'extra-large': '超大型',
  'fixed-inventory': '固定物品栏',
  'font-packs': '字体包',
  'food-and-farming': '食物与农业',
  'food-farming': '食物与农业',
  'ftb-official-pack': 'FTB 官方整合包',
  'ftb-quests': 'FTB 任务',
  'game-map': '游戏地图',
  'game-mechanics': '游戏机制',
  'genetic-engineering': '基因工程',
  'hardcore-questing': '极限任务',
  'immersive-engineering': '沉浸工程',
  'industrial-craft': '工业',
  'kitchen-sink': '大杂烩',
  'kitchen-sinks': '大杂烩',
  'library-api': '支持库与 API',
  'magic-based': '魔法向',
  'map-and-information': '地图与信息',
  'map-based': '基于地图',
  'map-information': '地图与信息',
  'mc-frp': 'MC FRP',
  'mini-game': '小游戏',
  'mod-support': '模组支持',
  'modded-worlds': '模组世界',
  'ores-resources': '矿石与资源',
  'parkour-maps': '跑酷地图',
  'path-tracing': '路径追踪',
  'photo-realistic': '写实',
  'player-transport': '玩家运输',
  'puzzle-maps': '解谜地图',
  'quality-of-life': '生活质量',
  'ray-tracing': '光线追踪',
  'resource-packs': '资源包',
  'role-playing': '角色扮演',
  'sci-fi': '科幻',
  'server-pack': '服务器包',
  'server-ready': '服务器就绪',
  'server-utility': '服务器实用',
  'sevs-tech': 'SevTech',
  'single-player': '单人',
  'sky-block': '空岛',
  'sky-factory': '天空工厂',
  'small-light': '小型 / 轻量',
  'story-driven': '剧情向',
  'survival-maps': '生存地图',
  'tech-and-magic': '科技与魔法',
  'tech-based': '科技向',
  'tech-magic': '科技魔法',
  'thermal-expansion': '热力膨胀',
  'tinkers-construct': '匠魂',
  'twilight-forest': '暮色森林',
  'twitch-integration': 'Twitch 集成',
  'utility-and-qol': '实用与生活质量',
  'utility-qol': '实用与生活质量',
  'vanilla-like': '原版风格',
  'vanilla-plus': '原版+',
  'vault-hunters': 'Vault Hunters',
  'website-administration': '网站管理',
  'world-editing': '世界编辑',
  'world-editing-and-management': '世界编辑与管理',
  'world-gen': '世界生成',
  'world-generation': '世界生成',
  'world-generators': '世界生成器',
  'world-management': '世界管理'
}

/** 把任意字符串归一化成 slug：小写、& → and、去引号、非字母数字转连字符 */
export function normalizeSlug(value) {
  return String(value == null ? '' : value)
    .trim()
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/['"]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

/** 去重数字数组 */
function uniqueNumbers(values) {
  return [...new Set(values.filter((value) => Number.isFinite(value)))]
}

/** 依序查表 */
function lookupTranslation(...rawValues) {
  for (const raw of rawValues) {
    if (!raw) continue
    const key = normalizeSlug(raw)
    if (!key) continue
    const hit = CF_NAME_TRANSLATIONS[key]
    if (hit) return hit
  }
  return undefined
}

/** 判断是否是 cf: 前缀的 CurseForge 专有分类值 */
export function isCurseForgeOnlyCategoryName(name) {
  return String(name || '').startsWith(CF_CATEGORY_VALUE_PREFIX)
}

/** 从 cf:123 解析出数字 id */
export function parseCurseForgeCategoryValue(name) {
  if (!isCurseForgeOnlyCategoryName(name)) return undefined
  const id = Number(String(name).slice(CF_CATEGORY_VALUE_PREFIX.length))
  return Number.isFinite(id) ? id : undefined
}

/** 生成 cf:123 形式的分类值 */
export function curseForgeCategoryValue(id) {
  return `${CF_CATEGORY_VALUE_PREFIX}${id}`
}

/**
 * 本地化 CF 标签：先查表，查不到则做 Title Case，保证未翻译的英文标签也可读。
 * 支持传入多个候选（如 slug、name），按顺序命中。
 */
export function localizeCurseForgeLabel(...rawValues) {
  const translated = lookupTranslation(...rawValues)
  if (translated) return translated

  const fallback = rawValues.find((value) => Boolean(value && String(value).trim()))
  if (!fallback) return ''

  return String(fallback)
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, (char) => char.toUpperCase())
}

/** 本地化分类对象（优先 slug，其次 name） */
export function localizeCurseForgeCategoryName(category) {
  if (!category) return ''
  return localizeCurseForgeLabel(category.slug, category.name)
}

/** 批量本地化标签数组 */
export function localizeCurseForgeCategoryLabels(labels) {
  if (!Array.isArray(labels) || !labels.length) return []
  return labels.map((label) => localizeCurseForgeLabel(label))
}

/** 建立分类索引：bySlug（slug/name → 分类数组）、byId（id → 分类） */
export function buildCurseForgeCategoryIndex(categories) {
  const bySlug = new Map()
  const byId = new Map()
  const list = Array.isArray(categories) ? categories : []

  for (const category of list) {
    if (!category || category.isClass) continue
    byId.set(category.id, category)
    const keys = [category.slug, category.name]
      .filter(Boolean)
      .map((value) => normalizeSlug(value))
    for (const key of keys) {
      const bucket = bySlug.get(key) || []
      bucket.push(category)
      bySlug.set(key, bucket)
    }
  }

  return { bySlug, byId }
}

/** Modrinth 分类 slug → CF 分类 id（最多返回 1 个，避免 AND 过滤导致空结果） */
export function mapModrinthCategoryToCurseForgeIds(modrinthSlug, categories) {
  const { bySlug } = buildCurseForgeCategoryIndex(categories)
  const normalized = normalizeSlug(modrinthSlug)

  const exact = bySlug.get(normalized) || []
  if (exact.length > 0) {
    return uniqueNumbers(exact.map((category) => category.id)).slice(0, 1)
  }

  for (const alias of (MODRINTH_TO_CURSEFORGE_SLUGS[normalized] || []).map(normalizeSlug)) {
    const matches = bySlug.get(alias) || []
    if (matches.length > 0) {
      return uniqueNumbers(matches.map((category) => category.id)).slice(0, 1)
    }
  }

  return []
}

/** 从过滤值（分类 slug / cf:id / 数字 id）解析出 CF 分类 id，最多 10 个 */
export function resolveCurseForgeCategoryIdsFromFilterValues(values, categories, loaderSlugs) {
  const { bySlug, byId } = buildCurseForgeCategoryIndex(categories)
  const list = Array.isArray(values) ? values : []
  const loaders = loaderSlugs instanceof Set ? loaderSlugs : new Set(loaderSlugs || [])
  const ids = []

  for (const value of list) {
    const normalized = normalizeSlug(value)
    if (!normalized || loaders.has(normalized) || loaders.has(value)) continue

    const prefixedId = parseCurseForgeCategoryValue(value)
    if (prefixedId !== undefined) {
      if (byId.has(prefixedId) || (categories || []).some((category) => category.id === prefixedId)) {
        ids.push(prefixedId)
      }
      continue
    }

    if (/^\d+$/.test(value)) {
      const numericId = Number(value)
      if (byId.has(numericId) || (categories || []).some((category) => category.id === numericId)) {
        ids.push(numericId)
        continue
      }
    }

    const directMatches = bySlug.get(normalized) || []
    if (directMatches.length > 0) {
      ids.push(...directMatches.map((category) => category.id))
      continue
    }

    ids.push(...mapModrinthCategoryToCurseForgeIds(value, categories))
  }

  return uniqueNumbers(ids).slice(0, 10)
}

/**
 * 中文查询别名表：中文名 → 英文关键词候选数组。
 * 由 CF_NAME_TRANSLATIONS 反向展开，再补充常见中文别名（覆盖国内玩家常用叫法）。
 */
export const CF_QUERY_ALIASES = (() => {
  const map = new Map()
  const add = (cn, list) => {
    if (!cn) return
    const bucket = map.get(cn) || []
    for (const item of list) {
      if (item && !bucket.includes(item)) bucket.push(item)
    }
    map.set(cn, bucket)
  }

  // 反向展开：中文 → [slug]
  for (const [slug, cn] of Object.entries(CF_NAME_TRANSLATIONS)) {
    add(cn, [slug])
  }

  // 手工补充常见中文别名（含中文圈常用叫法与英文关键词）
  const manual = {
    机械动力: ['create'],
    通用机械: ['mekanism'],
    暮色森林: ['twilight forest', 'twilightforest', 'twilight-forest'],
    匠魂: ['tinkers', 'tconstruct', 'tinkers construct'],
    等价交换: ['projecte', 'equivalent exchange'],
    拔刀剑: ['slashblade'],
    植物魔法: ['botania'],
    应用能源: ['ae2', 'applied energistics 2', 'applied-energistics-2'],
    应用能源2: ['ae2', 'applied energistics 2'],
    工业: ['industrial craft', 'ic2', 'industrial-craft'],
    工业时代: ['ic2', 'industrial craft'],
    林业: ['forestry'],
    神秘时代: ['thaumcraft'],
    热力膨胀: ['thermal expansion', 'thermal-expansion', 'thermal'],
    血魔法: ['blood magic', 'blood-magic'],
    星系: ['galacticraft'],
    宝可梦: ['cobblemon', 'pixelmon'],
    神奇宝贝: ['pixelmon'],
    格雷科技: ['gregtech'],
    空岛: ['skyblock', 'sky block'],
    天空工厂: ['skyfactory', 'sky factory'],
    极限: ['hardcore'],
    性能优化: ['performance', 'optimization'],
    优化: ['optimization', 'performance'],
    光影: ['shader', 'shaders'],
    材质包: ['resource pack', 'resourcepack', 'resource-packs'],
    资源包: ['resource pack', 'resourcepack'],
    数据包: ['datapack', 'datapacks'],
    整合包: ['modpack', 'modpacks'],
    模组: ['mod', 'mods'],
    地图: ['map', 'maps'],
    任务: ['quests', 'quest'],
    科技: ['tech', 'technology'],
    魔法: ['magic'],
    冒险: ['adventure'],
    农业: ['farming', 'agriculture'],
    食物: ['food'],
    生物: ['mobs'],
    存储: ['storage'],
    能源: ['energy'],
    红石: ['redstone'],
    装饰: ['decoration', 'cosmetic'],
    战斗: ['combat'],
    多人: ['multiplayer'],
    服务器: ['server'],
    音乐: ['audio', 'sound'],
    声音: ['sound'],
    界面: ['gui'],
    字体: ['fonts'],
    洞穴: ['cave', 'caves'],
    维度: ['dimension', 'dimensions'],
    矿石: ['ores'],
    建筑: ['building', 'builders'],
    原版: ['vanilla'],
    生存: ['survival'],
    小游戏: ['minigame', 'mini-game'],
    恐怖: ['horror'],
    科幻: ['scifi', 'sci-fi'],
    中世纪: ['medieval'],
    现代: ['modern'],
    蒸汽朋克: ['steampunk'],
    太空: ['space'],
    交通: ['transportation', 'transport'],
    传送: ['teleportation'],
    自定义: ['customization'],
    支持库: ['library', 'library-api'],
    经济: ['economy']
  }

  for (const [cn, list] of Object.entries(manual)) {
    add(cn, list)
  }

  return map
})()

const CJK_PATTERN = /[\u3400-\u9fff\uf900-\ufaff]/

/**
 * 中文查询改写：若查询含 CJK 字符，返回改写后的英文关键词候选。
 * @returns {{rewritten:string[], original:string, matched:string[]}}
 */
export function translateQuery(query) {
  const text = String(query == null ? '' : query).trim()
  if (!text || !CJK_PATTERN.test(text)) {
    return { rewritten: [], original: text, matched: [] }
  }

  const out = []
  const matched = []
  const seen = new Set()
  const pushAll = (list) => {
    for (const word of list) {
      if (!word) continue
      const key = String(word).toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      out.push(word)
    }
  }

  // 1) 整串命中
  const whole = CF_QUERY_ALIASES.get(text)
  if (whole) {
    pushAll(whole)
    matched.push(text)
  }

  // 2) 子串命中（按 key 长度从长到短，避免「工业」覆盖「工业时代」）
  const keys = [...CF_QUERY_ALIASES.keys()]
    .filter((key) => key.length >= 2)
    .sort((a, b) => b.length - a.length)
  for (const key of keys) {
    if (key === text) continue
    if (text.includes(key)) {
      pushAll(CF_QUERY_ALIASES.get(key))
      if (!matched.includes(key)) matched.push(key)
    }
  }

  // 3) 混合输入时保留英文残留词
  const latin = text.match(/[a-zA-Z][a-zA-Z0-9-]*(?:\s+[a-zA-Z0-9-]+)*/g)
  if (latin) pushAll(latin.map((item) => item.trim()))

  // 4) 无任何匹配时，至少返回原文，交给数据源做宽松检索
  if (!out.length) out.push(text)

  return { rewritten: out, original: text, matched }
}
