import path from 'path'
import fs from 'fs'
import { app } from 'electron'

/**
 * 集中管理目录布局：exe 同级创建 Allay-Launcher（启动器数据）与 .minecraft（游戏）
 */
export class GamePaths {
  /**
   * 数据根目录 = exe 所在目录。
   * 单文件便携版（electron-builder portable）运行时会被解压到临时目录，
   * 此时 app.getPath('exe') 指向临时解压目录而非用户 exe 所在位置；
   * electron-builder 会注入 PORTABLE_EXECUTABLE_DIR 指向真实 exe 目录，需优先使用。
   */
  static get exeDirectory() {
    const portableDir = process.env.PORTABLE_EXECUTABLE_DIR
    if (portableDir && portableDir.trim()) {
      return portableDir
    }
    return path.dirname(app.getPath('exe'))
  }

  /**
   * 自定义 Minecraft 根目录（通过 launch:game 传入时生效）。
   * null 时回退到 exe 同级 .minecraft。
   */
  static _customMinecraftRoot = null

  /** 运行时设置/覆盖 minecraft 根目录（不写磁盘，仅影响本次启动） */
  static setMinecraftRoot(root) {
    this._customMinecraftRoot = root && path.resolve(root)
  }

  static get MinecraftRoot() {
    return this._customMinecraftRoot || path.join(this.exeDirectory, '.minecraft')
  }

  static get LauncherRoot() {
    return path.join(this.exeDirectory, 'Allay-Launcher')
  }

  static get RuntimeRoot() {
    return path.join(this.LauncherRoot, 'runtime')
  }

  static get VersionsRoot() {
    return path.join(this.MinecraftRoot, 'versions')
  }

  static get LibrariesRoot() {
    return path.join(this.MinecraftRoot, 'libraries')
  }

  static get AssetsRoot() {
    return path.join(this.MinecraftRoot, 'assets')
  }

  static get InstancesRoot() {
    return path.join(this.MinecraftRoot, 'instances')
  }

  static get ManifestCachePath() {
    return path.join(this.MinecraftRoot, 'version_manifest_v2.json')
  }

  /**
   * 版本隔离模式下，每个版本有独立游戏目录
   */
  static VersionIsolation = true

  static VersionDir(versionId) {
    return path.join(this.VersionsRoot, versionId)
  }

  static VersionJsonPath(versionId) {
    return path.join(this.VersionDir(versionId), `${versionId}.json`)
  }

  static VersionJarPath(versionId) {
    return path.join(this.VersionDir(versionId), `${versionId}.jar`)
  }

  static NativesDir(versionId) {
    return path.join(this.VersionDir(versionId), 'natives')
  }

  /**
   * 版本隔离模式下的游戏目录（--gameDir）。
   *
   * 兼容两种磁盘布局：
   *  - 启动器自建实例：.minecraft/instances/<版本id>/
   *  - 官方 / PCL 风格：.minecraft/versions/<版本id>/
   *
   * 若某一侧已经存在真实游戏数据（mods / resourcepacks / saves / config 等），
   * 则优先使用数据更完整的一侧，避免出现“明明装了 mod 却不加载”的问题。
   * 两侧都没有数据时沿用旧行为（instances/<版本id>）。
   */
  static GameDirFor(versionId) {
    if (!this.VersionIsolation) {
      return this.MinecraftRoot
    }
    const id = String(versionId || '')
    const instanceDir = path.join(this.InstancesRoot, id)
    const versionDir = path.join(this.VersionsRoot, id)

    const instanceScore = this.gameDataScore(instanceDir)
    const versionScore = this.gameDataScore(versionDir)

    if (versionScore > instanceScore) return versionDir
    return instanceDir
  }

  /**
   * 评估一个目录里“真实游戏数据”的丰富程度，用于挑选正确的游戏目录。
   * 只统计非空目录与有效的存档/配置文件，版本目录里的 jar/json/natives 不计分。
   */
  static gameDataScore(dir) {
    if (!dir) return 0
    const dirMarkers = [
      'mods',
      'resourcepacks',
      'shaderpacks',
      'datapacks',
      'saves',
      'config',
      'screenshots',
      'schematics'
    ]
    const fileMarkers = ['options.txt', 'servers.dat']
    let score = 0
    for (const name of dirMarkers) {
      try {
        const p = path.join(dir, name)
        const st = fs.statSync(p)
        if (st.isDirectory() && fs.readdirSync(p).length > 0) score += 2
      } catch {
        /* 目录不存在 */
      }
    }
    for (const name of fileMarkers) {
      try {
        if (fs.statSync(path.join(dir, name)).size > 0) score += 1
      } catch {
        /* 文件不存在 */
      }
    }
    return score
  }

  static ModsDirFor(versionId) {
    return path.join(this.GameDirFor(versionId), 'mods')
  }

  static ResourcePacksDirFor(versionId) {
    return path.join(this.GameDirFor(versionId), 'resourcepacks')
  }

  static ShaderPacksDirFor(versionId) {
    return path.join(this.GameDirFor(versionId), 'shaderpacks')
  }

  static DataPacksDirFor(versionId) {
    return path.join(this.GameDirFor(versionId), 'datapacks')
  }

  /**
   * 按资源类型返回应放入的游戏目录
   * @param {string} kind mod | resourcepack | shader | datapack | modpack | other
   */
  static DirForKind(kind, versionId) {
    switch (String(kind || '').toLowerCase()) {
      case 'mod':
        return this.ModsDirFor(versionId)
      case 'resourcepack':
        return this.ResourcePacksDirFor(versionId)
      case 'shader':
        return this.ShaderPacksDirFor(versionId)
      case 'datapack':
        return this.DataPacksDirFor(versionId)
      default:
        return this.ModsDirFor(versionId)
    }
  }

  /**
   * 旧品牌目录一次性迁移：Aurora-Launcher / ZenithPC → Allay-Launcher
   * 仅在目标目录不存在时执行，迁移失败不影响正常启动。
   */
  static migrateLegacyDirectories() {
    const target = this.LauncherRoot
    try {
      if (fs.existsSync(target)) return
      for (const name of ['Aurora-Launcher', 'ZenithPC']) {
        const legacy = path.join(this.exeDirectory, name)
        if (!fs.existsSync(legacy)) continue
        try {
          fs.renameSync(legacy, target)
        } catch (e) {
          // 跨盘符或占用时退化为复制
          fs.cpSync(legacy, target, { recursive: true })
        }
        return
      }
    } catch (e) {
      // 忽略迁移失败
    }
  }

  static ensureBaseDirectories() {
    this.migrateLegacyDirectories()
    try {
      fs.mkdirSync(this.LauncherRoot, { recursive: true })
      fs.mkdirSync(this.MinecraftRoot, { recursive: true })
    } catch (e) {
      // 忽略目录创建失败
    }
  }
}

export default GamePaths
