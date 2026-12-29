import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { EditorState, Compartment, type Extension } from '@codemirror/state'
import { EditorView, keymap, placeholder as cmPlaceholder, highlightActiveLine, highlightActiveLineGutter, lineNumbers, drawSelection, rectangularSelection } from '@codemirror/view'
import { extractSubJSON, minifySubJSON } from '../lib/subjson'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { json } from '@codemirror/lang-json'
import { syntaxHighlighting, HighlightStyle, indentOnInput, bracketMatching, foldGutter, foldKeymap } from '@codemirror/language'
import { tags as t } from '@lezer/highlight'

interface Props {
  value: string
  onChange?: (value: string) => void
  placeholder?: string
  editable?: boolean
  theme: 'light' | 'dark'
  readOnly?: boolean
  onReady?: (view: EditorView) => void
  /** 右键菜单操作后的提示回调 */
  onToast?: (s: string, err?: boolean) => void
}

/** 与站点 CSS 变量一致的 CodeMirror 高亮 */
function makeHighlightStyle(dark: boolean) {
  return HighlightStyle.define([
    { tag: t.propertyName, color: dark ? '#79c0ff' : '#0550ae' },
    { tag: t.string, color: dark ? '#7ee787' : '#116329' },
    { tag: t.number, color: dark ? '#ffa657' : '#953800' },
    { tag: t.bool, color: dark ? '#ff7b72' : '#cf222e' },
    { tag: t.null, color: dark ? '#d2a8ff' : '#8250df' },
    { tag: t.punctuation, color: dark ? '#9da7b1' : '#59636e' },
    { tag: t.comment, color: dark ? '#6e7681' : '#8c959f', fontStyle: 'italic' },
  ])
}

function makeTheme(dark: boolean) {
  return EditorView.theme({
    '&': { height: '100%', fontSize: '13px', backgroundColor: 'transparent' },
    '.cm-scroller': { fontFamily: 'var(--mono)', lineHeight: '1.5' },
    '.cm-content': { padding: '6px 0', caretColor: 'var(--text)' },
    '.cm-line': { padding: '0 12px' },
    '.cm-gutters': { backgroundColor: dark ? '#0d1117' : '#fff', border: 'none', color: '#8c959f' },
    '.cm-lineNumbers .cm-gutterElement': { padding: '0 12px 0 8px', minWidth: '40px' },
    '.cm-activeLine': { backgroundColor: dark ? '#161b22' : '#f6f8fa' },
    '.cm-activeLineGutter': { backgroundColor: dark ? '#161b22' : '#f6f8fa' },
    '.cm-selectionBackground': { backgroundColor: 'var(--selection) !important' },
    '.cm-placeholder': { color: '#8c959f', fontFamily: 'var(--sans)' },
    '&.cm-focused': { outline: 'none' },
  }, { dark })
}

/** 超过这个长度时，编辑器内容变更延迟通知 React，避免连续输入触发全量重算 */
const LARGE_DOC = 200_000
const NOTIFY_DELAY = 120

interface ContextMenuState { x: number; y: number; sub: string; selection: string; docLength: number }

export default function CodeEditor({ value, onChange, placeholder, editable = true, theme, readOnly = false, onReady, onToast }: Props) {
  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const onChangeRef = useRef(onChange)
  const themeCompartment = useRef(new Compartment())
  // 缓存最近一次文档内容：外部 value 同步时不再调 doc.toString() 做全量比较
  const docRef = useRef(value)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [menu, setMenu] = useState<ContextMenuState | null>(null)
  const setMenuRef = useRef(setMenu)
  const toastRef = useRef(onToast)
  onChangeRef.current = onChange
  setMenuRef.current = setMenu
  toastRef.current = onToast

  // 菜单出现后，点击外部或按 Esc 关闭
  useEffect(() => {
    if (!menu) return
    const close = () => setMenu(null)
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenu(null) }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', onKey)
    window.addEventListener('resize', close)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', onKey)
      window.removeEventListener('resize', close)
    }
  }, [menu])

  const copyText = async (text: string, okMsg: string) => {
    try { await navigator.clipboard.writeText(text); toastRef.current?.(okMsg) }
    catch { toastRef.current?.('复制失败，没有剪贴板权限', true) }
    setMenu(null)
  }

  useEffect(() => {
    if (!hostRef.current) return
    const extensions: Extension[] = [
      lineNumbers(),
      highlightActiveLineGutter(),
      highlightActiveLine(),
      history(),
      drawSelection(),
      rectangularSelection(),
      indentOnInput(),
      bracketMatching(),
      foldGutter(),
      keymap.of([...defaultKeymap, ...historyKeymap, ...foldKeymap, indentWithTab]),
      json(),
      syntaxHighlighting(makeHighlightStyle(theme === 'dark')),
      themeCompartment.current.of(makeTheme(theme === 'dark')),
      EditorState.readOnly.of(readOnly || !editable),
      EditorView.lineWrapping,
      // 光标位于 { 或 [ 之后时，右键弹出「复制子 JSON 内容」
      EditorView.domEventHandlers({
        contextmenu: (event, view) => {
          const doc = view.state.doc.toString()
          const raw = extractSubJSON(doc, view.state.selection.main.head)
          if (raw === null) return false // 不满足条件时保留系统原生右键菜单
          const sub = minifySubJSON(raw) // 复制出去的内容始终为压缩后的单行 JSON
          event.preventDefault()
          const sel = view.state.selection.main
          const rect = (event as MouseEvent)
          setMenuRef.current({
            x: Math.min(rect.clientX, window.innerWidth - 220),
            y: Math.min(rect.clientY, window.innerHeight - 130),
            sub,
            selection: view.state.sliceDoc(sel.from, sel.to),
            docLength: doc.length,
          })
          return true
        },
      }),
      EditorView.updateListener.of((update) => {
        if (!update.docChanged) return
        const text = update.state.doc.toString()
        docRef.current = text
        // 大文档下把「通知 React」合并到一次，避免每个事务都触发一次全量解析/序列化/树构建
        if (text.length > LARGE_DOC && onChangeRef.current) {
          if (timerRef.current) clearTimeout(timerRef.current)
          timerRef.current = setTimeout(() => {
            timerRef.current = null
            onChangeRef.current?.(docRef.current)
          }, NOTIFY_DELAY)
        } else {
          onChangeRef.current?.(text)
        }
      }),
    ]
    if (placeholder) extensions.push(cmPlaceholder(placeholder))
    const state = EditorState.create({ doc: value, extensions })
    const view = new EditorView({ state, parent: hostRef.current })
    viewRef.current = view
    onReady?.(view)
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current)
      view.destroy(); viewRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 外部 value 变化时同步（用缓存的文档文本比较，避免每次 render 全量 doc.toString()）
  useEffect(() => {
    const view = viewRef.current
    if (!view || docRef.current === value) return
    const current = view.state.doc.toString()
    docRef.current = value
    if (current !== value) {
      view.dispatch({ changes: { from: 0, to: current.length, insert: value } })
    }
  }, [value])

  // 主题切换
  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    view.dispatch({
      effects: themeCompartment.current.reconfigure([
        makeTheme(theme === 'dark'),
        syntaxHighlighting(makeHighlightStyle(theme === 'dark')),
      ]),
    })
  }, [theme])

  return <>
    <div className="editor" ref={hostRef} />
    {menu && createPortal(
      <div className="cm-ctx" style={{ left: menu.x, top: menu.y }} onMouseDown={(e) => e.stopPropagation()}>
        <button className="cm-ctx-primary" onClick={() => void copyText(menu.sub, '已复制子 JSON 内容')}>
          复制子 JSON 内容 <span className="cm-ctx-hint">压缩 {menu.sub.length} 字符</span>
        </button>
        {menu.selection && <button onClick={() => void copyText(menu.selection, '已复制所选内容')}>复制所选内容</button>}
        <button onClick={() => {
          const view = viewRef.current
          if (view) view.dispatch({ selection: { anchor: 0, head: menu.docLength } })
          setMenu(null)
        }}>全选</button>
      </div>,
      document.body,
    )}
  </>
}
