/**
 * 启动失败 AI 解读
 *  - 优先调用用户配置的 OpenAI 兼容接口（agnes-2.5-flash）
 *  - 接口不可用时退回本地规则库，保证一定有可读的结论
 */

const DEFAULT_API_URL = 'https://apihub.agnes-ai.com/v1/chat/completions'
const DEFAULT_MODEL = 'agnes-2.5-flash'

/** 本地规则库：常见崩溃特征 -> 结论与建议 */
const RULES = [
  {
    match: /UnsupportedClassVersionError|class file version|requires Java (\d+)/i,
    title: 'Java 版本不匹配',
    detail: '游戏要求的 Java 版本与你当前使用的 Java 不一致。',
    fix: '在「设置」中指定正确版本的 Java，或开启「自动安装 Java」后重新启动。'
  },
  {
    match: /Could not find or load main class|NoClassDefFoundError|ClassNotFoundException/i,
    title: '缺少核心库文件',
    detail: 'libraries 目录不完整或版本 JSON 与库文件不匹配。',
    fix: '删除该版本目录后重新安装，或在启动面板点击「补全文件」。'
  },
  {
    match: /java\.lang\.OutOfMemoryError|GC overhead limit exceeded/i,
    title: '内存不足',
    detail: '分配给游戏的堆内存过小或过大。',
    fix: '在「设置」中把最大内存调整为 2048~4096 MB，并关闭占内存的后台程序。'
  },
  {
    match: /The game crashed whilst|Exit Code: -?\d+|Crash report/i,
    title: '游戏崩溃',
    detail: '多数由模组冲突、资源包错误或显卡驱动引起。',
    fix: '逐个移除最近添加的模组 / 资源包；更新显卡驱动；查看 crash-reports 目录。'
  },
  {
    match: /Failed to download|Download failed|Unable to access|UnknownHostException|Connection timed out/i,
    title: '网络下载失败',
    detail: '无法访问 Mojang / 镜像服务器。',
    fix: '在「设置」中开启镜像加速，或检查代理、防火墙设置。'
  },
  {
    match: /Authentication|Invalid credentials|Forbidden|401|403/i,
    title: '账户验证失败',
    detail: '登录令牌失效或被服务器拒绝。',
    fix: '重新登录该账户；离线账户请确认用户名合法（3~16 位字母数字下划线）。'
  },
  {
    match: /Failed to create|GLFW|OpenGL|pixel format|graphics/i,
    title: '显卡 / OpenGL 初始化失败',
    detail: '显卡驱动过旧或不支持所需的 OpenGL 版本。',
    fix: '更新显卡驱动；笔记本请切换到独立显卡运行；关闭覆盖层软件（如某些录屏工具）。'
  },
  {
    match: /FileNotFoundException|Access is denied|拒绝访问/i,
    title: '文件权限或路径问题',
    detail: '游戏目录被占用或没有写入权限。',
    fix: '把启动器放到非系统盘目录（如 D:\\），不要放在 C:\\Program Files。'
  },
  {
    match: /Duplicate mods|Mod .* requires|Missing or unsupported mandatory dependencies/i,
    title: '模组依赖缺失或重复',
    detail: '存在重复模组或前置模组未安装。',
    fix: '检查 mods 目录，移除重复文件，并补齐前置模组。'
  }
]

export class AiService {
  /** 本地规则分析（永不失败） */
  static analyzeLocally({ logs = '', error = '', exitCode = null } = {}) {
    const text = `${error}\n${logs}`.slice(-20000)
    for (const rule of RULES) {
      if (rule.match.test(text)) {
        return {
          source: 'local',
          title: rule.title,
          content: [
            `**结论**：${rule.title}`,
            `**原因**：${rule.detail}`,
            `**解决办法**：${rule.fix}`
          ].join('\n\n')
        }
      }
    }
    return {
      source: 'local',
      title: '未知错误',
      content: [
        '**结论**：未能从日志中匹配到已知的故障特征。',
        `**退出码**：${exitCode ?? '未知'}`,
        '**建议**：查看 .minecraft/versions/<版本>/ 下的日志与 crash-reports 目录；尝试在「设置」中切换 Java 版本或降低内存后重试。'
      ].join('\n\n')
    }
  }

  /**
   * 调用 AI 接口解读报错；失败时自动退回本地规则
   * @param {{logs?:string,error?:string,exitCode?:number|null,versionId?:string,settings?:object,useAi?:boolean}} payload
   */
  static async analyzeError(payload = {}) {
    const { settings = {}, useAi = true } = payload
    const local = this.analyzeLocally(payload)

    if (!useAi) return local

    const url = settings.aiApiUrl || DEFAULT_API_URL
    const key = settings.aiApiKey || ''
    const model = settings.aiModel || DEFAULT_MODEL
    if (!key) return local

    const tail = String(payload.logs || '').slice(-6000)
    const messages = [
      {
        role: 'system',
        content:
          '你是 Minecraft 启动器故障诊断专家。请使用简体中文回答，严格按以下结构输出，不要复述日志原文：\n' +
          '**结论**：一句话说明最可能的原因。\n' +
          '**原因**：不超过 3 条要点。\n' +
          '**解决办法**：给出可直接执行的操作步骤。\n' +
          '回答要简短、条理清晰，总长度不超过 300 字。'
      },
      {
        role: 'user',
        content:
          `启动器：Allay Launcher\n游戏版本：${payload.versionId || '未知'}\n` +
          `退出码：${payload.exitCode ?? '未知'}\n` +
          `错误摘要：${payload.error || '无'}\n` +
          `游戏日志尾部：\n${tail || '（无日志）'}`
      }
    ]

    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${key}`
        },
        body: JSON.stringify({
          model,
          messages,
          temperature: 0.3,
          max_tokens: 800,
          stream: false
        }),
        signal: AbortSignal.timeout(45000)
      })

      if (!res.ok) {
        const text = await res.text().catch(() => '')
        return { ...local, aiError: `AI 接口返回 HTTP ${res.status} ${text.slice(0, 180)}` }
      }

      const json = await res.json()
      const content = json?.choices?.[0]?.message?.content
      if (!content || !String(content).trim()) {
        return { ...local, aiError: 'AI 未返回有效内容' }
      }

      return {
        source: 'ai',
        model,
        title: local.title,
        content: String(content).trim()
      }
    } catch (err) {
      return { ...local, aiError: err?.message || 'AI 请求失败' }
    }
  }
}

export default AiService
