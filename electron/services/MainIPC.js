import path from 'path'
import fs from 'fs'
import { spawn } from 'child_process'
import { BrowserWindow, shell, app } from 'electron'
import LauncherSettings from './LauncherSettings.js'
import { GamePaths } from './GamePaths.js'

/**
 * 主界面 IPC 处理器
 *
 * 约定：
 *  - 所有耗时操作都会通过 `launch:progress` 推送到渲染进程，载荷形如
 *    { stage, stageIndex, percent, progress, message, done }
 *  - 同步驱动任务栏进度条（Windows 任务栏 / macOS Dock）
 */
export class MainIPC {
  static settings = null
  static versionService = null
  static downloadManager = null
  static mainWindow = null
  /** 当前运行中的本地 Yggdrasil 皮肤服务器（保证游戏进程存活期间可访问） */
  static skinServer = null

  static async init() {
    // 初始化游戏目录（exe 同级创建 Allay-Launcher / .minecraft）
    GamePaths.ensureBaseDirectories()

    this.settings = new LauncherSettings()
    await this.settings.init(GamePaths.LauncherRoot)
    await this.settings.load()

    this.versionService = new (await import('./VersionService.js')).default()
    this.downloadManager = (await import('./DownloadManager.js')).default.getInstance()

    // 下载任务变化时推送到渲染进程（右下角下载坞）
    this.downloadManager.setOnChange((tasks) => {
      const win = this._window()
      if (!win) return
      try {
        win.webContents.send('downloads:progress', tasks)
      } catch {
        /* 窗口可能已销毁 */
      }
    })

    // 陶瓦一键联机：状态变化实时推送到渲染进程
    const { TerracottaService } = await import('./TerracottaService.js')
    TerracottaService.onState((state) => {
      const win = this._window()
      if (!win) return
      try {
        win.webContents.send('terracotta:state', state)
      } catch {
        /* 窗口可能已销毁 */
      }
    })

    // 同步镜像开关
    const { MirrorService } = await import('./MirrorService.js')
    MirrorService.useMirror = this.settings.useMirror !== false

    const { SkinService } = await import('./SkinService.js')
    SkinService.ensureDirs()
    // 内置皮肤：首次运行释放到本地皮肤库（启动器专属：悦灵 / 悦灵娘）
    SkinService.ensureBuiltinSkins()

    const { AvatarService } = await import('./AvatarService.js')
    AvatarService.ensureDirs()

    // 主题：首次运行把内置主题写成 yml，方便用户查看 / 自制
    const { ThemeService } = await import('./ThemeService.js')
    ThemeService.ensureBuiltinThemes()
  }

  /** 由 main.js 在主窗口创建后注入 */
  static setMainWindow(win) {
    this.mainWindow = win
    // 启动时按已保存的主题恢复窗口标题（渲染进程可能早于 IPC 注册调用 applyThemeTitle）
    this._restoreThemeTitle()
  }

  /** 按持久化的 themeId 把主题自定义标题写回窗口；主题未自定义时保持默认名 */
  static async _restoreThemeTitle() {
    try {
      const themeId = this.settings?.themeId || 'blue'
      const { ThemeService } = await import('./ThemeService.js')
      const theme = ThemeService.get(themeId)
      const title = (theme && theme.title) || 'Allay Launcher'
      this._window()?.setTitle(title)
    } catch {
      /* 主题读取失败时保留默认标题 */
    }
  }

  /* ================= 内部工具 ================= */

  /**
   * 转成纯对象 / 纯数组，剥离类实例与代理，保证 IPC 结构化克隆可序列化。
   */
  static _plain(value) {
    if (value === undefined) return undefined
    try {
      return JSON.parse(JSON.stringify(value))
    } catch {
      return value
    }
  }

  static _window() {
    if (this.mainWindow && !this.mainWindow.isDestroyed()) return this.mainWindow
    const all = BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed())
    return all[0] || null
  }

  /** 规整公共节点参数（字符串或字符串数组 → 去空后的字符串数组） */
  static _nodes(value) {
    if (Array.isArray(value)) return value.map((v) => String(v || '').trim()).filter(Boolean)
    if (typeof value === 'string') {
      return value
        .split(/[\r\n,]+/)
        .map((s) => s.trim())
        .filter(Boolean)
    }
    return []
  }

  /** 向渲染进程推送进度 + 同步任务栏进度条 */
  static _report(payload) {
    const win = this._window()
    if (!win) return
    const data = { ...payload }
    if (typeof data.percent === 'number' && typeof data.progress !== 'number') {
      data.progress = data.percent
    }
    try {
      win.webContents.send('launch:progress', data)
    } catch {
      /* 窗口可能已销毁 */
    }
    if (typeof data.percent === 'number' && !data.done) {
      try {
        win.setProgressBar(Math.max(0, Math.min(1, data.percent / 100)))
      } catch {
        /* 忽略 */
      }
    }
  }

  /**
   * 向渲染进程推送「安装」进度（独立于 launch:progress 通道，避免下载界面
   * 显示成启动游戏时的阶段文案）+ 同步任务栏进度条。
   */
  static _reportInstall(payload) {
    const win = this._window()
    if (!win) return
    const data = { ...payload }
    try {
      win.webContents.send('installs:progress', data)
    } catch {
      /* 窗口可能已销毁 */
    }
    if (typeof data.percent === 'number' && !data.done) {
      try {
        win.setProgressBar(Math.max(0, Math.min(1, data.percent / 100)))
      } catch {
        /* 忽略 */
      }
    }
  }

  /** 任务栏进度归零 */
  static _clearTaskbarProgress() {
    const win = this._window()
    if (!win) return
    try {
      win.setProgressBar(-1)
    } catch {
      /* 忽略 */
    }
  }

  /** 向渲染进程广播游戏运行状态（用于“结束运行”按钮的显隐） */
  static _gameState(running, extra = {}) {
    const win = this._window()
    if (!win) return
    try {
      win.webContents.send('launch:state', { running: !!running, ...extra })
    } catch {
      /* 窗口可能已销毁 */
    }
  }

  /**
   * 查找未托管的 Minecraft Java 进程（launcher 重启后仍残留的游戏）。
   * 注意：Windows PowerShell 5.1 的 Get-Process 没有 CommandLine 属性，
   * 必须用 Get-CimInstance Win32_Process 才能拿到完整命令行。
   * 结果缓存 3 秒，避免「结束运行 / 返回游戏 / 残留检测」反复启动 PowerShell。
   */
  static async _findOrphanProcesses() {
    if (process.platform !== 'win32') return []
    const cached = this._orphanCache
    if (cached && Date.now() - cached.at < 3000) return cached.list
    const list = await new Promise((resolve) => {
      let out = ''
      let done = false
      const finish = (result) => {
        if (!done) {
          done = true
          resolve(result)
        }
      }
      try {
        const child = spawn(
          'powershell.exe',
          [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            '$ErrorActionPreference = "SilentlyContinue"; Get-CimInstance Win32_Process | Where-Object { ($_.Name -eq "java.exe" -or $_.Name -eq "javaw.exe") -and $_.CommandLine -like "*minecraft*" } | Select-Object @{n="Id";e={$_.ProcessId}}, CommandLine | ConvertTo-Json -Compress'
          ],
          { windowsHide: true, encoding: 'utf8' }
        )
        child.stdout.on('data', (c) => { out += c.toString() })
        child.on('error', () => finish([]))
        child.on('close', () => {
          try {
            const items = JSON.parse(out || '[]')
            // 只有一个进程时 ConvertTo-Json 输出单个对象而不是数组
            const arr = Array.isArray(items) ? items : (items ? [items] : [])
            finish(
              arr
                .filter((p) => p && p.Id)
                .map((p) => ({ pid: Number(p.Id), command: String(p.CommandLine || '') }))
            )
          } catch {
            finish([])
          }
        })
        setTimeout(() => {
          try { child.kill() } catch { /* ignore */ }
          finish([])
        }, 5000)
      } catch {
        finish([])
      }
    })
    this._orphanCache = { at: Date.now(), list }
    return list
  }

  static setupHandlers(ipcMain) {
    /* ================= Settings ================= */
    ipcMain.handle('settings:load', async () => {
      // 返回纯对象：LauncherSettings 是类实例，统一转成普通对象再交给 IPC
      return this._plain(this.settings)
    })

    ipcMain.handle('settings:save', async (_, settingsData) => {
      Object.assign(this.settings, settingsData || {})
      // save() 内部已捕获异常并返回布尔值，避免整个 IPC 处理器 reject
      const ok = await this.settings.save()
      // 同步镜像开关：失败不影响保存结果（此前这里的动态 import 若抛错会导致
      // 整个 handler reject，渲染进程收到异常后显示“保存失败”）
      try {
        const { MirrorService } = await import('./MirrorService.js')
        MirrorService.useMirror = this.settings.useMirror !== false
      } catch (e) {
        console.error('同步镜像开关失败:', e)
      }
      return ok !== false
    })

    /* ================= 应用信息 ================= */
    ipcMain.handle('get-app-path', (_, name) => {
      try {
        return app.getPath(name || 'userData')
      } catch {
        return ''
      }
    })

    ipcMain.handle('app:version', () => app.getVersion())

    /* ================= Game paths ================= */
    ipcMain.handle('game-paths:get-minecraft-root', () => GamePaths.MinecraftRoot)
    ipcMain.handle('game-paths:get-launcher-root', () => GamePaths.LauncherRoot)
    ipcMain.handle('game-paths:get-version-dir', (_, versionId) => GamePaths.VersionDir(versionId))
    ipcMain.handle('game-paths:get-mods-dir', (_, versionId) => GamePaths.ModsDirFor(versionId))
    ipcMain.handle('game-paths:get-resourcepacks-dir', (_, versionId) =>
      GamePaths.ResourcePacksDirFor(versionId)
    )

    /* ================= Versions ================= */
    ipcMain.handle('versions:get-manifest', async () => {
      return await this.versionService.getManifestAsync()
    })

    ipcMain.handle('versions:get-detail', async (_, versionId) => {
      return await this.versionService.getVersionDetailAsync(versionId)
    })

    ipcMain.handle('versions:get-installed', async () => {
      return await this.versionService.getInstalledVersions()
    })

    /**
     * 完整安装（补全文件 / 解压 / 资源），带阶段进度。
     * options.loader 指定模组加载器（fabric/quilt/forge/neoforge），为空或 vanilla 时安装原版。
     */
    ipcMain.handle('versions:install', async (_, versionId, options = {}) => {
      const loader = String(options?.loader || 'vanilla').toLowerCase()
      const label =
        loader && loader !== 'vanilla' ? `安装 ${loader} · ${versionId}` : `安装 Minecraft ${versionId}`
      // 注册到下载坞：让右下角下载坞能实时显示「安装」任务（此前安装不进下载坞）
      const task = this.downloadManager.add(label)
      const report = (msg) => {
        const pct = typeof msg?.percent === 'number' ? msg.percent : null
        if (pct != null) this.downloadManager.updateProgress(task.id, pct)
        this._reportInstall({ ...msg, id: task.id, title: label })
      }
      try {
        let res
        if (loader && loader !== 'vanilla') {
          const { LoaderInstaller } = await import('./LoaderInstaller.js')
          const installer = new LoaderInstaller()
          res = await installer.installAsync(
            { loader, loaderVersion: options?.loaderVersion, gameVersion: versionId },
            report,
            { minecraftRoot: this.settings.minecraftRoot || null }
          )
        } else {
          const { VersionInstaller } = await import('./VersionInstaller.js')
          const installer = new VersionInstaller()
          res = await installer.installAsync(
            versionId,
            report,
            { withAssets: true, minecraftRoot: this.settings.minecraftRoot || null }
          )
        }
        this.downloadManager.complete(task.id, true, '安装完成')
        this._reportInstall({
          id: task.id,
          title: label,
          stage: 'done',
          percent: 100,
          message: '安装完成',
          done: true
        })
        this._clearTaskbarProgress()
        return {
          success: true,
          versionDir: res.versionDir,
          versionId: res.versionId || versionId
        }
      } catch (err) {
        const message = err?.message || '安装失败'
        this.downloadManager.complete(task.id, false, message)
        this._reportInstall({
          id: task.id,
          title: label,
          stage: 'done',
          percent: 100,
          message,
          done: true,
          error: message
        })
        this._clearTaskbarProgress()
        return { success: false, error: message }
      }
    })

    /** 删除一个已安装版本（版本目录 + 对应的隔离实例目录） */
    ipcMain.handle('versions:delete', async (_, versionId) => {
      const id = String(versionId || '').trim()
      if (!id) return { success: false, error: '版本 ID 为空' }
      const fs = await import('fs/promises')
      const path = await import('path')
      try {
        await fs.rm(GamePaths.VersionDir(id), { recursive: true, force: true })
        // 版本隔离模式下同时清理实例目录，避免残留（必须确认在 instances 下，防止误删整个 .minecraft）
        const instanceDir = GamePaths.GameDirFor(id)
        const instancesRoot = GamePaths.InstancesRoot
        const rel = path.relative(instancesRoot, instanceDir)
        if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
          await fs.rm(instanceDir, { recursive: true, force: true })
        }
        return { success: true, versionId: id }
      } catch (err) {
        return { success: false, error: err?.message || '删除失败' }
      }
    })

    /* ================= Downloads ================= */
    ipcMain.handle('downloads:download', async (_, url, dest, sha1, size) => {
      const dlService = new (await import('./DownloadService.js')).default()
      const task = this.downloadManager.add(`下载 ${path.basename(dest)}`, async (control) => {
        await dlService.downloadAsync(
          url,
          dest,
          sha1,
          size,
          (progress) => {
            const pct =
              progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0
            this.downloadManager.updateProgress(task.id, pct, {
              received: progress.done,
              total: progress.total
            })
          },
          control
        )
      })
      await this.downloadManager.wait(task.id).catch(() => {})
      const finished = this.downloadManager.tasks.get(task.id)
      if (finished && finished.status === 'failed') {
        throw new Error(finished.error || '下载失败')
      }
      return task.id
    })

    ipcMain.handle('downloads:tasks', () => this.downloadManager.tasksArray)

    ipcMain.handle('downloads:clear-finished', () => {
      this.downloadManager.removeFinished()
      return this.downloadManager.tasksArray
    })

    /* ================= 下载任务控制（暂停/继续/取消/重试/限速） ================= */
    ipcMain.handle('downloads:pause', (_, taskId) => this.downloadManager.pause(String(taskId || '')))
    ipcMain.handle('downloads:resume', (_, taskId) => this.downloadManager.resume(String(taskId || '')))
    ipcMain.handle('downloads:cancel', (_, taskId) => this.downloadManager.cancel(String(taskId || '')))
    ipcMain.handle('downloads:retry', (_, taskId) => this.downloadManager.retry(String(taskId || '')))
    ipcMain.handle('downloads:set-rate-limit', (_, taskId, bytesPerSec) =>
      this.downloadManager.setRateLimit(String(taskId || ''), bytesPerSec)
    )
    ipcMain.handle('downloads:set-global-rate-limit', (_, bytesPerSec) =>
      this.downloadManager.setGlobalRateLimit(bytesPerSec)
    )
    ipcMain.handle('downloads:get-global-rate-limit', () => this.downloadManager.globalRateLimit)

    /**
     * 下载并安装「模组 / 资源包 / 光影 / 数据包」到对应版本的正确目录。
     * kind: mod | resourcepack | shader | datapack
     * payload.withDeps = true 且 kind === 'mod' 时，自动递归补齐 Modrinth 前置依赖。
     */
    ipcMain.handle('projects:install', async (_, payload = {}) => {
      const {
        url,
        filename,
        sha1 = null,
        size = 0,
        kind = 'mod',
        versionId = '',
        withDeps = false,
        projectId = '',
        modVersionId = '',
        gameVersion = '',
        loader = '',
        includeOptional = false
      } = payload || {}
      if (!withDeps && (!url || !filename)) {
        return { success: false, error: '缺少下载地址或文件名' }
      }

      const target = String(versionId || this.settings.selectedVersionId || '')

      // 依赖自动补齐：走 Modrinth 递归解析
      if (withDeps && kind === 'mod') {
        const label = `安装模组 ${filename || projectId || modVersionId}`
        const task = this.downloadManager.add(label, async (control) => {
          const { ModDependencyService } = await import('./ModDependencyService.js')
          const svc = new ModDependencyService()
          const result = await svc.installWithDependencies({
            versionId: modVersionId || '',
            projectId: projectId || '',
            gameVersion,
            loader,
            targetVersionId: target,
            includeOptional,
            onProgress: (p) => {
              if (control?.aborted) throw new Error('Download cancelled')
              this.downloadManager.updateProgress(task.id, p.percent ?? 0)
              this._reportInstall({
                id: task.id,
                title: label,
                stage: 'files',
                stageIndex: 1,
                percent: p.percent ?? 0,
                message: p.message || ''
              })
            }
          })
          this._clearTaskbarProgress()
          return { message: `已安装 ${result.installed.length} 个文件` }
        })
        await this.downloadManager.wait(task.id).catch(() => {})
        const finished = this.downloadManager.tasks.get(task.id)
        if (finished && finished.status === 'failed') {
          return { success: false, error: finished.error || '安装失败' }
        }
        if (finished && finished.status === 'cancelled') {
          return { success: false, error: '已取消' }
        }
        const dir = GamePaths.DirForKind(kind, target)
        return { success: true, dest: dir, dir, filename: filename || '' }
      }

      const dir = GamePaths.DirForKind(kind, target)
      const fs = await import('fs/promises')
      const dest = path.join(dir, path.basename(String(filename)))
      const dlService = new (await import('./DownloadService.js')).default()

      try {
        await fs.mkdir(dir, { recursive: true })
      } catch (err) {
        return { success: false, error: err?.message || '创建目录失败' }
      }

      const task = this.downloadManager.add(`下载 ${path.basename(dest)}`, async (control) => {
        await dlService.downloadAsync(
          url,
          dest,
          sha1,
          size,
          (progress) => {
            const pct =
              progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0
            this.downloadManager.updateProgress(task.id, pct, {
              received: progress.done,
              total: progress.total
            })
          },
          control
        )
      })
      await this.downloadManager.wait(task.id).catch(() => {})
      const finished = this.downloadManager.tasks.get(task.id)
      if (finished && finished.status === 'failed') {
        return { success: false, error: finished.error || '下载失败' }
      }
      if (finished && finished.status === 'cancelled') {
        return { success: false, error: '已取消' }
      }
      return { success: true, dest, dir, filename: path.basename(dest) }
    })

    /* ================= 实例管理（版本隔离目录） ================= */
    ipcMain.handle('instances:list', async () => {
      const { InstanceService } = await import('./InstanceService.js')
      return this._plain(await InstanceService.list())
    })

    ipcMain.handle('instances:info', async (_, id) => {
      const { InstanceService } = await import('./InstanceService.js')
      return this._plain(await InstanceService.info(String(id || '')))
    })

    ipcMain.handle('instances:create', async (_, id, meta = {}) => {
      const { InstanceService } = await import('./InstanceService.js')
      try {
        return { success: true, instance: this._plain(await InstanceService.create(id, meta)) }
      } catch (err) {
        return { success: false, error: err?.message || '创建失败' }
      }
    })

    ipcMain.handle('instances:set-meta', async (_, id, patch = {}) => {
      const { InstanceService } = await import('./InstanceService.js')
      try {
        return { success: true, meta: this._plain(await InstanceService.setMeta(String(id || ''), patch)) }
      } catch (err) {
        return { success: false, error: err?.message || '保存失败' }
      }
    })

    ipcMain.handle('instances:remove', async (_, id) => {
      const { InstanceService } = await import('./InstanceService.js')
      try {
        return this._plain(await InstanceService.remove(String(id || '')))
      } catch (err) {
        return { success: false, error: err?.message || '删除失败' }
      }
    })

    ipcMain.handle('instances:clone', async (_, from, to) => {
      const { InstanceService } = await import('./InstanceService.js')
      try {
        return {
          success: true,
          instance: this._plain(await InstanceService.clone(String(from || ''), String(to || '')))
        }
      } catch (err) {
        return { success: false, error: err?.message || '复制失败' }
      }
    })

    ipcMain.handle('instances:worlds', async (_, id) => {
      const { InstanceService } = await import('./InstanceService.js')
      return this._plain(await InstanceService.worlds(String(id || '')))
    })

    ipcMain.handle('instances:open-folder', async (_, id) => {
      const { InstanceService } = await import('./InstanceService.js')
      await shell.openPath(InstanceService.dirOf(String(id || '')))
      return true
    })

    /* ================= 备份 / 还原（世界 / 实例 / 版本） ================= */
    ipcMain.handle('backups:list', async () => {
      const { BackupService } = await import('./BackupService.js')
      return this._plain(await BackupService.list())
    })

    ipcMain.handle('backups:create', async (_, payload = {}) => {
      const { BackupService } = await import('./BackupService.js')
      try {
        return this._plain(await BackupService.create(payload))
      } catch (err) {
        return { success: false, error: err?.message || '备份失败' }
      }
    })

    ipcMain.handle('backups:restore', async (_, id, opts = {}) => {
      const { BackupService } = await import('./BackupService.js')
      try {
        return this._plain(await BackupService.restore(String(id || ''), opts))
      } catch (err) {
        return { success: false, error: err?.message || '还原失败' }
      }
    })

    ipcMain.handle('backups:remove', async (_, id) => {
      const { BackupService } = await import('./BackupService.js')
      return this._plain(await BackupService.remove(String(id || '')))
    })

    ipcMain.handle('backups:open-folder', async () => {
      const { BackupService } = await import('./BackupService.js')
      await BackupService.ensureDir()
      await shell.openPath(BackupService.Root)
      return true
    })

    /* ================= 崩溃日志捕获 / 一键分析 ================= */
    ipcMain.handle('crash:list', async (_, instanceId) => {
      const { CrashService } = await import('./CrashService.js')
      return this._plain(await CrashService.list(String(instanceId || '')))
    })

    ipcMain.handle('crash:read', async (_, filePath) => {
      const { CrashService } = await import('./CrashService.js')
      return this._plain(await CrashService.read(String(filePath || '')))
    })

    ipcMain.handle('crash:diagnose', async (_, text) => {
      const { CrashService } = await import('./CrashService.js')
      return this._plain(CrashService.diagnose(String(text || '')))
    })

    ipcMain.handle('crash:analyze', async (_, payload = {}) => {
      const { CrashService } = await import('./CrashService.js')
      try {
        return this._plain(
          await CrashService.analyze({
            filePath: payload.filePath || '',
            text: payload.text || '',
            useAi: !!payload.useAi,
            settings: this._plain(this.settings)
          })
        )
      } catch (err) {
        return { success: false, error: err?.message || '分析失败' }
      }
    })

    ipcMain.handle('crash:open-folder', async (_, instanceId) => {
      const dir = path.join(GamePaths.GameDirFor(String(instanceId || '')), 'crash-reports')
      await shell.openPath(dir)
      return true
    })

    /* ================= 服务器列表 / 快捷加入 ================= */
    ipcMain.handle('servers:list', async (_, instanceId) => {
      const { ServerListService } = await import('./ServerListService.js')
      return this._plain(await ServerListService.list(String(instanceId || '')))
    })

    ipcMain.handle('servers:add', async (_, instanceId, server = {}) => {
      const { ServerListService } = await import('./ServerListService.js')
      try {
        return this._plain(await ServerListService.add(String(instanceId || ''), server))
      } catch (err) {
        return { success: false, error: err?.message || '添加失败' }
      }
    })

    ipcMain.handle('servers:update', async (_, instanceId, index, patch = {}) => {
      const { ServerListService } = await import('./ServerListService.js')
      try {
        return this._plain(await ServerListService.update(String(instanceId || ''), index, patch))
      } catch (err) {
        return { success: false, error: err?.message || '保存失败' }
      }
    })

    ipcMain.handle('servers:remove', async (_, instanceId, index) => {
      const { ServerListService } = await import('./ServerListService.js')
      try {
        return this._plain(await ServerListService.remove(String(instanceId || ''), index))
      } catch (err) {
        return { success: false, error: err?.message || '删除失败' }
      }
    })

    ipcMain.handle('servers:clear', async (_, instanceId) => {
      const { ServerListService } = await import('./ServerListService.js')
      return this._plain(await ServerListService.clear(String(instanceId || '')))
    })

    ipcMain.handle('servers:open-folder', async (_, instanceId) => {
      const { ServerListService } = await import('./ServerListService.js')
      await shell.showItemInFolder(ServerListService.fileFor(String(instanceId || '')))
      return true
    })

    /* ================= 整合包一键导入 ================= */
    ipcMain.handle('modpack:inspect', async (_, zipPath) => {
      const { ModpackService } = await import('./ModpackService.js')
      try {
        const info = await ModpackService.inspect(String(zipPath || ''))
        // entries 含二进制内容，剔除后再回传
        const { entries, ...rest } = info
        return { success: true, info: this._plain(rest) }
      } catch (err) {
        return { success: false, error: err?.message || '解析整合包失败' }
      }
    })

    ipcMain.handle('modpack:import', async (_, payload = {}) => {
      const { zipPath = '', instanceId = '', includeOptional = false } = payload || {}
      if (!zipPath) return { success: false, error: '请选择整合包文件' }
      const label = `导入整合包 ${path.basename(String(zipPath))}`
      let result = null
      const task = this.downloadManager.add(label, async (control) => {
        const { ModpackService } = await import('./ModpackService.js')
        result = await ModpackService.importZip(String(zipPath), {
          instanceId,
          includeOptional,
          onProgress: (p) => {
            if (control?.aborted) throw new Error('Download cancelled')
            this.downloadManager.updateProgress(task.id, p.percent ?? 0)
            this._reportInstall({
              id: task.id,
              title: label,
              stage: 'files',
              stageIndex: 1,
              percent: p.percent ?? 0,
              message: p.message || ''
            })
          }
        })
        this._clearTaskbarProgress()
        return { message: `已导入 ${result.installed.length} 个文件` }
      })
      await this.downloadManager.wait(task.id).catch(() => {})
      const finished = this.downloadManager.tasks.get(task.id)
      if (finished && finished.status === 'failed') {
        return { success: false, error: finished.error || '导入失败' }
      }
      if (finished && finished.status === 'cancelled') return { success: false, error: '已取消' }
      return { success: true, result: this._plain(result) }
    })

    /* ================= 启动器自动更新 ================= */
    ipcMain.handle('updater:check', async () => {
      const { UpdaterService } = await import('./UpdaterService.js')
      return this._plain(
        await UpdaterService.check({
          feedUrl: this.settings.updateFeedUrl || '',
          currentVersion: app.getVersion()
        })
      )
    })

    ipcMain.handle('updater:download', async (_, payload = {}) => {
      const { UpdaterService } = await import('./UpdaterService.js')
      const label = `下载启动器更新 ${payload.version || ''}`.trim()
      let file = null
      const task = this.downloadManager.add(label, async (control) => {
        const res = await UpdaterService.download({
          url: payload.url || '',
          sha1: payload.sha1 || null,
          size: payload.size || 0,
          version: payload.version || '',
          onProgress: (p) => {
            if (control?.aborted) throw new Error('Download cancelled')
            this.downloadManager.updateProgress(task.id, p.percent ?? 0, {
              received: p.done,
              total: p.total
            })
          }
        })
        if (!res.success) throw new Error(res.error || '下载失败')
        file = res.file
        return { message: '更新包下载完成' }
      })
      await this.downloadManager.wait(task.id).catch(() => {})
      const finished = this.downloadManager.tasks.get(task.id)
      if (finished && finished.status === 'failed') {
        return { success: false, error: finished.error || '下载失败' }
      }
      if (finished && finished.status === 'cancelled') return { success: false, error: '已取消' }
      return { success: true, file }
    })

    ipcMain.handle('updater:install', async (_, file) => {
      const { UpdaterService } = await import('./UpdaterService.js')
      return this._plain(await UpdaterService.install({ file: String(file || '') }))
    })

    ipcMain.handle('updater:cleanup', async () => {
      const { UpdaterService } = await import('./UpdaterService.js')
      return this._plain(await UpdaterService.cleanup())
    })

    ipcMain.handle('updater:open-folder', async () => {
      const { UpdaterService } = await import('./UpdaterService.js')
      await shell.openPath(UpdaterService.UpdateDir)
      return true
    })

    /* ================= 模组冲突检测 ================= */
    ipcMain.handle('mods:detect-conflicts', async (_, versionId) => {
      const { ModDependencyService } = await import('./ModDependencyService.js')
      return this._plain(await ModDependencyService.detectConflicts(String(versionId || '')))
    })

    /* ================= Themes（yml 主题） ================= */
    ipcMain.handle('themes:list', async () => {
      const { ThemeService } = await import('./ThemeService.js')
      return ThemeService.list()
    })

    /** 在文件管理器中打开主题目录，便于用户自制主题 */
    ipcMain.handle('themes:open-folder', async () => {
      const { ThemeService } = await import('./ThemeService.js')
      ThemeService.ensureBuiltinThemes()
      const err = await shell.openPath(ThemeService.ThemesDir)
      return !err
    })

    /** 应用 v2 主题：设置自定义窗口标题 */
    ipcMain.handle('theme:apply-title', async (_, title) => {
      const win = this._window()
      if (!win) return false
      try {
        win.setTitle(String(title || 'Allay Launcher'))
        return true
      } catch {
        return false
      }
    })

    /** 应用 v2 主题：设置自定义窗口图标（路径相对于 themes 目录） */
    ipcMain.handle('theme:apply-icon', async (_, iconRelPath) => {
      const win = this._window()
      if (!win || !iconRelPath) return false
      try {
        const { ThemeService } = await import('./ThemeService.js')
        const absPath = ThemeService.resolveIconPath({ icon: iconRelPath })
        if (!absPath || !fs.existsSync(absPath)) return false
        win.setIcon(absPath)
        return true
      } catch {
        return false
      }
    })

    /** 应用 v2 主题媒体（音乐等，背景图片/视频由渲染进程处理） */
    ipcMain.handle('theme:media', async (_, opts) => {
      if (!opts) return true
      try {
        // 背景音乐：通过 window API 或直接忽略（播放器放在渲染进程）
        // 这里仅做日志记录，实际播放由渲染进程实现
        if (opts.music) {
          this._log('info', `[theme:media] background music set: ${opts.music}`)
        }
        return true
      } catch {
        return false
      }
    })

    /** 应用 v2 主题：窗口外观（圆角、毛玻璃、标题栏装饰） */
    ipcMain.handle('theme:window', async (_, opts) => {
      const win = this._window()
      if (!win || !opts) return false
      try {
        // 圆角：Win32 SetWindowRgn 模拟，或直接调用 setShape
        if (typeof opts.radius === 'number' && opts.radius >= 0) {
          try {
            const r = opts.radius
            win.setShape(r > 0 ? [{ x: 0, y: 0, w: 9999, h: r }, { x: 0, y: 0, w: r, h: 9999 }, { x: 9999 - r, y: 0, w: r, h: 9999 }] : null)
          } catch { /* setShape 不可用则忽略 */ }
        }
        // 窗口背景色（用于半透明毛玻璃效果）
        if (opts.glassBlur != null && Number.isFinite(Number(opts.glassBlur))) {
          try {
            // macOS 毛玻璃（vibrancy）
            if (process.platform === 'darwin' && opts.glassEffect !== false) {
              win.setVibrancy('sidebar')
            }
            // Windows 背景色透明化
            if (process.platform === 'win32') {
              const tint = opts.glassTint || '#1B1C22'
              win.setBackgroundColor(tint + 'CC') // ~80% opacity
            }
          } catch { /* 忽略 */ }
        }
        // 隐藏原生标题栏按钮（通过透明背景覆盖）
        if (opts.hideTitleBar === true) {
          try {
            win.setTitleBarOverlay?.(false)
          } catch { /* 不支持则忽略 */ }
        }
        // 自定义 traffic light 颜色（Windows 11）
        if (opts.trafficLightColor && process.platform === 'win32') {
          try {
            win.setTitleBarOverlay?.({ color: opts.trafficLightColor, height: 48 })
          } catch { /* 不支持则忽略 */ }
        }
        return true
      } catch {
        return false
      }
    })

    /* ================= Mirror ================= */
    ipcMain.handle('mirror:set', async (_, useMirror) => {
      const { MirrorService } = await import('./MirrorService.js')
      MirrorService.useMirror = useMirror
      this.settings.useMirror = useMirror
      await this.settings.save()
      return useMirror
    })

    ipcMain.handle('mirror:get', async () => {
      const { MirrorService } = await import('./MirrorService.js')
      return MirrorService.useMirror
    })

    /* ================= Java ================= */
    ipcMain.handle('java:detect', async () => {
      const { JavaService } = await import('./JavaService.js')
      return await JavaService.detectAll()
    })

    ipcMain.handle('java:find-suitable', async (_, requiredVersion) => {
      const { JavaService } = await import('./JavaService.js')
      return await JavaService.findSuitableJava(requiredVersion)
    })

    /** 确保存在满足要求的 Java，缺失时自动下载安装 */
    ipcMain.handle('java:ensure', async (_, majorVersion) => {
      const { JavaService } = await import('./JavaService.js')
      try {
        const javaPath = await JavaService.ensureJava(Number(majorVersion) || 17, (msg) =>
          this._report(msg)
        )
        this._report({ stageIndex: 1, stage: 'files', percent: 100, message: 'Java 已就绪' })
        return { success: true, javaPath }
      } catch (err) {
        return { success: false, error: err?.message || 'Java 安装失败' }
      }
    })

    /* ================= Auth: Microsoft ================= */
    ipcMain.handle('auth:microsoft-login', async (_, clientId) => {
      const { MicrosoftAuthService } = await import('./MicrosoftAuthService.js')
      const authService = new MicrosoftAuthService(clientId)
      const account = await authService.loginWithDeviceCode(
        (msg) => this._report({ stageIndex: 0, stage: 'login', percent: 30, message: String(msg) }),
        null
      )
      this.settings.microsoftAccount = account
      await this.settings.save()
      return { account }
    })

    ipcMain.handle('auth:refresh-token', async (_, provider) => {
      if (provider === 'microsoft' && this.settings.microsoftAccount?.accessToken) {
        return { account: this.settings.microsoftAccount }
      }
      throw new Error('无效的刷新请求')
    })

    ipcMain.handle('auth:remove-account', async (_, provider) => {
      if (provider === 'microsoft') {
        this.settings.microsoftAccount = null
      } else if (provider === 'littleskin') {
        this.settings.littleSkinAccount = null
      }
      await this.settings.save()
      return true
    })

    /* ================= Auth: LittleSkin (Yggdrasil) ================= */
    ipcMain.handle('auth:littleskin-login', async (_, credentials = {}) => {
      const root = normalizeYggdrasilRoot(credentials.serverUrl)
      const endpoint = `${root}/authserver/authenticate`

      const payload = {
        agent: { name: 'Minecraft', version: 1 },
        username: credentials.username,
        password: credentials.password,
        clientToken: credentials.clientToken || undefined,
        requestUser: true
      }

      let res
      try {
        res = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'User-Agent': 'AllayLauncher/1.0'
          },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(20000)
        })
      } catch (err) {
        throw new Error(`无法连接认证服务器：${err?.message || err}`)
      }

      const text = await res.text()
      let result = null
      try {
        result = JSON.parse(text)
      } catch {
        /* 非 JSON 响应 */
      }

      if (!res.ok || !result) {
        const reason =
          result?.errorMessage ||
          result?.error ||
          (res.status === 401 ? '用户名或密码错误' : `认证失败（HTTP ${res.status}）`)
        throw new Error(reason)
      }

      let profile = result.selectedProfile
      // 没有默认角色时，尝试拉取角色列表
      if (!profile && result.accessToken) {
        try {
          const listRes = await fetch(`${root}/api/profiles/minecraft`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Accept: 'application/json',
              Authorization: `Bearer ${result.accessToken}`
            },
            body: JSON.stringify([]),
            signal: AbortSignal.timeout(15000)
          })
          if (listRes.ok) {
            const profiles = await listRes.json()
            if (Array.isArray(profiles) && profiles.length) profile = profiles[0]
          }
        } catch {
          /* 忽略 */
        }
      }

      const account = {
        name: profile?.name || credentials.username,
        id: profile?.id,
        accessToken: result.accessToken,
        clientToken: result.clientToken,
        userId: result.user?.id,
        source: 'littleskin',
        serverUrl: root
      }

      this.settings.littleSkinAccount = account
      this.settings.accountName = account.name
      this.settings.accountUuid = account.id || ''
      this.settings.accountToken = account.accessToken || ''
      this.settings.accountClientToken = account.clientToken || ''
      this.settings.accountUserType = 'mojang'
      this.settings.accountSource = 'littleskin'
      this.settings.accountApiRoot = root
      this.settings.yggdrasilApiRoot = root
      this.settings.playerName = account.name
      await this.settings.save()

      return { account }
    })

    /* ================= 皮肤库 ================= */
    ipcMain.handle('skins:list', async (_, opts) => {
      const { SkinService } = await import('./SkinService.js')
      return await SkinService.listSkins(opts || {})
    })

    ipcMain.handle('skins:texture', async (_, tid) => {
      const { SkinService } = await import('./SkinService.js')
      return await SkinService.getTextureMeta(tid)
    })

    ipcMain.handle('skins:download', async (_, tid, opts) => {
      const { SkinService } = await import('./SkinService.js')
      return await SkinService.downloadSkin(tid, opts || {})
    })

    ipcMain.handle('skins:cape:download', async (_, tid, opts) => {
      const { SkinService } = await import('./SkinService.js')
      return await SkinService.downloadCape(tid, opts || {})
    })

    ipcMain.handle('skins:random', async (_, model) => {
      const { SkinService } = await import('./SkinService.js')
      return await SkinService.randomOfflineSkin(model || 'classic')
    })

    ipcMain.handle('skins:import', async (_, filePath, model) => {
      const { SkinService } = await import('./SkinService.js')
      return await SkinService.importSkin(filePath, model || 'classic')
    })

    ipcMain.handle('skins:local', async () => {
      const { SkinService } = await import('./SkinService.js')
      return await SkinService.listLocalSkins()
    })

    ipcMain.handle('skins:remove', async (_, filePath) => {
      const { SkinService } = await import('./SkinService.js')
      return await SkinService.removeLocalSkin(filePath)
    })

    /* ================= 自建皮肤库下载 ================= */
    ipcMain.handle('skinlib:download', async (_, tid, type) => {
      const { SkinService } = await import('./SkinService.js')
      const baseUrl = this.settings.skinlibApiUrl || ''
      if (!baseUrl) throw new Error('未配置自建皮肤库地址')
      const ext = type === 'cape' ? 'png' : 'png'
      // 从 API 获取元数据确定文件名
      const metaRes = await fetch(`${baseUrl}/${type}s/${tid}`, { signal: AbortSignal.timeout(10000) })
      if (!metaRes.ok) throw new Error(`获取资源元数据失败：HTTP ${metaRes.status}`)
      const meta = await metaRes.json()
      if (!meta?.ok) throw new Error(meta?.error || '获取资源失败')
      const name = meta.data?.name || tid
      if (type === 'cape') {
        return await SkinService.downloadCape(name, { url: `${baseUrl}/capes/${tid}.png`, tid })
      }
      return await SkinService.downloadSkin(name, { url: `${baseUrl}/skins/${tid}.png`, tid, model: meta.data?.model })
    })

    /* ================= 自建皮肤库认证 ================= */
    ipcMain.handle('skinlib:login', async (_, credentials = {}) => {
      const baseUrl = this.settings.skinlibApiUrl || ''
      if (!baseUrl) throw new Error('未配置自建皮肤库地址')
      const res = await fetch(baseUrl + '/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: credentials.username, password: credentials.password }),
        signal: AbortSignal.timeout(15000)
      })
      const data = await res.json()
      if (!data.ok) throw new Error(data.error || `HTTP ${res.status}`)
      return { token: data.token, user: data.user }
    })

    ipcMain.handle('skinlib:register', async (_, credentials = {}) => {
      const baseUrl = this.settings.skinlibApiUrl || ''
      if (!baseUrl) throw new Error('未配置自建皮肤库地址')
      const res = await fetch(baseUrl + '/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: credentials.username, password: credentials.password }),
        signal: AbortSignal.timeout(15000)
      })
      const data = await res.json()
      if (!data.ok) throw new Error(data.error || `HTTP ${res.status}`)
      return { token: data.token, user: data.user }
    })

    ipcMain.handle('skinlib:me', async () => {
      const baseUrl = this.settings.skinlibApiUrl || ''
      if (!baseUrl) throw new Error('未配置自建皮肤库地址')
      const token = this.settings.skinlibToken || ''
      if (!token) return { ok: false, error: '未登录' }
      const res = await fetch(baseUrl + '/me', {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(10000)
      })
      const data = await res.json()
      if (!data.ok) throw new Error(data.error || `HTTP ${res.status}`)
      return data
    })

    ipcMain.handle('skinlib:like', async (_, type, tid) => {
      const baseUrl = this.settings.skinlibApiUrl || ''
      if (!baseUrl) throw new Error('未配置自建皮肤库地址')
      const token = this.settings.skinlibToken || ''
      if (!token) throw new Error('未登录')
      const res = await fetch(`${baseUrl}/${type}s/${tid}/like`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(10000)
      })
      const data = await res.json()
      if (!data.ok) throw new Error(data.error || `HTTP ${res.status}`)
      return data
    })

    ipcMain.handle('skinlib:list', async (_, opts = {}) => {
      const baseUrl = this.settings.skinlibApiUrl || ''
      if (!baseUrl) throw new Error('未配置自建皮肤库地址')
      const type = opts.type || 'skin'
      const page = opts.page || 1
      const limit = opts.limit || 12
      const sort = opts.sort || 'time'
      const search = opts.search || ''
      const url = new URL(`${baseUrl}/${type}s`, baseUrl)
      url.searchParams.set('page', String(page))
      url.searchParams.set('limit', String(limit))
      url.searchParams.set('sort', sort)
      if (search) url.searchParams.set('search', search)
      const res = await fetch(url.toString(), { signal: AbortSignal.timeout(10000) })
      const data = await res.json()
      if (!data.ok) throw new Error(data.error || `HTTP ${res.status}`)
      const rows = data.data || []
      return {
        items: rows.map((r) => ({
          tid: r.tid,
          name: r.name || `#${r.tid}`,
          model: r.model || 'classic',
          type: r.type || type,
          likes: r.likes || 0,
          price: Number(r.price) || 0,
          description: r.description || '',
          preview: `${baseUrl}/${type}s/${r.tid}.png`,
          source: 'custom'
        })),
        page: data.page || page,
        total: data.total || rows.length,
        pages: data.pages || 0
      }
    })

    /* ================= 头像 ================= */
    /** 刷新账户头像 / 皮肤：登录后自动拉取账户真实皮肤并落地到本地 */
    ipcMain.handle('avatar:refresh', async (_, payload = {}) => {
      const { AvatarService } = await import('./AvatarService.js')
      const source = payload.source || this.settings.accountSource || 'offline'
      const info = await AvatarService.refresh({
        source,
        uuid: payload.uuid || this.settings.accountUuid || '',
        name: payload.name || this.settings.accountName || this.settings.playerName || '',
        accessToken: payload.accessToken || this.settings.accountToken || '',
        apiRoot: payload.apiRoot || this.settings.accountApiRoot || this.settings.yggdrasilApiRoot || '',
        offlineSkinPath: this.settings.offlineSkinPath || ''
      })

      if (info.skinPath) this.settings.accountSkinUrl = info.skinPath
      else if (info.skinUrl) this.settings.accountSkinUrl = info.skinUrl
      if (info.uuid) this.settings.accountUuid = info.uuid
      if (info.name) {
        this.settings.accountName = info.name
        this.settings.playerName = info.name
      }
      if (info.skinPath) this.settings.accountAvatarLocal = info.skinPath
      await this.settings.save()

      return info
    })

    /** 保存头像文件：把渲染进程生成的头像 PNG(dataURL) 另存为文件 */
    ipcMain.handle('avatar:save', async (_, dataUrl, defaultName = 'avatar') => {
      const { dialog } = await import('electron')
      const value = String(dataUrl || '')
      const matched = value.match(/^data:image\/\w+;base64,(.+)$/)
      if (!matched) throw new Error('无效的头像数据')
      const buffer = Buffer.from(matched[1], 'base64')

      const safeName = String(defaultName || 'avatar').replace(/[\\/:*?"<>|]+/g, '_') || 'avatar'
      const result = await dialog.showSaveDialog(this._window() || undefined, {
        title: '保存头像文件',
        defaultPath: `${safeName}-avatar.png`,
        filters: [{ name: 'PNG 图片', extensions: ['png'] }]
      })
      if (result.canceled || !result.filePath) return { saved: false, path: '' }

      const fs = await import('fs/promises')
      await fs.writeFile(result.filePath, buffer)
      return { saved: true, path: result.filePath }
    })

    /* ================= AI 报错解读 ================= */
    ipcMain.handle('ai:analyze', async (_, payload = {}) => {
      const { AiService } = await import('./AiService.js')
      return await AiService.analyzeError({
        ...payload,
        settings: {
          aiApiUrl: this.settings.aiApiUrl,
          aiApiKey: this.settings.aiApiKey,
          aiModel: this.settings.aiModel
        },
        useAi: payload.useAi !== false && this.settings.aiErrorAnalysis !== false
      })
    })

    /* ================= Launch Game ================= */
    ipcMain.handle('launch:game', async (_, versionId, options = {}) => {
      const mod = await import('./LaunchService.js')
      const { LaunchService, computeStages } = mod
      const DownloadService = (await import('./DownloadService.js')).default
      const launchService = new LaunchService(new DownloadService(), this.versionService)
      // 记录当前启动会话，供"结束运行"按钮强制结束游戏进程
      this.activeLaunchService = launchService

      const report = (msg) => this._report(msg)

      // 根据设置动态计算本次启动应展示的阶段列表，并第一时间推送给前端
      const memoryOptimize = this.settings.memoryOptimizeOnLaunch === true
      report({ stages: computeStages(memoryOptimize) })

      try {
        // ---------- Java 前置检查 / 自动安装 ----------
        let javaPath = options.javaPath || this.settings.javaPath || null
        const { JavaService } = await import('./JavaService.js')
        const { VersionInstaller } = await import('./VersionInstaller.js')

        let requiredJava = 17
        try {
          const installer = new VersionInstaller()
          const vjson = await installer.resolveVersionJson(versionId)
          requiredJava = vjson?.javaVersion?.majorVersion || 17
        } catch {
          /* 使用默认值 */
        }

        const existing = javaPath ? { javaPath } : await JavaService.findSuitableJava(String(requiredJava))
        if (!existing && this.settings.autoInstallJava !== false) {
          report({
            stage: 'files',
            stageIndex: 1,
            percent: 3,
            message: `未检测到 Java ${requiredJava}，正在自动安装…`
          })
          javaPath = await JavaService.ensureJava(requiredJava, report)
          this.settings.javaPath = javaPath
          await this.settings.save()
        } else if (existing) {
          javaPath = existing.javaPath
        }

        // ---------- 自定义皮肤注入（离线 / LittleSkin 皮肤在游戏内显示） ----------
        // 通过本地 Yggdrasil 服务器 + authlib-injector，让启动器里选中的皮肤在游戏内生效
        let authlib = null
        try {
          const { existsSync } = await import('fs')
          const { YggdrasilSkinServer } = await import('./YggdrasilSkinServer.js')
          const { AuthlibInjectorService } = await import('./AuthlibInjectorService.js')

          const source = this.settings.accountSource || 'offline'
          const isThirdParty = source === 'littleskin'
          const statusCb = (m) => report({ stage: 'login', stageIndex: 0, percent: 9, message: m })

          // 查找本地皮肤文件（离线皮肤 / 皮肤库已下载的皮肤）
          let skinPath = ''
          for (const candidate of [this.settings.offlineSkinPath, this.settings.accountSkinUrl]) {
            if (candidate && existsSync(candidate)) {
              skinPath = candidate
              break
            }
          }

          const effectiveName = options.playerName || this.settings.playerName || 'Player'
          const hasCape = !!(this.settings.capePath && existsSync(this.settings.capePath))

          if (skinPath || hasCape) {
            report({ stage: 'login', stageIndex: 0, percent: 9, message: '准备自定义皮肤…' })

            // 关闭上一次仍在运行的皮肤服务器
            if (this.skinServer) {
              try {
                await this.skinServer.stop()
              } catch {
                /* 忽略 */
              }
              this.skinServer = null
            }

            const server = new YggdrasilSkinServer({
              name: effectiveName,
              uuid: options.uuid || this.settings.accountUuid || '',
              skinPath: skinPath || '',
              model: this.settings.offlineSkinModel || 'classic',
              capePath: this.settings.capePath || '',
              upstream:
                source !== 'offline'
                  ? this.settings.accountApiRoot || this.settings.yggdrasilApiRoot || ''
                  : ''
            })
            const apiRoot = await server.start()
            this.skinServer = server

            const javaAgentArg = await AuthlibInjectorService.buildJavaAgentArgAsync(
              new DownloadService(),
              apiRoot,
              statusCb
            )
            authlib = { javaAgentArg, prefetched: server.buildPrefetched() }
          } else if (isThirdParty) {
            // 第三方（LittleSkin）账户：即使没有本地皮肤文件，也必须注入 authlib-injector，
            // 让游戏把 Yggdrasil 请求指向 LittleSkin。否则游戏会用 Mojang 官方接口校验
            // 第三方令牌，导致 LittleSkin 登录在游戏内完全不生效（退化为离线）。
            report({
              stage: 'login',
              stageIndex: 0,
              percent: 9,
              message: '注入第三方登录（authlib-injector）…'
            })
            const apiRoot =
              this.settings.accountApiRoot ||
              this.settings.yggdrasilApiRoot ||
              'https://littleskin.cn/api/yggdrasil'
            const javaAgentArg = await AuthlibInjectorService.buildJavaAgentArgAsync(
              new DownloadService(),
              apiRoot,
              statusCb
            )
            authlib = { javaAgentArg }
          }
        } catch (err) {
          // 皮肤注入失败不影响游戏启动
          report({
            stage: 'login',
            stageIndex: 0,
            percent: 9,
            message: `自定义皮肤注入失败：${err?.message || err}`
          })
        }

        const result = await launchService.launchAsync(
          versionId,
          {
            ...options,
            javaPath,
            playerName: options.playerName || this.settings.playerName,
            // 应用自定义 minecraft 根目录（与安装时保持一致）
            minecraftRoot: this.settings.minecraftRoot || null,
            // 账户凭据：必须把登录得到的 UUID / 令牌 / 用户类型交给游戏，
            // 否则第三方（LittleSkin）登录在游戏内会退化成离线，皮肤与联机都不生效。
            uuid: options.uuid || this.settings.accountUuid || '',
            accessToken: options.accessToken || this.settings.accountToken || '',
            userType:
              options.userType ||
              this.settings.accountUserType ||
              (this.settings.accountSource && this.settings.accountSource !== 'offline'
                ? 'mojang'
                : 'legacy'),
            maxMemoryMb: options.maxMemoryMb || this.settings.maxMemoryMb,
            versionIsolation: this.settings.versionIsolation !== false,
            memoryOptimize: this.settings.memoryOptimizeOnLaunch === true,
            gameLanguage: options.gameLanguage || gameLanguageFor(this.settings.language),
            // 快速加入服务器（联机助手 / 服务器列表写入的设置）
            quickJoin: options.quickJoin || this.settings.quickJoinServer || null,
            // 主菜单左下角显示 Minecraft[版本号]/Allay Launcher
            versionType: 'Allay Launcher',
            authlib,
            // 游戏进程退出时通知界面，收起“结束运行”按钮
            onExit: (info) => {
              this._gameState(false, { code: info?.code ?? null })
            }
          },
          report,
          null
        )

        // 启动成功：进度条走满后归零
        this._report({
          stage: 'done',
          stageIndex: 6,
          percent: 100,
          message: '游戏已启动',
          done: true
        })
        this._clearTaskbarProgress()

        // 通知界面：游戏进程正在运行（显示“结束运行”按钮）
        if (launchService.isRunning()) {
          this._gameState(true, { pid: result?.pid ?? null, versionId })
        }

        return { success: true, pid: result?.pid, logs: result?.logs || '' }
      } catch (err) {
        this._clearTaskbarProgress()
        this._report({
          stage: 'error',
          stageIndex: -1,
          percent: 0,
          message: err?.message || '启动失败',
          error: true,
          done: true
        })
        return {
          success: false,
          error: err?.message || '启动失败',
          logs: err?.logs || '',
          exitCode: err?.code ?? null,
          versionId
        }
      }
    })

    /* ================= 结束运行（强制结束 Minecraft 进程） ================= */
    ipcMain.handle('launch:stop', async () => {
      const service = this.activeLaunchService
      if (service && typeof service.stopAsync === 'function') {
        try {
          const res = await service.stopAsync()
          this._gameState(false, { stopped: true })
          this._clearTaskbarProgress()
          return res || { success: true }
        } catch (err) {
          return { success: false, error: err?.message || String(err) }
        }
      }
      // 无活跃 LaunchService（launcher 重启后残留进程）：用 PowerShell 查找并终止 Minecraft Java 进程
      if (process.platform !== 'win32') {
        this._gameState(false, { stopped: true })
        return { success: true, alreadyStopped: true }
      }
      return await new Promise((resolve) => {
        let done = false
        const finish = (result) => {
          if (!done) { done = true; resolve(result) }
        }
        let out = ''
        try {
          const child = spawn(
            'powershell.exe',
            [
              '-NoProfile', '-NonInteractive',
              '-Command',
              '$ErrorActionPreference = "SilentlyContinue"; Get-CimInstance Win32_Process | Where-Object { ($_.Name -eq "java.exe" -or $_.Name -eq "javaw.exe") -and $_.CommandLine -like "*minecraft*" } | ForEach-Object { $procId = $_.ProcessId; Stop-Process -Id $procId -Force -ErrorAction SilentlyContinue; [PSCustomObject]@{ Id = $procId } } | ConvertTo-Json -Compress'
            ],
            { windowsHide: true, encoding: 'utf8' }
          )
          child.stdout.on('data', (c) => { out += c.toString() })
          child.on('error', () => { this._gameState(false, { stopped: true }); finish({ success: true, killedOrphans: true }) })
          child.on('close', () => {
            this._gameState(false, { stopped: true })
            finish({ success: true, killedOrphans: true })
          })
          setTimeout(() => {
            try { child.kill() } catch { /* ignore */ }
            this._gameState(false, { stopped: true })
            finish({ success: true, killedOrphans: true })
          }, 5000)
        } catch {
          this._gameState(false, { stopped: true })
          finish({ success: true, killedOrphans: true })
        }
      })
    })

    /* ================= 取消启动流程（中断安装 / Java 检查 / 皮肤注入等，尚未启动游戏） ================= */
    ipcMain.handle('launch:cancel', async () => {
      const service = this.activeLaunchService
      if (service && typeof service.cancel === 'function') {
        service.cancel()
        this._gameState(false, { cancelled: true })
        return { success: true }
      }
      return { success: false, error: 'no active launch session' }
    })

    ipcMain.handle('launch:is-running', async () => {
      const service = this.activeLaunchService
      if (service && typeof service.isRunning === 'function' && service.isRunning()) {
        return { running: true, pid: typeof service.getPid === 'function' ? service.getPid() : null }
      }
      // launcher 重启后 activeLaunchService 为空，用残留进程检测兜底
      const orphans = await MainIPC._findOrphanProcesses()
      return { running: orphans.length > 0, pid: orphans[0]?.pid ?? null, orphan: orphans.length > 0 }
    })

    /* ================= 返回游戏（把游戏窗口切回前台） ================= */
    ipcMain.handle('launch:resume', async () => {
      if (process.platform !== 'win32') {
        return { success: false, message: '当前平台不支持返回游戏' }
      }
      const service = this.activeLaunchService
      const pid = service && typeof service.getPid === 'function' ? service.getPid() : null
      return await new Promise((resolve) => {
        let out = ''
        let done = false
        const finish = (result) => {
          if (!done) {
            done = true
            resolve(result)
          }
        }
        const script = [
          '$ErrorActionPreference = "SilentlyContinue"',
          `$targetId = ${pid || 0}`,
          '$target = Get-Process -Id $targetId',
          'if (-not $target -or $target.MainWindowHandle -eq 0) { $target = Get-Process -Name java,javaw | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1 }',
          'if (-not $target -or $target.MainWindowHandle -eq 0) { Write-Output "no-window"; exit 0 }',
          '$wshell = New-Object -ComObject WScript.Shell',
          'try { $ok = $wshell.AppActivate($target.Id) } catch { $ok = $false }',
          'if (-not $ok) { Add-Type -TypeDefinition \'using System; using System.Runtime.InteropServices; public class AllayFocus { [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h); [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c); }\'; [AllayFocus]::ShowWindow($target.MainWindowHandle, 9) | Out-Null; $ok = [AllayFocus]::SetForegroundWindow($target.MainWindowHandle) }',
          'if ($ok) { Write-Output "ok" } else { Write-Output "failed" }'
        ].join('; ')
        try {
          const child = spawn(
            'powershell.exe',
            ['-NoProfile', '-NonInteractive', '-Command', script],
            { windowsHide: true, encoding: 'utf8' }
          )
          child.stdout.on('data', (c) => { out += c.toString() })
          child.on('error', () => finish({ success: false, message: '返回游戏失败' }))
          child.on('close', () => {
            const state = String(out).trim()
            if (state.includes('ok')) finish({ success: true })
            else if (state.includes('no-window')) finish({ success: false, message: '未找到游戏窗口，游戏可能已退出' })
            else finish({ success: false, message: '无法切换到游戏窗口' })
          })
          setTimeout(() => {
            try { child.kill() } catch { /* ignore */ }
            finish({ success: false, message: '返回游戏超时' })
          }, 5000)
        } catch {
          finish({ success: false, message: '返回游戏失败' })
        }
      })
    })

    /* ================= 检测残留游戏进程（launcher 重启后查找未管理的 Java 实例）================= */
    ipcMain.handle('launch:find-orphan', async () => {
      return { orphans: await MainIPC._findOrphanProcesses() }
    })

    /* ================= Dialogs ================= */
    ipcMain.handle('dialog:open-directory', async () => {
      const { dialog } = await import('electron')
      const result = await dialog.showOpenDialog(this._window() || undefined, {
        properties: ['openDirectory']
      })
      return result.canceled ? null : result.filePaths[0]
    })

    ipcMain.handle('dialog:open-files', async (_, filters) => {
      const { dialog } = await import('electron')
      const result = await dialog.showOpenDialog(this._window() || undefined, {
        properties: ['openFile', 'multiSelections'],
        filters: filters || [{ name: '所有文件', extensions: ['*'] }]
      })
      return result.canceled ? [] : result.filePaths
    })

    ipcMain.handle('dialog:open-image', async () => {
      const { dialog } = await import('electron')
      const result = await dialog.showOpenDialog(this._window() || undefined, {
        properties: ['openFile'],
        filters: [
          { name: '皮肤 / 图片', extensions: ['png', 'jpg', 'jpeg'] },
          { name: '所有文件', extensions: ['*'] }
        ]
      })
      return result.canceled ? null : result.filePaths[0]
    })

    ipcMain.handle('dialog:message', async (_, message, title = '提示') => {
      const { dialog } = await import('electron')
      await dialog.showMessageBox(this._window() || undefined, { message, title })
    })

    /* ================= Window effects ================= */
    /** alpha: 0.4 ~ 1.0 的原生窗口不透明度 */
    ipcMain.handle('window:glass', (_, alpha) => {
      const win = this._window()
      if (!win) return alpha
      const value = Number(alpha)
      const target = Number.isFinite(value) ? Math.min(1, Math.max(0.2, value)) : 1
      try {
        win.setOpacity(target)
      } catch {
        /* 某些平台不支持 */
      }
      return target
    })

    ipcMain.handle('window:accent', (_, color) => color)

    /** 任务栏进度：-1 表示清除 */
    ipcMain.handle('window:taskbar-progress', (_, value) => {
      const win = this._window()
      if (!win) return false
      try {
        const v = Number(value)
        win.setProgressBar(!Number.isFinite(v) || v < 0 ? -1 : Math.min(1, Math.max(0, v)))
        return true
      } catch {
        return false
      }
    })

    /** 最大化 / 还原 */
    ipcMain.handle('window:toggle-maximize', () => {
      const win = this._window()
      if (!win) return false
      if (win.isMaximized()) win.unmaximize()
      else win.maximize()
      return win.isMaximized()
    })

    ipcMain.handle('window:is-maximized', () => {
      const win = this._window()
      return !!win && !win.isDestroyed() && win.isMaximized()
    })

    /* ================= 系统交互 ================= */
    ipcMain.handle('app:open-path', async (_, target) => {
      if (!target) return false
      return await shell.openPath(String(target)).then((err) => !err)
    })

    ipcMain.handle('app:show-in-folder', (_, target) => {
      if (!target) return false
      shell.showItemInFolder(String(target))
      return true
    })

    ipcMain.handle('app:open-external', async (_, url) => {
      if (!url) return false
      await shell.openExternal(String(url))
      return true
    })

    /* ================= 实验室 ================= */
    // 3D 投影工坊：读取投影文件用于预览
    ipcMain.handle('lab:schematic-open', async (_, filePath) => {
      const { readProjectionFile } = await import('./SchematicReader.js')
      return this._plain(await readProjectionFile(filePath))
    })

    // 配方生成器
    ipcMain.handle('lab:recipe-generate', async (_, payload) => {
      const { RecipeService } = await import('./RecipeService.js')
      return this._plain(await RecipeService.generate(payload || {}))
    })

    ipcMain.handle('lab:recipe-preview', async (_, payload) => {
      const { RecipeService } = await import('./RecipeService.js')
      return this._plain(await RecipeService.preview(payload || {}))
    })

    // 模组翻译
    ipcMain.handle('lab:translate-inspect', async (_, jarPath) => {
      const { TranslateService } = await import('./TranslateService.js')
      return this._plain(await TranslateService.inspect(jarPath))
    })

    ipcMain.handle('lab:translate-scan-dir', async (_, dir) => {
      const { TranslateService } = await import('./TranslateService.js')
      return this._plain(await TranslateService.scanDir(dir))
    })

    ipcMain.handle('lab:translate-export', async (_, payload) => {
      const { TranslateService } = await import('./TranslateService.js')
      return this._plain(await TranslateService.exportPack(payload || {}))
    })

    // 联机助手
    ipcMain.handle('lab:lan-info', async () => {
      const { LanService } = await import('./LanService.js')
      return this._plain(await LanService.info())
    })

    ipcMain.handle('lab:lan-detect', async (_, instanceId) => {
      const { LanService } = await import('./LanService.js')
      return this._plain(await LanService.detect(instanceId))
    })

    ipcMain.handle('lab:lan-address', async (_, payload) => {
      const { LanService } = await import('./LanService.js')
      return this._plain(await LanService.buildAddress(payload || {}))
    })

    /** 打开实验室产物目录：schematics | datapacks | resourcepacks */
    ipcMain.handle('lab:open-folder', async (_, kind) => {
      const k = String(kind || 'schematics')
      const map = {
        schematics: './SchematicService.js',
        datapacks: './RecipeService.js',
        resourcepacks: './TranslateService.js'
      }
      const mod = await import(map[k] || map.schematics)
      const dir = await mod.default.openFolder()
      await shell.openPath(dir)
      return dir
    })

    /* ================= 陶瓦一键联机 ================= */
    ipcMain.handle('terracotta:get-state', async () => {
      const { TerracottaService } = await import('./TerracottaService.js')
      return this._plain(await TerracottaService.getState())
    })

    ipcMain.handle('terracotta:platform', async () => {
      const { TerracottaService } = await import('./TerracottaService.js')
      return TerracottaService.platformKey()
    })

    ipcMain.handle('terracotta:check-update', async () => {
      const { TerracottaService } = await import('./TerracottaService.js')
      return this._plain(await TerracottaService.checkForUpdate())
    })

    ipcMain.handle('terracotta:download', async () => {
      const { TerracottaService } = await import('./TerracottaService.js')
      return this._plain(await TerracottaService.download())
    })

    ipcMain.handle('terracotta:start', async (_, payload) => {
      const { TerracottaService } = await import('./TerracottaService.js')
      return this._plain(await TerracottaService.start(String(payload?.playerName || '')))
    })

    ipcMain.handle('terracotta:host', async (_, payload) => {
      const { TerracottaService } = await import('./TerracottaService.js')
      return this._plain(
        await TerracottaService.host(
          String(payload?.playerName || ''),
          String(payload?.roomCode || ''),
          this._nodes(payload?.publicNodes)
        )
      )
    })

    ipcMain.handle('terracotta:join', async (_, payload) => {
      const { TerracottaService } = await import('./TerracottaService.js')
      return this._plain(
        await TerracottaService.join(
          String(payload?.playerName || ''),
          String(payload?.roomCode || ''),
          this._nodes(payload?.publicNodes),
          payload?.config || null
        )
      )
    })

    ipcMain.handle('terracotta:set-config', async (_, payload) => {
      const { TerracottaService } = await import('./TerracottaService.js')
      return this._plain(
        await TerracottaService.setConfig({
          motd: String(payload?.motd || ''),
          iconUrl: String(payload?.iconUrl || '')
        })
      )
    })

    ipcMain.handle('terracotta:reset', async () => {
      const { TerracottaService } = await import('./TerracottaService.js')
      return this._plain(await TerracottaService.reset())
    })

    ipcMain.handle('terracotta:stop', async () => {
      const { TerracottaService } = await import('./TerracottaService.js')
      return this._plain(await TerracottaService.stop())
    })

    ipcMain.handle('terracotta:open-folder', async () => {
      const { TerracottaService } = await import('./TerracottaService.js')
      const res = await TerracottaService.openFolder()
      if (res && res.path) {
        try {
          await shell.openPath(res.path)
        } catch {
          /* 忽略打开失败 */
        }
      }
      return this._plain(res)
    })

    /* ================= CurseForge 深度集成 ================= */
    ipcMain.handle('curseforge:capability', async () => {
      const { CurseForgeService } = await import('./CurseForgeService.js')
      const apiKey = String(this.settings?.curseforgeApiKey || '')
      return this._plain(await CurseForgeService.getCapability({ apiKey }))
    })

    ipcMain.handle('curseforge:set-key', async (_, key) => {
      this.settings.curseforgeApiKey = String(key || '').trim()
      try {
        await this.settings.save()
      } catch {
        /* 忽略持久化失败 */
      }
      return true
    })

    ipcMain.handle('curseforge:search', async (_, args) => {
      const { CurseForgeService } = await import('./CurseForgeService.js')
      const apiKey = String(this.settings?.curseforgeApiKey || '')
      return this._plain(await CurseForgeService.searchMods({ ...(args || {}), apiKey }))
    })

    ipcMain.handle('curseforge:get-project', async (_, id) => {
      const { CurseForgeService } = await import('./CurseForgeService.js')
      const apiKey = String(this.settings?.curseforgeApiKey || '')
      return this._plain(await CurseForgeService.getMod(id, { apiKey }))
    })

    ipcMain.handle('curseforge:get-files', async (_, projectId, opts) => {
      const { CurseForgeService } = await import('./CurseForgeService.js')
      const apiKey = String(this.settings?.curseforgeApiKey || '')
      return this._plain(await CurseForgeService.getModFiles(projectId, opts || {}, { apiKey }))
    })

    ipcMain.handle('curseforge:get-categories', async (_, classId) => {
      const { CurseForgeService } = await import('./CurseForgeService.js')
      const apiKey = String(this.settings?.curseforgeApiKey || '')
      return this._plain(await CurseForgeService.getCategories(classId, { apiKey }))
    })

    ipcMain.handle('curseforge:get-game-versions', async () => {
      const { CurseForgeService } = await import('./CurseForgeService.js')
      const apiKey = String(this.settings?.curseforgeApiKey || '')
      return this._plain(await CurseForgeService.getGameVersions({ apiKey }))
    })

    ipcMain.handle('curseforge:get-download-url', async (_, projectId, fileId) => {
      const { CurseForgeService } = await import('./CurseForgeService.js')
      const apiKey = String(this.settings?.curseforgeApiKey || '')
      return this._plain(await CurseForgeService.getModFileDownloadUrl(projectId, fileId, { apiKey }))
    })

    /* ================= Log ================= */
    ipcMain.on('log', (_, level, message) => {
      const timestamp = new Date().toISOString()
      console[level === 'error' ? 'error' : 'log'](`[${timestamp}] ${message}`)
    })
  }
}

/**
 * 启动器界面语言 -> Minecraft 游戏语言代码
 * zh-CN -> zh_cn ; en-US -> en_us ; 其余默认 zh_cn
 */
export function gameLanguageFor(uiLanguage) {
  const s = String(uiLanguage || '').trim().toLowerCase()
  if (s.startsWith('en')) return 'en_us'
  if (s.startsWith('zh')) return 'zh_cn'
  return 'zh_cn'
}

/**
 * 归一化 Yggdrasil 认证根地址
 * 支持传入：https://littleskin.cn
 *          https://littleskin.cn/api/yggdrasil
 *          https://littleskin.cn/api/yggdrasil/authserver
 */
export function normalizeYggdrasilRoot(input) {
  let s = String(input || 'https://littleskin.cn').trim()
  if (!s) s = 'https://littleskin.cn'
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s
  s = s.replace(/\/+$/, '')
  if (/\/authserver$/i.test(s)) return s.replace(/\/authserver$/i, '')
  if (/\/api\/yggdrasil$/i.test(s)) return s
  if (/\/api$/i.test(s)) return `${s}/yggdrasil`
  return `${s}/api/yggdrasil`
}

export default MainIPC
