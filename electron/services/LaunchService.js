import { spawn } from 'child_process'
import path from 'path'
import fs from 'fs/promises'
import fsSync from 'fs'
import crypto from 'crypto'
import { GamePaths } from './GamePaths.js'
import VersionInstaller from './VersionInstaller.js'
import VersionService from './VersionService.js'
import DownloadService from './DownloadService.js'

/**
 * 启动 Minecraft，并按 PCL 风格上报阶段进度：
 * 0 登录 -> 1 补全文件 -> 2 解压文件 -> 3 读取启动参数 -> 4 内存优化 -> 5 等待游戏窗口出现
 */
export const LAUNCH_STAGES = [
  { id: 'login', label: '登录' },
  { id: 'files', label: '补全文件' },
  { id: 'extract', label: '解压文件' },
  { id: 'args', label: '读取启动参数' },
  { id: 'optimize', label: '内存优化' },
  { id: 'window', label: '等待游戏窗口出现' }
]

/**
 * 根据当前启动选项，动态计算应展示的阶段列表。
 * 例如：memoryOptimize=false 时跳过"内存优化"阶段，使进度条更贴合实际流程。
 * @param {boolean} memoryOptimize 是否启用内存优化（对应 settings.memoryOptimizeOnLaunch）
 * @returns {Array<{id:string, label:string}>}
 */
export function computeStages(memoryOptimize = false) {
  return LAUNCH_STAGES.filter((s) => s.id !== 'optimize' || memoryOptimize === true)
}

export class LaunchService {
  constructor(downloadService, versionService) {
    this.downloader = downloadService || new DownloadService()
    this.versions = versionService || new VersionService()
    this.installer = new VersionInstaller()
    this._currentProcess = null
    this._abortController = null
  }

  /** 取消当前启动流程（中断正在进行的安装 / Java 检查 / 皮肤注入等） */
  cancel() {
    if (this._abortController) {
      this._abortController.abort()
      this._abortController = null
    }
  }

  /**
   * @param {string} versionId
   * @param {object} options  playerName / uuid / accessToken / userType / maxMemoryMb / javaPath / versionIsolation
   * @param {(p:object)=>void} report
   */
  async launchAsync(versionId, options = {}, report = () => {}, ct = null) {
    this._abortController = new AbortController()
    const signal = this._abortController.signal
    const emit = (stageIndex, percent, message, extra = {}) => {
      if (signal.aborted) return
      report({
        stage: LAUNCH_STAGES[stageIndex]?.id || '',
        stageIndex,
        percent: Math.max(0, Math.min(100, Math.round(percent))),
        message,
        ...extra
      })
    }

    const {
      playerName = 'Player',
      uuid = '',
      accessToken = '',
      userType = 'legacy',
      maxMemoryMb = 2048,
      javaPath = null,
      extraJvmArgs = [],
      memoryOptimize = false,
      // 品牌版本类型：显示在主菜单左下角「Minecraft <版本>/<versionType>」
      versionType = 'release',
      // authlib-injector 注入参数：{ javaAgentArg, prefetched }
      authlib = null,
      // 游戏进程退出时的回调（用于通知界面刷新"结束运行"按钮状态）
      onExit = null,
      // 自定义 minecraft 根目录（覆盖 GamePaths.MinecraftRoot）
      minecraftRoot = null
    } = options

    // 应用自定义 minecraft 根目录（不写磁盘，仅本次启动生效）
    if (minecraftRoot) {
      GamePaths.setMinecraftRoot(minecraftRoot)
    }

    // ---------- 0 登录 ----------
    emit(0, 3, '校验账户信息')
    const authUuid = uuid || offlineUuid(playerName)
    const authToken = accessToken || '0'
    emit(0, 8, `登录账户：${playerName}`)

    // ---------- 1 补全文件 ----------
    emit(1, 10, '检查游戏文件完整性')
    let version
    try {
      version = await this.installer.installAsync(
        versionId,
        (p) => {
          if (signal.aborted) return
          // installer 的 stageIndex 与我们一致（login/files/extract）
          emit(p.stageIndex ?? 1, p.percent, p.message)
        },
        { withAssets: true }
      )
      version = version.version
    } catch (err) {
      if (signal.aborted) throw new DOMException('用户已取消启动', 'AbortError')
      // 安装失败时退回读取本地 JSON，尽量继续启动
      version = await this.installer.resolveVersionJson(versionId)
    }

    if (signal.aborted) throw new DOMException('用户已取消启动', 'AbortError')

    // ---------- 2 解压文件 ----------
    emit(2, 92, '解压 natives')
    const nativesDir = GamePaths.NativesDir(versionId)
    await fs.mkdir(nativesDir, { recursive: true })

    // ---------- 3 读取启动参数 ----------
    emit(3, 95, '读取启动参数')
    const gameDir = GamePaths.GameDirFor(versionId)
    await fs.mkdir(gameDir, { recursive: true })
    // 确保 mods / resourcepacks / shaderpacks 目录存在（老版本安装的实例也补上）
    for (const dir of [
      GamePaths.ModsDirFor(versionId),
      GamePaths.ResourcePacksDirFor(versionId),
      GamePaths.ShaderPacksDirFor(versionId)
    ]) {
      await fs.mkdir(dir, { recursive: true }).catch(() => {})
    }

    // 按启动器设置的语言写入游戏语言（默认中文 zh_cn）
    try {
      await this.applyGameLanguage(gameDir, options.gameLanguage)
    } catch {
      /* 语言写入失败不影响启动 */
    }

    if (signal.aborted) throw new DOMException('用户已取消启动', 'AbortError')

    const javaBin = javaPath || (await this.findJava(version))
    if (!javaBin) throw new Error('未找到可用的 Java 运行时')

    const classpath = await this.buildClasspath(versionId, version, nativesDir)
    const jvmArgs = this.buildJvmArgs(version, {
      nativesDir,
      classpath,
      maxMemoryMb,
      extraJvmArgs
    })
    const gameArgs = this.buildGameArgs(version, {
      playerName,
      uuid: authUuid,
      accessToken: authToken,
      userType,
      versionType,
      versionId,
      gameDir,
      assetsRoot: GamePaths.AssetsRoot,
      assetsIndexName: version.assetIndex?.id || version.assets || 'legacy'
    })

    // 快速加入服务器（来自联机助手 / 服务器列表）
    if (options.quickJoin) {
      this.appendQuickJoin(gameArgs, options.quickJoin)
    }

    // authlib-injector 参数必须位于主类之前，用于让自定义皮肤 / 第三方登录在游戏内生效
    const authlibArgs = []
    if (authlib?.javaAgentArg) authlibArgs.push(String(authlib.javaAgentArg))
    if (authlib?.prefetched) {
      authlibArgs.push(`-Dauthlibinjector.yggdrasil.prefetched=${authlib.prefetched}`)
    }

    const mainClass = version.mainClass || 'net.minecraft.client.main.Main'
    const cmdArgs = [...jvmArgs, ...authlibArgs, mainClass, ...gameArgs]

    if (signal.aborted) throw new DOMException('用户已取消启动', 'AbortError')

    // ---------- 4 内存优化（PCL 风格，启动游戏前执行） ----------
    if (memoryOptimize) {
      emit(4, 96, '正在优化系统内存…')
      try {
        const { MemoryOptimizer } = await import('./MemoryOptimizer.js')
        await MemoryOptimizer.optimize({ report: (m) => { if (!signal.aborted) emit(4, 96, m) } })
      } catch {
        /* 内存优化失败不影响游戏启动 */
      }
    }

    if (signal.aborted) throw new DOMException('用户已取消启动', 'AbortError')

    // ---------- 5 等待游戏窗口出现 ----------
    emit(5, 98, '正在启动游戏进程')

    return await new Promise((resolve, reject) => {
      let settled = false
      const proc = spawn(javaBin, cmdArgs, {
        cwd: gameDir,
        windowsHide: false,
        stdio: 'ignore',
        detached: true
      })
      // 脱离父进程：关闭启动器窗口后游戏继续运行
      proc.unref()

      this._currentProcess = proc
      // 日志已关闭（detached 模式），logs 留空占位
      const logs = []

      // 轮询等待"游戏窗口真正出现"，而不是固定等待 2.5 秒就宣告启动完成
      const waitStart = Date.now()
      const WINDOW_TIMEOUT_MS = 120000
      let windowTimer = null

      const poll = async () => {
        if (settled) return
        if (signal.aborted) {
          settled = true
          reject(new DOMException('用户已取消启动', 'AbortError'))
          return
        }
        if (proc.exitCode !== null || proc.signalCode !== null) return // 退出事件会接管

        const appeared = await this._hasGameWindow(proc.pid)
        if (settled) return
        // 二次检查：_hasGameWindow 是异步的（spawn PowerShell），期间若游戏崩溃，
        // proc.exitCode 可能已由 null 变为非 null，此时不应上报成功
        if (proc.exitCode !== null || proc.signalCode !== null) return

        const elapsed = Date.now() - waitStart
        if (appeared) {
          settled = true
          emit(5, 100, '游戏已启动')
          resolve({ success: true, pid: proc.pid, detached: true, logs: logs.join('') })
          return
        }
        if (elapsed >= WINDOW_TIMEOUT_MS) {
          // 超时仍未检测到窗口：进程仍在运行则视为已启动，避免误报失败
          settled = true
          emit(5, 100, '游戏已启动')
          resolve({ success: true, pid: proc.pid, detached: true, logs: logs.join('') })
          return
        }

        const secs = Math.floor(elapsed / 1000)
        emit(5, 98, `等待游戏窗口出现… (${secs}s)`)
        windowTimer = setTimeout(poll, 1000)
      }
      windowTimer = setTimeout(poll, 900)

      proc.on('error', (err) => {
        clearTimeout(windowTimer)
        if (this._currentProcess === proc) this._currentProcess = null
        if (settled) return
        settled = true
        reject(new Error('无法启动 Java 进程：' + err.message))
      })

      proc.on('exit', (code) => {
        clearTimeout(windowTimer)
        if (this._currentProcess === proc) this._currentProcess = null
        const output = logs.join('')
        if (settled) {
          // 游戏在运行过程中退出（正常关闭或被“结束运行”强制结束）
          try {
            onExit?.({ code, pid: proc.pid, logs: output })
          } catch {
            /* 忽略回调异常 */
          }
          return
        }
        settled = true
        if (code === 0) {
          resolve({ success: true, code, logs: output })
        } else {
          const err = new Error(`游戏进程异常退出（退出码 ${code}）`)
          err.code = code
          err.logs = output
          reject(err)
        }
      })
    })
  }

  /* ================= 运行状态 / 强制结束 ================= */

  /** 游戏进程是否仍在运行 */
  isRunning() {
    const proc = this._currentProcess
    return !!proc && proc.exitCode === null && proc.signalCode === null
  }

  /** 当前游戏进程 pid（未运行时为 null） */
  getPid() {
    const proc = this._currentProcess
    return proc && proc.exitCode === null && proc.signalCode === null ? proc.pid : null
  }

  /**
   * 强制结束游戏进程（Windows 下连同子进程一起结束）
   */
  async stopAsync() {
    const proc = this._currentProcess
    if (!proc || proc.exitCode !== null || proc.signalCode !== null) {
      this._currentProcess = null
      return { success: true, alreadyStopped: true }
    }

    const pid = proc.pid
    try {
      proc.kill()
    } catch {
      /* 忽略 */
    }

    if (process.platform === 'win32' && pid) {
      await new Promise((resolve) => {
        let killer
        try {
          killer = spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true })
        } catch {
          return resolve()
        }
        const done = () => resolve()
        killer.on('error', done)
        killer.on('close', done)
        setTimeout(() => {
          try {
            killer.kill()
          } catch {
            /* 忽略 */
          }
          resolve()
        }, 5000)
      })
    }

    return { success: true, pid }
  }

  /**
   * 检测指定进程是否已经创建了可见窗口（Windows 下读取 MainWindowTitle）。
   * 非 Windows 平台直接返回 true（不做窗口检测）。
   */
  async _hasGameWindow(pid) {
    if (!pid) return false
    if (process.platform !== 'win32') return true
    return await new Promise((resolve) => {
      let out = ''
      let done = false
      const finish = (val) => {
        if (!done) {
          done = true
          resolve(val)
        }
      }
      let child
      try {
        child = spawn(
          'powershell.exe',
          [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            `(Get-Process -Id ${pid} -ErrorAction SilentlyContinue).MainWindowTitle`
          ],
          { windowsHide: true }
        )
      } catch {
        return finish(false)
      }
      child.stdout.on('data', (c) => {
        out += c.toString()
      })
      child.on('error', () => finish(false))
      child.on('close', () => finish(out.trim().length > 0))
      setTimeout(() => {
        try {
          child.kill()
        } catch {
          /* 忽略 */
        }
        finish(false)
      }, 4000)
    })
  }

  /* ================= classpath ================= */

  /**
   * 把启动器选择的界面语言写入游戏 options.txt 的 lang 项。
   * 默认 zh_cn（简体中文）。已有其它设置项会被保留。
   */
  async applyGameLanguage(gameDir, gameLanguage) {
    const lang = String(gameLanguage || 'zh_cn').trim() || 'zh_cn'
    const optionsPath = path.join(gameDir, 'options.txt')
    let lines = []
    try {
      const raw = await fs.readFile(optionsPath, 'utf8')
      lines = raw.split(/\r?\n/)
    } catch {
      lines = []
    }
    let replaced = false
    lines = lines.map((line) => {
      if (/^lang:/.test(line)) {
        replaced = true
        return `lang:${lang}`
      }
      return line
    })
    if (!replaced) lines.push(`lang:${lang}`)
    const out = lines.filter((l, i) => !(l === '' && i === lines.length - 1)).join('\n')
    await fs.writeFile(optionsPath, out + '\n', 'utf8')
  }

  async buildClasspath(versionId, version, nativesDir) {
    const list = []
    const jarPath = GamePaths.VersionJarPath(versionId)
    if (fsSync.existsSync(jarPath)) list.push(jarPath)

    for (const lib of version.libraries || []) {
      if (!VersionInstaller.rulesAllow(lib.rules)) continue
      if (lib.downloads?.artifact?.path) {
        const p = path.join(GamePaths.LibrariesRoot, lib.downloads.artifact.path)
        if (fsSync.existsSync(p)) list.push(p)
      } else if (lib.name) {
        const rel = this.installer.artifactPathFromName(lib.name)
        const p = path.join(GamePaths.LibrariesRoot, rel)
        if (fsSync.existsSync(p)) list.push(p)
      }
    }
    list.push(nativesDir)
    return list
  }

  /* ================= JVM 参数 ================= */

  buildJvmArgs(version, { nativesDir, classpath, maxMemoryMb, extraJvmArgs }) {
    const args = []
    const defined = version.arguments?.jvm
    if (Array.isArray(defined)) {
      for (const arg of defined) {
        if (typeof arg === 'string') {
          args.push(this.substitute(arg, { nativesDir, classpath, version }))
        } else if (arg && arg.value) {
          if (!VersionInstaller.rulesAllow(arg.rules)) continue
          const values = Array.isArray(arg.value) ? arg.value : [arg.value]
          for (const v of values) args.push(this.substitute(v, { nativesDir, classpath, version }))
        }
      }
    }
    if (!args.some((a) => a.startsWith('-Xmx'))) {
      // 配置损坏时 maxMemoryMb 可能是字符串 / null，直接拼接会产生 "-Xmxabcm" 导致 JVM 无法启动
      const mem = Math.floor(Number(maxMemoryMb))
      const safeMem = Number.isFinite(mem) && mem >= 512 ? mem : 2048
      args.push(`-Xmx${safeMem}m`, `-Xms${Math.max(512, Math.floor(safeMem / 4))}m`)
    }
    if (!args.some((a) => a.includes('UseG1GC'))) args.push('-XX:+UseG1GC')
    args.push('-Dfml.ignoreInvalidMinecraftCertificates=true', '-Dsun.java2d.noddraw=true')
    // 启动器品牌（崩溃报告 / 日志中标识为 Allay Launcher）
    args.push('-Dminecraft.launcher.brand=Allay Launcher', '-Dminecraft.launcher.version=1.0.0')
    if (Array.isArray(extraJvmArgs)) args.push(...extraJvmArgs)
    return args
  }

  /* ================= 游戏参数 ================= */

  buildGameArgs(version, ctx) {
    const out = []
    const game = version.arguments?.game
    if (Array.isArray(game)) {
      for (const arg of game) {
        if (typeof arg === 'string') {
          out.push(this.substitute(arg, ctx))
        } else if (arg && arg.value) {
          if (!VersionInstaller.rulesAllow(arg.rules)) continue
          const values = Array.isArray(arg.value) ? arg.value : [arg.value]
          for (const v of values) out.push(this.substitute(v, ctx))
        }
      }
      return out
    }
    // 远古版本：minecraftArguments 字符串
    const legacy = version.minecraftArguments
    if (legacy) {
      return legacy.split(/\s+/).map((a) => this.substitute(a, ctx))
    }
    return []
  }

  /**
   * 快速加入服务器：追加 --server / --port
   * 由「联机助手 / 服务器列表」写入设置后自动带入启动参数
   */
  appendQuickJoin(gameArgs, address) {
    const { host, port } = parseServerAddress(address)
    if (!host) return gameArgs
    gameArgs.push('--server', host)
    if (port) gameArgs.push('--port', String(port))
    return gameArgs
  }

  substitute(value, ctx) {
    const classpath = ctx.classpath || []
    const map = {
      '${auth_player_name}': ctx.playerName || 'Player',
      '${version_name}': ctx.versionId || '',
      '${game_directory}': ctx.gameDir || '',
      '${assets_root}': ctx.assetsRoot || '',
      '${assets_index_name}': ctx.assetsIndexName || 'legacy',
      '${auth_uuid}': ctx.uuid || '',
      '${auth_access_token}': ctx.accessToken || '0',
      '${auth_session}': ctx.accessToken || '0',
      '${user_type}': ctx.userType || 'legacy',
      '${version_type}': ctx.versionType || 'release',
      '${user_properties}': '{}',
      '${clientid}': '',
      '${auth_xuid}': '',
      '${launcher_name}': 'Allay Launcher',
      '${launcher_version}': '1.0.0',
      '${natives_directory}': ctx.nativesDir || '',
      '${library_directory}': GamePaths.LibrariesRoot,
      '${classpath_separator}': path.delimiter,
      '${classpath}': classpath.join(path.delimiter),
      '${primary_jar}': ctx.primaryJar || ''
    }
    let result = String(value)
    for (const [key, val] of Object.entries(map)) {
      result = result.split(key).join(val)
    }
    return result
  }

  async findJava(version) {
    const java = await import('./JavaService.js').then((m) => m.default)
    const required = version?.javaVersion?.majorVersion || 17
    const suitable = await java.findSuitableJava(String(required))
    return suitable?.javaPath || null
  }
}

/** 离线 UUID（Java 版 name-based，与 PCL 一致） */
export function offlineUuid(name) {
  const bytes = Buffer.from('OfflinePlayer:' + name, 'utf8')
  // 与 PCL 一致的稳定离线 UUID（md5 32 位 hex）
  return crypto.createHash('md5').update(bytes).digest('hex')
}

/**
 * 解析服务器地址：支持 "host"、"host:port"、"host:port/xxx"
 * @returns {{host:string, port:number|null}}
 */
export function parseServerAddress(input) {
  let s = String(input || '').trim()
  if (!s) return { host: '', port: null }
  s = s.replace(/^minecraft:\/\//i, '').replace(/\/+$/, '')
  // IPv6 形如 [::1]:25565
  const v6 = s.match(/^\[([^\]]+)\](?::(\d+))?$/)
  if (v6) {
    return { host: v6[1], port: v6[2] ? parseInt(v6[2], 10) : null }
  }
  const idx = s.lastIndexOf(':')
  if (idx > 0 && /^\d+$/.test(s.slice(idx + 1))) {
    const port = parseInt(s.slice(idx + 1), 10)
    return { host: s.slice(0, idx), port: port >= 1 && port <= 65535 ? port : null }
  }
  return { host: s, port: null }
}

export default LaunchService
