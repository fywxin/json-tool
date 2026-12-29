/**
 * JSON 核心处理：容错解析、保精度格式化、压缩、转义、JSONPath。
 * 全部为纯函数，方便测试与复用。
 */

export interface ParseFix {
  from: number
  to: number
  text: string
}

export interface ParseResult {
  ok: boolean
  value?: unknown
  error?: { message: string; line: number; col: number; pos: number }
  fixes: ParseFix[]
  /** 原文中的大整数（超出 2^53）按原样保留的文本片段 */
  raw?: string
}

/** 带位置信息的数字占位，用于保精度 */
type BigIntPlaceholder = { __bigint_raw__: string }

const isBigIntPlaceholder = (v: unknown): v is BigIntPlaceholder =>
  !!v && typeof v === 'object' && '__bigint_raw__' in (v as object)

/** 取出大整数的原文；不是大整数则返回 null */
export function bigIntRaw(v: unknown): string | null {
  return isBigIntPlaceholder(v) ? v.__bigint_raw__ : null
}

/** 超出 2^53 的整数在原文里出现时，用带标记的字符串占位，避免 JSON.parse 丢精度 */
const BIG_MARK = '__WB_BIGINT_'
const BIG_INDEX_RE = /^\d+$/

function protectBigInts(text: string): { text: string; raws: string[] } {
  const raws: string[] = []
  let out = ''
  let i = 0
  let inStr = false
  let quote = ''
  while (i < text.length) {
    const c = text[i]
    if (inStr) {
      out += c
      if (c === '\\') { out += text[i + 1] ?? ''; i += 2; continue }
      if (c === quote) inStr = false
      i++
      continue
    }
    if (c === '"' || c === "'") { inStr = true; quote = c; out += c; i++; continue }
    if (c === '-' || (c >= '0' && c <= '9')) {
      const start = i
      if (c === '-') i++
      while (i < text.length && text[i] >= '0' && text[i] <= '9') i++
      const token = text.slice(start, i)
      // 小数/指数不当作大整数；只处理十进制整数且绝对值 >= 2^53
      const isInt = text[i] !== '.' && text[i] !== 'e' && text[i] !== 'E'
      if (isInt && token !== '-' && Math.abs(Number(token)) >= 9007199254740992) {
        out += '"' + BIG_MARK + raws.length + '__"'
        raws.push(token)
        continue
      }
      out += token
      continue
    }
    out += c
    i++
  }
  return { text: out, raws }
}

function bigIndex(v: unknown): number {
  if (typeof v !== 'string' || !v.startsWith(BIG_MARK) || !v.endsWith('__')) return -1
  const mid = v.slice(BIG_MARK.length, -2)
  return BIG_INDEX_RE.test(mid) ? Number(mid) : -1
}

/** 把占位字符串还原成大整数占位对象（原地修改，避免额外深拷贝） */
function restoreBigInts(value: unknown, raws: string[]): void {
  if (!raws.length || !value || typeof value !== 'object') return
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const idx = bigIndex(value[i])
      if (idx >= 0) value[i] = { __bigint_raw__: raws[idx] }
      else restoreBigInts(value[i], raws)
    }
  } else {
    const obj = value as Record<string, unknown>
    for (const k of Object.keys(obj)) {
      const idx = bigIndex(obj[k])
      if (idx >= 0) obj[k] = { __bigint_raw__: raws[idx] }
      else restoreBigInts(obj[k], raws)
    }
  }
}

/** 序列化时把大整数占位对象还原成裸数字原文 */
const BIG_SERIALIZE_MARK = BIG_MARK + 'R'
const BIG_SERIALIZE_RE = new RegExp('"' + BIG_SERIALIZE_MARK + '(-?\\d+)__"', 'g')

function serialize(value: unknown, indent?: number | '\t'): string {
  const json = JSON.stringify(value, (_k, v) => isBigIntPlaceholder(v) ? BIG_SERIALIZE_MARK + v.__bigint_raw__ + '__' : v,
    indent === '\t' ? '\t' : indent)
  return json.replace(BIG_SERIALIZE_RE, '$1')
}

/**
 * 容错解析：依次尝试标准 JSON → 修复常见不规范写法。
 * strict=true 时只做标准解析。
 */
export function parseJSON(input: string, strict = false): ParseResult {
  const text = input.trim()
  if (!text) return { ok: false, error: { message: '内容为空', line: 1, col: 1, pos: 0 }, fixes: [] }

  const direct = tryParse(text)
  if (direct.ok) return direct
  if (strict) return direct

  // 依次尝试修复策略，累积修复记录。
  // 注意：这里只记策略名与长度变化，绝不保存整份候选文本——
  // 大 JSON 不规范时，每个策略都会产生一份完整字符串，5 份副本会吃掉几十 MB 内存。
  let candidate = text
  const fixes: ParseFix[] = []
  const strategies: Array<[string, (s: string) => string]> = [
    ['去注释', stripComments],
    ['单引号转双引号', singleToDouble],
    ['裸键加引号', quoteKeys],
    ['去尾逗号', removeTrailingCommas],
    ['补全括号', closeBrackets],
  ]
  for (const [name, fn] of strategies) {
    const next = fn(candidate)
    if (next !== candidate) {
      fixes.push({ from: 0, to: candidate.length, text: name })
      candidate = next
    }
  }
  const repaired = tryParse(candidate)
  if (repaired.ok) {
    return { ...repaired, fixes }
  }
  // 修复后仍失败，返回原始错误（定位到原文）
  return direct
}

function tryParse(text: string): ParseResult {
  try {
    const protectedText = protectBigInts(text)
    const value = JSON.parse(protectedText.text)
    restoreBigInts(value, protectedText.raws)
    return { ok: true, value, fixes: [] }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    const posMatch = msg.match(/position\s+(\d+)/i)
    const pos = posMatch ? Math.min(Number(posMatch[1]), text.length) : 0
    // 手动统计行列，避免 slice + split 为大文本创建大数组
    let line = 1
    let lastBreak = -1
    for (let i = 0; i < pos; i++) {
      if (text.charCodeAt(i) === 10) { line++; lastBreak = i }
    }
    const col = pos - lastBreak
    return { ok: false, error: { message: msg, line, col, pos }, fixes: [] }
  }
}

/** 去掉行注释与块注释（跳过字符串内部） */
function stripComments(s: string): string {
  let out = ''
  let inStr = false
  let quote = ''
  let i = 0
  while (i < s.length) {
    const c = s[i]
    if (inStr) {
      out += c
      if (c === '\\' && i + 1 < s.length) { out += s[i + 1]; i += 2; continue }
      if (c === quote) inStr = false
      i++
      continue
    }
    if (c === '"' || c === "'") { inStr = true; quote = c; out += c; i++; continue }
    if (c === '/' && s[i + 1] === '/') {
      while (i < s.length && s[i] !== '\n') i++
      continue
    }
    if (c === '/' && s[i + 1] === '*') {
      i += 2
      while (i < s.length && !(s[i] === '*' && s[i + 1] === '/')) i++
      i += 2
      continue
    }
    out += c
    i++
  }
  return out
}

/** 单引号字符串 → 双引号（跳过已用双引号的） */
function singleToDouble(s: string): string {
  let out = ''
  let i = 0
  while (i < s.length) {
    const c = s[i]
    if (c === "'") {
      out += '"'
      i++
      while (i < s.length) {
        const ch = s[i]
        if (ch === '\\') { out += ch + s[i + 1]; i += 2; continue }
        if (ch === "'") { out += '"'; i++; break }
        if (ch === '"') { out += '\\"'; i++; continue }
        out += ch
        i++
      }
      continue
    }
    out += c
    i++
  }
  return out
}

/** 给裸属性名加引号：匹配 { 或 , 后跟标识符 + : */
function quoteKeys(s: string): string {
  return s.replace(/([{,]\s*)([A-Za-z_$][\w$]*)(\s*:)/g, (_m, pre, key, colon) => {
    // 跳过 true/false/null（它们是值不是键，但此处后面跟 : 必为键）
    return `${pre}"${key}"${colon}`
  })
}

/** 去掉尾逗号：, } 或 , ] → } / ] */
function removeTrailingCommas(s: string): string {
  let out = ''
  let inStr = false
  let quote = ''
  let i = 0
  while (i < s.length) {
    const c = s[i]
    if (inStr) {
      out += c
      if (c === '\\' && i + 1 < s.length) { out += s[i + 1]; i += 2; continue }
      if (c === quote) inStr = false
      i++
      continue
    }
    if (c === '"' || c === "'") { inStr = true; quote = c; out += c; i++; continue }
    if (c === ',') {
      let j = i + 1
      while (j < s.length && /\s/.test(s[j])) j++
      if (s[j] === '}' || s[j] === ']') { i++; continue }
    }
    out += c
    i++
  }
  return out
}

/** 补全缺失的 } 和 ] */
function closeBrackets(s: string): string {
  const stack: string[] = []
  let inStr = false
  let quote = ''
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (inStr) {
      if (c === '\\') { i++; continue }
      if (c === quote) inStr = false
      continue
    }
    if (c === '"' || c === "'") { inStr = true; quote = c; continue }
    if (c === '{' || c === '[') stack.push(c)
    else if (c === '}' || c === ']') stack.pop()
  }
  let out = s
  while (stack.length) {
    const b = stack.pop()
    out += b === '{' ? '}' : b === '[' ? ']' : ''
  }
  return out
}

/** 将值序列化为带缩进的 JSON 字符串（支持自定义缩进） */
export function stringify(value: unknown, indent: number | '\t' = 2): string {
  return serialize(value, indent)
}

/** 压缩为一行 */
export function minify(value: unknown): string {
  return serialize(value)
}

/** 转义为可嵌入代码的字符串字面量："{\"a\":1}" */
export function escapeJSON(value: unknown, unicode = false): string {
  let s = minify(value)
  if (unicode) s = s.replace(/[\u007f-\uffff]/g, (c) => {
    const code = c.charCodeAt(0)
    if (code > 0xffff) {
      const cp = code - 0x10000
      return '\\u' + ((cp >> 10) + 0xd800).toString(16) + '\\u' + ((cp & 0x3ff) + 0xdc00).toString(16)
    }
    return '\\u' + code.toString(16).padStart(4, '0')
  })
  return JSON.stringify(s)
}

/** 去转义：输入是被转义的 JSON 字符串，还原为对象 */
export function unescapeJSON(input: string): ParseResult {
  const text = input.trim()
  try {
    // 若整体是带引号的字符串字面量，先 JSON.parse 得到内部文本
    let inner: string
    if (text.startsWith('"')) {
      inner = JSON.parse(text) as string
    } else {
      inner = text
    }
    return parseJSON(inner)
  } catch (e) {
    return { ok: false, error: { message: e instanceof Error ? e.message : String(e), line: 1, col: 1, pos: 0 }, fixes: [] }
  }
}

/**
 * 估算 UTF-8 字节数。
 * 不用 TextEncoder.encode()，避免为大文本分配一整个 Uint8Array 副本。
 */
export function byteSize(s: string): number {
  let n = 0
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    if (c < 0x80) n += 1
    else if (c < 0x800) n += 2
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) { n += 4; i++ }
    else n += 3
  }
  return n
}

/** 统计行数（循环计数，避免 split 产生大数组） */
export function lineCount(s: string): number {
  if (!s) return 0
  let n = 1
  for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) === 10) n++
  return n
}

/** 统计 JSON 树中的节点数（不含根）与最大层数 */
export function treeStats(value: unknown): { nodes: number; depth: number } {
  let nodes = 0
  let maxDepth = 0
  const walk = (v: unknown, depth: number) => {
    if (v === null || typeof v !== 'object') return
    if (isBigIntPlaceholder(v)) return
    if (Array.isArray(v)) {
      for (const item of v) { nodes++; maxDepth = Math.max(maxDepth, depth); walk(item, depth + 1) }
    } else {
      for (const key of Object.keys(v as object)) { nodes++; maxDepth = Math.max(maxDepth, depth); walk((v as Record<string, unknown>)[key], depth + 1) }
    }
  }
  walk(value, 1)
  // 节点数含根节点自身；层数按“容器 + 内容”计算，根算 1 层
  return { nodes: nodes + 1, depth: maxDepth + 1 }
}

export { isBigIntPlaceholder }
