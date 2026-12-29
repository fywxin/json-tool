import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import {
  FolderOpen, Trash2, CheckCircle2, AlertTriangle, XCircle, Download,
  ClipboardCopy, Search, CaseSensitive, ChevronUp, ChevronDown, Filter, X,
} from 'lucide-react'
import CodeEditor from './CodeEditor'
import TreeView from './TreeView'
import ConvertView from './ConvertView'
import TableView from './TableView'
import { parseJSON, stringify, minify, escapeJSON, unescapeJSON, byteSize, lineCount, treeStats } from '../lib/json'
import { decompressFromEncodedURIComponent } from '../lib/lzstring'
import { pushHistory } from '../lib/storage'
import type { Settings, ResultTab, HistoryItem } from '../lib/types'
import { queryPaths, type Path } from '../lib/jsonpath'
import { findMatches, rootsFromPaths } from '../lib/search'

const SAMPLE = `{
  "orderId": "ORD-20240808-001",
  "customer": {
    "name": "张三",
    "email": "zhangsan@example.com",
    "vip": true
  },
  "items": [
    { "sku": "A100", "name": "无线降噪耳机", "price": 899, "qty": 1 },
    { "sku": "B200", "name": "机械键盘", "price": 459, "qty": 2 }
  ],
  "total": 1817,
  "tags": ["数码", "音频", "新品"]
}`

interface Props {
  settings: Settings
  updateSettings: (p: Partial<Settings>) => void
  onTextChange: (s: string) => void
  onHistoryChange: (items: HistoryItem[]) => void
  push: (s: string, e?: boolean) => void
}

export default function FormatView({ settings, updateSettings, onTextChange, onHistoryChange, push }: Props) {
  const [input, setInput] = useState('')
  const [tab, setTab] = useState<ResultTab>('tree')
  const [search, setSearch] = useState('')
  const [jsonPath, setJsonPath] = useState('')
  const [dragging, setDragging] = useState(false)
  const [currentPath, setCurrentPath] = useState<Path | null>(null)
  const [expandAllSignal, setExpandAllSignal] = useState(0)
  const fileRef = useRef<HTMLInputElement>(null)
  const editorViewRef = useRef<import('@codemirror/view').EditorView | null>(null)

  const dark = settings.theme === 'dark' || (settings.theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)
  const indent = settings.indent === 'tab' ? '\t' : Number(settings.indent)

  // 从分享链接恢复
  useEffect(() => {
    const hash = location.hash.slice(1)
    if (hash) {
      try {
        const restored = decompressFromEncodedURIComponent(hash)
        if (restored) { setInput(restored); onTextChange(restored) }
      } catch { /* 忽略 */ }
    }
    const onRestore = (e: Event) => {
      const text = (e as CustomEvent<string>).detail
      setInput(text); onTextChange(text)
    }
    window.addEventListener('restore-text', onRestore)
    return () => window.removeEventListener('restore-text', onRestore)
  }, [onTextChange])

  // 编辑器保持即时响应；解析、树形构建、统计这些重活使用延迟值，在空闲时完成
  const deferredInput = useDeferredValue(input)
  const parsed = useMemo(() => parseJSON(deferredInput, settings.strict), [deferredInput, settings.strict])
  const value = parsed.value

  // JSONPath 过滤：匹配节点作为多根渲染（不做行级筛选，避免深层节点因折叠而消失）
  const FILTER_RENDER_LIMIT = 2000
  const pathResult = useMemo(() => {
    const q = jsonPath.trim()
    if (!parsed.ok || !q || q === '$') return { paths: null as Path[] | null, error: null as string | null }
    try { return { paths: queryPaths(value, q), error: null } }
    catch (e) { return { paths: null, error: e instanceof Error ? e.message : String(e) } }
  }, [parsed.ok, value, jsonPath])
  const filterRoots = useMemo(
    () => pathResult.paths ? rootsFromPaths(value, pathResult.paths.slice(0, FILTER_RENDER_LIMIT)) : null,
    [value, pathResult],
  )

  // 搜索：在整棵树（或 JSONPath 过滤出的子树）中匹配 key / 值，不受折叠与层级限制
  const searchRoots = useMemo(() => rootsFromPaths(value, pathResult.paths), [value, pathResult])
  const matches = useMemo(
    () => findMatches(searchRoots, search.trim(), settings.caseSensitive),
    [searchRoots, search, settings.caseSensitive],
  )
  const [matchIndex, setMatchIndex] = useState(0)
  const searchInputRef = useRef<HTMLInputElement>(null)
  useEffect(() => { setMatchIndex(0) }, [search, settings.caseSensitive, value])
  useEffect(() => { setMatchIndex((i) => Math.min(i, Math.max(0, matches.matches.length - 1))) }, [matches.matches.length])
  const currentMatch = matches.matches[matchIndex] ?? null
  const navMatch = (dir: 1 | -1) => {
    const n = matches.matches.length
    if (n) setMatchIndex((i) => (i + dir + n) % n)
  }

  // 四种序列化结果只在真正点击按钮/切到整段编辑时才计算，避免每次输入都跑 4 遍全量序列化
  const pretty = useCallback(() => (parsed.ok ? stringify(value, indent) : ''), [parsed, value, indent])
  const compact = useCallback(() => (parsed.ok ? minify(value) : ''), [parsed, value])
  const escaped = useCallback((unicode = false) => (parsed.ok ? escapeJSON(value, unicode) : ''), [parsed, value])
  const prettyText = useMemo(() => (tab === 'text' && parsed.ok ? stringify(value, indent) : ''), [tab, parsed, value, indent])

  const statusText = useMemo(
    () => (parsed.ok && deferredInput.trim() ? `${byteSize(deferredInput)} B · ${lineCount(deferredInput)} 行` : ''),
    [parsed.ok, deferredInput],
  )
  const stats = useMemo(() => (parsed.ok ? treeStats(value) : { nodes: 0, depth: 0 }), [parsed, value])

  // 合法 JSON 自动存入历史：用延迟值触发，且直接用返回值更新列表，省掉一次全量 JSON.parse
  useEffect(() => {
    if (parsed.ok && deferredInput.trim()) {
      const t = setTimeout(() => onHistoryChange(pushHistory(deferredInput)), 700)
      return () => clearTimeout(t)
    }
  }, [deferredInput, parsed.ok, onHistoryChange])

  const handleInput = useCallback((s: string) => { setInput(s); onTextChange(s) }, [onTextChange])

  const copy = async (text: string, label = '已复制') => {
    try { await navigator.clipboard.writeText(text); push(`${label}${text.length > 0 ? '' : ''}`) }
    catch { push('复制失败，浏览器没有给剪贴板权限', true) }
  }

  const doFormat = () => {
    if (!parsed.ok) { push(parsed.error?.message ?? '解析失败', true); return }
    const text = pretty(); setInput(text); onTextChange(text)
  }
  const doMinify = () => {
    if (!parsed.ok) { push(parsed.error?.message ?? '解析失败', true); return }
    const text = compact(); setInput(text); onTextChange(text)
  }
  const doEscape = () => {
    if (!parsed.ok) { push(parsed.error?.message ?? '解析失败', true); return }
    const text = escaped(); setInput(text); onTextChange(text)
  }
  const doUnescape = () => {
    const r = unescapeJSON(input)
    if (!r.ok) { push(r.error?.message ?? '去转义失败', true); return }
    const text = stringify(r.value, indent)
    setInput(text); onTextChange(text)
  }
  const loadSample = () => { setInput(SAMPLE); onTextChange(SAMPLE) }
  const clearAll = () => { setInput(''); onTextChange('') }

  const openFile = (file: File) => {
    const reader = new FileReader()
    reader.onload = () => { const text = String(reader.result ?? ''); setInput(text); onTextChange(text) }
    reader.onerror = () => push('读取文件失败', true)
    reader.readAsText(file)
  }

  const editValue = (path: Path, newValue: unknown) => {
    if (!parsed.ok || path.length === 0) return
    // 只浅拷贝编辑路径上的容器，其余节点共享引用。
    // 大 JSON 下 structuredClone 会深拷贝十几万个节点，代价远高于真正需要修改的部分。
    const shallow = (v: unknown): unknown => Array.isArray(v) ? v.slice() : (v && typeof v === 'object' ? { ...v } : v)
    const root = shallow(value) as Record<string | number, unknown>
    let cur = root
    for (let i = 0; i < path.length - 1; i++) {
      const next = shallow(cur[path[i]]) as Record<string | number, unknown>
      cur[path[i]] = next
      cur = next
    }
    cur[path[path.length - 1]] = newValue
    const text = stringify(root, indent)
    setInput(text); onTextChange(text)
  }

  const download = () => {
    if (!parsed.ok) return
    const blob = new Blob([pretty()], { type: 'application/json' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = 'data.json'
    a.click()
    URL.revokeObjectURL(a.href)
  }

  return (
    <div className="page">
      <div className="split" style={{ ['--split' as string]: `${settings.split}%` }}>
        <div className="split-left">
          <section className={'pane' + (dragging ? ' pane-dragging' : '')}
            onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => { e.preventDefault(); setDragging(false); const f = e.dataTransfer.files[0]; if (f) openFile(f) }}
          >
            <div className="toolbar">
              <button className="btn btn-primary" title="把左边的内容整理成带缩进的格式" onClick={doFormat}>格式化</button>
              <button className="btn" title="去掉空白，压成一行" onClick={doMinify}>压缩</button>
              <button className="btn" title={'压成一行并转义成字符串："{\\"a\\":1}"'} onClick={doEscape}>转义</button>
              <button className="btn" title="把被转义的 JSON 字符串还原" onClick={doUnescape}>去转义</button>
              <span className="toolbar-gap" />
              <label className="check" title="开启后不做容错修复，任何不符合标准的写法都报错"><input type="checkbox" checked={settings.strict} onChange={(e) => updateSettings({ strict: e.target.checked })} />严格</label>
              <button className="btn btn-ghost" onClick={loadSample}>示例</button>
              <button className="btn btn-icon" title="打开文件" onClick={() => fileRef.current?.click()}><FolderOpen size={15} /></button>
              <button className="btn btn-icon" title="清空" onClick={clearAll}><Trash2 size={15} /></button>
              <input ref={fileRef} accept=".json,.jsonl,.ndjson,.txt,.log,application/json,text/plain" hidden type="file" onChange={(e) => { const f = e.target.files?.[0]; if (f) openFile(f); e.target.value = '' }} />
            </div>

            {parsed.ok && parsed.fixes.length > 0 && (
              <div className="notice notice-warn">
                <div className="notice-row"><AlertTriangle size={14} /><span>不是标准 JSON，已自动修复 {parsed.fixes.length} 处，右边是修复后的结果。</span></div>
              </div>
            )}
            {!parsed.ok && input.trim() && (
              <div className="notice notice-error">
                <div className="notice-row"><XCircle size={14} /><span>第 {parsed.error?.line} 行第 {parsed.error?.col} 列：{parsed.error?.message}</span></div>
              </div>
            )}

            <CodeEditor value={input} onChange={handleInput} theme={dark ? 'dark' : 'light'} placeholder="在这里粘贴 JSON，或把 .json 文件拖进来" onReady={(v) => { editorViewRef.current = v }} onToast={(s, e) => push(s, e)} />
            <footer className="statusbar">
              {parsed.ok ? <span className="status-ok"><CheckCircle2 size={13} /> 合法 JSON</span> : <span />}
              <span className="statusbar-gap" />
              <span className="faint">{statusText}</span>
            </footer>
          </section>
        </div>

        <div className="split-handle" role="separator" aria-orientation="vertical" title="拖动调整宽度，双击恢复默认"
          onPointerDown={(e) => {
            const handle = e.currentTarget
            const split = handle.previousElementSibling as HTMLElement
            const container = handle.parentElement as HTMLElement
            handle.setPointerCapture(e.pointerId)
            const move = (ev: PointerEvent) => {
              const rect = container.getBoundingClientRect()
              const pct = Math.max(15, Math.min(85, ((ev.clientX - rect.left) / rect.width) * 100))
              updateSettings({ split: Math.round(pct) })
            }
            const up = () => { handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', up) }
            handle.addEventListener('pointermove', move)
            handle.addEventListener('pointerup', up)
            void split
          }}
          onDoubleClick={() => updateSettings({ split: 42 })}
        />

        <div className="split-right">
          <section className="pane">
            <div className="toolbar">
              <div className="tabs" role="tablist">
                {([['tree', '树形', '双击字段名或值可直接编辑'], ['text', '整段编辑', '批量编辑 JSON 文本，同步到左侧'], ['table', '表格', '把对象数组当表格看'], ['typescript', 'TypeScript', '生成 TypeScript 类型'], ['yaml', 'YAML', '转换成 YAML'], ['csv', 'CSV', '把对象数组导出成 CSV']] as const).map(([key, label, title]) => (
                  <button key={key} role="tab" aria-selected={tab === key} className={'tab' + (tab === key ? ' tab-active' : '')} title={title} onClick={() => setTab(key)}>{label}</button>
                ))}
              </div>
              <span className="toolbar-gap" />
              {tab === 'tree' && parsed.ok && deferredInput.trim() && <>
                <button className="btn" title="复制带缩进的 JSON" onClick={() => copy(pretty(), '已复制')}><ClipboardCopy size={14} /> 复制</button>
                <button className="btn" title="复制压成一行的 JSON" onClick={() => copy(compact(), '已复制压缩')}>复制压缩</button>
                <button className="btn" title={'复制转义后的字符串，可以直接贴进代码或另一个 JSON 里'} onClick={() => copy(escaped(), '已复制转义')}>复制转义</button>
                <button className="btn" title="复制压成一行的 JSON，并将中文、emoji 等非 ASCII 字符转为 Unicode 转义" onClick={() => copy(escaped(true), '已复制 Unicode 压缩')}>复制 Unicode 压缩</button>
                <button className="btn btn-icon" title="下载为 .json 文件" onClick={download}><Download size={15} /></button>
              </>}
            </div>

            {!deferredInput.trim() ? (
              <div className="empty">
                <div className="empty-title">在左边粘贴 JSON，这里显示格式化结果</div>
                <ul>
                  <li>数组、对象旁边直接标出元素个数，折叠后也看得到</li>
                  <li>单引号、尾逗号、注释、少了括号的内容会自动修复，并告诉你改了哪里</li>
                  <li>超长的数字 id 不会被四舍五入，key 的顺序也不会变</li>
                  <li>值是一段 JSON 文本的字符串，可以就地展开</li>
                  <li>搜索、JSONPath 过滤、表格视图、转 TypeScript / YAML / CSV</li>
                </ul>
              </div>
            ) : !parsed.ok ? (
              <div className="empty"><div className="empty-title empty-title-error">这段内容解析不了</div><p>{parsed.error?.message}</p></div>
            ) : tab === 'tree' ? (
              <>
                <div className="tree-controls">
                  <button className="chip" title="展开所有层级" onClick={() => { updateSettings({ level: 0 }); setExpandAllSignal((n) => n + 1) }}>全部展开</button>
                  <span className="chip-group" title="只展开到第几层，更深的折叠起来"><span className="chip-label">层级</span>{[1, 2, 3, 4].map((n) => <button key={n} className="chip" onClick={() => updateSettings({ level: settings.level === n ? 0 : n })}>{n}</button>)}</span>
                  <span className="toolbar-sep" />
                  <label className="check" title="对象的 key 按字母顺序显示（不改动左边的输入）"><input type="checkbox" checked={settings.keySort} onChange={(e) => updateSettings({ keySort: e.target.checked })} />key 排序</label>
                  <label className="check" title="值是一段 JSON 文本的字符串，自动展开成树"><input type="checkbox" checked={settings.expandNested} onChange={(e) => updateSettings({ expandNested: e.target.checked })} />展开嵌套 JSON</label>
                  <label className="check" title="在数组元素前显示下标"><input type="checkbox" checked={settings.showIndex} onChange={(e) => updateSettings({ showIndex: e.target.checked })} />下标</label>
                  <label className="check" title="长内容自动换行"><input type="checkbox" checked={settings.wrap} onChange={(e) => updateSettings({ wrap: e.target.checked })} />换行</label>
                  <label className="check" title="缩进宽度，同时用于复制和下载的内容">缩进<select value={settings.indent} onChange={(e) => updateSettings({ indent: e.target.value as Settings['indent'] })}><option value="2">2 空格</option><option value="4">4 空格</option><option value="tab">Tab</option></select></label>
                </div>
                <div className="tree-search">
                  <div className="field"><Search size={14} />
                    <input
                      ref={searchInputRef}
                      placeholder="搜索 key 或值"
                      spellCheck={false}
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') { e.preventDefault(); navMatch(e.shiftKey ? -1 : 1) }
                        else if (e.key === 'Escape') setSearch('')
                      }}
                    />
                    {search.trim() && <span className={'field-count' + (matches.matches.length === 0 ? ' field-count-none' : '')}>
                      {matches.matches.length === 0 ? '无结果' : `${matchIndex + 1}/${matches.matches.length}${matches.truncated ? '+' : ''}`}
                    </span>}
                    <button className={'field-btn' + (settings.caseSensitive ? ' field-btn-on' : '')} title="区分大小写" onClick={() => updateSettings({ caseSensitive: !settings.caseSensitive })}><CaseSensitive size={15} /></button>
                    <button className="field-btn" title="上一个（Shift+Enter）" onClick={() => navMatch(-1)}><ChevronUp size={15} /></button>
                    <button className="field-btn" title="下一个（Enter）" onClick={() => navMatch(1)}><ChevronDown size={15} /></button>
                  </div>
                  <div className={'field' + (pathResult.error ? ' field-error' : '')}>
                    <Filter size={14} />
                    <input
                      placeholder="JSONPath 过滤，如 $.data.list[*].name"
                      spellCheck={false}
                      value={jsonPath}
                      onChange={(e) => setJsonPath(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Escape') setJsonPath('') }}
                    />
                    {pathResult.paths && <span className={'field-count' + (pathResult.paths.length === 0 ? ' field-count-none' : '')}>
                      {pathResult.paths.length === 0 ? '无匹配' : `${pathResult.paths.length} 个`}
                    </span>}
                    {jsonPath && <button className="field-btn" title="清除过滤" onClick={() => setJsonPath('')}><X size={15} /></button>}
                  </div>
                </div>
                {pathResult.error && <div className="notice notice-error">JSONPath 有误：{pathResult.error}</div>}
                {pathResult.paths && pathResult.paths.length > FILTER_RENDER_LIMIT && <div className="notice notice-info">匹配到 {pathResult.paths.length} 个节点，只显示前 {FILTER_RENDER_LIMIT} 个</div>}
                {pathResult.paths && pathResult.paths.length === 0
                  ? <div className="empty-hint">没有节点匹配这个 JSONPath</div>
                  : <TreeView value={value} settings={settings} search={search} filterRoots={filterRoots} revealPath={currentMatch} onEdit={editValue} onCopy={(t) => copy(t)} currentPath={currentPath} onSelect={setCurrentPath} expandAllSignal={expandAllSignal} />}
              </>
            ) : tab === 'table' ? (
              <TableView value={value} onCopy={(t) => copy(t)} />
            ) : tab === 'text' ? (
              <div className="pane-body">
                <CodeEditor value={prettyText} onChange={(text) => { setInput(text); onTextChange(text) }} theme={dark ? 'dark' : 'light'} />
                <div className="notice notice-info"><div className="notice-row"><CheckCircle2 size={14} /><span>可直接编辑，修改会同步到左侧；支持撤销、搜索和折叠。</span></div></div>
              </div>
            ) : (
              <ConvertView value={value} tab={tab} onCopy={(t) => copy(t)} onBackToInput={(text) => { setInput(text); onTextChange(text) }} indent={indent} />
            )}
            {deferredInput.trim() && <footer className="statusbar">
              <span className="faint">双击字段名或值直接编辑 · Enter 保存 · Esc 取消</span>
              <span className="statusbar-gap" />
              <span className="faint">{stats.nodes} 个节点 · {stats.depth} 层</span>
            </footer>}
          </section>
        </div>
      </div>
    </div>
  )
}
