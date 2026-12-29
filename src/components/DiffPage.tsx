import { useMemo, useState, type CSSProperties } from 'react'
import { ArrowLeftRight, Trash2, Sparkles, ClipboardPaste, ChevronDown, ChevronUp } from 'lucide-react'
import CodeEditor from './CodeEditor'
import { parseJSON, stringify } from '../lib/json'
import type { Settings } from '../lib/types'

interface Props {
  settings: Settings
  push: (s: string, e?: boolean) => void
  onCurrentText: (s: string) => void
}

/** 差异种类 */
type DiffKind = 'added' | 'removed' | 'changed'

/** 一条差异：路径、旧值、新值 */
interface DiffEntry {
  kind: DiffKind
  path: string
  oldValue: unknown
  newValue: unknown
}

/** 判断是否为普通对象（排除数组与 null） */
function isPlainObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
}

/** 深度相等：对象忽略 key 顺序，数组严格按顺序比较 */
function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
    return a.every((item, i) => deepEqual(item, b[i]))
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const ak = Object.keys(a)
    const bk = Object.keys(b)
    if (ak.length !== bk.length) return false
    return ak.every((k) => Object.prototype.hasOwnProperty.call(b, k) && deepEqual(a[k], b[k]))
  }
  return false
}

/**
 * 结构化比较 A（旧）与 B（新），把差异追加到 out。
 * 对象按 key 比较，数组按下标比较；容器类型不同时记为一次修改，不再深入。
 */
function collectDiff(oldV: unknown, newV: unknown, path: string, out: DiffEntry[]): void {
  const bothArrays = Array.isArray(oldV) && Array.isArray(newV)
  const bothObjects = isPlainObject(oldV) && isPlainObject(newV)

  if (bothArrays) {
    const oldArr = oldV as unknown[]
    const newArr = newV as unknown[]
    const max = Math.max(oldArr.length, newArr.length)
    for (let i = 0; i < max; i++) {
      const p = `${path}[${i}]`
      if (i >= oldArr.length) {
        out.push({ kind: 'added', path: p, oldValue: undefined, newValue: newArr[i] })
      } else if (i >= newArr.length) {
        out.push({ kind: 'removed', path: p, oldValue: oldArr[i], newValue: undefined })
      } else {
        collectDiff(oldArr[i], newArr[i], p, out)
      }
    }
    return
  }

  if (bothObjects) {
    const oldObj = oldV as Record<string, unknown>
    const newObj = newV as Record<string, unknown>
    const keys = Array.from(new Set([...Object.keys(oldObj), ...Object.keys(newObj)]))
    for (const k of keys) {
      const p = path === '$' ? `$.${k}` : `${path}.${k}`
      const inOld = Object.prototype.hasOwnProperty.call(oldObj, k)
      const inNew = Object.prototype.hasOwnProperty.call(newObj, k)
      if (!inOld) {
        out.push({ kind: 'added', path: p, oldValue: undefined, newValue: newObj[k] })
      } else if (!inNew) {
        out.push({ kind: 'removed', path: p, oldValue: oldObj[k], newValue: undefined })
      } else {
        collectDiff(oldObj[k], newObj[k], p, out)
      }
    }
    return
  }

  // 走到这里说明两边类型不同，或都是基本类型：不相等就记一次修改
  if (!deepEqual(oldV, newV)) {
    out.push({ kind: 'changed', path, oldValue: oldV, newValue: newV })
  }
}

/** 递归把对象的 key 按字母排序，方便格式化时把两边对齐 */
function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys)
  if (isPlainObject(v)) {
    const out: Record<string, unknown> = {}
    for (const k of Object.keys(v).sort((x, y) => x.localeCompare(y))) out[k] = sortKeys(v[k])
    return out
  }
  return v
}

/** 把值渲染为单行文本，用于差异列表展示 */
function displayValue(v: unknown): string {
  if (v === undefined) return '（无）'
  if (typeof v === 'string') return JSON.stringify(v)
  const s = stringify(v)
  return (s === undefined ? String(v) : s).replace(/\s+/g, ' ').slice(0, 120)
}

/** 折叠相同的行：两边完全相同的行用占位符代替，便于只看出差异 */
function foldSameLines(a: string, b: string): { a: string; b: string } {
  const al = a.split('\n')
  const bl = b.split('\n')
  const aOut: string[] = []
  const bOut: string[] = []
  const max = Math.max(al.length, bl.length)
  for (let i = 0; i < max; i++) {
    const x = al[i]
    const y = bl[i]
    if (x !== undefined && y !== undefined && x === y) {
      aOut.push('⋯ 相同 ⋯')
      bOut.push('⋯ 相同 ⋯')
    } else {
      if (x !== undefined) aOut.push(x)
      if (y !== undefined) bOut.push(y)
    }
  }
  return { a: aOut.join('\n'), b: bOut.join('\n') }
}

const kindLabel: Record<DiffKind, string> = { added: '新增', removed: '删除', changed: '修改' }
const kindClass: Record<DiffKind, string> = {
  added: 'diff-added',
  removed: 'diff-removed',
  changed: 'diff-changed',
}

/** 折叠视图里只读文本区域的公共样式 */
const foldStyle: CSSProperties = {
  fontFamily: 'var(--mono)',
  fontSize: 13,
  lineHeight: 1.5,
  padding: '6px 12px',
  margin: 0,
  overflow: 'auto',
  whiteSpace: 'pre-wrap',
  overflowWrap: 'anywhere',
  minWidth: 0,
}

export default function DiffPage({ settings, push, onCurrentText }: Props) {
  const [a, setA] = useState('')
  const [b, setB] = useState('')
  const [foldSame, setFoldSame] = useState(false)
  const [showDetail, setShowDetail] = useState(true)

  // 深色主题跟随设置（system 时再看系统偏好）
  const dark = settings.theme === 'dark'
    || (settings.theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)
  const indent: number | '\t' = settings.indent === 'tab' ? '\t' : Number(settings.indent)

  // 两边分别解析，拿到错误行号或结构化数据
  const parsedA = useMemo(() => parseJSON(a, settings.strict), [a, settings.strict])
  const parsedB = useMemo(() => parseJSON(b, settings.strict), [b, settings.strict])

  // 只有两边都解析成功才做结构化比较
  const entries = useMemo<DiffEntry[]>(() => {
    if (!parsedA.ok || !parsedB.ok) return []
    const out: DiffEntry[] = []
    collectDiff(parsedA.value, parsedB.value, '$', out)
    return out
  }, [parsedA, parsedB])

  const counts = useMemo(() => ({
    added: entries.filter((e) => e.kind === 'added').length,
    removed: entries.filter((e) => e.kind === 'removed').length,
    changed: entries.filter((e) => e.kind === 'changed').length,
  }), [entries])

  const bothOk = parsedA.ok && parsedB.ok
  const isEqual = bothOk && entries.length === 0

  // “格式化并排序 key”：两边都格式化并把 key 按字母排序，只留下真正不同的地方
  const formatAndSort = () => {
    if (!parsedA.ok || !parsedB.ok) {
      push('有内容解析失败，请先看错误提示', true)
      return
    }
    setA(stringify(sortKeys(parsedA.value), indent))
    setB(stringify(sortKeys(parsedB.value), indent))
    push('两边已格式化并按 key 排序')
  }

  const swap = () => {
    setA(b)
    setB(a)
    push('已交换 A / B')
  }

  const clear = () => {
    setA('')
    setB('')
    push('已清空两侧内容')
  }

  // 把某一侧的内容设为全站“当前 JSON”（供工具箱、分享使用）
  const setCurrent = (text: string, side: string) => {
    if (!text.trim()) {
      push(`${side} 还没有内容`, true)
      return
    }
    onCurrentText(text)
    push(`已把 ${side} 设为当前 JSON`)
  }

  // 折叠视图基于原始文本做逐行比较（配合“格式化并排序 key”效果最好）
  const folded = useMemo(() => foldSameLines(a, b), [a, b])

  return (
    <div className="diff-page">
      <div className="toolbar">
        <button
          className="btn btn-primary"
          title="两边都格式化，并把 key 按字母排序，这样只有真正不同的地方才会被标出来"
          onClick={formatAndSort}
        >
          <Sparkles size={14} /> 格式化并排序 key
        </button>
        <button className="btn" title="交换 A / B" onClick={swap}><ArrowLeftRight size={14} /> 交换</button>
        <button className="btn" title="清空两侧内容" onClick={clear}><Trash2 size={14} /> 清空</button>
        <span className="toolbar-sep" />
        <button className="btn" title="把 A 设为全站当前 JSON" onClick={() => setCurrent(a, 'A')}>
          <ClipboardPaste size={14} /> 当前 JSON → A
        </button>
        <button className="btn" title="把 B 设为全站当前 JSON" onClick={() => setCurrent(b, 'B')}>
          <ClipboardPaste size={14} /> 当前 JSON → B
        </button>
        <span className="toolbar-gap" />
        <label className="check" title="勾选后相同的行会折叠成占位符，取消勾选可继续编辑">
          <input type="checkbox" checked={foldSame} onChange={(e) => setFoldSame(e.target.checked)} />折叠相同的部分
        </label>
      </div>

      {a.trim() && !parsedA.ok && parsedA.error && (
        <div className="notice notice-warn">A 侧第 {parsedA.error.line} 行有错误，没法格式化</div>
      )}
      {b.trim() && !parsedB.ok && parsedB.error && (
        <div className="notice notice-warn">B 侧第 {parsedB.error.line} 行有错误，没法格式化</div>
      )}
      {isEqual && a.trim() && b.trim() && (
        <div className="notice notice-ok">两份 JSON 的数据完全一致（不计 key 的顺序和空白）。</div>
      )}

      <div className="diff-labels"><span>A（旧）</span><span>B（新）</span></div>
      <div className="diff-host">
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', flex: 1, minHeight: 0 }}>
          {foldSame ? (
            <>
              <pre style={foldStyle}>{folded.a}</pre>
              <pre style={{ ...foldStyle, borderLeft: '1px solid var(--border)' }}>{folded.b}</pre>
            </>
          ) : (
            <>
              <div style={{ minWidth: 0, minHeight: 0, display: 'flex' }}>
                <CodeEditor value={a} onChange={setA} theme={dark ? 'dark' : 'light'} placeholder="粘贴第一份 JSON（A，旧）" />
              </div>
              <div style={{ minWidth: 0, minHeight: 0, display: 'flex', borderLeft: '1px solid var(--border)' }}>
                <CodeEditor value={b} onChange={setB} theme={dark ? 'dark' : 'light'} placeholder="粘贴第二份 JSON（B，新）" />
              </div>
            </>
          )}
        </div>
      </div>

      {(a.trim() || b.trim()) && <div className="statusbar">
        <span className="diff-count diff-added">新增 {counts.added}</span>
        <span className="diff-count diff-removed">删除 {counts.removed}</span>
        <span className="diff-count diff-changed">修改 {counts.changed}</span>
        <span className="toolbar-gap" />
        <button className="btn btn-ghost" title="展开或收起差异明细" onClick={() => setShowDetail((v) => !v)}>
          {showDetail ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          {showDetail ? '收起明细' : '查看明细'}
        </button>
      </div>}

      {showDetail && bothOk && entries.length > 0 && (
        <div style={{ padding: '0 10px 8px', flexShrink: 0 }}>
          <ul className="diff-list">
            {entries.slice(0, 200).map((e, i) => (
              <li key={i}>
                <span className={`diff-kind ${kindClass[e.kind]}`}>{kindLabel[e.kind]}</span>
                <span className="diff-path">{e.path}</span>
                {e.kind !== 'added' && (
                  <span className="diff-old" title={displayValue(e.oldValue)}>{displayValue(e.oldValue)}</span>
                )}
                {e.kind !== 'removed' && (
                  <span className="diff-new" title={displayValue(e.newValue)}>{displayValue(e.newValue)}</span>
                )}
              </li>
            ))}
          </ul>
          {entries.length > 200 && <div className="faint">只列出了前 200 处</div>}
        </div>
      )}
    </div>
  )
}
