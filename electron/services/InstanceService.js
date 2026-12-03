import fs from 'fs/promises'
import path from 'path'
import { GamePaths } from './GamePaths.js'

/**
 * 实例（版本隔离目录）管理。
 * 每个版本对应 .minecraft/instances/<版本id> 一个独立游戏目录，
 * 拥有各自的 mods / resourcepacks / shaderpacks / saves / options.txt。
 */
export class InstanceService {
  static get Root() {
    return GamePaths.InstancesRoot
  }

  static dirOf(id) {
    return GamePaths.GameDirFor(id)
  }

  static metaPath(id) {
    return path.join(InstanceService.dirOf(id), 'zenith-instance.json')
  }

  /** 列出全部实例（含磁盘统计与元信息） */
  static async list() {
    const root = InstanceService.Root
    let ids = []
    try {
      const entries = await fs.readdir(root, { withFileTypes: true })
      ids = entries.filter((e) => e.isDirectory()).map((e) => e.name)
    } catch {
      return []
    }

    const out = []
    for (const id of ids) {
      out.push(await InstanceService.info(id))
    }
    // 最近游玩优先
    return out.sort((a, b) => (b.lastPlayed || 0) - (a.lastPlayed || 0))
  }

  static async info(id) {
    const dir = InstanceService.dirOf(id)
    const info = {
      id,
      dir,
      name: id,
      created: 0,
      lastPlayed: 0,
      notes: '',
      mods: 0,
      resourcepacks: 0,
      shaderpacks: 0,
      worlds: 0,
      size: 0,
      installed: false
    }
    try {
      const st = await fs.stat(dir)
      info.installed = true
      info.lastPlayed = st.mtimeMs
    } catch {
      return info
    }

    try {
      const meta = JSON.parse(await fs.readFile(InstanceService.metaPath(id), 'utf8'))
      if (meta?.name) info.name = meta.name
      if (meta?.created) info.created = meta.created
      if (meta?.notes) info.notes = meta.notes
    } catch {
      /* 无元信息 */
    }

    info.mods = await countFiles(path.join(dir, 'mods'), '.jar')
    info.resourcepacks = await countFiles(path.join(dir, 'resourcepacks'))
    info.shaderpacks = await countFiles(path.join(dir, 'shaderpacks'))
    info.worlds = await countDirs(path.join(dir, 'saves'))
    info.size = await dirSize(dir)
    return info
  }

  /** 创建实例目录骨架 */
  static async create(id, meta = {}) {
    const clean = String(id || '').trim()
    if (!clean) throw new Error('实例名称不能为空')
    if (/[\\/:*?"<>|]/.test(clean)) throw new Error('实例名称包含非法字符')

    const dir = InstanceService.dirOf(clean)
    await fs.mkdir(dir, { recursive: true })
    for (const sub of ['mods', 'resourcepacks', 'shaderpacks', 'datapacks', 'saves', 'logs']) {
      await fs.mkdir(path.join(dir, sub), { recursive: true })
    }
    await InstanceService.setMeta(clean, {
      name: meta.name || clean,
      created: Date.now(),
      notes: meta.notes || ''
    })
    return await InstanceService.info(clean)
  }

  static async setMeta(id, patch = {}) {
    let meta = {}
    try {
      meta = JSON.parse(await fs.readFile(InstanceService.metaPath(id), 'utf8'))
    } catch {
      /* 首次写入 */
    }
    Object.assign(meta, patch)
    await fs.mkdir(InstanceService.dirOf(id), { recursive: true })
    await fs.writeFile(InstanceService.metaPath(id), JSON.stringify(meta, null, 2), 'utf8')
    return meta
  }

  static async remove(id) {
    // 只删除实例目录本身（instances/<id>）。
    // 游戏目录可能落在 versions/<id>（PCL/官方布局），那里属于版本本体，绝不能在这里删。
    const dir = path.join(InstanceService.Root, String(id || ''))
    // 安全检查：必须位于 instances 根目录下，防止误删整个 .minecraft
    const rel = path.relative(InstanceService.Root, dir)
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
      throw new Error('拒绝删除：路径不在实例目录内')
    }
    await fs.rm(dir, { recursive: true, force: true })
    return { success: true, id }
  }

  /** 复制实例（连同 mods / 存档 / 配置） */
  static async clone(from, to) {
    const src = InstanceService.dirOf(from)
    const dst = InstanceService.dirOf(to)
    if (!(await exists(src))) throw new Error(`源实例不存在：${from}`)
    if (await exists(dst)) throw new Error(`目标实例已存在：${to}`)
    await copyDir(src, dst)
    await InstanceService.setMeta(to, { name: to, created: Date.now() })
    return await InstanceService.info(to)
  }

  /** 列出实例内的存档（世界） */
  static async worlds(id) {
    const saves = path.join(InstanceService.dirOf(id), 'saves')
    let names = []
    try {
      const entries = await fs.readdir(saves, { withFileTypes: true })
      names = entries.filter((e) => e.isDirectory()).map((e) => e.name)
    } catch {
      return []
    }
    const out = []
    for (const name of names) {
      const dir = path.join(saves, name)
      let lastPlayed = 0
      let size = 0
      try {
        const st = await fs.stat(dir)
        lastPlayed = st.mtimeMs
        size = await dirSize(dir)
      } catch {
        /* 忽略 */
      }
      out.push({ name, dir, lastPlayed, size })
    }
    return out.sort((a, b) => b.lastPlayed - a.lastPlayed)
  }
}

/* ================= 工具 ================= */

async function exists(p) {
  try {
    await fs.access(p)
    return true
  } catch {
    return false
  }
}

async function countFiles(dir, ext = '') {
  try {
    const entries = await fs.readdir(dir)
    return entries.filter((n) => !ext || n.toLowerCase().endsWith(ext)).length
  } catch {
    return 0
  }
}

async function countDirs(dir) {
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true })
    return entries.filter((e) => e.isDirectory()).length
  } catch {
    return 0
  }
}

async function dirSize(dir) {
  let total = 0
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true })
    for (const e of entries) {
      const p = path.join(dir, e.name)
      if (e.isDirectory()) total += await dirSize(p)
      else {
        try {
          total += (await fs.stat(p)).size
        } catch {
          /* 忽略 */
        }
      }
    }
  } catch {
    /* 忽略 */
  }
  return total
}

async function copyDir(src, dst) {
  await fs.mkdir(dst, { recursive: true })
  const entries = await fs.readdir(src, { withFileTypes: true })
  for (const e of entries) {
    const s = path.join(src, e.name)
    const d = path.join(dst, e.name)
    if (e.isDirectory()) await copyDir(s, d)
    else await fs.copyFile(s, d)
  }
}

export default InstanceService
