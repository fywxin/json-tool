/**
 * 树视图搜索：在整棵树（不受折叠与层级限制）中查找匹配的 key 或值。
 * 与原站一致：字符串 key 参与匹配；非容器节点的值文本参与匹配。
 * 返回匹配节点的完整路径，供展开定位与上一个/下一个导航使用。
 */
import { bigIntRaw } from './json'
import { getAt, pathToString, type Path } from './jsonpath'

export interface SearchRoot {
  value: unknown
  path: Path
  /** 多根渲染时显示在行首的路径标签（JSONPath 过滤结果） */
  label?: string
}

export interface SearchResult {
  matches: Path[]
  truncated: boolean
}

const MATCH_LIMIT = 100000

function isContainer(v: unknown): boolean {
  return v !== null && typeof v === 'object' && bigIntRaw(v) === null
}

/** 与树视图行中显示的值文本保持一致：能高亮的一定能被搜到 */
export function valueText(v: unknown): string {
  const raw = bigIntRaw(v)
  if (raw !== null) return raw
  if (v === null) return 'null'
  if (typeof v === 'string') return JSON.stringify(v)
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  return ''
}

/** 在 roots（默认整棵树，也可为 JSONPath 过滤出的子树）中查找匹配节点 */
export function findMatches(roots: SearchRoot[], query: string, caseSensitive: boolean): SearchResult {
  const matches: Path[] = []
  if (!query) return { matches, truncated: false }
  const needle = caseSensitive ? query : query.toLowerCase()
  const test = (s: string) => (caseSensitive ? s : s.toLowerCase()).includes(needle)
  let truncated = false

  const walk = (val: unknown, path: Path) => {
    if (matches.length >= MATCH_LIMIT) { truncated = true; return }
    const key = path.length ? path[path.length - 1] : null
    const keyHit = typeof key === 'string' && test(key)
    const valHit = !isContainer(val) && test(valueText(val))
    if (keyHit || valHit) matches.push(path)
    if (isContainer(val)) {
      const obj = val as Record<string | number, unknown>
      const keys: Array<string | number> = Array.isArray(val) ? val.map((_, i) => i) : Object.keys(obj)
      for (const k of keys) {
        if (matches.length >= MATCH_LIMIT) { truncated = true; break }
        walk(obj[k], [...path, k])
      }
    }
  }
  for (const r of roots) walk(r.value, r.path)
  return { matches, truncated }
}

/** JSONPath 匹配路径 → 可作为渲染根 / 搜索范围的节点列表 */
export function rootsFromPaths(root: unknown, paths: Path[] | null): SearchRoot[] {
  if (!paths) return [{ value: root, path: [] }]
  return paths.map((p) => ({ value: getAt(root, p), path: p, label: pathToString(p) }))
}
