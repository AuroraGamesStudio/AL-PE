/**
 * 下载镜像切换：官方源 <-> BMCLAPI（国内加速）
 */
export class MirrorService {
  static useMirror = true

  static OFFICIAL_MANIFEST = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json'
  static MIRROR_MANIFEST = 'https://bmclapi2.bangbang93.com/mc/game/version_manifest_v2.json'

  static RULES = [
    ['https://launchermeta.mojang.com', 'https://bmclapi2.bangbang93.com'],
    ['https://piston-meta.mojang.com', 'https://bmclapi2.bangbang93.com'],
    ['https://launcher.mojang.com', 'https://bmclapi2.bangbang93.com'],
    ['https://libraries.minecraft.net', 'https://bmclapi2.bangbang93.com/maven'],
    ['https://maven.minecraftforge.net', 'https://bmclapi2.bangbang93.com/maven'],
    ['https://files.minecraftforge.net/maven', 'https://bmclapi2.bangbang93.com/maven'],
    // GitHub 下载走 gh-proxy 镜像；下载失败会自动回退官方（rewriteCandidates）
    ['https://github.com', 'https://gh-proxy.org/https://github.com'],
    ['https://raw.githubusercontent.com', 'https://gh-proxy.org/https://raw.githubusercontent.com'],
    ['https://cdn.jsdelivr.net/gh/Furry-Xiyi/WinUIonWeb', ''], // 本地使用
  ]

  static rewrite(url) {
    if (!this.useMirror || !url) return url
    for (const [from, to] of MirrorService.RULES) {
      if (url.toLowerCase().startsWith(from.toLowerCase())) {
        return to + url.slice(from.length)
      }
    }
    return url
  }

  static get manifestUrl() {
    return this.useMirror ? MirrorService.MIRROR_MANIFEST : MirrorService.OFFICIAL_MANIFEST
  }

  static rewriteCandidates(url) {
    const mirrored = this.rewrite(url)
    return mirrored === url ? [url] : [mirrored, url]
  }

  static manifestCandidates() {
    return this.useMirror 
      ? [MirrorService.MIRROR_MANIFEST, MirrorService.OFFICIAL_MANIFEST]
      : [MirrorService.OFFICIAL_MANIFEST]
  }
}

export default MirrorService
