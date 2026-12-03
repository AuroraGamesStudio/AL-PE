/**
 * Modrinth + CurseForge 多源结果融合排序（移植自 Axolotl 的 browse-merge.ts）
 *
 * 说明：
 *  - 逐行移植 AL 的排序融合逻辑，保留其权重：中文相关度 / 排名 / 下载量 三者加权。
 *  - 新增 computeChineseSearchScore()：本地中文相关度（0~1），无 CJK 查询时返回 0。
 *  - 融合后每项保留 provider 字段（'modrinth' | 'curseforge'），供 UI 打来源标签。
 */

const CJK_PATTERN = /[\u3400-\u9fff\uf900-\ufaff]/

/** 文本归一化：小写、去标点、压缩空白（保留 CJK 字符） */
function normalizeText(value) {
  return String(value == null ? '' : value)
    .toLowerCase()
    .replace(/[\s\u3000]+/g, ' ')
    .replace(/[^\u3400-\u9fff\uf900-\ufaffa-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** 分词：ASCII 词元 + CJK 二元组 */
function tokenize(text) {
  const tokens = []
  const ascii = String(text).match(/[a-z0-9]+/g) || []
  tokens.push(...ascii)
  const cjkRuns = String(text).match(/[\u3400-\u9fff\uf900-\ufaff]+/g) || []
  for (const run of cjkRuns) {
    if (run.length === 1) {
      tokens.push(run)
      continue
    }
    for (let i = 0; i < run.length - 1; i += 1) tokens.push(run.slice(i, i + 2))
  }
  return tokens
}

/** 从 hit 中收集用于匹配的文本片段 */
function collectHaystack(hit) {
  const parts = []
  if (hit.title) parts.push(hit.title)
  if (hit.description) parts.push(hit.description)
  if (hit.slug) parts.push(hit.slug)
  const cats = hit.localizedCategories || hit.categories
  if (Array.isArray(cats)) parts.push(...cats.filter(Boolean).map(String))
  else if (typeof cats === 'string') parts.push(cats)
  return parts.join(' ')
}

/**
 * 本地中文相关度（0~1）：把 query 与标题 / 描述 / 已本地化分类名做归一化后匹配。
 * 包含匹配给高分，词元重叠给基础分；无 CJK 查询返回 0。
 */
export function computeChineseSearchScore(query, hit) {
  const raw = String(query == null ? '' : query).trim()
  if (!raw || !CJK_PATTERN.test(raw)) return 0
  if (!hit) return 0

  const q = normalizeText(raw)
  if (!q) return 0

  const hay = normalizeText(collectHaystack(hit))
  if (!hay) return 0

  // 完整包含
  if (hay.includes(q)) return 1

  const qTokens = tokenize(q)
  if (!qTokens.length) return 0

  const hayTokens = new Set(tokenize(hay))
  let overlapCount = 0
  for (const token of qTokens) {
    if (hayTokens.has(token)) overlapCount += 1
  }
  const overlapScore = overlapCount / qTokens.length

  // CJK 子串部分命中（二元组在 hay 中出现即算）
  let partialCount = 0
  for (const token of qTokens) {
    if (token.length >= 2 && hay.includes(token)) partialCount += 1
  }
  const partialScore = partialCount / qTokens.length

  return Math.max(overlapScore, partialScore) * 0.9
}

/** 取 provider 与 project_id */
function providerKey(hit) {
  const provider = hit.provider || 'modrinth'
  const projectId = String(hit.id != null ? hit.id : hit.project_id != null ? hit.project_id : '')
  return `${provider}:${projectId}`
}

function compareStableHit(left, right) {
  const leftId = String(left.id != null ? left.id : left.project_id != null ? left.project_id : '')
  const rightId = String(right.id != null ? right.id : right.project_id != null ? right.project_id : '')
  const projectDelta = leftId.localeCompare(rightId)
  if (projectDelta !== 0) return projectDelta
  const leftProvider = left.provider || 'modrinth'
  const rightProvider = right.provider || 'modrinth'
  return leftProvider.localeCompare(rightProvider)
}

function toTimestamp(value) {
  if (!value) return 0
  const time = Date.parse(value)
  return Number.isFinite(time) ? time : 0
}

function maxMetric(hits, read) {
  let max = 0
  for (const hit of hits) {
    const value = read(hit)
    if (value > max) max = value
  }
  return max
}

function normalize(value, max) {
  if (max <= 0) return 0
  return value / max
}

function sortByMetric(hits, read, limit) {
  return [...hits]
    .sort((left, right) => {
      const delta = read(right) - read(left)
      if (delta !== 0) return delta
      return providerKey(left).localeCompare(providerKey(right))
    })
    .slice(0, limit)
}

/**
 * 融合两个来源的分页结果（用于「全部来源」模式）。
 * 说明：双源分页仍各自使用相同的 offset（已知限制：翻页时可能出现轻微重叠或空洞）。
 * 指标排序优先于严格交替，以保证排序控件语义稳定。
 *
 * @param {{modrinthHits:any[], curseForgeHits:any[], sort?:string, query?:string, limit:number}} options
 */
export function mergeBrowseResults(options) {
  const { modrinthHits = [], curseForgeHits = [], sort, query, limit } = options || {}
  const maxLimit = Number.isFinite(limit) ? limit : 20

  // 补齐 provider 与中文相关度字段
  const tag = (hit, provider) => {
    if (!hit || typeof hit !== 'object') return null
    const next = { ...hit, provider: hit.provider || provider }
    if (typeof next.chinese_search_score !== 'number') {
      next.chinese_search_score = computeChineseSearchScore(query, next)
    }
    return next
  }

  const mr = modrinthHits.map((hit) => tag(hit, 'modrinth')).filter(Boolean)
  const cf = curseForgeHits.map((hit) => tag(hit, 'curseforge')).filter(Boolean)
  const combined = [...mr, ...cf]

  if (combined.length === 0 || maxLimit <= 0) return []

  const effectiveSort = sort || 'relevance'
  const hasQuery = Boolean(query && String(query).trim())

  if (effectiveSort === 'downloads') {
    return sortByMetric(combined, (hit) => hit.downloads || 0, maxLimit)
  }

  if (effectiveSort === 'updated') {
    return sortByMetric(combined, (hit) => toTimestamp(hit.dateModified || hit.date_modified), maxLimit)
  }

  if (effectiveSort === 'newest') {
    return sortByMetric(combined, (hit) => toTimestamp(hit.dateCreated || hit.date_created), maxLimit)
  }

  if (effectiveSort === 'follows') {
    const maxFollows = maxMetric(mr, (hit) => hit.follows || 0)
    const maxDownloads = maxMetric(cf, (hit) => hit.downloads || 0)
    return [...combined]
      .map((hit) => {
        const score =
          hit.provider === 'curseforge'
            ? normalize(hit.downloads || 0, maxDownloads)
            : normalize(hit.follows || 0, maxFollows)
        return { hit, score }
      })
      .sort((left, right) => {
        const delta = right.score - left.score
        if (delta !== 0) return delta
        return compareStableHit(left.hit, right.hit)
      })
      .slice(0, maxLimit)
      .map((item) => item.hit)
  }

  // relevance（默认）与未知排序：排名融合 + 下载量先验
  const ranked = new Map()
  const maxDownloads = maxMetric(combined, (hit) => hit.downloads || 0)
  const maxChineseScore = maxMetric(combined, (hit) => hit.chinese_search_score || 0)
  const chineseWeight = hasQuery && maxChineseScore > 0 ? 0.65 : 0
  const rankWeight = chineseWeight > 0 ? 0.27 : hasQuery ? 0.82 : 0.55
  const downloadWeight = 1 - chineseWeight - rankWeight
  const rankBias = hasQuery ? 12 : 20

  for (const hits of [mr, cf]) {
    hits.forEach((hit, index) => {
      const rankScore = 1 / (rankBias + index + 1)
      const downloadScore = normalize(Math.log1p(hit.downloads || 0), Math.log1p(maxDownloads))
      const chineseScore = normalize(hit.chinese_search_score || 0, maxChineseScore)
      const score =
        chineseWeight * chineseScore + rankWeight * rankScore + downloadWeight * downloadScore
      ranked.set(providerKey(hit), { hit, score })
    })
  }

  return [...ranked.values()]
    .sort((left, right) => {
      const delta = right.score - left.score
      if (delta !== 0) return delta
      return compareStableHit(left.hit, right.hit)
    })
    .slice(0, maxLimit)
    .map((item) => item.hit)
}

/** 兼容 AL 的命名导出 */
export const mergeProviderResults = mergeBrowseResults
