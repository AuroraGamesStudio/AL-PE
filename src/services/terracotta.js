/**
 * 陶瓦一键联机 · 渲染进程封装
 *
 * 说明：
 *  - 本文件是 electron/services/TerracottaService.js 的渲染进程薄封装，
 *    所有实际工作都在主进程完成，这里只负责调用 preload 暴露的 electronAPI 桥接。
 *  - 若桥接不存在（例如旧版本 preload），所有方法都会优雅降级，返回安全空状态，绝不抛异常。
 *  - 状态机、房间码正则、公共节点协议均与 Axolotl Launcher 的 terracotta.ts 保持一致。
 */

// 房间码正则（与 AL 的 TERRACOTTA_ROOM_CODE_PATTERN 一致）
export const ROOM_CODE_PATTERN = /^U\/[A-Z0-9]{4}(?:-[A-Z0-9]{4}){3}$/i

// 公共节点允许的协议（与 AL 的 TERRACOTTA_PUBLIC_NODE_SCHEMES 一致）
export const PUBLIC_NODE_SCHEMES = new Set(['http:', 'https:', 'tcp:', 'tls:', 'udp:', 'ws:', 'wss:'])

// 状态机（与 AL 的 TerracottaStatus 一致）
export const STATUS_TEXT = {
  idle: '未启动',
  starting: '启动中',
  downloading: '下载中',
  waiting: '等待中',
  host_scanning: '正在扫描网络',
  host_starting: '正在创建房间',
  host_ready: '房间已就绪',
  guest_connecting: '正在连接房间',
  guest_starting: '正在进入房间',
  guest_ready: '已加入房间',
  error: '出现错误',
  fatal: '严重错误'
}

// 下载阶段文案
export const DOWNLOAD_STAGE_TEXT = {
  preparing: '准备中',
  downloading: '下载中',
  verifying: '校验中',
  extracting: '解压中',
  installing: '安装中',
  complete: '完成'
}

// 错误类型文案
export const ERROR_TYPE_TEXT = {
  os: '系统错误',
  network: '网络错误',
  install: '安装错误',
  terracotta: '陶瓦错误',
  unknown: '未知错误'
}

// 房间成员身份文案
export const ROLE_TEXT = {
  HOST: '房主',
  GUEST: '成员',
  UNKNOWN: '未知'
}

/** 安全的空状态，桥接不可用时返回 */
export function emptyState() {
  return {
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
}

/** 判断 preload 桥接是否可用 */
export function isAvailable() {
  return typeof window !== 'undefined' && typeof window.electronAPI?.terracottaGetState === 'function'
}

/** 校验房间码格式 */
export function isValidRoomCode(code) {
  if (typeof code !== 'string') return false
  return ROOM_CODE_PATTERN.test(code.trim())
}

/**
 * 解析公共节点输入（每行一个地址）
 * 返回 { nodes: string[], invalidNode: string }
 */
export function parsePublicNodes(value) {
  const nodes = []
  let invalidNode = ''
  const lines = String(value || '')
    .split(/[\r\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean)
  for (const line of lines) {
    let scheme = ''
    try {
      scheme = new URL(line).protocol
    } catch {
      invalidNode = line
      break
    }
    if (!PUBLIC_NODE_SCHEMES.has(scheme)) {
      invalidNode = line
      break
    }
    nodes.push(line)
  }
  return { nodes, invalidNode }
}

/** 内部：调用桥接，失败时返回 fallback */
async function call(fn, fallback, ...args) {
  try {
    if (typeof fn !== 'function') return fallback
    const res = await fn(...args)
    return res === undefined || res === null ? fallback : res
  } catch (err) {
    return { ...fallback, errorMessage: err?.message || String(err) }
  }
}

export const terracotta = {
  isAvailable,

  /** 获取当前状态 */
  async getState() {
    return call(window.electronAPI?.terracottaGetState, emptyState())
  },

  /** 获取平台标识，例如 windows-x86_64 */
  async getPlatformKey() {
    return call(window.electronAPI?.terracottaPlatform, '')
  },

  /** 检查更新 → { installedVersion, latestVersion, updateAvailable } */
  async checkForUpdate() {
    return call(window.electronAPI?.terracottaCheckUpdate, {
      installedVersion: '',
      latestVersion: '',
      updateAvailable: false
    })
  },

  /** 下载 / 更新组件 */
  async download() {
    return call(window.electronAPI?.terracottaDownload, { success: false })
  },

  /** 启动组件（不自动创建/加入房间） */
  async start(playerName) {
    return call(window.electronAPI?.terracottaStart, { success: false }, { playerName })
  },

  /** 创建房间（publicNodes 可选：公共节点地址数组或换行分隔字符串） */
  async host(playerName, publicNodes) {
    return call(window.electronAPI?.terracottaHost, { success: false }, { playerName, publicNodes })
  },

  /** 加入房间（publicNodes 可选：公共节点地址数组或换行分隔字符串） */
  async join(playerName, roomCode, publicNodes) {
    return call(window.electronAPI?.terracottaJoin, { success: false }, { playerName, roomCode, publicNodes })
  },

  /** 重置 / 停止组件 */
  async reset() {
    return call(window.electronAPI?.terracottaReset, { success: false })
  },

  /** 安全停止组件（GET /panic?peaceful=true）并清理会话 */
  async stop() {
    return call(window.electronAPI?.terracottaStop, { success: false })
  },

  /** 打开组件目录 */
  async openFolder() {
    return call(window.electronAPI?.terracottaOpenFolder, { success: false })
  },

  /** 订阅状态变化，返回取消订阅函数 */
  onState(cb) {
    if (typeof window !== 'undefined' && typeof window.electronAPI?.onTerracottaState === 'function') {
      window.electronAPI.onTerracottaState(cb)
    }
    return () => {
      if (typeof window !== 'undefined' && typeof window.electronAPI?.offTerracottaState === 'function') {
        window.electronAPI.offTerracottaState(cb)
      }
    }
  },

  /** 取消订阅状态变化 */
  offState(cb) {
    if (typeof window !== 'undefined' && typeof window.electronAPI?.offTerracottaState === 'function') {
      window.electronAPI.offTerracottaState(cb)
    }
  }
}

export default terracotta
