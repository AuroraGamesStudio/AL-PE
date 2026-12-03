/**
 * 下载面板 CurseForge 多源功能文案（前缀统一为 dl.cf.）
 *
 * 说明：
 *  - src/i18n.js 为只读文件，本字典不会被自动合并进全局 messages。
 *    因此 DownloadPanel.vue 会直接 import 本文件，并做本地查找（查不到再回退到全局 t()）。
 *  - zh 与 en 的 key 必须完全一致。
 */

export const zh = {
  /* ---------------- 数据源切换 ---------------- */
  'dl.cf.source': '资源来源',
  'dl.cf.source.modrinth': 'Modrinth',
  'dl.cf.source.curseforge': 'CurseForge',
  'dl.cf.source.all': '全部来源',

  /* ---------------- CurseForge 能力提示 ---------------- */
  'dl.cf.cap.title': 'CurseForge 配置',
  'dl.cf.cap.missingKey':
    '未检测到 CurseForge API Key，将使用免密钥镜像继续可用；部分作者禁止第三方分发的文件可能无法直接安装。',
  'dl.cf.cap.unauthorized': 'CurseForge API Key 无效或被拒绝（401/403），请检查后重新填写。',
  'dl.cf.cap.unavailable': '当前构建未启用 CurseForge 桥接，CurseForge 相关功能暂不可用。',
  'dl.cf.cap.mirror': '当前镜像：{mirror}',
  'dl.cf.cap.ready': 'CurseForge 已就绪',
  'dl.cf.cap.configure': '配置 API Key',
  'dl.cf.cap.hide': '收起',
  'dl.cf.cap.keyPlaceholder': '粘贴 CurseForge API Key（留空则仅使用镜像）',
  'dl.cf.cap.save': '保存',
  'dl.cf.cap.saved': 'API Key 已保存，正在重新检测…',
  'dl.cf.cap.keyHint': 'API Key 仅保存在本机设置中，不会上传到任何服务器。',

  /* ---------------- 搜索状态 ---------------- */
  'dl.cf.searching': '搜索中…',
  'dl.cf.results': '共 {n} 个结果',
  'dl.cf.mergedResults': '双源共 {n} 个结果',
  'dl.cf.noResults': '没有找到匹配的资源',
  'dl.cf.unavailable': 'CurseForge 当前不可用，请改用 Modrinth 或配置 API Key',
  'dl.cf.chineseHint': '中文关键词已改写为：{terms}',
  'dl.cf.chineseMatch': '中文匹配',
  'dl.cf.chineseFallback': '未匹配到中文别名，已按原文检索',

  /* ---------------- 安装 ---------------- */
  'dl.cf.gettingUrl': '正在获取下载直链…',
  'dl.cf.manual': '该作者禁止第三方分发，请前往 CurseForge 网页手动下载。',
  'dl.cf.openWebsite': '打开网页下载',
  'dl.cf.installed': '已安装到 {dir}',
  'dl.cf.installFailed': '安装失败：{msg}',

  /* ---------------- 详情 / 文件列表 ---------------- */
  'dl.cf.files': '共 {n} 个可用版本',
  'dl.cf.noFiles': '暂无可用文件',
  'dl.cf.byLoaderHint': '加载器筛选对 CurseForge 同样生效',
  'dl.cf.category': '分类'
}

export const en = {
  /* ---------------- Source switcher ---------------- */
  'dl.cf.source': 'Source',
  'dl.cf.source.modrinth': 'Modrinth',
  'dl.cf.source.curseforge': 'CurseForge',
  'dl.cf.source.all': 'All sources',

  /* ---------------- CurseForge capability notice ---------------- */
  'dl.cf.cap.title': 'CurseForge configuration',
  'dl.cf.cap.missingKey':
    'No CurseForge API key detected. The keyless mirror will be used; files whose authors disallow third-party distribution may not install directly.',
  'dl.cf.cap.unauthorized': 'The CurseForge API key is invalid or rejected (401/403). Please check and re-enter it.',
  'dl.cf.cap.unavailable': 'This build does not expose the CurseForge bridge, so CurseForge features are unavailable.',
  'dl.cf.cap.mirror': 'Current mirror: {mirror}',
  'dl.cf.cap.ready': 'CurseForge is ready',
  'dl.cf.cap.configure': 'Configure API key',
  'dl.cf.cap.hide': 'Hide',
  'dl.cf.cap.keyPlaceholder': 'Paste your CurseForge API key (leave empty to use the mirror only)',
  'dl.cf.cap.save': 'Save',
  'dl.cf.cap.saved': 'API key saved, re-checking…',
  'dl.cf.cap.keyHint': 'The API key is stored only in local settings and is never uploaded.',

  /* ---------------- Search status ---------------- */
  'dl.cf.searching': 'Searching…',
  'dl.cf.results': '{n} results',
  'dl.cf.mergedResults': '{n} results from both sources',
  'dl.cf.noResults': 'No matching resources found',
  'dl.cf.unavailable': 'CurseForge is currently unavailable. Use Modrinth or configure an API key.',
  'dl.cf.chineseHint': 'Chinese keywords rewritten to: {terms}',
  'dl.cf.chineseMatch': 'Chinese match',
  'dl.cf.chineseFallback': 'No Chinese alias matched; searching with the original text',

  /* ---------------- Install ---------------- */
  'dl.cf.gettingUrl': 'Fetching download URL…',
  'dl.cf.manual': 'The author disallows third-party distribution. Please download manually from the CurseForge website.',
  'dl.cf.openWebsite': 'Open website',
  'dl.cf.installed': 'Installed to {dir}',
  'dl.cf.installFailed': 'Install failed: {msg}',

  /* ---------------- Detail / files ---------------- */
  'dl.cf.files': '{n} versions available',
  'dl.cf.noFiles': 'No files available',
  'dl.cf.byLoaderHint': 'The loader filter also applies to CurseForge',
  'dl.cf.category': 'Category'
}
