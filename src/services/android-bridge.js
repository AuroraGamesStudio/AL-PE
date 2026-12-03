/**
 * Android Bridge 适配层
 * 在 Android WebView 环境下，把 window.electronAPI 的调用桥接到 window.AndroidBridge。
 * 原生通过 window.__bridgeResolve / __bridgeReject 返回结果，通过 __bridgeEmit 推送事件。
 */

const isAndroid = typeof window !== 'undefined' && !!window.AndroidBridge

if (isAndroid) {
  const pending = new Map() // callbackId -> { resolve, reject }
  const eventListeners = new Map() // event -> Set<callback>
  let seq = 0

  const nextId = () => `cb_${Date.now()}_${seq++}`

  // 原生回调入口
  window.__bridgeResolve = (id, data) => {
    const p = pending.get(id)
    if (p) {
      pending.delete(id)
      p.resolve(data)
    }
  }

  window.__bridgeReject = (id, err) => {
    const p = pending.get(id)
    if (p) {
      pending.delete(id)
      p.reject(err)
    }
  }

  window.__bridgeEmit = (event, data) => {
    const set = eventListeners.get(event)
    if (set) {
      set.forEach(cb => {
        try { cb(data) } catch (e) { console.error(e) }
      })
    }
  }

  // 通用调用：返回 Promise
  const invoke = (method, ...args) => {
    return new Promise((resolve, reject) => {
      const id = nextId()
      pending.set(id, { resolve, reject })
      try {
        window.AndroidBridge.invoke(method, JSON.stringify(args), id)
      } catch (e) {
        pending.delete(id)
        reject(e)
      }
    })
  }

  // 事件订阅方法映射
  const eventMethods = {
    onDownloadProgress: 'downloads:progress',
    onInstallProgress: 'installs:progress',
    onLaunchProgress: 'launch:progress',
    onGameState: 'launch:state',
    onWindowMaximized: 'window:maximized',
    onTerracottaState: 'terracotta:state',
    onJreProgress: 'jre:progress',
    onComponentsProgress: 'components:progress',
    onGameExited: 'game:exited',
    onOpenPanel: 'ui:open-panel',
  }

  // 构造 electronAPI 代理
  const api = new Proxy({}, {
    get(_, prop) {
      if (typeof prop !== 'string') return undefined

      // 事件订阅方法
      if (eventMethods[prop]) {
        const event = eventMethods[prop]
        return (callback) => {
          if (!eventListeners.has(event)) eventListeners.set(event, new Set())
          eventListeners.get(event).add(callback)
          return () => {
            const set = eventListeners.get(event)
            if (set) set.delete(callback)
          }
        }
      }

      // 原生直接调用的方法（无返回值，不需要 callback）
      const voidMethods = ['startMSALogin', 'completeMSAuth', 'refreshMSAccount']
      if (voidMethods.includes(prop)) {
        return (...args) => {
          const fn = window.AndroidBridge[prop]
          if (typeof fn === 'function') fn(...args)
        }
      }

      // 普通方法
      return (...args) => invoke(prop, ...args)
    }
  })

  window.electronAPI = api
  window.__bridgeReady = () => {
    // 通知 Vue 应用桥接已就绪（可用于触发重新加载设置等）
    window.dispatchEvent(new CustomEvent('bridge-ready'))
  }

  console.log('[AndroidBridge] 已注入 window.electronAPI 适配层')
}

export { isAndroid }
