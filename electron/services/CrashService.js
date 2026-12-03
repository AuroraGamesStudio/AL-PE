import fs from 'fs/promises'
import path from 'path'
import { GamePaths } from './GamePaths.js'

/**
 * 崩溃日志捕获与一键分析。
 *  - 扫描实例目录下的 crash-reports/*.txt 与 logs/latest.log
 *  - 本地启发式诊断（无需联网），可选叠加 AI 解读（AiService）
 */
export class CrashService {
  /** 列出可分析的崩溃日志 */
  static async list(instanceId = '') {
    const dir = GamePaths.GameDirFor(instanceId)
    const out = []

    const crashDir = path.join(dir, 'crash-reports')
    try {
      const entries = await fs.readdir(crashDir, { withFileTypes: true })
      for (const e of entries) {
        if (!e.isFile() || !e.name.endsWith('.txt')) continue
        const full = path.join(crashDir, e.name)
        const st = await fs.stat(full)
        out.push({ path: full, name: e.name, kind: 'crash-report', size: st.size, time: st.mtimeMs })
      }
    } catch {
      /* 无崩溃报告目录 */
    }

    for (const rel of ['logs/latest.log', 'logs/debug.log']) {
      const full = path.join(dir, rel)
      try {
        const st = await fs.stat(full)
        out.push({ path: full, name: path.basename(rel), kind: 'log', size: st.size, time: st.mtimeMs })
      } catch {
        /* 忽略 */
      }
    }

    return out.sort((a, b) => b.time - a.time)
  }

  /** 读取日志内容（最多 200KB，避免超大文件拖垮渲染） */
  static async read(filePath) {
    const max = 200 * 1024
    try {
      const fh = await fs.open(filePath, 'r')
      try {
        const st = await fh.stat()
        const len = Math.min(st.size, max)
        const buf = Buffer.alloc(len)
        await fh.read(buf, 0, len, Math.max(0, st.size - len))
        return { success: true, text: buf.toString('utf8'), truncated: st.size > max, size: st.size }
      } finally {
        await fh.close()
      }
    } catch (err) {
      return { success: false, error: err?.message || '读取失败' }
    }
  }

  /** 本地启发式诊断：命中常见崩溃模式，给出原因与建议 */
  static diagnose(text = '') {
    const t = String(text)
    const rules = [
      {
        re: /java\.lang\.OutOfMemoryError|OutOfMemoryError/i,
        reason: '内存不足（OutOfMemoryError）',
        solution: '在「设置」中调大最大内存（建议 4096MB 以上），或减少同时加载的模组 / 使用更省内存的光影。'
      },
      {
        re: /java\.lang\.NoSuchMethodError|NoSuchFieldError/i,
        reason: '模组与游戏 / 前置版本不兼容（NoSuchMethodError）',
        solution: '检查模组是否匹配当前游戏版本与加载器版本，删除或更新不兼容的模组。'
      },
      {
        re: /Mixin apply failed|mixin.*failed|InvalidMixinException/i,
        reason: 'Mixin 注入失败（模组冲突）',
        solution: '通常是两个模组修改了同一处代码。逐个禁用最近安装的模组定位冲突。'
      },
      {
        re: /Missing or unsupported mandatory dependencies|requires .* which is missing|Mod .* requires/i,
        reason: '缺少模组前置依赖',
        solution: '使用下载中心的「自动补全前置」安装缺失的依赖模组。'
      },
      {
        re: /java\.lang\.ClassNotFoundException|NoClassDefFoundError/i,
        reason: '缺少依赖库 / 库文件损坏',
        solution: '重新安装该版本以补全库文件（下载中心 → 安装）。'
      },
      {
        re: /UnsupportedClassVersionError|has been compiled by a more recent version/i,
        reason: 'Java 版本过低',
        solution: '在工具箱「Java 管理」中安装更高版本的 Java，并设为默认。'
      },
      {
        re: /Pixel format not accelerated|Failed to create GLFW window|GLFW error|OpenGL/i,
        reason: '显卡驱动 / OpenGL 问题',
        solution: '更新显卡驱动；笔记本请确保使用独立显卡运行，或关闭光影。'
      },
      {
        re: /DuplicateModsFoundException|duplicate mod/i,
        reason: '存在重复模组',
        solution: '在工具箱「模组冲突检测」中清理重复的模组文件。'
      },
      {
        re: /Exception in thread "main"|A fatal error has been detected|EXCEPTION_ACCESS_VIOLATION/i,
        reason: 'JVM 崩溃 / 本地库异常',
        solution: '尝试更换 Java 版本、关闭内存优化、或删除最近添加的模组。'
      }
    ]

    const hits = []
    for (const r of rules) {
      if (r.re.test(t)) hits.push({ reason: r.reason, solution: r.solution })
    }

    // 提取异常首行，作为补充信息
    const excLine =
      (t.match(/^[\w.$]+Exception[^\n]*/m) || t.match(/^Caused by:[^\n]*/m) || [])[0] || ''

    if (!hits.length) {
      hits.push({
        reason: '未命中已知崩溃模式',
        solution: '可将日志内容交给 AI 解读（点击「AI 分析」），或到社区反馈完整日志。'
      })
    }

    return { source: 'local', exception: excLine, items: hits }
  }

  /** 一键分析：本地诊断 + 可选 AI 解读 */
  static async analyze({ filePath = '', text = '', useAi = false, settings = {} } = {}) {
    let content = text
    if (!content && filePath) {
      const r = await CrashService.read(filePath)
      content = r.text || ''
    }
    const local = CrashService.diagnose(content)

    let ai = null
    if (useAi) {
      try {
        const { AiService } = await import('./AiService.js')
        ai = await AiService.analyzeError({
          logs: content.slice(-8000),
          versionId: '',
          settings,
          useAi: true
        })
      } catch (err) {
        ai = { error: err?.message || 'AI 分析失败' }
      }
    }

    return { success: true, local, ai, length: content.length }
  }

  /** 由启动器捕获并落盘一次崩溃（游戏异常退出时调用） */
  static async save(instanceId, text, meta = {}) {
    try {
      const dir = path.join(GamePaths.GameDirFor(instanceId), 'crash-reports')
      await fs.mkdir(dir, { recursive: true })
      const stamp = new Date().toISOString().replace(/[:.]/g, '-')
      const file = path.join(dir, `allaylauncher-crash-${stamp}.txt`)
      const head = [
        'Allay Launcher 捕获的崩溃报告',
        `时间：${new Date().toLocaleString()}`,
        `实例：${instanceId}`,
        meta.versionId ? `版本：${meta.versionId}` : '',
        meta.exitCode != null ? `退出码：${meta.exitCode}` : '',
        '----------------------------------------',
        ''
      ]
        .filter(Boolean)
        .join('\n')
      await fs.writeFile(file, head + String(text || ''), 'utf8')
      return { success: true, path: file }
    } catch (err) {
      return { success: false, error: err?.message || '写入失败' }
    }
  }
}

export default CrashService
