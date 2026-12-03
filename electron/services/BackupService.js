import fs from 'fs/promises'
import path from 'path'
import { GamePaths } from './GamePaths.js'
import { readZip, writeZip } from './Zip.js'

/**
 * 世界 / 实例备份与还原（zip，零第三方依赖）。
 * 备份文件放在启动器目录下的 backups/，索引写入 backups/index.json。
 */
export class BackupService {
  static get Root() {
    return path.join(GamePaths.LauncherRoot, 'backups')
  }

  static get IndexPath() {
    return path.join(BackupService.Root, 'index.json')
  }

  static async ensureDir() {
    await fs.mkdir(BackupService.Root, { recursive: true })
  }

  static async _readIndex() {
    try {
      const list = JSON.parse(await fs.readFile(BackupService.IndexPath, 'utf8'))
      return Array.isArray(list) ? list : []
    } catch {
      return []
    }
  }

  static async _writeIndex(list) {
    await BackupService.ensureDir()
    await fs.writeFile(BackupService.IndexPath, JSON.stringify(list, null, 2), 'utf8')
  }

  /** 列出全部备份（新到旧） */
  static async list() {
    const list = await BackupService._readIndex()
    return list.sort((a, b) => b.created - a.created)
  }

  /**
   * 创建备份。
   * @param {object} opts
   * @param {string} opts.instanceId 实例 id
   * @param {'world'|'instance'|'version'} opts.kind
   * @param {string} [opts.worldName] kind=world 时的存档名
   * @param {function} [opts.onProgress]
   */
  static async create(opts = {}) {
    const { instanceId = '', kind = 'world', worldName = '', onProgress = () => {} } = opts
    const instDir = GamePaths.GameDirFor(instanceId)
    await BackupService.ensureDir()

    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
    const files = []

    if (kind === 'world') {
      if (!worldName) throw new Error('请选择要备份的存档')
      const worldDir = path.join(instDir, 'saves', worldName)
      await collectFiles(worldDir, `saves/${worldName}`, files)
      onProgress({ message: `已收集 ${files.length} 个文件`, percent: 30 })
    } else if (kind === 'version') {
      // 版本回滚：备份 versions/<id> 下的 json 与 jar（不含体积巨大的资源库）
      const versionDir = GamePaths.VersionDir(instanceId)
      await collectFiles(versionDir, '', files)
      onProgress({ message: `已收集 ${files.length} 个文件`, percent: 30 })
    } else {
      await collectFiles(instDir, '', files, ['backups'])
      onProgress({ message: `已收集 ${files.length} 个文件`, percent: 30 })
    }

    if (!files.length) throw new Error('没有可备份的文件')

    const safe = (s) => String(s || '').replace(/[\\/:*?"<>|]+/g, '_')
    const id = `${kind}_${safe(instanceId)}_${safe(worldName || 'all')}_${stamp}`
    const file = path.join(BackupService.Root, `${id}.zip`)

    onProgress({ message: '正在打包…', percent: 55 })
    await writeZip(file, files)
    onProgress({ message: '打包完成', percent: 95 })

    let size = 0
    try {
      size = (await fs.stat(file)).size
    } catch {
      /* 忽略 */
    }

    const kindLabel =
      kind === 'world' ? `存档「${worldName}」` : kind === 'version' ? `版本「${instanceId}」` : `实例「${instanceId}」`
    const entry = {
      id,
      file,
      kind,
      instanceId,
      worldName: worldName || '',
      name: kindLabel,
      size,
      created: Date.now(),
      files: files.length
    }
    const list = await BackupService._readIndex()
    list.push(entry)
    await BackupService._writeIndex(list)

    onProgress({ message: '备份完成', percent: 100 })
    return { success: true, backup: entry }
  }

  /** 还原备份 */
  static async restore(id, opts = {}) {
    const { instanceId = '', onProgress = () => {} } = opts
    const list = await BackupService._readIndex()
    const entry = list.find((b) => b.id === id)
    if (!entry) throw new Error('找不到该备份')

    const targetInst = instanceId || entry.instanceId
    // 版本回滚还原到 versions/<id>，其余还原到实例目录
    const instDir =
      entry.kind === 'version' ? GamePaths.VersionDir(targetInst) : GamePaths.GameDirFor(targetInst)

    onProgress({ message: '正在解压…', percent: 20 })
    const entries = await readZip(entry.file)
    let n = 0
    for (const e of entries) {
      if (e.dir) continue
      const dest = path.join(instDir, e.name)
      // 安全检查：解压路径不得越出目标目录
      const rel = path.relative(instDir, dest)
      if (rel.startsWith('..') || path.isAbsolute(rel)) continue
      await fs.mkdir(path.dirname(dest), { recursive: true })
      await fs.writeFile(dest, e.data)
      n++
      if (n % 20 === 0) onProgress({ message: `已还原 ${n} 个文件…`, percent: Math.min(90, 20 + n) })
    }

    onProgress({ message: '还原完成', percent: 100 })
    return { success: true, restored: n, dir: instDir }
  }

  static async remove(id) {
    const list = await BackupService._readIndex()
    const entry = list.find((b) => b.id === id)
    if (entry) {
      try {
        await fs.rm(entry.file, { force: true })
      } catch {
        /* 忽略 */
      }
    }
    await BackupService._writeIndex(list.filter((b) => b.id !== id))
    return { success: true }
  }
}

async function collectFiles(dir, prefix, out, skipNames = []) {
  let entries = []
  try {
    entries = await fs.readdir(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const e of entries) {
    if (skipNames.includes(e.name)) continue
    const full = path.join(dir, e.name)
    const rel = prefix ? `${prefix}/${e.name}` : e.name
    if (e.isDirectory()) {
      await collectFiles(full, rel, out, skipNames)
    } else {
      try {
        const data = await fs.readFile(full)
        out.push({ name: rel, data })
      } catch {
        /* 忽略无法读取的文件 */
      }
    }
  }
}

export default BackupService
