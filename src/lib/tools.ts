/**
 * 通用工具箱：URL、Base64、Unicode、ASCII、时间、JWT、哈希。
 * 除 hashDigest 外均为同步纯函数，仅使用 Web API（btoa/atob/TextEncoder/crypto）。
 */

/* ------------------------------------------------------------------ */
/* URL 编解码                                                          */
/* ------------------------------------------------------------------ */

export type UrlCodecMode = 'component' | 'uri' | 'form'

/** URL 编码：component 用 encodeURIComponent，uri 用 encodeURI，form 用 + 代替空格 */
export function urlEncode(input: string, mode: UrlCodecMode): string {
  switch (mode) {
    case 'component':
      return encodeURIComponent(input)
    case 'uri':
      return encodeURI(input)
    case 'form':
      return encodeURIComponent(input).replace(/%20/g, '+')
    default:
      throw new Error('不支持的 URL 编码模式')
  }
}

/** URL 解码：每次只解一层；form 先把 + 还原为空格 */
export function urlDecode(input: string, mode: UrlCodecMode): string {
  try {
    switch (mode) {
      case 'component':
        return decodeURIComponent(input)
      case 'uri':
        return decodeURI(input)
      case 'form':
        return decodeURIComponent(input.replace(/\+/g, ' '))
      default:
        throw new Error('不支持的 URL 解码模式')
    }
  } catch (e) {
    if (e instanceof Error && e.message.startsWith('不支持')) throw e
    throw new Error('URL 解码失败，请检查输入是否包含合法的百分号编码。')
  }
}

/** 解析后的 URL 结构 */
export interface ParsedUrl {
  protocol: string
  host: string
  port: string
  path: string
  params: Array<{ key: string; value: string }>
}

/**
 * 解析绝对 HTTP/HTTPS URL。
 * 使用 searchParams 保留重复参数与空值，并自动完成百分号解码。
 */
export function parseUrlParams(url: string): ParsedUrl {
  let parsed: URL
  try {
    parsed = new URL(url.trim())
  } catch {
    throw new Error('请输入绝对 HTTP/HTTPS URL')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('请输入绝对 HTTP/HTTPS URL')
  }

  const params: Array<{ key: string; value: string }> = []
  parsed.searchParams.forEach((value, key) => {
    params.push({ key, value })
  })

  return {
    protocol: parsed.protocol.slice(0, -1),
    host: parsed.hostname,
    port: parsed.port,
    path: parsed.pathname,
    params,
  }
}

/** 从解析结果还原 URL */
export function buildUrl(parts: ParsedUrl): string {
  const port = parts.port ? `:${parts.port}` : ''
  const path = parts.path.startsWith('/') ? parts.path : `/${parts.path}`
  const query = parts.params
    .map((p) => `${encodeURIComponent(p.key)}=${encodeURIComponent(p.value)}`)
    .join('&')
  const suffix = query ? `?${query}` : ''
  return `${parts.protocol}://${parts.host}${port}${path}${suffix}`
}

/* ------------------------------------------------------------------ */
/* Base64                                                              */
/* ------------------------------------------------------------------ */

/** 字符串（按 UTF-8 字节）→ 二进制字符串 */
function utf8ToBinary(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return binary
}

/** 二进制字符串 → UTF-8 字符串，非法 UTF-8 直接报错 */
function binaryToUtf8(binary: string): string {
  const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0))
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
}

/** Base64 编码，urlSafe=true 时使用 -/_ 并去掉 padding */
export function base64Encode(text: string, urlSafe = false): string {
  const encoded = btoa(utf8ToBinary(text))
  return urlSafe ? encoded.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') : encoded
}

/**
 * Base64 解码，严格校验字符集与 padding 位置，按 UTF-8 还原。
 * urlSafe=true 时只接受 -_ 字符（不接受标准 +/）。
 */
export function base64Decode(text: string, urlSafe = false): string {
  let input = text.trim()
  const pattern = urlSafe ? /^[A-Za-z0-9_-]*={0,2}$/ : /^[A-Za-z0-9+/]*={0,2}$/
  if (!pattern.test(input)) {
    throw new Error(urlSafe ? 'Base64URL 内容包含非法字符' : 'Base64 内容包含非法字符')
  }
  if (urlSafe) input = input.replace(/-/g, '+').replace(/_/g, '/')

  const core = input.replace(/=+$/, '')
  if (core.length % 4 === 1) {
    throw new Error(urlSafe ? 'Base64URL 内容长度非法' : 'Base64 内容长度非法')
  }
  const padded = core + '='.repeat((4 - (core.length % 4)) % 4)

  let binary: string
  try {
    binary = atob(padded)
  } catch {
    throw new Error(urlSafe ? 'Base64URL 解码失败' : 'Base64 解码失败')
  }
  try {
    return binaryToUtf8(binary)
  } catch {
    throw new Error('Base64 解码失败，内容不是合法的 UTF-8 文本')
  }
}

/* ------------------------------------------------------------------ */
/* Unicode 转义                                                        */
/* ------------------------------------------------------------------ */

/**
 * 把非 ASCII 字符（all=true 时全部字符）转为 \\uXXXX / \\u{码点}。
 * 码点大于 FFFF 时使用 ES6 花括号形式。
 */
export function unicodeEncode(text: string, all = false): string {
  let out = ''
  for (const char of text) {
    const cp = char.codePointAt(0) ?? 0
    if (!all && cp <= 0x7f) {
      out += char
      continue
    }
    out += cp <= 0xffff
      ? `\\u${cp.toString(16).padStart(4, '0')}`
      : `\\u{${cp.toString(16)}}`
  }
  return out
}

/** 还原 \\uXXXX 与 \\u{码点}；不处理 \\n 等其他 JSON 转义 */
export function unicodeDecode(text: string): string {
  let out = ''
  let i = 0
  while (i < text.length) {
    if (text[i] === '\\' && text[i + 1] === 'u') {
      if (text[i + 2] === '{') {
        const end = text.indexOf('}', i + 3)
        if (end === -1) throw new Error('Unicode 转义缺少右花括号')
        const hex = text.slice(i + 3, end)
        if (!/^[0-9a-fA-F]{1,6}$/.test(hex)) throw new Error('Unicode 转义格式非法')
        const cp = parseInt(hex, 16)
        if (cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) {
          throw new Error('Unicode 码点超出合法范围')
        }
        out += String.fromCodePoint(cp)
        i = end + 1
        continue
      }
      const hex = text.slice(i + 2, i + 6)
      if (!/^[0-9a-fA-F]{4}$/.test(hex)) throw new Error('\\u 转义需要 4 位十六进制数字')
      const cp = parseInt(hex, 16)
      if (cp >= 0xd800 && cp <= 0xdfff) throw new Error('Unicode 码点超出合法范围')
      out += String.fromCharCode(cp)
      i += 6
      continue
    }
    out += text[i]
    i++
  }
  return out
}

/* ------------------------------------------------------------------ */
/* ASCII 数值                                                          */
/* ------------------------------------------------------------------ */

/** 文本 → ASCII 数值序列（默认空格分隔）；非 ASCII 字符报错 */
export function asciiEncode(text: string): string {
  const codes: number[] = []
  for (const char of text) {
    const code = char.charCodeAt(0)
    if (code > 127) throw new Error(`非 ASCII 字符无法转换：${char}`)
    codes.push(code)
  }
  return codes.join(' ')
}

/** ASCII 数值序列 → 文本；支持空白或逗号分隔，数值须在 0-127 */
export function asciiDecode(text: string): string {
  const trimmed = text.trim()
  if (!trimmed) return ''
  const parts = trimmed.split(/[\s,]+/).filter(Boolean)
  let out = ''
  for (const part of parts) {
    if (!/^\d+$/.test(part)) throw new Error(`非法 ASCII 数值：${part}`)
    const code = Number(part)
    if (code > 127) throw new Error(`ASCII 数值超出范围（0-127）：${part}`)
    out += String.fromCharCode(code)
  }
  return out
}

/* ------------------------------------------------------------------ */
/* 时间戳与日期                                                        */
/* ------------------------------------------------------------------ */

const pad = (value: number, length = 2): string => String(value).padStart(length, '0')

/** 毫秒时间戳 → YYYY-MM-DD HH:mm:ss.SSS */
export function timestampToDate(ms: number, utc = false): string {
  if (!Number.isFinite(ms)) throw new Error('时间戳必须是有限数字')
  const date = new Date(ms)
  if (Number.isNaN(date.getTime())) throw new Error('时间戳超出合法范围')

  const year = utc ? date.getUTCFullYear() : date.getFullYear()
  const month = utc ? date.getUTCMonth() : date.getMonth()
  const day = utc ? date.getUTCDate() : date.getDate()
  const hour = utc ? date.getUTCHours() : date.getHours()
  const minute = utc ? date.getUTCMinutes() : date.getMinutes()
  const second = utc ? date.getUTCSeconds() : date.getSeconds()
  const millis = utc ? date.getUTCMilliseconds() : date.getMilliseconds()
  return `${pad(year, 4)}-${pad(month + 1)}-${pad(day)} ${pad(hour)}:${pad(minute)}:${pad(second)}.${pad(millis, 3)}`
}

/** YYYY-MM-DD HH:mm:ss[.SSS] → 毫秒时间戳 */
export function dateToTimestamp(dateStr: string, utc = false): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?$/.exec(dateStr.trim())
  if (!match) throw new Error('日期格式不正确，应为 YYYY-MM-DD HH:mm:ss[.SSS]')

  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const hour = Number(match[4])
  const minute = Number(match[5])
  const second = Number(match[6])
  const millis = Number((match[7] ?? '0').padEnd(3, '0'))

  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) {
    throw new Error('日期数值超出合法范围')
  }

  const ts = utc
    ? Date.UTC(year, month - 1, day, hour, minute, second, millis)
    : new Date(year, month - 1, day, hour, minute, second, millis).getTime()
  if (Number.isNaN(ts)) throw new Error('日期值不合法')

  // 回读校验，避免 JS 自动进位（例如 2 月 30 日被算成 3 月 2 日）
  const check = new Date(ts)
  const valid = utc
    ? check.getUTCFullYear() === year && check.getUTCMonth() === month - 1 && check.getUTCDate() === day
    : check.getFullYear() === year && check.getMonth() === month - 1 && check.getDate() === day
  if (!valid) throw new Error('日期值不合法')
  return ts
}

export type TimestampUnit = 'auto' | 's' | 'ms'

/** 解析用户输入的时间戳为毫秒；auto 模式按位数自动识别秒 / 毫秒 / 微秒 / 纳秒 */
export function parseTimestampInput(raw: string, unit: TimestampUnit = 'auto'): number {
  const trimmed = raw.trim()
  if (!trimmed) throw new Error('请输入时间戳')
  if (!/^-?\d+(?:\.\d+)?$/.test(trimmed)) throw new Error('时间戳必须是数字')
  const num = Number(trimmed)
  if (!Number.isFinite(num)) throw new Error('时间戳必须是有限数字')
  let ms: number
  if (unit === 's') ms = num * 1000
  else if (unit === 'ms') ms = num
  else {
    const abs = Math.abs(num)
    // 主流时间戳工具通用的按位数自动识别：10 位秒、13 位毫秒、16 位微秒、19 位纳秒
    if (abs < 1e11) ms = num * 1000
    else if (abs < 1e14) ms = num
    else if (abs < 1e17) ms = num / 1e3
    else ms = num / 1e6
  }
  if (!Number.isFinite(ms) || Math.abs(ms) > 8.64e15) throw new Error('时间戳超出合法范围（约 ±27 万年）')
  return ms
}

/** 毫秒时间戳 → ISO 8601 字符串（UTC） */
export function timestampToISO(ms: number): string {
  const d = new Date(ms)
  if (Number.isNaN(d.getTime())) throw new Error('时间戳超出合法范围')
  return d.toISOString()
}

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

/** 毫秒时间戳 → 星期几 */
export function weekdayLabel(ms: number, utc = false): string {
  const d = new Date(ms)
  const day = utc ? d.getUTCDay() : d.getDay()
  return WEEKDAYS[day] ?? ''
}

/** 相对时间描述，例如「3 小时前」「2 天后」 */
export function relativeTime(ms: number, now: number = Date.now()): string {
  const diff = now - ms
  const abs = Math.abs(diff)
  const future = diff < 0
  const suffix = future ? '后' : '前'
  if (abs < 1000) return '刚刚'
  const units: [number, string][] = [
    [365 * 24 * 3600 * 1000, '年'],
    [30 * 24 * 3600 * 1000, '个月'],
    [24 * 3600 * 1000, '天'],
    [3600 * 1000, '小时'],
    [60 * 1000, '分钟'],
    [1000, '秒'],
  ]
  for (const [span, name] of units) {
    if (abs >= span) {
      const n = Math.floor(abs / span)
      return `${n} ${name}${suffix}`
    }
  }
  return '刚刚'
}

/** 毫秒时间戳 → datetime-local 控件值（YYYY-MM-DDTHH:mm:ss.SSS），按本地或 UTC 展示 */
export function toDateTimeLocal(ms: number, utc = false): string {
  return timestampToDate(ms, utc).replace(' ', 'T')
}

/** 把 datetime-local 的值（可能省略秒/毫秒）规范化为 dateToTimestamp 可接受的格式 */
export function normalizeDateTimeInput(s: string): string {
  const t = s.trim().replace(' ', 'T')
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(t)) return `${t}:00.000`
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(t)) return `${t}.000`
  return t
}

/** 常用固定 UTC 偏移时区（不随夏令时变化） */
export interface TimeZonePreset {
  id: string
  /** 相对 UTC 的小时偏移 */
  offset: number
  /** 简短名称，例如 UTC+8 */
  name: string
  /** 代表地区 */
  city: string
}

export const COMMON_TIMEZONES: TimeZonePreset[] = [
  { id: 'utc0', offset: 0, name: 'UTC+0', city: '伦敦' },
  { id: 'utc8', offset: 8, name: 'UTC+8', city: '北京' },
  { id: 'utc3', offset: 3, name: 'UTC+3', city: '莫斯科' },
  { id: 'utc-5', offset: -5, name: 'UTC-5', city: '纽约' },
]

/** 毫秒时间戳 → 指定固定 UTC 偏移下的 YYYY-MM-DD HH:mm:ss.SSS */
export function timestampToDateInZone(ms: number, offsetHours: number): string {
  if (!Number.isFinite(ms) || !Number.isFinite(offsetHours)) throw new Error('时间戳必须是有限数字')
  const d = new Date(ms + offsetHours * 3600 * 1000)
  if (Number.isNaN(d.getTime())) throw new Error('时间戳超出合法范围')
  return `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}.${pad(d.getUTCMilliseconds(), 3)}`
}

/** 指定固定 UTC 偏移下的星期几 */
export function weekdayLabelInZone(ms: number, offsetHours: number): string {
  return WEEKDAYS[new Date(ms + offsetHours * 3600 * 1000).getUTCDay()] ?? ''
}

/** 固定偏移与本地时区相差的小时数短描述，例如「与本地一致」「慢 8h」 */
export function zoneDiffLabel(offsetHours: number): string {
  const localOffset = -new Date().getTimezoneOffset() / 60
  const diff = offsetHours - localOffset
  if (Math.abs(diff) < 1e-6) return '与本地一致'
  const abs = Math.abs(diff)
  const text = Number.isInteger(abs) ? String(abs) : String(Math.round(abs * 10) / 10)
  return `${diff > 0 ? '快' : '慢'} ${text}h`
}

/** 当前时区名称，例如 Asia/Shanghai (UTC+08:00) */
export function timezoneLabel(): string {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '本地时区'
  const offsetMin = -new Date().getTimezoneOffset()
  const sign = offsetMin >= 0 ? '+' : '-'
  const abs = Math.abs(offsetMin)
  const h = Math.floor(abs / 60)
  const m = abs % 60
  return `${tz} (UTC${sign}${pad(h)}${m ? ':' + pad(m) : ''})`
}

/* ------------------------------------------------------------------ */
/* JWT                                                                 */
/* ------------------------------------------------------------------ */

/** JWT 时间声明状态 */
export interface JWTTimeInfo {
  label: string
  value: number
  status: string
}

/** JWT 解析结果（仅解码，不验签） */
export interface JWTInfo {
  header: unknown
  payload: unknown
  signature: string
  times: JWTTimeInfo[]
}

/** Base64URL 片段解码为文本 */
function decodeBase64Url(segment: string, label: string): string {
  const padded = segment.replace(/-/g, '+').replace(/_/g, '/')
    + '='.repeat((4 - (segment.length % 4)) % 4)
  try {
    const binary = atob(padded)
    return new TextDecoder('utf-8', { fatal: true }).decode(
      Uint8Array.from(binary, (ch) => ch.charCodeAt(0)),
    )
  } catch {
    throw new Error(`JWT ${label} 不是合法的 Base64URL 文本`)
  }
}

/** 解码并校验某个 JWT 片段必须是 JSON 对象 */
function decodeJsonObject(segment: string, label: string): Record<string, unknown> {
  const text = decodeBase64Url(segment, label)
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw new Error(`JWT ${label} 不是合法的 JSON`)
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`JWT ${label} 必须是 JSON 对象`)
  }
  return value as Record<string, unknown>
}

/**
 * 解析 JWT（三段式），仅做解码与时间状态分析，不校验签名。
 */
export function analyzeJWT(token: string): JWTInfo {
  const parts = token.trim().split('.')
  if (parts.length !== 3) throw new Error('JWT 必须由三段组成：header.payload.signature')
  const [headerSeg, payloadSeg, signature] = parts
  if (!headerSeg || !payloadSeg) throw new Error('JWT 的 header 与 payload 不能为空')
  if (!/^[A-Za-z0-9_-]+$/.test(headerSeg)) throw new Error('JWT header 不是合法的 Base64URL')
  if (!/^[A-Za-z0-9_-]+$/.test(payloadSeg)) throw new Error('JWT payload 不是合法的 Base64URL')
  if (signature && !/^[A-Za-z0-9_-]+$/.test(signature)) {
    throw new Error('JWT signature 不是合法的 Base64URL')
  }

  const header: unknown = decodeJsonObject(headerSeg, 'header')
  const payload = decodeJsonObject(payloadSeg, 'payload')

  const now = Date.now() / 1000
  const times: JWTTimeInfo[] = []
  const add = (label: string, statusFor: (value: number) => string): void => {
    const raw = payload[label]
    if (typeof raw === 'number' && Number.isFinite(raw)) {
      times.push({ label, value: raw, status: statusFor(raw) })
    }
  }
  add('iat', (value) => (value > now ? '签发时间在未来' : '已签发'))
  add('nbf', (value) => (value > now ? '尚未生效' : '已到生效时间'))
  add('exp', (value) => (value < now ? '已过期' : '未到过期时间'))

  return { header, payload, signature, times }
}

/* ------------------------------------------------------------------ */
/* 哈希                                                                */
/* ------------------------------------------------------------------ */

export type HashAlgorithm = 'MD5' | 'SHA-1' | 'SHA-256' | 'SHA-512'

/**
 * 纯 JS 实现的 MD5（Web Crypto 不支持）。
 * 输入为待摘要的 UTF-8 字节，输出 32 位小写十六进制。
 */
function md5Bytes(bytes: Uint8Array): string {
  const len = bytes.length
  const bitLen = len * 8
  const zeroPad = (56 - ((len + 1) % 64) + 64) % 64
  const total = len + 1 + zeroPad + 8
  const buffer = new Uint8Array(total)
  buffer.set(bytes)
  buffer[len] = 0x80
  const view = new DataView(buffer.buffer)
  view.setUint32(total - 8, bitLen >>> 0, true)
  view.setUint32(total - 4, Math.floor(bitLen / 0x100000000), true)

  const shifts = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
  ]
  const constants = new Uint32Array(64)
  for (let i = 0; i < 64; i++) {
    constants[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0
  }

  let a0 = 0x67452301
  let b0 = 0xefcdab89
  let c0 = 0x98badcfe
  let d0 = 0x10325476
  const words = new Uint32Array(16)

  for (let offset = 0; offset < total; offset += 64) {
    for (let i = 0; i < 16; i++) words[i] = view.getUint32(offset + i * 4, true)
    let a = a0
    let b = b0
    let c = c0
    let d = d0
    for (let i = 0; i < 64; i++) {
      let f: number
      let g: number
      if (i < 16) {
        f = (b & c) | (~b & d)
        g = i
      } else if (i < 32) {
        f = (d & b) | (~d & c)
        g = (5 * i + 1) % 16
      } else if (i < 48) {
        f = b ^ c ^ d
        g = (3 * i + 5) % 16
      } else {
        f = c ^ (b | ~d)
        g = (7 * i) % 16
      }
      f = (f + a + constants[i] + words[g]) >>> 0
      a = d
      d = c
      c = b
      b = (b + (((f << shifts[i]) | (f >>> (32 - shifts[i]))) >>> 0)) >>> 0
    }
    a0 = (a0 + a) >>> 0
    b0 = (b0 + b) >>> 0
    c0 = (c0 + c) >>> 0
    d0 = (d0 + d) >>> 0
  }

  const out = new Uint8Array(16)
  const outView = new DataView(out.buffer)
  outView.setUint32(0, a0, true)
  outView.setUint32(4, b0, true)
  outView.setUint32(8, c0, true)
  outView.setUint32(12, d0, true)
  return Array.from(out).map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** 按原始 UTF-8 文本计算摘要，返回小写十六进制 */
export async function hashDigest(text: string, algo: HashAlgorithm): Promise<string> {
  const data = new Uint8Array(new TextEncoder().encode(text))
  if (algo === 'MD5') return md5Bytes(data)

  if (typeof crypto === 'undefined' || !crypto.subtle) {
    throw new Error('当前环境不支持 Web Crypto API，无法计算哈希')
  }
  try {
    const buffer = await crypto.subtle.digest(algo, data)
    return Array.from(new Uint8Array(buffer))
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('')
  } catch {
    throw new Error(`哈希算法 ${algo} 计算失败`)
  }
}
