import { minify, parseJSON } from './json'

/**
 * 光标位于 `{` / `[` 之后（允许中间有空白/换行）时，取出从该括号开始的完整子 JSON。
 * 括号匹配会跳过字符串内容（含转义），返回包含首尾括号的原文；匹配不到返回 null。
 */
export function extractSubJSON(doc: string, cursor: number): string | null {
  let start = Math.min(cursor, doc.length) - 1
  while (start >= 0 && /\s/.test(doc[start])) start--
  if (start < 0) return null
  const open = doc[start]
  if (open !== '{' && open !== '[') return null
  const close = open === '{' ? '}' : ']'

  let depth = 0
  let inStr = false
  let quote = ''
  let escaped = false
  for (let i = start; i < doc.length; i++) {
    const c = doc[i]
    if (inStr) {
      if (escaped) escaped = false
      else if (c === '\\') escaped = true
      else if (c === quote) inStr = false
      continue
    }
    if (c === '"' || c === "'") { inStr = true; quote = c; continue }
    if (c === '/') {
      // 跳过 // 行注释与 /* */ 块注释里的括号
      if (doc[i + 1] === '/') {
        const nl = doc.indexOf('\n', i + 2)
        i = nl < 0 ? doc.length : nl
        continue
      }
      if (doc[i + 1] === '*') {
        const end = doc.indexOf('*/', i + 2)
        i = end < 0 ? doc.length : end + 1
        continue
      }
    }
    if (c === open) depth++
    else if (c === close) {
      depth--
      if (depth === 0) return doc.slice(start, i + 1)
    }
  }
  return null
}

/**
 * 文本级压缩：跳过字符串内部内容，删除字符串外的空白与行注释、块注释。
 * 仅在容错解析也失败时作为兜底，保证复制出去的永远是单行文本。
 */
function compactJSONText(text: string): string {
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
    if (/\s/.test(c)) { i++; continue }
    if (c === '/' && text[i + 1] === '/') {
      const nl = text.indexOf('\n', i + 2)
      i = nl < 0 ? text.length : nl + 1
      continue
    }
    if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2)
      i = end < 0 ? text.length : end + 2
      continue
    }
    out += c
    i++
  }
  return out
}

/**
 * 把取出的子 JSON 原文压缩成单行字符串。
 * 优先走容错解析 + 序列化（顺带去注释/单引号/尾逗号，且保大整数精度）；
 * 解析失败时退回文本级压缩。
 */
export function minifySubJSON(text: string): string {
  const result = parseJSON(text)
  return result.ok ? minify(result.value) : compactJSONText(text)
}
