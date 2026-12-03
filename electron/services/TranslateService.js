import fs from 'fs/promises'
import path from 'path'
import { GamePaths } from './GamePaths.js'
import { readZip, writeZip } from './Zip.js'

/**
 * 模组翻译工具（TranslateService）
 *
 * 读取模组 jar 内的语言文件（assets/<modid>/lang/en_us.json），
 * 把用户填写的译文导出为标准资源包（Resource Pack），
 * 放入 resourcepacks 目录即可在游戏中加载汉化。
 */

const PACK_FORMAT = {
  '1.16': 6,
  '1.17': 7,
  '1.18': 8,
  '1.19': 9,
  '1.20': 15,
  '1.20.2': 18,
  '1.20.4': 22,
  '1.21': 34,
  '1.21.4': 46
}

function packFormatFor(version) {
  const key = String(version || '').trim()
  if (PACK_FORMAT[key]) return PACK_FORMAT[key]
  const parts = key.split('.')
  while (parts.length > 1) {
    parts.pop()
    const k = parts.join('.')
    if (PACK_FORMAT[k]) return PACK_FORMAT[k]
  }
  return 15
}

export class TranslateService {
  static get LabRoot() {
    return path.join(GamePaths.LauncherRoot, 'lab')
  }

  static get ExportDir() {
    return path.join(this.LabRoot, 'resourcepacks')
  }

  static async ensureDirs() {
    await fs.mkdir(this.ExportDir, { recursive: true }).catch(() => {})
  }

  /**
   * 读取模组 jar 内的语言文件
   * @param {string} jarPath
   */
  static async inspect(jarPath) {
    const file = String(jarPath || '')
    if (!file) return { success: false, error: 'no-file', message: '请先选择模组 jar 文件' }

    let entries
    try {
      entries = await readZip(file)
    } catch (err) {
      return { success: false, error: 'bad-zip', message: err?.message || '无法读取该 jar 文件' }
    }

    const langRe = /^assets\/([^/]+)\/lang\/([a-z0-9_\-]+)\.json$/i
    const found = new Map() // modid -> Map(locale -> entry)

    for (const e of entries) {
      if (e.dir) continue
      const m = e.name.match(langRe)
      if (!m) continue
      const [, modid, locale] = m
      if (!found.has(modid)) found.set(modid, new Map())
      found.get(modid).set(locale, e)
    }

    if (!found.size) {
      return { success: false, error: 'no-lang', message: '该模组未找到语言文件' }
    }

    // 优先 en_us，其次 zh_cn（若已有中文则提示），最后取第一个
    const modids = [...found.keys()]
    let primary = modids[0]
    for (const id of modids) {
      if (found.get(id).has('en_us')) {
        primary = id
        break
      }
    }

    const modLangs = found.get(primary)
    const sourceEntry = modLangs.get('en_us') || modLangs.get('zh_cn') || [...modLangs.values()][0]

    let parsed
    try {
      parsed = JSON.parse(sourceEntry.data.toString('utf8'))
    } catch {
      return { success: false, error: 'bad-json', message: '语言文件不是合法的 JSON' }
    }

    const entriesList = Object.entries(parsed)
      .filter(([, v]) => typeof v === 'string')
      .map(([key, source]) => ({ key, source }))

    return {
      success: true,
      modid: primary,
      modids,
      locales: [...modLangs.keys()],
      hasChinese: modLangs.has('zh_cn'),
      sourceFile: sourceEntry.name,
      count: entriesList.length,
      entries: entriesList
    }
  }

  /**
   * 递归扫描目录下的所有模组 jar，并逐个解析语言文件
   * @param {string} dir
   * @param {{ maxFiles?: number, maxDepth?: number }} [opts]
   */
  static async scanDir(dir, opts = {}) {
    const root = String(dir || '')
    if (!root) return { success: false, error: 'no-dir', message: '请先选择模组目录' }

    const maxFiles = Number(opts.maxFiles) > 0 ? Number(opts.maxFiles) : 300
    const maxDepth = Number(opts.maxDepth) >= 0 ? Number(opts.maxDepth) : 4

    const jars = []
    const walk = async (current, depth) => {
      if (jars.length >= maxFiles || depth > maxDepth) return
      let dirents
      try {
        dirents = await fs.readdir(current, { withFileTypes: true })
      } catch {
        return
      }
      for (const d of dirents) {
        if (jars.length >= maxFiles) return
        const full = path.join(current, d.name)
        if (d.isDirectory()) {
          await walk(full, depth + 1)
        } else if (d.isFile() && /\.jar$/i.test(d.name)) {
          jars.push(full)
        }
      }
    }

    try {
      const stat = await fs.stat(root)
      if (!stat.isDirectory()) {
        return { success: false, error: 'not-dir', message: '所选路径不是文件夹' }
      }
    } catch (err) {
      return { success: false, error: 'bad-dir', message: err?.message || '无法访问该文件夹' }
    }

    await walk(root, 0)
    if (!jars.length) return { success: true, jars: [] }

    const out = []
    for (const file of jars) {
      const res = await this.inspect(file)
      out.push({ ...(res || {}), path: file, name: path.basename(file) })
    }
    return { success: true, jars: out }
  }

  /**
   * 导出汉化资源包
   * @param {{
   *   entries?: Array<{key:string,value:string,modid?:string}>,
   *   modid?:string, packName?:string, packDesc?:string, gameVersion?:string
   * }} payload
   */
  static async exportPack(payload = {}) {
    const list = Array.isArray(payload.entries) ? payload.entries : []
    const filled = list.filter((e) => e && e.key && typeof e.value === 'string' && e.value.length)
    if (!filled.length) return { success: false, error: 'empty', message: '没有可导出的译文' }

    const defaultModid = String(payload.modid || 'allaylauncher')
    // 按 modid 分组
    const groups = new Map()
    for (const e of filled) {
      const modid = String(e.modid || defaultModid)
      if (!groups.has(modid)) groups.set(modid, {})
      groups.get(modid)[e.key] = e.value
    }

    const format = packFormatFor(payload.gameVersion)
    const packName = String(payload.packName || 'Allay Launcher 汉化').trim() || 'Allay Launcher 汉化'
    const packDesc = String(payload.packDesc || '由 Allay Launcher 模组翻译工具生成').trim()

    const meta = {
      pack: {
        pack_format: format,
        description: `${packName} · ${packDesc}`
      }
    }

    const files = [{ name: 'pack.mcmeta', data: Buffer.from(JSON.stringify(meta, null, 2), 'utf8') }]
    for (const [modid, obj] of groups) {
      files.push({
        name: `assets/${modid}/lang/zh_cn.json`,
        data: Buffer.from(JSON.stringify(obj, null, 2), 'utf8')
      })
    }
    // 资源包图标（可选，纯色 PNG 会略过，这里不放图标避免体积）

    await this.ensureDirs()
    const safeName = packName.replace(/[\\/:*?"<>|]/g, '_').slice(0, 60) || 'allaylauncher-lang'
    const file = path.join(this.ExportDir, `${safeName}.zip`)
    await writeZip(file, files)

    return {
      success: true,
      file,
      packFormat: format,
      modids: [...groups.keys()],
      count: filled.length
    }
  }

  static async openFolder() {
    await this.ensureDirs()
    return this.ExportDir
  }
}

export default TranslateService
