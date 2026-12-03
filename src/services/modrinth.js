// 模组数据源：Modrinth 公开 API（免密钥）
const MODRINTH = 'https://api.modrinth.com/v2'

const HEADERS = { 'User-Agent': 'AllayLauncher/1.0 (launcher)' }

export const LOADERS = [
  { value: 'fabric', label: 'Fabric' },
  { value: 'forge', label: 'Forge' },
  { value: 'neoforge', label: 'NeoForge' },
  { value: 'quilt', label: 'Quilt' }
]

/**
 * Modrinth 项目类型（与启动器左侧分类一一对应）
 * mod | modpack | resourcepack | shader | datapack
 */
export const PROJECT_TYPES = {
  mod: { id: 'mod', label: '模组', folder: 'mods' },
  pack: { id: 'modpack', label: '整合包', folder: 'mods' },
  resource: { id: 'resourcepack', label: '材质包', folder: 'resourcepacks' },
  shader: { id: 'shader', label: '光影', folder: 'shaderpacks' },
  data: { id: 'datapack', label: '数据包', folder: 'datapacks' }
}

export async function searchMods({
  query = '',
  gameVersion = '',
  loader = '',
  projectType = '',
  offset = 0,
  limit = 10
} = {}) {
  const facets = []
  // 关键：必须带上 project_type，否则模组/整合包/材质包/光影/数据包会返回同一批「模组」数据
  if (projectType) facets.push([`project_type:${projectType}`])
  if (gameVersion) facets.push([`versions:${gameVersion}`])
  if (loader) facets.push([`categories:${loader}`])

  const params = new URLSearchParams({
    query,
    limit: String(limit),
    offset: String(offset),
    index: query ? 'relevance' : 'downloads'
  })
  if (facets.length) params.set('facets', JSON.stringify(facets))

  const res = await fetch(`${MODRINTH}/search?${params}`, { headers: HEADERS })
  if (!res.ok) throw new Error(`Modrinth HTTP ${res.status}`)
  const data = await res.json()

  return {
    total: data.total_hits || 0,
    hits: (data.hits || []).map((h) => ({
      id: h.project_id,
      title: h.title,
      description: h.description,
      icon: h.icon_url || '',
      downloads: h.downloads,
      projectType: h.project_type || '',
      loaders: (h.categories || []).filter((c) => LOADERS.some((l) => l.value === c)),
      gameVersions: h.versions || [],
      sources: h.project_type === 'modpack' ? ['整合包'] : ['Modrinth']
    }))
  }
}

export async function getModVersions(projectId, { gameVersion = '', loader = '' } = {}) {
  const params = new URLSearchParams()
  if (gameVersion) params.set('game_versions', JSON.stringify([gameVersion]))
  if (loader) params.set('loaders', JSON.stringify([loader]))

  const res = await fetch(`${MODRINTH}/project/${projectId}/version?${params}`, { headers: HEADERS })
  if (!res.ok) throw new Error(`Modrinth HTTP ${res.status}`)
  const versions = await res.json()

  return versions.map((v) => ({
    id: v.id,
    name: v.name,
    versionNumber: v.version_number,
    gameVersions: v.game_versions || [],
    loaders: v.loaders || [],
    releaseType: v.version_type,
    dependencies: (v.dependencies || []).map((d) => ({
      projectId: d.project_id,
      versionId: d.version_id,
      type: d.dependency_type
    })),
    files: (v.files || []).map((f) => ({
      url: f.url,
      filename: f.filename,
      size: f.size,
      primary: f.primary
    }))
  }))
}

export async function getGameVersions() {
  const res = await fetch(`${MODRINTH}/tag/game_version`, { headers: HEADERS })
  if (!res.ok) throw new Error(`Modrinth HTTP ${res.status}`)
  const list = await res.json()
  return list
    .filter((v) => v.version_type === 'release')
    .map((v) => v.version)
    .slice(0, 40)
}
