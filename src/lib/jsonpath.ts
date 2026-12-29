/**
 * 轻量 JSONPath 实现，支持：
 *   $.a.b          属性
 *   $['a']         括号属性
 *   $[0] $[*]      下标 / 通配
 *   $[-1]          倒数
 *   $[0:5] $[1:5:2] 切片
 *   $..id          递归下降
 *   $[?(@.x>100 && @.y)]  过滤（== != > < >= <= =~ length）
 * 返回匹配节点的路径数组（每个路径是 (string|number)[]）。
 */

export type Path = Array<string | number>

interface Segment {
  kind: 'root' | 'prop' | 'wild' | 'index' | 'slice' | 'recursive' | 'filter'
  prop?: string
  index?: number
  start?: number
  end?: number
  step?: number
  expr?: string
}

export function pathToString(path: Path): string {
  let s = '$'
  for (const p of path) {
    if (typeof p === 'number') s += `[${p}]`
    else if (/^[A-Za-z_$][\w$]*$/.test(p)) s += `.${p}`
    else s += `[${JSON.stringify(p)}]`
  }
  return s
}

/** 解析 JSONPath 字符串为 segments，失败抛错 */
export function parseJSONPath(input: string): Segment[] {
  let s = input.trim()
  if (!s.startsWith('$')) s = '$' + s
  const segs: Segment[] = [{ kind: 'root' }]
  let i = 1
  while (i < s.length) {
    const c = s[i]
    if (c === '.') {
      if (s[i + 1] === '.') {
        i += 2
        const name = readIdentifier(s, i)
        if (!name) throw new Error('.. 后面需要属性名或 *')
        segs.push({ kind: 'recursive', prop: name.value === '*' ? undefined : name.value, ...(name.value === '*' ? { kind: 'recursive' } : {}) })
        i = name.end
      } else {
        i++
        const name = readIdentifier(s, i)
        if (!name) throw new Error('. 后面需要属性名')
        segs.push({ kind: name.value === '*' ? 'wild' : 'prop', ...(name.value === '*' ? {} : { prop: name.value }) })
        i = name.end
      }
    } else if (c === '[') {
      const close = findBracket(s, i)
      if (close < 0) throw new Error('缺少 ]')
      const inner = s.slice(i + 1, close).trim()
      segs.push(parseBracket(inner))
      i = close + 1
    } else {
      throw new Error(`无法识别 ${JSON.stringify(c)}`)
    }
  }
  return segs
}

function readIdentifier(s: string, i: number): { value: string; end: number } | null {
  if (s[i] === '*') return { value: '*', end: i + 1 }
  if (s[i] === '[') return null
  const m = s.slice(i).match(/^[A-Za-z_$][\w$]*/)
  if (m) return { value: m[0], end: i + m[0].length }
  const q = s[i]
  if (q === '"' || q === "'") {
    let j = i + 1
    let out = ''
    while (j < s.length && s[j] !== q) {
      if (s[j] === '\\') { out += s[j + 1]; j += 2; continue }
      out += s[j]; j++
    }
    if (j >= s.length) throw new Error('字符串缺少结束引号')
    return { value: out, end: j + 1 }
  }
  return null
}

function findBracket(s: string, start: number): number {
  let depth = 0
  let inStr = false
  let quote = ''
  for (let i = start; i < s.length; i++) {
    const c = s[i]
    if (inStr) {
      if (c === '\\') { i++; continue }
      if (c === quote) inStr = false
      continue
    }
    if (c === '"' || c === "'") { inStr = true; quote = c; continue }
    if (c === '[') depth++
    else if (c === ']') { depth--; if (depth === 0) return i }
  }
  return -1
}

function parseBracket(inner: string): Segment {
  if (inner.startsWith('?(') && inner.endsWith(')')) {
    return { kind: 'filter', expr: inner.slice(2, -1).trim() }
  }
  if (inner === '*') return { kind: 'wild' }
  if (inner.startsWith("'") && inner.endsWith("'")) return { kind: 'prop', prop: inner.slice(1, -1) }
  if (inner.startsWith('"') && inner.endsWith('"')) return { kind: 'prop', prop: inner.slice(1, -1) }
  if (inner.includes(':')) {
    const [a, b, c] = inner.split(':')
    return {
      kind: 'slice',
      start: a === '' ? undefined : Number(a),
      end: b === '' ? undefined : Number(b),
      step: c === '' || c === undefined ? undefined : Number(c),
    }
  }
  const n = Number(inner)
  if (!Number.isNaN(n)) return { kind: 'index', index: n }
  return { kind: 'prop', prop: inner }
}

/** 取值：undefined 表示不存在 */
function getChild(obj: unknown, key: string | number): unknown {
  if (obj == null) return undefined
  if (Array.isArray(obj)) {
    if (typeof key === 'number') return obj[key >= 0 ? key : obj.length + key]
    if (key === 'length') return obj.length
    return undefined
  }
  if (typeof obj === 'object') return (obj as Record<string, unknown>)[String(key)]
  return undefined
}

function keysOf(obj: unknown): Array<string | number> {
  if (Array.isArray(obj)) return obj.map((_, i) => i)
  if (obj && typeof obj === 'object') return Object.keys(obj as object)
  return []
}

function evalFilter(expr: string, ctx: unknown): boolean {
  // 支持 && / || 连接的简单条件
  const ors = splitTop(expr, '||')
  if (ors.length > 1) return ors.some((e) => evalFilter(e, ctx))
  const ands = splitTop(expr, '&&')
  if (ands.length > 1) return ands.every((e) => evalFilter(e, ctx))
  const m = expr.match(/^@\s*(?:\.([\w$]+)|\['([^']+)'\])\s*(?:)\)?$/)
  if (m) {
    const key = m[1] || m[2]
    return !!getChild(ctx, key)
  }
  const cmp = expr.match(/^@\s*(?:\.([\w$]+)|\['([^']+)'\])\s*(==|!=|>=|<=|>|<|=~)\s*(.+)$/)
  if (cmp) {
    const key = cmp[1] || cmp[2]
    const op = cmp[3]
    let rhs = cmp[4].trim()
    const left = getChild(ctx, key)
    if (op === '=~') {
      const rm = rhs.match(/^\/(.*)\/([gimsuy]*)$/)
      if (!rm) return false
      try { return new RegExp(rm[1], rm[2]).test(String(left)) } catch { return false }
    }
    if (rhs === 'true') rhs = 'true'
    else if (rhs === 'false') rhs = 'false'
    else if (rhs === 'null') rhs = 'null'
    let expected: unknown = rhs
    if (/^-?\d+(\.\d+)?$/.test(rhs)) expected = Number(rhs)
    else if ((rhs.startsWith('"') && rhs.endsWith('"')) || (rhs.startsWith("'") && rhs.endsWith("'"))) expected = rhs.slice(1, -1)
    else if (rhs === 'true') expected = true
    else if (rhs === 'false') expected = false
    else if (rhs === 'null') expected = null
    switch (op) {
      case '==': return left === expected
      case '!=': return left !== expected
      case '>': return (left as number) > (expected as number)
      case '<': return (left as number) < (expected as number)
      case '>=': return (left as number) >= (expected as number)
      case '<=': return (left as number) <= (expected as number)
    }
  }
  const lenMatch = expr.match(/^@\.([\w$]+)\.length\s*(==|!=|>=|<=|>|<)\s*(\d+)$/)
  if (lenMatch) {
    const v = getChild(ctx, lenMatch[1])
    const len = Array.isArray(v) ? v.length : typeof v === 'string' ? v.length : undefined
    if (len === undefined) return false
    const n = Number(lenMatch[3])
    switch (lenMatch[2]) {
      case '==': return len === n
      case '!=': return len !== n
      case '>': return len > n
      case '<': return len < n
      case '>=': return len >= n
      case '<=': return len <= n
    }
  }
  return false
}

function splitTop(expr: string, sep: string): string[] {
  const parts: string[] = []
  let depth = 0
  let inStr = false
  let quote = ''
  let buf = ''
  for (let i = 0; i < expr.length; i++) {
    const c = expr[i]
    if (inStr) {
      buf += c
      if (c === '\\') { buf += expr[++i]; continue }
      if (c === quote) inStr = false
      continue
    }
    if (c === '"' || c === "'") { inStr = true; quote = c; buf += c; continue }
    if (c === '(') depth++
    else if (c === ')') depth--
    if (c === sep && depth === 0) { parts.push(buf.trim()); buf = ''; continue }
    buf += c
  }
  parts.push(buf.trim())
  return parts.filter(Boolean)
}

/** 执行 JSONPath，返回匹配路径 */
export function queryPaths(root: unknown, path: string): Path[] {
  const segs = parseJSONPath(path)
  let current: Path[] = [[]]
  for (const seg of segs) {
    const next: Path[] = []
    if (seg.kind === 'root') continue
    for (const p of current) {
      const obj = getAt(root, p)
      if (seg.kind === 'prop') {
        if (getChild(obj, seg.prop!) !== undefined) next.push([...p, seg.prop!])
      } else if (seg.kind === 'wild') {
        for (const k of keysOf(obj)) next.push([...p, k])
      } else if (seg.kind === 'index') {
        const arr = obj
        if (Array.isArray(arr)) {
          const idx = seg.index! < 0 ? arr.length + seg.index! : seg.index!
          if (idx >= 0 && idx < arr.length) next.push([...p, idx])
        } else if (obj && typeof obj === 'object' && seg.index! in (obj as object)) {
          next.push([...p, seg.index!])
        }
      } else if (seg.kind === 'slice') {
        if (Array.isArray(obj)) {
          const len = obj.length
          const step = seg.step ?? 1
          if (step === 0) throw new Error('切片的步长不能为 0')
          let start = seg.start ?? (step > 0 ? 0 : len - 1)
          let end = seg.end ?? (step > 0 ? len : -1)
          if (start < 0) start += len
          if (end < 0) end += len
          for (let i = start; step > 0 ? i < end : i > end; i += step) {
            if (i >= 0 && i < len) next.push([...p, i])
          }
        }
      } else if (seg.kind === 'recursive') {
        const walk = (o: unknown, base: Path) => {
          if (o == null || typeof o !== 'object') return
          for (const k of keysOf(o)) {
            const childPath = [...base, k]
            if (seg.prop === undefined || k === seg.prop) next.push(childPath)
            walk(getChild(o, k), childPath)
          }
        }
        walk(obj, p)
      } else if (seg.kind === 'filter') {
        if (Array.isArray(obj)) {
          obj.forEach((item, idx) => { if (evalFilter(seg.expr!, item)) next.push([...p, idx]) })
        } else if (obj && typeof obj === 'object') {
          for (const k of keysOf(obj)) {
            if (evalFilter(seg.expr!, getChild(obj, k))) next.push([...p, k])
          }
        }
      }
    }
    current = next
    if (current.length === 0) break
  }
  return current
}

export function getAt(root: unknown, path: Path): unknown {
  let cur = root
  for (const p of path) cur = getChild(cur, p)
  return cur
}
