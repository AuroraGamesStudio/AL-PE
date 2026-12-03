import { DownloadControl } from './DownloadService.js'

/**
 * 全局下载任务管理器，供下载坞展示与控制。
 * 支持：暂停 / 继续 / 取消 / 重试 / 单任务限速 / 全局限速。
 *
 * 用法（可管理任务）：
 *   const task = dm.add('下载 foo.jar', async (control) => {
 *     await service.downloadAsync(url, dest, sha1, size, (p) => {
 *       dm.updateProgress(task.id, pct, { received, total })
 *     }, control)
 *     return { message: '安装完成' }   // 可选
 *   })
 */
export class DownloadManager {
  static instance = null

  static getInstance() {
    if (!this.instance) {
      this.instance = new DownloadManager()
    }
    return this.instance
  }

  constructor() {
    this.tasks = new Map()
    this._onChange = null
    /** 全局限速（字节/秒），0 表示不限速 */
    this.globalRateLimit = 0
  }

  setOnChange(callback) {
    this._onChange = callback
  }

  /**
   * 新增下载任务。
   * @param {string} title 任务标题
   * @param {((control: DownloadControl) => Promise<any>)|null} [job] 任务体；传入后任务可暂停/继续/重试
   */
  add(title, job = null) {
    const taskId = `task_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`
    const controllable = typeof job === 'function'
    const task = {
      id: taskId,
      title,
      status: 'downloading',
      progress: 0,
      speed: 0,
      received: 0,
      total: 0,
      error: null,
      created: Date.now(),
      updated: Date.now(),
      controllable,
      paused: false,
      rateLimit: controllable ? this.globalRateLimit || 0 : 0,
      _lastBytes: 0,
      _lastTick: Date.now(),
      _control: null,
      _job: controllable ? job : null,
      _result: null,
      _promise: null
    }
    this.tasks.set(taskId, task)
    this._notify()
    if (controllable) this._run(taskId)
    return task
  }

  /** 执行（或重新执行）任务体 */
  _run(taskId) {
    const task = this.tasks.get(taskId)
    if (!task || !task._job) return null
    const control = new DownloadControl()
    if (task.rateLimit) control.setRateLimit(task.rateLimit)
    task._control = control
    task.status = 'downloading'
    task.paused = false
    task.error = null
    task.updated = Date.now()
    this._notify()

    const promise = Promise.resolve()
      .then(() => task._job(control))
      .then((result) => {
        task._result = result || null
        if (task.status !== 'cancelled') {
          this.complete(taskId, true, (result && result.message) || null)
        }
        return result
      })
      .catch((err) => {
        if (control.aborted || err?.message === 'Download cancelled') {
          task.status = 'cancelled'
          task.speed = 0
          task.error = '已取消'
          task.updated = Date.now()
          this._notify()
        } else {
          this.complete(taskId, false, err?.message || '下载失败')
        }
        throw err
      })
    // 避免未处理的 rejection 报警
    promise.catch(() => {})
    task._promise = promise
    return promise
  }

  /**
   * 更新任务进度。
   * @param {string} taskId
   * @param {number} progress 0-100
   * @param {{received?:number,total?:number}} [extra]
   */
  updateProgress(taskId, progress, extra = {}) {
    const task = this.tasks.get(taskId)
    if (!task) return
    task.progress = Math.max(0, Math.min(100, Math.round(progress)))
    if (typeof extra.received === 'number') task.received = extra.received
    if (typeof extra.total === 'number') task.total = extra.total

    // 速度：基于字节增量 / 时间增量（约 0.4s 平滑）
    const now = Date.now()
    const dt = now - task._lastTick
    if (dt >= 400) {
      const db = task.received - task._lastBytes
      const inst = db > 0 ? (db * 1000) / dt : 0
      task.speed = task.speed ? Math.round(task.speed * 0.4 + inst * 0.6) : Math.round(inst)
      task._lastBytes = task.received
      task._lastTick = now
    }
    task.updated = now
    this._notify()
  }

  complete(taskId, success, message = null) {
    const task = this.tasks.get(taskId)
    if (task) {
      task.status = success ? 'completed' : 'failed'
      task.progress = success ? 100 : task.progress
      task.speed = 0
      task.paused = false
      if (success && task.total > 0) task.received = task.total
      task.error = message || (success ? null : 'Download failed')
      task.updated = Date.now()
      this._notify()
    }
  }

  /* ================= 任务控制 ================= */

  pause(taskId) {
    const task = this.tasks.get(taskId)
    if (!task || task.status !== 'downloading') return false
    if (!task._control) return false
    task._control.pause()
    task.status = 'paused'
    task.paused = true
    task.speed = 0
    task.updated = Date.now()
    this._notify()
    return true
  }

  resume(taskId) {
    const task = this.tasks.get(taskId)
    if (!task || task.status !== 'paused' || !task._control) return false
    task._control.resume()
    task.status = 'downloading'
    task.paused = false
    task._lastTick = Date.now()
    task._lastBytes = task.received
    task.updated = Date.now()
    this._notify()
    return true
  }

  cancel(taskId) {
    const task = this.tasks.get(taskId)
    if (!task) return false
    if (task._control) task._control.abort()
    task.status = 'cancelled'
    task.speed = 0
    task.paused = false
    task.error = '已取消'
    task.updated = Date.now()
    this._notify()
    return true
  }

  retry(taskId) {
    const task = this.tasks.get(taskId)
    if (!task || !task._job) return false
    if (task.status !== 'failed' && task.status !== 'cancelled') return false
    task.progress = 0
    task.speed = 0
    task.received = 0
    task.error = null
    task._lastBytes = 0
    task._lastTick = Date.now()
    this._run(taskId)
    return true
  }

  /** 单任务限速；bytesPerSec=0 表示不限速 */
  setRateLimit(taskId, bytesPerSec) {
    const task = this.tasks.get(taskId)
    if (!task) return false
    const limit = Math.max(0, Number(bytesPerSec) || 0)
    task.rateLimit = limit
    if (task._control) task._control.setRateLimit(limit)
    task.updated = Date.now()
    this._notify()
    return true
  }

  /** 全局限速，作用于所有进行中的任务与后续新任务 */
  setGlobalRateLimit(bytesPerSec) {
    const limit = Math.max(0, Number(bytesPerSec) || 0)
    this.globalRateLimit = limit
    for (const task of this.tasks.values()) {
      if (!task.controllable) continue
      task.rateLimit = limit
      if (task._control) task._control.setRateLimit(limit)
    }
    this._notify()
    return limit
  }

  /** 等待任务结束（成功 / 失败 / 取消都会结束） */
  wait(taskId) {
    const task = this.tasks.get(taskId)
    if (!task) return Promise.resolve()
    if (task._promise) return task._promise
    // 非托管任务：轮询等待状态收敛
    return new Promise((resolve) => {
      const timer = setInterval(() => {
        const t = this.tasks.get(taskId)
        if (!t || t.status !== 'downloading' && t.status !== 'paused') {
          clearInterval(timer)
          resolve()
        }
      }, 300)
    })
  }

  removeFinished() {
    for (const [id, task] of this.tasks) {
      if (task.status === 'completed' || task.status === 'failed' || task.status === 'cancelled') {
        this.tasks.delete(id)
      }
    }
    this._notify()
  }

  get activeCount() {
    return Array.from(this.tasks.values()).filter(
      (t) => t.status === 'downloading' || t.status === 'paused'
    ).length
  }

  get tasksArray() {
    // 去掉内部字段，避免污染渲染进程
    return Array.from(this.tasks.values()).map((t) => {
      const { _lastBytes, _lastTick, _control, _job, _result, _promise, ...rest } = t
      return rest
    })
  }

  _notify() {
    if (this._onChange) {
      this._onChange(this.tasksArray)
    }
  }
}

export default DownloadManager
