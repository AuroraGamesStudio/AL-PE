/**
 * 渐变文字适配器（移植自 Axolotl Launcher 的 gradient-text.ts）
 *
 * 说明：
 *  - 这是纯逻辑模块，不依赖任何框架，也不产生副作用；
 *  - 19 种输出适配器的 id / label / sample / mimeType / extension 与 AL 完全一致；
 *  - 渐变按「非空白字符」逐个分配颜色，空白字符不着色；
 *  - 与 AL 的唯一差异：入参用普通字符串 text（内部按 \n 拆行），
 *    并在 options 里扩展了 formats 字段以支持「整段统一格式」的界面开关。
 */

// 支持的文本格式（粗体 / 斜体 / 下划线 / 删除线 / 混淆）
export const TEXT_FORMATS = ['bold', 'italic', 'underlined', 'strikethrough', 'obfuscated']

// 默认渐变色（两色）
export const DEFAULT_GRADIENT_COLORS = ['#A855F7', '#22C55E']

// 19 种渐变输出适配器
export const GRADIENT_FORMATS = [
  {
    id: 'vanilla',
    label: 'Vanilla',
    sample: '&#RRGGBB',
    mimeType: 'text/plain',
    extension: 'txt',
    supportsVanillaCharacter: true
  },
  {
    id: 'vanilla-compatible',
    label: 'Vanilla compatible',
    sample: '&x&R&R&G&G&B&B',
    mimeType: 'text/plain',
    extension: 'txt',
    supportsVanillaCharacter: true
  },
  {
    id: 'standard',
    label: 'Standard HEX',
    sample: '#RRGGBB',
    mimeType: 'text/plain',
    extension: 'txt'
  },
  {
    id: 'cmi',
    label: 'CMI',
    sample: '{#RRGGBB}',
    mimeType: 'text/plain',
    extension: 'txt'
  },
  {
    id: 'minimessage',
    label: 'MiniMessage',
    sample: '<#RRGGBB>',
    mimeType: 'text/plain',
    extension: 'txt'
  },
  {
    id: 'minimessage-gradient',
    label: 'MiniMessage gradient',
    sample: '<gradient:#RRGGBB:#RRGGBB>',
    mimeType: 'text/plain',
    extension: 'txt',
    supportsSimplify: true
  },
  {
    id: 'minedown',
    label: 'MineDown',
    sample: '&#RRGGBB&',
    mimeType: 'text/plain',
    extension: 'txt'
  },
  {
    id: 'snbt',
    label: 'Stringified NBT',
    sample: "{text:'T',color:'#RRGGBB'}",
    mimeType: 'application/json',
    extension: 'snbt'
  },
  {
    id: 'trchat',
    label: 'TrChat',
    sample: '&{#RRGGBB}',
    mimeType: 'text/plain',
    extension: 'txt'
  },
  {
    id: 'taboolib',
    label: 'TabooLib',
    sample: '&{#RRGGBB}',
    mimeType: 'text/plain',
    extension: 'txt'
  },
  {
    id: 'taboolib-gradient',
    label: 'TabooLib gradient',
    sample: '[Text](gradient=#RRGGBB,#RRGGBB)',
    mimeType: 'text/plain',
    extension: 'txt',
    supportsSimplify: true
  },
  {
    id: 'rosegarden-gradient',
    label: 'RoseGarden gradient',
    sample: '<g:#RRGGBB:#RRGGBB>Text',
    mimeType: 'text/plain',
    extension: 'txt',
    supportsSimplify: true
  },
  {
    id: 'chat-colors',
    label: 'Chat Colors',
    sample: '[#RRGGBB]',
    mimeType: 'text/plain',
    extension: 'txt'
  },
  {
    id: 'motd',
    label: 'MOTD',
    sample: '\\u00A7x',
    mimeType: 'text/plain',
    extension: 'txt'
  },
  {
    id: 'bbcode',
    label: 'BBCode',
    sample: '[color=#RRGGBB]Text[/color]',
    mimeType: 'text/plain',
    extension: 'txt'
  },
  {
    id: 'json',
    label: 'JSON text component',
    sample: '{"text":"T","color":"#RRGGBB"}',
    mimeType: 'application/json',
    extension: 'json'
  },
  {
    id: 'html',
    label: 'HTML',
    sample: '<span style="color: #RRGGBB">Text</span>',
    mimeType: 'text/html',
    extension: 'html'
  },
  {
    id: 'csv',
    label: 'CSV',
    sample: '#RRGGBB,T',
    mimeType: 'text/csv',
    extension: 'csv'
  },
  {
    id: 'terraria',
    label: 'Terraria',
    sample: '[c/RRGGBB:T]',
    mimeType: 'text/plain',
    extension: 'txt'
  }
]

// 内置渐变预设（颜色统一使用大写 #RRGGBB）
export const GRADIENT_PRESETS = [
  { id: 'rainbow', label: '彩虹', colors: ['#FF0000', '#FFA500', '#FFFF00', '#00FF00', '#00FFFF', '#0000FF', '#8B00FF'] },
  { id: 'sunset', label: '日落', colors: ['#FF512F', '#F09819', '#FFD34E'] },
  { id: 'ocean', label: '海洋', colors: ['#2E3192', '#1BFFFF', '#00B4DB'] },
  { id: 'violet', label: '紫罗兰', colors: ['#8E2DE2', '#4A00E0', '#C471ED'] },
  { id: 'mint', label: '薄荷', colors: ['#00B09B', '#43E97B', '#96C93D'] },
  { id: 'sakura', label: '樱花', colors: ['#FF9A9E', '#FECFEF', '#FAD0C4'] },
  { id: 'flame', label: '烈焰', colors: ['#F12711', '#F5AF19', '#FF512F'] },
  { id: 'aurora', label: '极光', colors: ['#00C9FF', '#92FE9D', '#A18CD1'] }
]

/** 颜色对象转十六进制（内部使用） */
function colorToHex(color) {
  return `#${[color.red, color.green, color.blue]
    .map((component) => Math.max(0, Math.min(255, component)).toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase()}`
}

/** 十六进制转颜色对象（内部使用） */
function hexToColor(hex) {
  const value = hex.slice(1)
  return {
    red: Number.parseInt(value.slice(0, 2), 16),
    green: Number.parseInt(value.slice(2, 4), 16),
    blue: Number.parseInt(value.slice(4, 6), 16)
  }
}

/**
 * 归一化十六进制颜色，支持 3 位与 6 位，返回大写 #RRGGBB；非法返回 null
 * @param {string} value
 * @returns {string|null}
 */
export function normalizeHexColor(value) {
  if (typeof value !== 'string') return null
  const match = value.trim().match(/^#?([0-9a-f]{3}|[0-9a-f]{6})$/i)
  if (!match) return null
  const normalized =
    match[1].length === 3
      ? match[1]
          .split('')
          .map((part) => `${part}${part}`)
          .join('')
      : match[1]
  return `#${normalized.toUpperCase()}`
}

/**
 * 从任意字符串中解析出全部十六进制 / rgb() 颜色，去重后返回
 * @param {string} value
 * @returns {string[]}
 */
export function parseGradientColors(value) {
  const text = typeof value === 'string' ? value : ''
  const colors = []
  const hexMatches = text.match(/#(?:[0-9a-f]{3}|[0-9a-f]{6})\b/gi) || []
  for (const match of hexMatches) {
    const color = normalizeHexColor(match)
    if (color) colors.push(color)
  }

  const rgbExpression = /rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/gi
  for (const match of text.matchAll(rgbExpression)) {
    const components = match.slice(1, 4).map(Number)
    if (components.every((component) => component >= 0 && component <= 255)) {
      colors.push(colorToHex({ red: components[0], green: components[1], blue: components[2] }))
    }
  }

  return [...new Set(colors)]
}

/**
 * 随机颜色（可注入随机函数便于测试）
 * @param {() => number} random
 * @returns {string}
 */
export function randomGradientColor(random = Math.random) {
  return colorToHex({
    red: Math.floor(random() * 256),
    green: Math.floor(random() * 256),
    blue: Math.floor(random() * 256)
  })
}

/**
 * 计算 Minecraft 文字阴影颜色（HSL 变暗），无法解析时返回 #000000
 * @param {string|null} color
 * @returns {string}
 */
export function getMinecraftTextShadow(color) {
  const normalized = color ? normalizeHexColor(color) : null
  if (!normalized) return '#000000'

  const source = hexToColor(normalized)
  const red = source.red / 255
  const green = source.green / 255
  const blue = source.blue / 255
  const maximum = Math.max(red, green, blue)
  const minimum = Math.min(red, green, blue)
  const delta = maximum - minimum
  const saturation = maximum === 0 ? 0 : delta / maximum
  let hue = 0

  if (delta) {
    if (maximum === red) hue = ((green - blue) / delta) % 6
    else if (maximum === green) hue = (blue - red) / delta + 2
    else hue = (red - green) / delta + 4
    hue = ((hue * 60 + 360) % 360) / 360
  }

  const lightness = maximum / 4
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation
  const segment = hue * 6
  const secondary = chroma * (1 - Math.abs((segment % 2) - 1))
  const match = lightness - chroma / 2
  const [shadowRed, shadowGreen, shadowBlue] =
    segment < 1
      ? [chroma, secondary, 0]
      : segment < 2
        ? [secondary, chroma, 0]
        : segment < 3
          ? [0, chroma, secondary]
          : segment < 4
            ? [0, secondary, chroma]
            : segment < 5
              ? [secondary, 0, chroma]
              : [chroma, 0, secondary]

  return colorToHex({
    red: Math.round((shadowRed + match) * 255),
    green: Math.round((shadowGreen + match) * 255),
    blue: Math.round((shadowBlue + match) * 255)
  })
}

/**
 * 在给定颜色之间插值出 count 个颜色
 * @param {string[]} colors
 * @param {number} count
 * @returns {string[]}
 */
export function interpolateGradient(colors, count) {
  const normalized = (Array.isArray(colors) ? colors : [])
    .map(normalizeHexColor)
    .filter((color) => color !== null)
  if (count <= 0 || normalized.length === 0) return []
  if (normalized.length === 1 || count === 1) {
    return Array.from({ length: count }, () => normalized[0])
  }

  const source = normalized.map(hexToColor)
  return Array.from({ length: count }, (_, index) => {
    const position = index / (count - 1)
    const scaled = position * (source.length - 1)
    const startIndex = Math.floor(scaled)
    const endIndex = Math.min(source.length - 1, startIndex + 1)
    const progress = scaled - startIndex
    const start = source[startIndex]
    const end = source[endIndex]
    return colorToHex({
      red: Math.round(start.red + (end.red - start.red) * progress),
      green: Math.round(start.green + (end.green - start.green) * progress),
      blue: Math.round(start.blue + (end.blue - start.blue) * progress)
    })
  })
}

/** 按 id 查找适配器，未找到返回 null */
export function getFormatById(id) {
  return GRADIENT_FORMATS.find((format) => format.id === id) || null
}

/**
 * 把文本逐字符展开为「字符 + 颜色 + 格式」序列。
 * 只有非空白字符参与渐变色分配；换行以 newline 标记单独占位。
 * @param {string} text
 * @param {string[]} colors
 * @param {string[]} formats
 * @returns {Array<{character:string,color:string|null,formats:string[],newline?:boolean}>}
 */
export function buildGradientCharacters(text, colors, formats = []) {
  const safeFormats = Array.isArray(formats) ? TEXT_FORMATS.filter((f) => formats.includes(f)) : []
  const lines = String(text == null ? '' : text).split('\n')
  const uncoloredCharacterCount = lines.reduce(
    (total, line) => total + Array.from(line).filter((character) => !/\s/u.test(character)).length,
    0
  )
  const gradient = interpolateGradient(colors, uncoloredCharacterCount)
  let colorIndex = 0
  const characters = []

  lines.forEach((line, lineIndex) => {
    for (const character of Array.from(line)) {
      const color = /\s/u.test(character) ? null : gradient[colorIndex++] ?? null
      characters.push({ character, color, formats: safeFormats.slice() })
    }
    if (lineIndex < lines.length - 1) {
      characters.push({ character: '\n', color: null, formats: [], newline: true })
    }
  })

  return characters
}

/* ------------------------- 各输出格式的格式码映射 ------------------------- */

const minimessageFormats = {
  bold: ['<b>', '</b>'],
  italic: ['<i>', '</i>'],
  underlined: ['<u>', '</u>'],
  strikethrough: ['<st>', '</st>'],
  obfuscated: ['<obf>', '</obf>']
}

const ampersandFormats = {
  bold: ['&l', ''],
  italic: ['&o', ''],
  underlined: ['&n', ''],
  strikethrough: ['&m', ''],
  obfuscated: ['&k', '']
}

const minedownFormats = {
  bold: ['**', '**'],
  italic: ['##', '##'],
  underlined: ['__', '__'],
  strikethrough: ['~~', '~~'],
  obfuscated: ['??', '??']
}

const chatColorsFormats = {
  bold: ['**', '**'],
  italic: ['*', '*'],
  underlined: ['__', '__'],
  strikethrough: ['~~', '~~'],
  obfuscated: ['', '']
}

const bbcodeFormats = {
  bold: ['[b]', '[/b]'],
  italic: ['[i]', '[/i]'],
  underlined: ['[u]', '[/u]'],
  strikethrough: ['[s]', '[/s]'],
  obfuscated: ['', '']
}

const taboolibFormats = {
  bold: 'b',
  italic: 'i',
  underlined: 'u',
  strikethrough: 's',
  obfuscated: 'o'
}

const htmlFormats = {
  bold: ['<b>', '</b>'],
  italic: ['<i>', '</i>'],
  underlined: ['<u>', '</u>'],
  strikethrough: ['<s>', '</s>'],
  obfuscated: ['', '']
}

/* ------------------------- 通用格式化辅助 ------------------------- */

function formatEachCharacter(characters, formatter, formatMap) {
  return characters
    .map((character) => {
      if (character.newline) return '\n'
      const formatted = formatter(character)
      return formatMap ? wrapFormats(formatted, character.formats, formatMap) : formatted
    })
    .join('')
}

function formatLegacyCharacters(characters, formatter) {
  return characters
    .map((character) => {
      if (character.newline) return '\n'
      return formatter(character)
    })
    .join('')
}

function formatVanillaCharacters(characters, characterCode) {
  return formatLegacyCharacters(characters, (character) => {
    if (!character.color) return character.character
    return `${characterCode}${character.color}${legacyFormatCodes(character.formats, characterCode)}${character.character}`
  })
}

function formatVanillaCompatibleCharacters(characters, characterCode) {
  return formatLegacyCharacters(characters, (character) => {
    if (!character.color) return character.character
    const hexadecimal = character.color
      .slice(1)
      .split('')
      .map((part) => `${characterCode}${part}`)
      .join('')
    return `${characterCode}x${hexadecimal}${legacyFormatCodes(character.formats, characterCode)}${character.character}`
  })
}

function formatMotdCharacters(characters) {
  const characterCode = '\\u00A7'
  return formatLegacyCharacters(characters, (character) => {
    if (!character.color) return character.character
    const hexadecimal = character.color
      .slice(1)
      .split('')
      .map((part) => `${characterCode}${part}`)
      .join('')
    return `${characterCode}x${hexadecimal}${legacyFormatCodes(character.formats, characterCode)}${character.character}`
  })
}

function legacyFormatCodes(formats, characterCode) {
  return formats
    .map((format) => {
      switch (format) {
        case 'bold':
          return `${characterCode}l`
        case 'italic':
          return `${characterCode}o`
        case 'underlined':
          return `${characterCode}n`
        case 'strikethrough':
          return `${characterCode}m`
        case 'obfuscated':
          return `${characterCode}k`
        default:
          return ''
      }
    })
    .join('')
}

function formatGradientRuns(characters, baseColors, simplify, formatter) {
  const output = []
  let run = []

  const flush = () => {
    if (!run.length) return
    const text = run.map((character) => character.character).join('')
    const runColors = run.map((character) => character.color).filter((color) => color !== null)
    const colors =
      simplify && runColors.length > 1 ? [runColors[0], runColors[runColors.length - 1]] : runColors
    output.push(formatter(text, colors.length ? colors : baseColors, run[0].formats))
    run = []
  }

  for (const character of characters) {
    if (character.newline) {
      flush()
      output.push('\n')
      continue
    }
    if (run.length && (run[0].formats.join(',') !== character.formats.join(',') || character.color === null)) {
      flush()
    }
    run.push(character)
  }
  flush()
  return output.join('')
}

function wrapFormats(text, formats, formatMap) {
  return formats.reduce((result, format) => {
    const entry = formatMap[format]
    if (!entry) return result
    const [start, end] = entry
    return `${start}${result}${end}`
  }, text)
}

function toTextComponents(characters) {
  return characters.map((character) => {
    const component = { text: character.character }
    if (character.color) component.color = character.color
    for (const format of character.formats) component[format] = true
    return component
  })
}

function quoteSnbt(value) {
  return `'${value.replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'`
}

function toSnbt(characters) {
  return `[${characters
    .map((character) => {
      const entries = [`text:${quoteSnbt(character.character)}`]
      if (character.color) entries.push(`color:${quoteSnbt(character.color)}`)
      for (const format of character.formats) entries.push(`${format}:true`)
      return `{${entries.join(',')}}`
    })
    .join(',')}]`
}

function escapeHtml(value) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function toHtml(characters) {
  const lines = ['']
  for (const character of characters) {
    if (character.newline) {
      lines.push('')
      continue
    }
    const content = character.character === ' ' ? '&nbsp;' : escapeHtml(character.character)
    const colored = character.color
      ? `<span style="color: ${character.color};">${content}</span>`
      : content
    lines[lines.length - 1] += wrapFormats(colored, character.formats, htmlFormats)
  }
  return lines.map((line) => `<p>${line}</p>`).join('')
}

function csvCell(value) {
  const text = String(value)
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

function toCsv(characters) {
  const header = 'color,char,bold,italic,underlined,strikethrough,obfuscated'
  const rows = characters.map((character) =>
    [
      character.color ?? '',
      character.newline ? '\\n' : character.character,
      ...TEXT_FORMATS.map((format) => character.formats.includes(format))
    ]
      .map(csvCell)
      .join(',')
  )
  return [header, ...rows].join('\n')
}

/**
 * 生成渐变文字输出（19 种适配器）
 * @param {string} text 原文，内部按 \n 拆行
 * @param {string[]} colors 渐变颜色（任意合法十六进制）
 * @param {string} adapterId 适配器 id
 * @param {{vanillaCharacter?: '&'|'§', simplifyGradients?: boolean, formats?: string[]}} [options]
 *        - vanillaCharacter：vanilla / vanilla-compatible 使用的字符（默认 '&'）
 *        - simplifyGradients：连续 run 只保留首尾两色
 *        - formats：整段统一应用的文本格式（对 AL 签名的最小扩展，用于界面格式开关）
 * @returns {string}
 */
export function generateGradientOutput(text, colors, adapterId, options = {}) {
  const opts = options || {}
  const characterCode = opts.vanillaCharacter === '§' ? '§' : '&'
  const simplify = !!opts.simplifyGradients
  const formats = Array.isArray(opts.formats) ? opts.formats : []
  const characters = buildGradientCharacters(text, colors, formats)

  switch (adapterId) {
    case 'vanilla':
      return formatVanillaCharacters(characters, characterCode)
    case 'vanilla-compatible':
      return formatVanillaCompatibleCharacters(characters, characterCode)
    case 'standard':
      return formatEachCharacter(characters, (character) =>
        character.color ? `${character.color}${character.character}` : character.character
      )
    case 'cmi':
      return formatEachCharacter(
        characters,
        (character) => (character.color ? `{${character.color}}${character.character}` : character.character),
        ampersandFormats
      )
    case 'minimessage':
      return formatEachCharacter(
        characters,
        (character) => (character.color ? `<${character.color}>${character.character}` : character.character),
        minimessageFormats
      )
    case 'minimessage-gradient':
      return formatGradientRuns(characters, colors, simplify, (runText, runColors, runFormats) =>
        wrapFormats(
          `<gradient:${runColors.join(':')}>${runText}</gradient>`,
          runFormats,
          minimessageFormats
        )
      )
    case 'minedown':
      return formatEachCharacter(
        characters,
        (character) => (character.color ? `&${character.color}&${character.character}` : character.character),
        minedownFormats
      )
    case 'snbt':
      return toSnbt(characters)
    case 'trchat':
    case 'taboolib':
      return formatEachCharacter(
        characters,
        (character) => (character.color ? `&{${character.color}}${character.character}` : character.character),
        ampersandFormats
      )
    case 'taboolib-gradient':
      return formatGradientRuns(characters, colors, simplify, (runText, runColors, runFormats) => {
        const modifiers = runFormats.map((format) => taboolibFormats[format]).filter(Boolean)
        return `[${runText}](gradient=${runColors.join(',')}${modifiers.length ? `;${modifiers.join(';')}` : ''})`
      })
    case 'rosegarden-gradient':
      return formatGradientRuns(characters, colors, simplify, (runText, runColors, runFormats) =>
        wrapFormats(`<g:${runColors.join(':')}>${runText}`, runFormats, minimessageFormats)
      )
    case 'chat-colors':
      return formatEachCharacter(
        characters,
        (character) => (character.color ? `[${character.color}]${character.character}` : character.character),
        chatColorsFormats
      )
    case 'motd':
      return formatMotdCharacters(characters)
    case 'bbcode':
      return formatEachCharacter(
        characters,
        (character) =>
          character.color
            ? `[color=${character.color}]${character.character}[/color]`
            : character.character,
        bbcodeFormats
      )
    case 'json':
      return JSON.stringify(toTextComponents(characters))
    case 'html':
      return toHtml(characters)
    case 'csv':
      return toCsv(characters)
    case 'terraria':
      return formatEachCharacter(characters, (character) =>
        character.color
          ? `[c/${character.color.slice(1)}:${character.character}]`
          : character.character
      )
    default:
      return ''
  }
}
