import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Pencil, Route, Copy } from 'lucide-react'
import { type Path } from '../lib/jsonpath'
import { RowHeights } from '../lib/virtual'
import { bigIntRaw } from '../lib/json'
import type { SearchRoot } from '../lib/search'
import type { Settings } from '../lib/types'

interface Props {
  value: unknown
  settings: Settings
  search: string
  /** JSONPath 过滤后的渲染根；null 表示不过滤，渲染整棵树 */
  filterRoots: SearchRoot[] | null
  /** 当前搜索命中节点：自动展开其祖先并滚动定位 */
  revealPath: Path | null
  onEdit: (path: Path, value: unknown) => void
  onCopy: (text: string) => void
  currentPath?: Path | null
  onSelect?: (path: Path) => void
  /** 变化时清空所有手动折叠（对应“全部展开”） */
  expandAllSignal: number
}

interface Row {
  path: Path
  pathKey: string
  key: string | number | null
  depth: number
  kind: 'open' | 'close' | 'leaf'
  type: 'object' | 'array' | 'string' | 'number' | 'boolean' | 'null' | 'bigint'
  value: unknown
  count?: number
  /** 折叠态下的内联预览内容（不含首尾括号） */
  preview?: string
  foldable: boolean
  /** 该行是否处于折叠状态（手动折叠或层级截断） */
  collapsed: boolean
  /** 是否为父容器中的最后一项（决定尾部是否显示逗号） */
  last: boolean
  /** 数字的时间戳提示（// 后面的内容） */
  hint?: string
  /** JSONPath 过滤结果作为多根渲染时，行首显示的路径标签 */
  label?: string
}

/** 折叠状态用字符串键，避免每行反复 JSON.stringify */
function pathKey(p: Path): string {
  return p.join('\u0001')
}

function valueType(v: unknown): Row['type'] {
  if (bigIntRaw(v) !== null) return 'bigint'
  if (v === null) return 'null'
  if (Array.isArray(v)) return 'array'
  if (typeof v === 'object') return 'object'
  if (typeof v === 'string') return 'string'
  if (typeof v === 'number') return 'number'
  if (typeof v === 'boolean') return 'boolean'
  return 'string'
}

/**
 * 时间戳提示：秒级（10 位，1e9~4102444800）或毫秒级（13 位，1e12~4102444800000）。
 * 与 key 名无关，只看数值范围。格式 YYYY-MM-DD HH:mm:ss（本地时区）。
 */
function timeHint(n: number): string | null {
  if (!Number.isFinite(n)) return null
  let ms: number
  if (n >= 1e9 && n < 4102444800) ms = n * 1000
  else if (n >= 1e12 && n < 4102444800000) ms = n
  else return null
  const d = new Date(ms)
  if (Number.isNaN(d.getTime())) return null
  const p = (x: number) => String(x).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

/** 折叠预览最大字符数（超出用 … 省略），与原站一致 */
const PREVIEW_LIMIT = 54

/** 紧凑显示单个值，用于折叠预览（限制深度与长度，避免嵌套大对象生成巨型字符串） */
function previewValue(v: unknown, depth = 0): string {
  const raw = bigIntRaw(v)
  if (raw !== null) return raw
  if (v === null) return 'null'
  if (typeof v === 'string') return JSON.stringify(v)
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  if (depth >= 2) return Array.isArray(v) ? '[...]' : '{...}'
  if (Array.isArray(v)) {
    const parts: string[] = []
    for (let i = 0; i < v.length && i < 8; i++) parts.push(previewValue(v[i], depth + 1))
    if (v.length > 8) parts.push('…')
    return '[' + parts.join(',') + ']'
  }
  if (typeof v === 'object') {
    const parts: string[] = []
    const entries = Object.entries(v as Record<string, unknown>)
    for (let i = 0; i < entries.length && i < 8; i++) parts.push(`${JSON.stringify(entries[i][0])}:${previewValue(entries[i][1], depth + 1)}`)
    if (entries.length > 8) parts.push('…')
    return '{' + parts.join(',') + '}'
  }
  return String(v)
}

/** 折叠容器的内联预览：数组显示元素，对象显示 key:value。够长即停，避免遍历整个大容器 */
function containerPreview(val: unknown): string {
  let out = ''
  if (Array.isArray(val)) {
    for (let i = 0; i < val.length; i++) {
      if (out) out += ','
      out += previewValue(val[i])
      if (out.length >= PREVIEW_LIMIT) break
    }
  } else {
    const keys = Object.keys(val as Record<string, unknown>)
    for (let i = 0; i < keys.length; i++) {
      if (out) out += ','
      const k = keys[i]
      out += `${JSON.stringify(k)}:${previewValue((val as Record<string, unknown>)[k])}`
      if (out.length >= PREVIEW_LIMIT) break
    }
  }
  return out.length > PREVIEW_LIMIT ? out.slice(0, PREVIEW_LIMIT) + '…' : out
}

/** 构建可见行（考虑折叠与层级）。层级截断只是初始折叠，仍可手动点开。 */
function buildRows(
  roots: SearchRoot[],
  opts: { collapsed: Set<string>; forcedOpen: Set<string>; reveal: Set<string>; level: number; keySort: boolean; expandNested: boolean },
): Row[] {
  const rows: Row[] = []
  const walk = (val: unknown, path: Path, pk: string, depth: number, k: string | number | null, last: boolean, label?: string) => {
    const type = valueType(val)
    const isContainer = type === 'object' || type === 'array'
    const container = val as Record<string | number, unknown>
    const keys = isContainer ? (Array.isArray(val) ? val.map((_, i) => i) : Object.keys(container)) : []
    const ordered = opts.keySort && !Array.isArray(val) ? [...keys].sort((a, b) => String(a).localeCompare(String(b))) : keys
    const count = ordered.length
    // 搜索定位路径优先展开（可覆盖层级截断与手动折叠）；再是手动展开；最后才是手动折叠 / 层级截断
    const byLevel = opts.level > 0 && depth >= opts.level
    const collapsed = (opts.reveal.has(pk) || opts.forcedOpen.has(pk)) ? false : (opts.collapsed.has(pk) || byLevel)
    const hint = type === 'number' ? (timeHint(val as number) ?? undefined) : undefined

    rows.push({
      path, pathKey: pk, key: k, depth, kind: isContainer ? 'open' : 'leaf', type, value: val,
      count, foldable: isContainer && count > 0, collapsed, last,
      preview: isContainer && collapsed && count > 0 ? containerPreview(val) : undefined,
      hint, label,
    })
    if (isContainer && !collapsed) {
      for (let ci = 0; ci < ordered.length; ci++) {
        const childKey = ordered[ci]
        const childPath = [...path, childKey]
        walk(container[childKey], childPath, pathKey(childPath), depth + 1, childKey, ci === ordered.length - 1)
      }
      // 容器闭合行：对象用 }，数组用 ]
      rows.push({ path, pathKey: pk, key: null, depth, kind: 'close', type, value: val, foldable: false, collapsed: false, last })
    }
  }
  for (const root of roots) walk(root.value, root.path, pathKey(root.path), 0, null, true, root.label)
  return rows
}

function formatValue(v: unknown, type: Row['type']): string {
  const raw = bigIntRaw(v)
  if (raw !== null) return raw
  if (type === 'string') return JSON.stringify(v)
  if (type === 'null') return 'null'
  if (type === 'number' || type === 'boolean') return String(v)
  return ''
}

function highlight(text: string, query: string, caseSensitive: boolean) {
  if (!query) return <>{text}</>
  const q = caseSensitive ? query : query.toLowerCase()
  const src = caseSensitive ? text : text.toLowerCase()
  const parts: React.ReactNode[] = []
  let i = 0
  let idx = src.indexOf(q)
  while (idx >= 0) {
    if (idx > i) parts.push(text.slice(i, idx))
    parts.push(<mark key={idx}>{text.slice(idx, idx + query.length)}</mark>)
    i = idx + query.length
    idx = src.indexOf(q, i)
  }
  if (i < text.length) parts.push(text.slice(i))
  return <>{parts}</>
}

/** 行数超过该值时启用虚拟滚动；小数据保持原有 DOM 结构，视觉逐像素一致 */
const VIRTUAL_THRESHOLD = 300
const ROW_HEIGHT = 20
const OVERSCAN = 12

export default function TreeView({ value, settings, search, filterRoots, revealPath, onEdit, onCopy, currentPath, onSelect, expandAllSignal }: Props) {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const [forcedOpen, setForcedOpen] = useState<Set<string>>(new Set())
  useEffect(() => { setCollapsed(new Set()); setForcedOpen(new Set()) }, [expandAllSignal])
  const [editing, setEditing] = useState<{ path: Path; text: string; isKey: boolean } | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const rowsRef = useRef<HTMLDivElement>(null)
  const measuredRef = useRef<Map<number, number>>(new Map())
  const [scrollTop, setScrollTop] = useState(0)
  const [viewport, setViewport] = useState(600)
  const [measureTick, setMeasureTick] = useState(0)

  // 搜索命中路径及其祖先：让被层级截断 / 手动折叠的深层节点自动展开
  const reveal = useMemo(() => {
    const set = new Set<string>()
    if (revealPath) {
      for (let i = 0; i <= revealPath.length; i++) set.add(pathKey(revealPath.slice(0, i)))
    }
    return set
  }, [revealPath])

  const roots = useMemo(() => filterRoots ?? [{ value, path: [] as Path }], [filterRoots, value])

  const rows = useMemo(
    () => buildRows(roots, { collapsed, forcedOpen, reveal, level: settings.level, keySort: settings.keySort, expandNested: settings.expandNested }),
    [roots, collapsed, forcedOpen, reveal, settings.level, settings.keySort, settings.expandNested],
  )

  // 行数变化时清空旧的实测高度，避免索引错位（必须在 Fenwick 树重建之前）
  const lastCountRef = useRef(rows.length)
  if (lastCountRef.current !== rows.length) {
    lastCountRef.current = rows.length
    measuredRef.current.clear()
  }

  // 虚拟滚动：用 Fenwick 树维护（可能变化的）行高，只渲染视口附近的行
  const virtual = rows.length > VIRTUAL_THRESHOLD
  const heights = useMemo(
    () => virtual ? new RowHeights(rows.length, ROW_HEIGHT, measuredRef.current) : null,
    [virtual, rows.length, settings.wrap],
  )

  const totalHeight = heights ? heights.total() : 0
  let start = 0
  let end = rows.length
  let offset = 0
  if (heights) {
    start = Math.max(0, heights.lowerBound(scrollTop) - OVERSCAN)
    end = Math.min(rows.length, heights.lowerBound(scrollTop + viewport) + OVERSCAN + 1)
    offset = heights.prefix(start)
  }
  const visibleRows = virtual ? rows.slice(start, end) : rows

  // 过滤/展开导致行数骤变时，同步真实滚动位置，避免虚拟窗口按旧 scrollTop 取错行段
  useEffect(() => {
    const el = scrollRef.current
    if (!el || !virtual) return
    const max = Math.max(0, totalHeight - el.clientHeight)
    if (el.scrollTop > max) el.scrollTop = max
    setScrollTop(el.scrollTop)
    setViewport(el.clientHeight)
  }, [virtual, totalHeight])

  // 滚动到当前搜索命中行（居中），与原站的 scrollToIndex(align:'center') 一致
  useEffect(() => {
    if (!revealPath) return
    const pk = pathKey(revealPath)
    const idx = rows.findIndex((r) => r.pathKey === pk && r.kind !== 'close')
    const el = scrollRef.current
    if (idx < 0 || !el) return
    const top = heights ? heights.prefix(idx) : idx * ROW_HEIGHT
    const y = Math.max(0, top - el.clientHeight / 2 + ROW_HEIGHT / 2)
    el.scrollTop = y
    setScrollTop(y)
    setViewport(el.clientHeight)
  }, [revealPath, rows, heights])

  // 渲染后测量窗口内行的真实高度并回填 Fenwick 树（换行模式下可能高于 20px）
  useLayoutEffect(() => {
    if (!heights || !rowsRef.current) return
    const nodes = rowsRef.current.querySelectorAll<HTMLElement>('[data-vindex]')
    let changed = false
    for (const node of nodes) {
      const idx = Number(node.dataset.vindex)
      const h = node.offsetHeight
      if (h > 0 && heights.set(idx, h)) {
        measuredRef.current.set(idx, h)
        changed = true
      }
    }
    if (changed) setMeasureTick((t) => t + 1)
  }, [heights, visibleRows, measureTick])

  const onScroll = (e: React.UIEvent<HTMLDivElement>) => {
    if (!virtual) return
    const el = e.currentTarget
    setScrollTop(el.scrollTop)
    setViewport(el.clientHeight)
  }

  // 值跨行时才显示下划虚线：鼠标经过时测量值元素高度是否超过单行行高。
  // 事件委托 + 只测量当前悬停的一个元素，不产生逐行渲染开销。
  const onValueHover = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement
    const editable = target.closest<HTMLElement>('.tree-editable')
    if (!editable || editable.classList.contains('t-key')) return
    const singleLine = parseFloat(getComputedStyle(editable).lineHeight) || 20
    editable.classList.toggle('value-multiline', editable.getBoundingClientRect().height > singleLine * 1.5)
  }

  const toggleFold = (pk: string, isCurrentlyCollapsed: boolean) => {
    if (isCurrentlyCollapsed) {
      // 当前折叠 → 展开：清除折叠标记，并强制展开（覆盖层级截断）
      setCollapsed((prev) => { if (!prev.has(pk)) return prev; const n = new Set(prev); n.delete(pk); return n })
      setForcedOpen((prev) => { if (prev.has(pk)) return prev; const n = new Set(prev); n.add(pk); return n })
    } else {
      // 当前展开 → 折叠：清除强制展开，加入折叠
      setForcedOpen((prev) => { if (!prev.has(pk)) return prev; const n = new Set(prev); n.delete(pk); return n })
      setCollapsed((prev) => { if (prev.has(pk)) return prev; const n = new Set(prev); n.add(pk); return n })
    }
  }

  const startEditValue = (row: Row) => {
    const raw = bigIntRaw(row.value)
    setEditing({ path: row.path, text: raw !== null ? raw : row.type === 'string' ? String(row.value) : JSON.stringify(row.value), isKey: false })
  }

  const commitEdit = () => {
    if (!editing) return
    let parsed: unknown = editing.text
    if (!editing.isKey) {
      try { parsed = JSON.parse(editing.text) } catch { parsed = editing.text }
    }
    onEdit(editing.path, parsed)
    setEditing(null)
  }

  const editingKey = editing ? pathKey(editing.path) : null
  const currentKey = currentPath ? pathKey(currentPath) : null
  const matchKey = revealPath ? pathKey(revealPath) : null

  return (
    <div
      className={'tree-scroll' + (settings.wrap ? ' tree-wrap' : '')}
      ref={scrollRef}
      onScroll={onScroll}
      onMouseOver={onValueHover}
    >
      <div className="tree-sizer" style={virtual ? { height: `${totalHeight}px` } : undefined}>
        <div className="tree-rows" ref={rowsRef} style={virtual ? { position: 'absolute', top: 0, left: 0, right: 0, transform: `translateY(${offset}px)` } : undefined}>
          {visibleRows.map((row, i) => {
            const idx = virtual ? start + i : i
            const isEditing = editingKey !== null && editingKey === row.pathKey
            const isSelected = currentKey !== null && currentKey === row.pathKey && row.kind !== 'close'
            const isMatchCurrent = matchKey !== null && matchKey === row.pathKey && row.kind !== 'close'
            const keyText = row.key === null ? '' : typeof row.key === 'number' ? String(row.key) : JSON.stringify(row.key)
            const isArrayItem = typeof row.key === 'number'
            const showFold = row.foldable
            const isOpenFold = showFold && !row.collapsed
            return (
              <div
                key={idx}
                className={`row${row.foldable ? ' row-foldable' : ''}${isSelected ? ' row-selected' : ''}${isMatchCurrent ? ' row-current' : ''}${isEditing ? ' row-editing' : ''}`}
                data-index={idx}
                data-vindex={virtual ? idx : undefined}
                onClick={() => onSelect?.(row.path)}
              >
                <span className="ln">{idx + 1}</span>
                <span className="indent" style={{ width: `calc(${row.depth} * var(--iw))`, ['--iw' as string]: `${settings.indent === 'tab' ? 2 : Number(settings.indent)}ch` }} />
                <span className="fold" onClick={(e) => { e.stopPropagation(); if (showFold) toggleFold(row.pathKey, row.collapsed) }}>{showFold ? (isOpenFold ? '▾' : '▸') : ''}</span>
                <span className="cell">
                  {row.label !== undefined && row.kind !== 'close' && <><span className="t-label">{row.label}</span><span className="t-punct"> → </span></>}
                  {row.key !== null && !isArrayItem && <><span className="t-key tree-editable" onDoubleClick={() => setEditing({ path: row.path, text: keyText, isKey: true })}>{highlight(keyText, search, settings.caseSensitive)}</span><span className="t-punct">: </span></>}
                  {settings.showIndex && isArrayItem && <span className="t-idx">{row.key}</span>}
                  {isEditing ? (
                    <span className="tree-inline-edit" onClick={(e) => e.stopPropagation()}>
                      <textarea value={editing!.text} autoFocus onChange={(e) => setEditing({ ...editing!, text: e.target.value })} onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); commitEdit() }
                        else if (e.key === 'Escape') setEditing(null)
                      }} />
                      <span className="tree-edit-controls">
                        <button className="btn btn-primary" onClick={commitEdit}>保存</button>
                        <button className="btn" onClick={() => setEditing(null)}>取消</button>
                        <span className="faint">Enter 保存 · Shift+Enter 换行 · Esc 取消</span>
                      </span>
                    </span>
                  ) : (
                    <span className="tree-editable" onDoubleClick={() => startEditValue(row)}>
                      {row.kind === 'close' ? <span className="t-punct">{row.type === 'array' ? ']' : '}'}</span> : row.kind === 'open' ? (
                        row.collapsed ? (
                          <>
                            <span className="t-punct">{row.type === 'array' ? '[' : '{'}</span>
                            <span className="t-preview" aria-label="点击展开" onClick={(e) => { e.stopPropagation(); toggleFold(row.pathKey, row.collapsed) }}>{highlight(row.preview ?? '', search, settings.caseSensitive)}</span>
                            <span className="t-punct">{row.type === 'array' ? ']' : '}'}</span>
                            <span className="t-punct">,</span>
                            <span className="t-count">{row.type === 'array' ? `${row.count} 项` : `${row.count} 个键`}</span>
                          </>
                        ) : (
                          <><span className="t-punct">{row.type === 'array' ? '[' : '{'}</span>{row.count !== undefined && <span className="t-count">{row.type === 'array' ? `${row.count} 项` : `${row.count} 个键`}</span>}</>
                        )
                      ) : (
                        <>
                          <span className={row.type === 'bigint' ? 't-number' : `t-${row.type}`}>{highlight(formatValue(row.value, row.type), search, settings.caseSensitive)}</span>
                          {!row.last && <span className="t-punct">,</span>}
                          {row.type === 'bigint' && <span className="tag" aria-label="超出了 JS 数字的精确范围（2^53），这里按原文保留，没有丢精度">大整数</span>}
                          {row.hint && <span className="t-hint">{row.hint}</span>}
                        </>
                      )}
                    </span>
                  )}
                </span>
                <span className="row-actions" onClick={(e) => e.stopPropagation()}>
                  <button aria-label="编辑值（也可双击值）" onClick={() => startEditValue(row)}><Pencil size={13} /></button>
                  <button aria-label="复制路径" onClick={() => onCopy(JSON.stringify(row.path))}><Route size={13} /></button>
                  <button aria-label="复制值" onClick={() => onCopy(bigIntRaw(row.value) ?? (typeof row.value === 'string' ? row.value : JSON.stringify(row.value)))}><Copy size={13} /></button>
                </span>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
