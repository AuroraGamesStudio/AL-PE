import fs from 'fs/promises'
import path from 'path'
import { GamePaths } from './GamePaths.js'
import { writeZip } from './Zip.js'

/**
 * 配方生成器（RecipeService）
 *
 * 把用户在界面里填写的配方，编译成 Minecraft 数据包（datapack）：
 *   <name>.zip
 *     ├─ pack.mcmeta
 *     └─ data/<namespace>/recipes/<name>.json   （1.21 起为 recipe/）
 *
 * 支持：有序合成 / 无序合成 / 熔炼 / 高炉 / 烟熏 / 营火 / 切石 / 锻造（升级与纹饰）。
 *
 * 版本引擎与 Axolotl 启动器对齐：
 *   - 每个版本对应一个 pack_format（1.21.9 起为 [min, max] 区间）；
 *   - 1.21 起配方目录由 recipes/ 改为 recipe/。
 */

/** 版本元数据（与 Axolotl versions.ts 一致） */
const VERSION_META = [
  { id: '1.13', packFormat: 4, recipeDir: 'recipes' },
  { id: '1.14', packFormat: 4, recipeDir: 'recipes' },
  { id: '1.15', packFormat: 5, recipeDir: 'recipes' },
  { id: '1.16', packFormat: 6, recipeDir: 'recipes' },
  { id: '1.17', packFormat: 7, recipeDir: 'recipes' },
  { id: '1.18', packFormat: 9, recipeDir: 'recipes' },
  { id: '1.19', packFormat: 12, recipeDir: 'recipes' },
  { id: '1.20', packFormat: 41, recipeDir: 'recipes' },
  { id: '1.21', packFormat: 48, recipeDir: 'recipe' },
  { id: '1.21.2', packFormat: 57, recipeDir: 'recipe' },
  { id: '1.21.4', packFormat: 61, recipeDir: 'recipe' },
  { id: '1.21.5', packFormat: 71, recipeDir: 'recipe' },
  { id: '1.21.6', packFormat: 80, recipeDir: 'recipe' },
  { id: '1.21.7', packFormat: 81, recipeDir: 'recipe' },
  { id: '1.21.9', packFormat: [88, 0], recipeDir: 'recipe' },
  { id: '1.21.11', packFormat: [94, 1], recipeDir: 'recipe' },
  { id: '26.1', packFormat: [101, 1], recipeDir: 'recipe' },
  { id: '26.2', packFormat: [107, 1], recipeDir: 'recipe' }
]

function compareVersions(a, b) {
  const ap = String(a || '').split('.').map((n) => parseInt(n, 10) || 0)
  const bp = String(b || '').split('.').map((n) => parseInt(n, 10) || 0)
  const len = Math.max(ap.length, bp.length)
  for (let i = 0; i < len; i += 1) {
    const diff = (ap[i] || 0) - (bp[i] || 0)
    if (diff !== 0) return diff > 0 ? 1 : -1
  }
  return 0
}

/** 解析版本元数据：优先精确匹配，否则回退到不高于该版本的最近已知版本 */
function resolveVersionMeta(version) {
  const key = String(version || '').trim()
  const exact = VERSION_META.find((m) => m.id === key)
  if (exact) return exact
  if (!key) return VERSION_META[VERSION_META.length - 1]
  let best = null
  for (const meta of VERSION_META) {
    if (compareVersions(meta.id, key) <= 0) best = meta
  }
  return best || VERSION_META[0]
}

function packFormatFor(version) {
  return resolveVersionMeta(version).packFormat
}

function recipesFolderFor(version) {
  return resolveVersionMeta(version).recipeDir
}

function normalizeItem(raw) {
  let s = String(raw || '').trim()
  if (!s) return null
  if (!s.includes(':')) s = `minecraft:${s}`
  return s
}

export class RecipeService {
  static get LabRoot() {
    return path.join(GamePaths.LauncherRoot, 'lab')
  }

  static get ExportDir() {
    return path.join(this.LabRoot, 'datapacks')
  }

  static async ensureDirs() {
    await fs.mkdir(this.ExportDir, { recursive: true }).catch(() => {})
  }

  /**
   * 根据版本引擎编译配方 JSON（供旧调用方 / 无 recipe 负载时回退使用）
   */
  static _buildLegacyRecipe(payload) {
    const type = String(payload.type || 'crafting_shaped')
    const output = normalizeItem(payload.output)
    const count = Math.min(64, Math.max(1, Number(payload.count) || 1))
    const lines = String(payload.ingredients || '')
      .replace(/\r/g, '')
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
    const result = { item: output, count }

    if (type === 'crafting_shaped') {
      const rows = String(payload.pattern || '')
        .replace(/\r/g, '')
        .split('\n')
        .map((l) => l.replace(/\s+$/g, ''))
      while (rows.length && !rows[0].trim()) rows.shift()
      while (rows.length && !rows[rows.length - 1].trim()) rows.pop()
      if (!rows.length) return { error: 'no-pattern', message: '请填写合成图案' }
      const key = {}
      for (const line of lines) {
        const m = line.match(/^(\S)\s*[:=\s]\s*(\S+)$/)
        if (!m) continue
        key[m[1]] = { item: normalizeItem(m[2]) }
      }
      if (!Object.keys(key).length) {
        return { error: 'no-key', message: '请为图案字符指定材料，如：A minecraft:oak_planks' }
      }
      return { recipe: { type, pattern: rows, key, result } }
    }
    if (type === 'crafting_shapeless') {
      const ingredients = lines.map((l) => ({ item: normalizeItem(l.split(/\s+/)[0]) })).filter((i) => i.item)
      if (!ingredients.length) return { error: 'no-ingredient', message: '请填写材料' }
      return { recipe: { type, ingredients, result } }
    }
    if (type === 'stonecutting') {
      const input = normalizeItem(lines[0]?.split(/\s+/)[0])
      if (!input) return { error: 'no-ingredient', message: '请填写输入材料' }
      return { recipe: { type, ingredient: { item: input }, result } }
    }
    if (['smelting', 'blasting', 'smoking', 'campfire_cooking'].includes(type)) {
      const input = normalizeItem(lines[0]?.split(/\s+/)[0])
      if (!input) return { error: 'no-ingredient', message: '请填写输入材料' }
      return {
        recipe: {
          type,
          ingredient: { item: input },
          result,
          experience: Number(payload.experience) || 0.1,
          cookingtime: Math.max(1, Number(payload.cookingTime) || (type === 'smelting' ? 200 : 100))
        }
      }
    }
    if (type === 'smithing_transform' || type === 'smithing_trim') {
      const base = normalizeItem(payload.base)
      const addition = normalizeItem(payload.addition)
      const template = normalizeItem(payload.template)
      if (!base || !addition) return { error: 'no-ingredient', message: '请填写锻造材料' }
      const recipe = {
        type,
        template: template ? { item: template } : {},
        base: { item: base },
        addition: { item: addition }
      }
      if (type === 'smithing_transform') {
        if (!output) return { error: 'no-output', message: '请填写产物' }
        recipe.result = result
      } else if (payload.trimPattern) {
        recipe.pattern = String(payload.trimPattern).trim()
      }
      return { recipe }
    }
    return { error: 'bad-type', message: '不支持的配方类型' }
  }

  /**
   * 生成数据包
   * @param {{
   *   recipe?:object, type?:string, namespace?:string, name?:string, output?:string,
   *   count?:number, pattern?:string, ingredients?:string, experience?:number,
   *   cookingTime?:number, base?:string, addition?:string, template?:string,
   *   trimPattern?:string, gameVersion?:string, previewOnly?:boolean
   * }} payload
   */
  static async generate(payload = {}) {
    const namespace = String(payload.namespace || 'allaylauncher')
      .toLowerCase()
      .replace(/[^a-z0-9_\-.]/g, '_') || 'allaylauncher'
    const name = String(payload.name || 'allaylauncher_recipe')
      .toLowerCase()
      .replace(/[^a-z0-9_\-.]/g, '_') || 'allaylauncher_recipe'

    const version = payload.gameVersion
    const format = packFormatFor(version)
    const folder = recipesFolderFor(version)

    // 优先使用界面引擎编译好的配方 JSON，保证预览与导出完全一致
    let recipe = null
    if (payload.recipe && typeof payload.recipe === 'object') {
      recipe = payload.recipe
    } else {
      const built = this._buildLegacyRecipe(payload)
      if (built.error) return { success: false, error: built.error, message: built.message }
      recipe = built.recipe
    }

    // pack.mcmeta：1.21.9 起使用 min_format / max_format 区间
    const pack = Array.isArray(format)
      ? { description: `Allay Launcher 配方：${name}`, min_format: format, max_format: format }
      : { description: `Allay Launcher 配方：${name}`, pack_format: format }
    const meta = { pack }

    // 预览模式：只回传解析结果，不落盘
    if (payload.previewOnly) {
      return { success: true, recipe, packFormat: format, folder, namespace, name }
    }

    const files = [
      { name: 'pack.mcmeta', data: Buffer.from(JSON.stringify(meta, null, 2), 'utf8') },
      {
        name: `data/${namespace}/${folder}/${name}.json`,
        data: Buffer.from(JSON.stringify(recipe, null, 2), 'utf8')
      }
    ]

    await this.ensureDirs()
    const file = path.join(this.ExportDir, `${name}.zip`)
    await writeZip(file, files)

    return { success: true, file, recipe, packFormat: format, folder }
  }

  /** 仅返回配方 JSON（供界面预览），不落盘 */
  static async preview(payload = {}) {
    return this.generate({ ...payload, previewOnly: true })
  }

  static async openFolder() {
    await this.ensureDirs()
    return this.ExportDir
  }
}

export default RecipeService
