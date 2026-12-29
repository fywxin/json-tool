import { useMemo, useRef, useState } from 'react'
import { ArrowUp, ArrowDown } from 'lucide-react'
import { bigIntRaw } from '../lib/json'

/** 表格行高（与 CSS 中 .td 的 line-height + border 一致） */
const ROW_H = 26
const OVERSCAN = 8
const VIRTUAL_THRESHOLD = 200

interface Props {
  value: unknown
  onCopy: (text: string) => void
}

type CellType = 'string' | 'number' | 'boolean' | 'null' | 'nested' | 'missing'

interface Cell { text: string; type: CellType }

/** 把值显示为单元格文本 */
function cellOf(v: unknown): Cell {
  if (v === undefined) return { text: '', type: 'missing' }
  if (v === null) return { text: 'null', type: 'null' }
  const raw = bigIntRaw(v)
  if (raw !== null) return { text: raw, type: 'number' }
  if (typeof v === 'string') return { text: v, type: 'string' }
  if (typeof v === 'number') return { text: String(v), type: 'number' }
  if (typeof v === 'boolean') return { text: String(v), type: 'boolean' }
  return { text: JSON.stringify(v), type: 'nested' }
}

/** 提取所有列名（合并所有对象的键），嵌套对象展开成 a.b */
function collectColumns(rows: Record<string, unknown>[]): string[] {
  const cols = new Set<string>()
  const walk = (obj: Record<string, unknown>, prefix: string) => {
    for (const [k, v] of Object.entries(obj)) {
      const key = prefix ? `${prefix}.${k}` : k
      if (v && typeof v === 'object' && !Array.isArray(v) && bigIntRaw(v) === null) walk(v as Record<string, unknown>, key)
      else cols.add(key)
    }
  }
  rows.forEach((r) => walk(r, ''))
  return [...cols].slice(0, 200)
}

/** 按 a.b 路径取值 */
function getNested(obj: Record<string, unknown>, path: string): unknown {
  const parts = path.split('.')
  let cur: unknown = obj
  for (const p of parts) {
    if (cur && typeof cur === 'object') cur = (cur as Record<string, unknown>)[p]
    else return undefined
  }
  return cur
}

export default function TableView({ value, onCopy }: Props) {
  const [sort, setSort] = useState<{ col: string; dir: 1 | -1 } | null>(null)
  const [scrollTop, setScrollTop] = useState(0)
  const [viewport, setViewport] = useState(600)
  const scrollRef = useRef<HTMLDivElement>(null)

  const rows = useMemo(() => {
    if (Array.isArray(value)) return value.filter((r) => r && typeof r === 'object' && !Array.isArray(r)) as Record<string, unknown>[]
    if (value && typeof value === 'object') return [value as Record<string, unknown>]
    return []
  }, [value])

  const columns = useMemo(() => collectColumns(rows), [rows])

  const sorted = useMemo(() => {
    if (!sort) return rows
    return [...rows].sort((a, b) => {
      const av = getNested(a, sort.col)
      const bv = getNested(b, sort.col)
      const as = av == null ? '' : String(av)
      const bs = bv == null ? '' : String(bv)
      const cmp = typeof av === 'number' && typeof bv === 'number' ? av - bv : as.localeCompare(bs)
      return sort.dir * cmp
    })
  }, [rows, sort])

  const handleSort = (col: string) => {
    setSort((prev) => prev?.col === col ? { col, dir: prev.dir === 1 ? -1 : 1 } : { col, dir: 1 })
  }

  if (!rows.length || !columns.length) {
    return <div className="empty"><div className="empty-title">这份 JSON 里没有数组，表格视图用来横向对比“对象数组”里的各个元素。</div></div>
  }

  const gridStyle = { gridTemplateColumns: `48px repeat(${columns.length}, minmax(120px, 1fr))` }

  // 大数组只渲染视口附近的行（.tr 是绝对定位，行高固定 26px）
  const virtual = sorted.length > VIRTUAL_THRESHOLD
  const start = virtual ? Math.max(0, Math.floor(scrollTop / ROW_H) - OVERSCAN) : 0
  const end = virtual ? Math.min(sorted.length, Math.floor((scrollTop + viewport) / ROW_H) + OVERSCAN + 1) : sorted.length
  const visible = virtual ? sorted.slice(start, end) : sorted

  return (
    <div className="table-view">
      <div className="notice notice-plain">
        <div className="notice-row"><span className="faint">点表头排序，点单元格在树里定位（最多显示 200 列）</span></div>
      </div>
      <div className="table-scroll" ref={scrollRef} onScroll={(e) => {
        if (!virtual) return
        setScrollTop(e.currentTarget.scrollTop)
        setViewport(e.currentTarget.clientHeight - 28)
      }}>
        <div className="table-head" style={gridStyle}>
          <div className="th th-index">#</div>
          {columns.map((col) => (
            <button key={col} className="th" title={col} onClick={() => handleSort(col)}>
              <span className="th-name">{col}</span>
              {sort?.col === col && (sort.dir === 1 ? <ArrowUp size={12} /> : <ArrowDown size={12} />)}
            </button>
          ))}
        </div>
        <div style={{ position: 'relative', height: `${sorted.length * ROW_H}px` }}>
          {visible.map((row, i) => {
            const index = start + i
            return (
              <div className="tr" key={index} style={{ ...gridStyle, top: `${index * ROW_H}px` }}>
                <div className="td td-index">{index}</div>
                {columns.map((col) => {
                  const c = cellOf(getNested(row, col))
                  return (
                    <div key={col} className={`td td-${c.type}`} title={c.text} onClick={() => onCopy(c.text)}>
                      {c.text}
                    </div>
                  )
                })}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
