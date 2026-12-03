import fs from 'fs/promises'
import fsSync from 'fs'
import path from 'path'
import os from 'os'
import zlib from 'zlib'
import http from 'http'
import { spawn, spawnSync } from 'child_process'
import { GamePaths } from './GamePaths.js'

/**
 * 陶瓦一键联机服务（TerracottaService）
 *
 * 目标：把 Axolotl Launcher 中由陶瓦联机（Terracotta）驱动的一键联机能力移植进 Allay Launcher，
 *       由主进程负责组件下载、进程管理与状态机维护，渲染进程只做展示与调用。
 *
 * 组件来源（与 Axolotl Launcher 的 terracotta.rs / binary.rs 完全对齐）：
 *  - 上游项目：https://github.com/burningtnt/Terracotta （GPL-3.0）
 *  - 版本检查：优先 Gitee API（国内可直连），失败后回退 GitHub Releases API
 *  - 资产下载：固定归档名 terracotta-<version>-<platform>-pkg.tar.gz，
 *              下载源同样 Gitee 优先、GitHub 兜底，逐源尝试直至成功。
 *    （此前使用 GitHub Release 资产打分挑选 + 只支持 zip 解压，在国内网络下经常失败，
 *      且会误选到非平台资产，故改为与上游一致的固定归档 + tar.gz 解压方案。）
 *
 * 运行协议（重要，与 Axolotl Launcher 的 start_terracotta 完全对齐）：
 *  - 以无头模式启动组件：Windows/Linux 使用 `--hmcl <端口文件>`，macOS 使用 `--daemon`。
 *    这样组件不会自行打开系统浏览器网页，而是把控制权交给启动器。
 *  - 组件启动后会写出端口文件 <临时目录>/terracotta_port_<pid>.json（内容 {"port":N}），
 *    启动器读取该端口后，通过本地 HTTP 控制接口驱动全部功能：
 *      GET /state                                  → 轮询状态（state / room / url / profiles）
 *      GET /state/scanning?room=&player=           → 创建房间（开始扫描）
 *      GET /state/guesting?room=&player=           → 加入房间
 *      GET /state/ide                              → 重置状态
 *      GET /panic?peaceful=true                    → 安全停止组件
 *  - 房间码形如 U/XXXX-XXXX-XXXX-XXXX，与 AL 的 TERRACOTTA_ROOM_CODE_PATTERN 完全一致。
 *
 * 设计约束：
 *  - 任何异常都不得抛出到调用方，统一降级为 error 状态并附中文错误信息。
 *  - 安装目录位于启动器数据目录下：<LauncherRoot>/terracotta
 */

const REPO = 'burningtnt/Terracotta'
// 版本信息端点：Gitee 优先（国内可直连），GitHub 兜底（与 AL 的 get_latest_terracotta_version 一致）
const RELEASE_ENDPOINTS = [
  'https://gitee.com/api/v5/repos/burningtnt/Terracotta/releases/latest',
  'https://api.github.com/repos/burningtnt/Terracotta/releases/latest'
]
// 归档名：terracotta-<version>-<platform>-pkg.tar.gz
const archiveName = (version, platform) => `terracotta-${version}-${platform}-pkg.tar.gz`
// 下载源：Gitee 优先，GitHub 兜底（与 AL 的 terracotta_download_urls 一致）
const archiveUrls = (version, platform) => {
  const artifact = archiveName(version, platform)
  return [
    `https://gitee.com/burningtnt/Terracotta/releases/download/v${version}/${artifact}`,
    `https://github.com/burningtnt/Terracotta/releases/download/v${version}/${artifact}`
  ]
}

// 房间码正则（与 AL 一致）
const ROOM_CODE_PATTERN = /U\/[A-Z0-9]{4}(?:-[A-Z0-9]{4}){3}/i

// 本地 HTTP 控制接口的状态字符串 → 启动器内部状态（与 AL 的 TerracottaStatus::from_api 一致）
const STATUS_FROM_API = {
  idle: 'idle',
  starting: 'starting',
  waiting: 'waiting',
  'host-scanning': 'host_scanning',
  'host-starting': 'host_starting',
  'host-ok': 'host_ready',
  'guest-connecting': 'guest_connecting',
  'guest-starting': 'guest_starting',
  'guest-ok': 'guest_ready',
  exception: 'error',
  fatal: 'fatal'
}

// 状态轮询间隔与最大连续失败次数（与 AL 的 500ms 轮询 + MAX_CONSECUTIVE_POLL_FAILURES 一致）
const POLL_INTERVAL = 500
const MAX_POLL_FAILURES = 6
// 端口文件等待：最多 30 次 × 500ms
const PORT_FILE_MAX_ATTEMPTS = 30
const PORT_FILE_INTERVAL = 500
// HTTP 请求超时
const HTTP_TIMEOUT = 5000

const DOWNLOAD_TIMEOUT = 120000

const DEFAULT_ICON_BASE64 = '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'

export class TerracottaService {
  /* ---------------- 平台与路径 ---------------- */

  /** 平台标识，例如 windows-x86_64 / linux-arm64 / macos-x86_64（与上游归档命名一致） */
  static platformKey() {
    const platform = process.platform
    const arch = process.arch
    const osName = platform === 'win32' ? 'windows' : platform === 'darwin' ? 'macos' : platform === 'freebsd' ? 'freebsd' : 'linux'
    let archName = 'x86_64'
    // 注意：上游对 aarch64 统一命名为 arm64（windows-arm64 / macos-arm64 / linux-arm64）
    if (arch === 'arm64') archName = 'arm64'
    else if (arch === 'ia32') archName = 'x86'
    else if (arch === 'x64') archName = 'x86_64'
    else if (arch === 'riscv64') archName = 'riscv64'
    return `${osName}-${archName}`
  }

  /** 上游支持的平台键集合，其余视为不支持 */
  static _isSupportedPlatform(key) {
    return /^(windows-x86_64|windows-arm64|linux-x86_64|linux-arm64|linux-riscv64|linux-loongarch64|macos-x86_64|macos-arm64|freebsd-x86_64)$/.test(key)
  }

  /** 原生可执行文件名 */
  static _binaryName() {
    return process.platform === 'win32' ? 'terracotta.exe' : 'terracotta'
  }

  /** 组件安装目录 */
  static installDir() {
    return path.join(GamePaths.LauncherRoot, 'terracotta')
  }

  /* ---------------- 状态机 ---------------- */

  static _state = {
    status: 'idle',
    roomCode: '',
    players: [],
    httpPort: 0,
    serverPort: 0,
    downloadProgress: 0,
    downloadStage: '',
    binaryInstalled: false,
    installedVersion: '',
    errorType: '',
    errorMessage: ''
  }

  static _listeners = new Set()
  static _child = null
  static _stdoutBuffer = ''
  static _roomCode = ''
  static _players = []
  static _httpPort = 0
  static _serverPort = 0
  static _playerName = ''
  static _exited = false
  static _exitCode = null
  static _polling = false
  static _pollFailures = 0
  static _helperChild = null

  /** 订阅状态变化 */
  static onState(cb) {
    if (typeof cb === 'function') this._listeners.add(cb)
  }

  /** 取消订阅状态变化 */
  static offState(cb) {
    this._listeners.delete(cb)
  }

  /** 广播当前状态 */
  static _emit(patch = {}) {
    this._state = { ...this._state, ...patch }
    const snapshot = { ...this._state }
    for (const cb of this._listeners) {
      try {
        cb(snapshot)
      } catch {
        // 忽略单个监听器异常
      }
    }
  }

  /** 获取当前状态（附带磁盘上的安装信息） */
  static async getState() {
    const binaryInstalled = await this._isInstalled()
    const installedVersion = binaryInstalled ? await this._readInstalledVersion() : ''
    this._state = {
      ...this._state,
      binaryInstalled,
      installedVersion,
      roomCode: this._roomCode,
      players: this._players,
      httpPort: this._httpPort,
      serverPort: this._serverPort
    }
    return { ...this._state }
  }

  /* ---------------- 安装检测 ---------------- */

  static async _isInstalled() {
    return !!(await this._installedFile())
  }

  static _isRunnableAsset(name) {
    const lower = name.toLowerCase()
    if (lower === 'terracotta' || lower === 'terracotta.exe') return true
    if (/^terracotta-[^\s]+$/i.test(name) && !/\.(json|tar\.gz|zip|sha512|sha256|old)$/i.test(name)) return true
    return /\.jar$/i.test(name)
  }

  static async _installedFile() {
    try {
      const dir = this.installDir()
      // 优先原生可执行文件（与 AL 的 find_terracotta_executable 一致，支持子目录）
      const native = await this._findBinary(dir, 0)
      if (native) return native
      // 兼容历史 .jar 方案
      const entries = await fs.readdir(dir)
      const jar = entries.find((n) => /\.jar$/i.test(n))
      return jar ? path.join(dir, jar) : ''
    } catch {
      return ''
    }
  }

  /** 递归查找 terracotta 可执行文件 */
  static async _findBinary(dir, depth) {
    if (depth > 3) return ''
    let entries
    try {
      entries = await fs.readdir(dir, { withFileTypes: true })
    } catch {
      return ''
    }
    const preferred = this._binaryName().toLowerCase()
    const subDirs = []
    let fallback = ''
    for (const e of entries) {
      const full = path.join(dir, e.name)
      if (e.isDirectory()) {
        subDirs.push(full)
        continue
      }
      if (!e.isFile()) continue
      const lower = e.name.toLowerCase()
      if (lower === preferred) return full
      // 归档内文件名形如 terracotta-<version>-<platform>.exe
      if (!fallback && /^terracotta-[^\s]+$/i.test(e.name) && !/\.(json|tar\.gz|zip|sha512|sha256|old)$/i.test(e.name)) {
        fallback = full
      }
    }
    if (fallback) return fallback
    for (const d of subDirs) {
      const found = await this._findBinary(d, depth + 1)
      if (found) return found
    }
    return ''
  }

  static async _readInstalledVersion() {
    try {
      const metaFile = path.join(this.installDir(), 'version.json')
      const raw = await fs.readFile(metaFile, 'utf8')
      const meta = JSON.parse(raw)
      return String(meta.version || '')
    } catch {
      return ''
    }
  }

  static async _writeInstalledVersion(version) {
    try {
      await fs.mkdir(this.installDir(), { recursive: true })
      const metaFile = path.join(this.installDir(), 'version.json')
      await fs.writeFile(metaFile, JSON.stringify({ version, platform: this.platformKey(), at: Date.now() }, null, 2), 'utf8')
    } catch {
      // 忽略写入失败
    }
  }

  /* ---------------- 版本检查 ---------------- */

  /**
   * 检查更新
   * 注：内置版本（version 以 "99." 开头）为 launcher 自定义编译，跳过在线检查，
   *     避免首次启动时触发放到 Gitee/GitHub 的版本查询。
   * @returns {{ installedVersion:string, latestVersion:string, updateAvailable:boolean, assetName?:string, assetUrl?:string }}
   */
  static async checkForUpdate() {
    const installedVersion = (await this._isInstalled()) ? await this._readInstalledVersion() : ''
    // 内置自定义版本，无需在线检查
    if (installedVersion && String(installedVersion).startsWith('99.')) {
      return { installedVersion, latestVersion: '', updateAvailable: false }
    }
    let latestVersion = ''
    let assetName = ''
    let assetUrl = ''
    try {
      latestVersion = await this._fetchLatestVersion()
      const platform = this.platformKey()
      if (this._isSupportedPlatform(platform)) {
        assetName = archiveName(latestVersion, platform)
        assetUrl = archiveUrls(latestVersion, platform)[0]
      }
    } catch (err) {
      return {
        installedVersion,
        latestVersion: '',
        updateAvailable: false,
        errorType: 'network',
        errorMessage: `无法获取最新版本信息：${err?.message || err}`
      }
    }

    const updateAvailable = !!latestVersion && (!installedVersion || this._compareVersion(latestVersion, installedVersion) > 0)
    return { installedVersion, latestVersion, updateAvailable, assetName, assetUrl }
  }

  /**
   * 获取最新版本号：Gitee 优先、GitHub 兜底
   * （与 AL 的 get_latest_terracotta_version 一致，国内网络可直连 Gitee）
   * @returns {Promise<string>} 形如 1.2.3（已去掉 v 前缀）
   */
  static async _fetchLatestVersion() {
    const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN
    const failures = []
    for (const endpoint of RELEASE_ENDPOINTS) {
      const headers = { 'User-Agent': 'AllayLauncher', Accept: 'application/json' }
      if (token && endpoint.includes('api.github.com')) headers.Authorization = `Bearer ${token}`
      try {
        const res = await fetch(endpoint, { headers, signal: AbortSignal.timeout(20000) })
        if (!res.ok) {
          failures.push(`${endpoint}: HTTP ${res.status}`)
          continue
        }
        const info = await res.json()
        const version = String(info?.tag_name || info?.name || '').trim().replace(/^v/i, '')
        if (version) return version
        failures.push(`${endpoint}: 缺少 tag_name`)
      } catch (err) {
        failures.push(`${endpoint}: ${err?.message || err}`)
      }
    }
    throw new Error(failures.join('; ') || '所有版本信息源均不可用')
  }

  static _compareVersion(a, b) {
    const pa = String(a).split(/[.\-+]/).map((n) => parseInt(n, 10) || 0)
    const pb = String(b).split(/[.\-+]/).map((n) => parseInt(n, 10) || 0)
    const len = Math.max(pa.length, pb.length)
    for (let i = 0; i < len; i += 1) {
      const x = pa[i] || 0
      const y = pb[i] || 0
      if (x > y) return 1
      if (x < y) return -1
    }
    return 0
  }

  /* ---------------- 下载与安装 ---------------- */

  /** 下载并安装组件（带进度与阶段） */
  static async download() {
    this._emit({ status: 'downloading', downloadProgress: 0, downloadStage: 'preparing', errorType: '', errorMessage: '' })
    try {
      const platform = this.platformKey()
      if (!this._isSupportedPlatform(platform)) {
        const msg = `当前系统/架构（${platform}）暂无可用组件`
        this._emit({ status: 'error', errorType: 'os', errorMessage: msg, downloadStage: '' })
        return { success: false, error: 'os', message: msg }
      }

      // 1) 解析最新版本号（Gitee → GitHub）
      const version = await this._fetchLatestVersion()
      if (!version || version.includes('..') || !/^[A-Za-z0-9._-]+$/.test(version)) {
        throw new Error(`版本号非法：${version}`)
      }

      const dir = this.installDir()
      await fs.mkdir(dir, { recursive: true })

      // 2) 逐源下载归档（Gitee → GitHub）
      let buffer = null
      let usedUrl = ''
      const failures = []
      for (const url of archiveUrls(version, platform)) {
        this._emit({ downloadStage: 'downloading', downloadProgress: 0.02 })
        try {
          const res = await fetch(url, {
            headers: { 'User-Agent': 'AllayLauncher', Accept: '*/*' },
            redirect: 'follow',
            signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT)
          })
          if (!res.ok) {
            failures.push(`${url}: HTTP ${res.status}`)
            continue
          }
          const total = Number(res.headers.get('content-length') || 0)
          buffer = await this._readWithProgress(res, total)
          usedUrl = url
          break
        } catch (err) {
          failures.push(`${url}: ${err?.message || err}`)
        }
      }
      if (!buffer) throw new Error(`所有下载源均失败：${failures.join('；')}`)

      // 3) 解压 tar.gz
      this._emit({ downloadStage: 'extracting', downloadProgress: 0.85 })
      await this._extractTarGz(buffer, dir)

      // 4) 校验可执行文件并写入版本
      this._emit({ downloadStage: 'installing', downloadProgress: 0.95 })
      const installed = await this._installedFile()
      if (!installed) throw new Error('归档中未找到可执行的陶瓦组件')
      if (process.platform !== 'win32') {
        try {
          await fs.chmod(installed, 0o755)
        } catch {
          // 忽略权限设置失败
        }
      }
      await this._writeInstalledVersion(version)

      this._emit({
        status: 'idle',
        downloadProgress: 1,
        downloadStage: 'complete',
        binaryInstalled: true,
        installedVersion: version,
        errorType: '',
        errorMessage: ''
      })
      return { success: true, version, file: installed, source: usedUrl }
    } catch (err) {
      const msg = String(err?.message || err)
      const type = /fetch|network|timeout|ENOTFOUND|ECONN|下载源|HTTP/i.test(msg) ? 'network' : 'install'
      this._emit({ status: 'error', downloadStage: '', errorType: type, errorMessage: `组件下载失败：${msg}` })
      return { success: false, error: type, message: `组件下载失败：${msg}` }
    }
  }

  static async _readWithProgress(res, total) {
    const chunks = []
    let received = 0
    if (!res.body || typeof res.body.getReader !== 'function') {
      const buf = Buffer.from(await res.arrayBuffer())
      this._emit({ downloadProgress: 0.8 })
      return buf
    }
    const reader = res.body.getReader()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      chunks.push(Buffer.from(value))
      received += value.length
      if (total > 0) {
        // 下载阶段映射到 0.02 ~ 0.8
        const p = Math.min(0.8, 0.02 + (received / total) * 0.78)
        this._emit({ downloadProgress: p })
      }
    }
    return Buffer.concat(chunks)
  }

  /* ---------------- 运行（无头模式 + 本地 HTTP 控制接口） ---------------- */

  /** 端口文件路径（与上游 --hmcl 约定一致：<临时目录>/terracotta_port_<pid>.json） */
  static _portFile() {
    return path.join(os.tmpdir(), `terracotta_port_${process.pid}.json`)
  }

  static _delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms))
  }

  /**
   * 启动组件进程（无头模式）
   * Windows/Linux：terracotta --hmcl <端口文件>；macOS：terracotta --daemon
   * 启动后读取端口文件拿到本地 HTTP 控制端口，并开始轮询 /state。
   */
  static async start(playerName = '') {
    if (this._child && this._httpPort) return { success: true, alreadyRunning: true }
    if (this._child) this._killChild()

    const file = await this._installedFile()
    if (!file) {
      this._emit({ status: 'error', errorType: 'install', errorMessage: '未安装陶瓦联机组件，请先下载' })
      return { success: false, error: 'not-installed', message: '未安装陶瓦联机组件，请先下载' }
    }

    const spawnInfo = this._resolveSpawn(file)
    if (!spawnInfo.ok) {
      this._emit({ status: 'error', errorType: 'os', errorMessage: spawnInfo.message })
      return { success: false, error: 'os', message: spawnInfo.message }
    }

    this._playerName = String(playerName || '')
    this._roomCode = ''
    this._players = []
    this._httpPort = 0
    this._serverPort = 0
    this._stdoutBuffer = ''
    this._exited = false
    this._exitCode = null
    this._emit({
      status: 'starting',
      roomCode: '',
      players: [],
      httpPort: 0,
      serverPort: 0,
      errorType: '',
      errorMessage: ''
    })

    try {
      const child = spawn(spawnInfo.cmd, spawnInfo.args, {
        cwd: this.installDir(),
        windowsHide: true,
        // 无头模式：不再向标准输入写指令，控制全部走本地 HTTP 接口
        stdio: ['ignore', 'pipe', 'pipe']
      })
      this._child = child

      child.stdout?.on('data', (data) => this._captureOutput(data))
      child.stderr?.on('data', (data) => this._captureOutput(data))
      child.on('error', (err) => {
        this._child = null
        this._stopPoller()
        const type = err?.code === 'ENOENT' ? 'os' : 'terracotta'
        this._emit({ status: 'error', errorType: type, errorMessage: `组件运行失败：${err?.message || err}` })
      })
      // 注意：--hmcl 模式下外壳进程可能在写出端口文件后立即退出，
      // 真正提供服务的是它派生的子进程，因此这里不能直接判定为失败。
      child.on('exit', (code) => this._handleProcessExit(code))

      const port = await this._waitForPort(file)
      if (!port) {
        const detail = this._tailOutput()
        this._killChild()
        const message = detail ? `陶瓦联机组件启动超时：\n${detail}` : '陶瓦联机组件启动超时，请重试'
        this._emit({ status: 'error', errorType: 'terracotta', errorMessage: message })
        return { success: false, error: 'timeout', message }
      }

      this._httpPort = port
      this._emit({ status: 'waiting', httpPort: port, errorType: '', errorMessage: '' })
      this._startPoller(port)
      return { success: true, port }
    } catch (err) {
      this._child = null
      this._stopPoller()
      this._emit({ status: 'error', errorType: 'os', errorMessage: `组件启动异常：${err?.message || err}` })
      return { success: false, error: 'os', message: `组件启动异常：${err?.message || err}` }
    }
  }

  /** 解析可执行方式并追加无头启动参数：.jar → java -jar，其余按原生可执行 */
  static _resolveSpawn(file) {
    const headlessArgs = process.platform === 'darwin' ? ['--daemon'] : ['--hmcl', this._portFile()]
    if (/\.jar$/i.test(file)) {
      const java = this._findJava()
      if (!java) {
        return { ok: false, message: '未检测到 Java 运行环境，无法启动陶瓦联机组件（.jar 需要 Java）' }
      }
      return { ok: true, cmd: java, args: ['-jar', file, ...headlessArgs] }
    }
    return { ok: true, cmd: file, args: headlessArgs }
  }

  static _findJava() {
    try {
      const probe = spawnSync('java', ['-version'], { windowsHide: true, timeout: 8000 })
      if (!probe.error && probe.status === 0) return 'java'
    } catch {
      // 继续尝试
    }
    // 常见安装位置兜底
    const candidates = []
    if (process.platform === 'win32') {
      const pf = process.env['ProgramFiles'] || 'C:\\Program Files'
      candidates.push(path.join(pf, 'Java', 'jre', 'bin', 'java.exe'))
      candidates.push(path.join(pf, 'Eclipse Adoptium', 'jdk', 'bin', 'java.exe'))
      candidates.push(path.join(pf, 'Microsoft', 'jdk', 'bin', 'java.exe'))
    }
    for (const c of candidates) {
      try {
        if (fsSync.existsSync(c)) return c
      } catch {
        // 忽略
      }
    }
    return ''
  }

  /** 记录组件标准输出（仅用于启动失败时给出诊断信息） */
  static _captureOutput(data) {
    try {
      const text = data.toString('utf8')
      this._stdoutBuffer = (this._stdoutBuffer + text).slice(-16384)
    } catch {
      // 忽略
    }
  }

  /** 取标准输出最后几行作为诊断信息 */
  static _tailOutput() {
    return this._stdoutBuffer
      .trim()
      .split(/\r?\n/)
      .filter(Boolean)
      .slice(-4)
      .join('\n')
  }

  /** 读取端口文件，返回端口号（0 表示尚未就绪） */
  static async _readPortFile(portFile) {
    try {
      const raw = await fs.readFile(portFile, 'utf8')
      const info = JSON.parse(raw)
      const port = Number(info && info.port) | 0
      if (port >= 1024 && port <= 65535) return port
    } catch {
      // 文件尚未生成或内容不完整
    }
    return 0
  }

  /** 等待端口文件出现（最多 30 次 × 500ms） */
  static async _waitForPort(file) {
    const portFile = this._portFile()
    try {
      await fs.unlink(portFile)
    } catch {
      // 忽略
    }
    for (let attempt = 1; attempt <= PORT_FILE_MAX_ATTEMPTS; attempt += 1) {
      await this._delay(PORT_FILE_INTERVAL)
      const port = await this._readPortFile(portFile)
      if (port) {
        try {
          await fs.unlink(portFile)
        } catch {
          // 忽略
        }
        return port
      }
      if (this._exited) {
        // 外壳已退出：做最后一次端口文件检查，再决定是否报错
        const late = await this._readPortFile(portFile)
        if (late) {
          try {
            await fs.unlink(portFile)
          } catch {
            // 忽略
          }
          return late
        }
        // macOS 的 --daemon 需要一个 --hmcl 辅助进程来写出端口文件
        if (process.platform === 'darwin' && file && !this._helperChild) {
          try {
            this._helperChild = spawn(file, ['--hmcl', portFile], {
              cwd: this.installDir(),
              windowsHide: true,
              stdio: 'ignore'
            })
            this._exited = false
            continue
          } catch {
            // 忽略，交由超时处理
          }
        }
        return 0
      }
    }
    return 0
  }

  /** 外壳进程退出：记录退出信息；真正提供服务的可能是它派生的子进程，因此不立即报错 */
  static _handleProcessExit(code) {
    this._exited = true
    this._exitCode = code
  }

  /* ---------------- 本地 HTTP 控制接口 ---------------- */

  /** GET http://127.0.0.1:<port><urlPath> */
  static _httpGet(port, urlPath) {
    return new Promise((resolve, reject) => {
      const req = http.get(
        { host: '127.0.0.1', port, path: urlPath, timeout: HTTP_TIMEOUT },
        (res) => {
          let body = ''
          res.setEncoding('utf8')
          res.on('data', (chunk) => {
            body += chunk
          })
          res.on('end', () => {
            const code = res.statusCode || 0
            if (code >= 200 && code < 300) resolve(body)
            else reject(new Error(`HTTP ${code}：${String(body).slice(0, 200)}`))
          })
        }
      )
      req.on('timeout', () => req.destroy(new Error('请求超时')))
      req.on('error', reject)
    })
  }

  /** PUT http://127.0.0.1:<port><urlPath> with JSON body */
  static _httpPut(port, urlPath, body) {
    return new Promise((resolve, reject) => {
      const json = JSON.stringify(body)
      const req = http.request(
        {
          host: '127.0.0.1',
          port,
          path: urlPath,
          method: 'PUT',
          timeout: HTTP_TIMEOUT,
          headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(json) }
        },
        (res) => {
          let respBody = ''
          res.setEncoding('utf8')
          res.on('data', (chunk) => { respBody += chunk })
          res.on('end', () => {
            const code = res.statusCode || 0
            if (code >= 200 && code < 300) resolve(respBody)
            else reject(new Error(`HTTP ${code}：${respBody.slice(0, 200)}`))
          })
        }
      )
      req.on('timeout', () => req.destroy(new Error('请求超时')))
      req.on('error', reject)
      req.write(json)
      req.end()
    })
  }

  /**
   * 设置服务器元数据（MOTD + 图标 URL），在 host/join 之前调用。
   * Terracotta SLP fake server 会在每次 ping 时从 SERVER_CONFIG 读取最新值。
   */
  static async setConfig({ motd, iconUrl } = {}) {
    if (!this._httpPort) return { success: false, error: 'not-running' }
    try {
      await this._httpPut(this._httpPort, '/state/config', {
        motd: motd || '',
        icon_url: iconUrl || ''
      })
      return { success: true }
    } catch (err) {
      return { success: false, error: 'config', message: `设置服务器配置失败：${err?.message || err}` }
    }
  }

  /** 构造控制接口路径（room / player / public_nodes 与 AL 的 build_room_url 一致） */
  static _controlPath(pathname, { room = '', player = '', nodes = [] } = {}) {
    const params = new URLSearchParams()
    params.set('room', String(room || ''))
    params.set('player', String(player || ''))
    for (const node of nodes || []) {
      if (node) params.append('public_nodes', String(node))
    }
    return `${pathname}?${params.toString()}`
  }

  /** 启动 /state 轮询 */
  static _startPoller(port) {
    this._stopPoller()
    this._polling = true
    this._pollFailures = 0
    const tick = async () => {
      if (!this._polling) return
      try {
        const body = await this._httpGet(port, '/state')
        this._pollFailures = 0
        this._applyApiState(body)
      } catch {
        this._pollFailures += 1
        if (this._pollFailures >= MAX_POLL_FAILURES) {
          this._polling = false
          this._killChild()
          this._roomCode = ''
          this._players = []
          this._httpPort = 0
          this._serverPort = 0
          this._emit({
            status: 'error',
            roomCode: '',
            players: [],
            httpPort: 0,
            serverPort: 0,
            errorType: 'terracotta',
            errorMessage: '与陶瓦联机核心的连接已断开'
          })
          return
        }
      }
      if (this._polling) setTimeout(tick, POLL_INTERVAL)
    }
    setTimeout(tick, POLL_INTERVAL)
  }

  /** 停止 /state 轮询 */
  static _stopPoller() {
    this._polling = false
    this._pollFailures = 0
  }

  /** 把 /state 的返回结果映射为启动器内部状态 */
  static _applyApiState(body) {
    let api
    try {
      api = JSON.parse(body)
    } catch {
      return
    }
    if (!api || typeof api !== 'object') return

    const rawState = String(api.state || '')
    const status = STATUS_FROM_API[rawState] || 'error'
    const room = api.room ? String(api.room) : ''
    const serverPort = status === 'guest_ready' ? this._serverPortFromUrl(api.url) : 0

    this._roomCode = room
    if (serverPort) this._serverPort = serverPort

    let players = this._players
    if (Array.isArray(api.profiles)) {
      players = api.profiles
        .map((p) => ({
          name: String((p && p.name) || '').trim(),
          kind: String((p && p.kind) || 'UNKNOWN').toUpperCase(),
          vendor: String((p && p.vendor) || '')
        }))
        .filter((p) => p.name)
    }
    this._players = players

    const patch = {
      status,
      roomCode: room,
      players,
      httpPort: this._httpPort,
      serverPort: this._serverPort
    }
    if (status === 'error' || status === 'fatal') {
      patch.errorType = 'terracotta'
      patch.errorMessage =
        (api.url && String(api.url)) ||
        (status === 'fatal' ? '陶瓦联机发生致命错误' : `陶瓦联机发生错误（${rawState || 'unknown'}）`)
    } else {
      patch.errorType = ''
      patch.errorMessage = ''
    }
    this._emit(patch)
  }

  /** 从 /state 的 url 字段解析游戏端口 */
  static _serverPortFromUrl(url) {
    if (!url) return 0
    const text = String(url)
    try {
      const parsed = new URL(text)
      if (parsed.port) return Number(parsed.port) | 0
      if (parsed.protocol === 'https:') return 443
      if (parsed.protocol === 'http:') return 80
    } catch {
      // 回退到正则
    }
    const m = text.match(/:(\d{1,5})\b/)
    return m ? Number(m[1]) | 0 : 0
  }

  /** 结束组件进程 */
  static _killChild() {
    const child = this._child
    const helper = this._helperChild
    this._child = null
    this._helperChild = null
    this._exited = false
    try {
      child?.kill()
    } catch {
      // 忽略
    }
    try {
      helper?.kill()
    } catch {
      // 忽略
    }
  }

  /** 确保组件已启动且已拿到控制端口 */
  static async _ensureRunning(playerName) {
    if (this._child && this._httpPort) return { success: true }
    if (this._child) this._killChild()
    return this.start(playerName)
  }

  /** 创建房间（GET /state/scanning） */
  static async host(playerName = '', roomCode = '', publicNodes = []) {
    const name = String(playerName || this._playerName || '').trim()
    if (!name) return { success: false, error: 'player-name', message: '请先填写玩家名' }

    const started = await this._ensureRunning(name)
    if (!started.success) return started

    const path = this._controlPath('/state/scanning', {
      room: String(roomCode || '').trim(),
      player: name,
      nodes: publicNodes
    })
    try {
      this._emit({ status: 'host_scanning', errorType: '', errorMessage: '' })
      await this._httpGet(this._httpPort, path)
      return { success: true }
    } catch (err) {
      const message = `创建房间失败：${err?.message || err}`
      this._emit({ status: 'error', errorType: 'terracotta', errorMessage: message })
      return { success: false, error: 'host', message }
    }
  }

  /** 加入房间（GET /state/guesting） */
  static async join(playerName = '', roomCode = '', publicNodes = [], config = null) {
    const name = String(playerName || this._playerName || '').trim()
    if (!name) return { success: false, error: 'player-name', message: '请先填写玩家名' }

    const code = String(roomCode || '').trim()
    if (!ROOM_CODE_PATTERN.test(code)) {
      return { success: false, error: 'room-code', message: '房间码格式不正确' }
    }

    const started = await this._ensureRunning(name)
    if (!started.success) return started

    // 注入服务器元数据（MOTD + 图标）
    const finalConfig = config || { motd: '', iconUrl: DEFAULT_ICON_BASE64 }
    const cfgResult = await this.setConfig(finalConfig)
    if (!cfgResult.success) {
      // 配置注入失败不阻塞加入，仅记录
      console.warn('[Terracotta] 服务器元数据注入失败:', cfgResult.message)
    }

    const path = this._controlPath('/state/guesting', { room: code, player: name, nodes: publicNodes })
    try {
      this._emit({ status: 'guest_connecting', errorType: '', errorMessage: '' })
      await this._httpGet(this._httpPort, path)
      return { success: true }
    } catch (err) {
      const message = `加入房间失败：${err?.message || err}`
      this._emit({ status: 'error', errorType: 'terracotta', errorMessage: message })
      return { success: false, error: 'join', message }
    }
  }

  /** 停止组件（GET /panic?peaceful=true）并清理状态 */
  static async stop() {
    if (this._httpPort) {
      try {
        await this._httpGet(this._httpPort, '/panic?peaceful=true')
      } catch {
        // 忽略：组件可能已自行退出
      }
    }
    return this._clearSession()
  }

  /** 重置联机状态（GET /state/ide）并结束本次会话 */
  static async reset() {
    if (this._httpPort) {
      try {
        await this._httpGet(this._httpPort, '/state/ide')
      } catch {
        // 忽略
      }
    }
    return this._clearSession()
  }

  /** 清理会话：停止轮询、结束进程、复位状态 */
  static _clearSession() {
    this._stopPoller()
    this._killChild()
    this._roomCode = ''
    this._players = []
    this._httpPort = 0
    this._serverPort = 0
    this._stdoutBuffer = ''
    this._exited = false
    this._exitCode = null
    this._emit({
      status: 'idle',
      roomCode: '',
      players: [],
      httpPort: 0,
      serverPort: 0,
      downloadProgress: 0,
      downloadStage: '',
      errorType: '',
      errorMessage: ''
    })
    return { success: true }
  }

  /** 打开组件目录（返回路径，由主进程决定是否打开） */
  static async openFolder() {
    const dir = this.installDir()
    try {
      await fs.mkdir(dir, { recursive: true })
    } catch {
      // 忽略
    }
    return { success: true, path: dir }
  }

  /* ---------------- 最小 tar.gz 解压（仅使用 Node 内置 zlib） ---------------- */

  static async _extractTarGz(buffer, destDir) {
    let tarBuf
    try {
      tarBuf = zlib.gunzipSync(buffer)
    } catch (err) {
      throw new Error(`gzip 解压失败：${err?.message || err}`)
    }
    const entries = this._readTarEntries(tarBuf)
    if (!entries.length) throw new Error('tar 归档为空或格式无法识别')
    for (const entry of entries) {
      const target = path.join(destDir, entry.name)
      if (!target.startsWith(destDir)) continue // 防目录穿越
      if (entry.isDir) {
        await fs.mkdir(target, { recursive: true })
        continue
      }
      await fs.mkdir(path.dirname(target), { recursive: true })
      await fs.writeFile(target, entry.data)
    }
  }

  /** 解析 tar 归档（ustar / pax 兼容，忽略扩展头） */
  static _readTarEntries(buffer) {
    const entries = []
    let offset = 0
    while (offset + 512 <= buffer.length) {
      const header = buffer.subarray(offset, offset + 512)
      let allZero = true
      for (const b of header) {
        if (b !== 0) {
          allZero = false
          break
        }
      }
      if (allZero) break // 归档结束标志

      let name = header.toString('utf8', 0, 100).replace(/\0.*$/, '')
      const size = parseInt(header.toString('utf8', 124, 136).replace(/\0.*$/, '').trim(), 8) || 0
      const typeFlag = String.fromCharCode(header[156] || 0x30)
      const prefix = header.toString('utf8', 345, 500).replace(/\0.*$/, '')
      if (prefix && !name.startsWith('/')) name = `${prefix}/${name}`

      const dataStart = offset + 512
      const dataEnd = dataStart + size
      offset = dataStart + Math.ceil(size / 512) * 512

      // 跳过 pax / gnu 扩展头
      if (typeFlag === 'x' || typeFlag === 'g' || typeFlag === 'L' || typeFlag === 'K') continue
      if (!name) continue

      const isDir = typeFlag === '5' || name.endsWith('/')
      entries.push({
        name: name.replace(/^\.\//, ''),
        isDir,
        data: isDir ? null : buffer.subarray(dataStart, dataEnd)
      })
    }
    return entries
  }

  /* ---------------- 最小 ZIP 解压（仅使用 Node 内置 zlib） ---------------- */

  static async _extractZip(buffer, destDir) {
    try {
      const entries = this._readZipEntries(buffer)
      for (const entry of entries) {
        const target = path.join(destDir, entry.name)
        if (!target.startsWith(destDir)) continue // 防目录穿越
        if (entry.isDir) {
          await fs.mkdir(target, { recursive: true })
          continue
        }
        await fs.mkdir(path.dirname(target), { recursive: true })
        const data = this._readZipEntryData(buffer, entry)
        if (data) await fs.writeFile(target, data)
      }
    } catch {
      // 解压失败时保留原始文件，由上层降级处理
    }
  }

  static _readZipEntries(buffer) {
    const entries = []
    const min = Math.max(0, buffer.length - 66560)
    let eocd = -1
    for (let i = buffer.length - 22; i >= min; i -= 1) {
      if (buffer.readUInt32LE(i) === 0x06054b50) {
        eocd = i
        break
      }
    }
    if (eocd < 0) return entries
    const count = buffer.readUInt16LE(eocd + 10)
    let offset = buffer.readUInt32LE(eocd + 16)
    for (let i = 0; i < count; i += 1) {
      if (buffer.readUInt32LE(offset) !== 0x02014b50) break
      const method = buffer.readUInt16LE(offset + 10)
      const compSize = buffer.readUInt32LE(offset + 20)
      const nameLen = buffer.readUInt16LE(offset + 28)
      const extraLen = buffer.readUInt16LE(offset + 30)
      const commentLen = buffer.readUInt16LE(offset + 32)
      const localOffset = buffer.readUInt32LE(offset + 42)
      const name = buffer.toString('utf8', offset + 46, offset + 46 + nameLen)
      entries.push({ name, method, compSize, localOffset, isDir: name.endsWith('/') })
      offset += 46 + nameLen + extraLen + commentLen
    }
    return entries
  }

  static _readZipEntryData(buffer, entry) {
    const lo = entry.localOffset
    if (buffer.readUInt32LE(lo) !== 0x04034b50) return null
    const nameLen = buffer.readUInt16LE(lo + 26)
    const extraLen = buffer.readUInt16LE(lo + 28)
    const start = lo + 30 + nameLen + extraLen
    const raw = buffer.subarray(start, start + entry.compSize)
    if (entry.method === 0) return raw
    if (entry.method === 8) {
      try {
        return zlib.inflateRawSync(raw)
      } catch {
        return null
      }
    }
    return null
  }
}

export default TerracottaService
