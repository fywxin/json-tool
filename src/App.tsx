import { useEffect, useState, useCallback, useMemo } from 'react'
import { Monitor, Moon, Sun, History, Share2, ClipboardCopy } from 'lucide-react'
import FormatView from './components/FormatView'
import DiffPage from './components/DiffPage'
import ToolsPage from './components/ToolsPage'
import Toasts, { useToasts } from './components/Toasts'
import { loadSettings, saveSettings, loadHistory, clearHistory, removeHistory } from './lib/storage'
import type { Mode, Settings, Theme } from './lib/types'
import { byteSize } from './lib/json'
import { compressToEncodedURIComponent } from './lib/lzstring'

const themeLabels: Record<Theme, string> = { system: '跟随系统', light: '浅色', dark: '深色' }
const themeIcons: Record<Theme, typeof Monitor> = { system: Monitor, light: Sun, dark: Moon }
const themeOrder: Theme[] = ['system', 'light', 'dark']

export default function App() {
  const [settings, setSettings] = useState<Settings>(() => loadSettings())
  const [mode, setMode] = useState<Mode>('format')
  const [drawer, setDrawer] = useState(false)
  const [shareOpen, setShareOpen] = useState(false)
  const [history, setHistory] = useState(loadHistory())
  const [currentText, setCurrentText] = useState('')
  const { toasts, push } = useToasts()

  // 应用主题到 <html>
  useEffect(() => {
    const apply = () => {
      const dark = settings.theme === 'dark' || (settings.theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)
      document.documentElement.dataset.theme = dark ? 'dark' : 'light'
    }
    apply()
    saveSettings(settings)
    const mq = matchMedia('(prefers-color-scheme: dark)')
    mq.addEventListener('change', apply)
    return () => mq.removeEventListener('change', apply)
  }, [settings])

  const updateSettings = useCallback((patch: Partial<Settings>) => setSettings((s) => ({ ...s, ...patch })), [])
  const cycleTheme = () => {
    const next = themeOrder[(themeOrder.indexOf(settings.theme) + 1) % themeOrder.length]
    updateSettings({ theme: next })
    push(`主题：${themeLabels[next]}（点击切换）`)
  }

  const ThemeIcon = themeIcons[settings.theme]

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand"><span className="brand-mark">{'{}'}</span>JSON 格式化</div>
        <nav className="modes">
          <button className={'mode' + (mode === 'format' ? ' mode-active' : '')} aria-current={mode === 'format' ? 'page' : undefined} onClick={() => setMode('format')}>格式化</button>
          <button className={'mode' + (mode === 'diff' ? ' mode-active' : '')} aria-current={mode === 'diff' ? 'page' : undefined} onClick={() => setMode('diff')}>对比</button>
          <button className={'mode' + (mode === 'tools' ? ' mode-active' : '')} aria-current={mode === 'tools' ? 'page' : undefined} onClick={() => setMode('tools')}>工具箱</button>
        </nav>
        <span className="toolbar-gap" />
        <span className="privacy" title="解析、转换、历史记录全部在你的浏览器里完成">内容只在本机处理，不会上传</span>
        <button className="btn btn-ghost" title="最近处理过的 JSON" onClick={() => { setHistory(loadHistory()); setDrawer(true) }}><History size={15} /> 历史</button>
        <button className="btn btn-ghost" title="生成一个带着当前内容的链接" disabled={!currentText} onClick={() => setShareOpen(true)}><Share2 size={15} /> 分享</button>
        <button className="btn btn-icon" title={`主题：${themeLabels[settings.theme]}（点击切换）`} onClick={cycleTheme}><ThemeIcon size={15} /></button>
      </header>

      <main className="main">
        {mode === 'format' && (
          <FormatView
            settings={settings}
            updateSettings={updateSettings}
            onTextChange={setCurrentText}
            onHistoryChange={setHistory}
            push={push}
          />
        )}
        {mode === 'diff' && <DiffPage settings={settings} push={push} onCurrentText={setCurrentText} />}
        {mode === 'tools' && <ToolsPage settings={settings} push={push} currentText={currentText} />}
      </main>

      {drawer && (
        <div className="overlay" onClick={() => setDrawer(false)}>
          <aside className="drawer" onClick={(e) => e.stopPropagation()}>
            <div className="drawer-head">
              <strong>历史记录</strong>
              <span className="faint">保存在这个浏览器里，最多 30 条</span>
              <span className="toolbar-gap" />
              <button className="btn" onClick={() => { if (confirm('清空全部历史记录？这个操作不能撤销。')) setHistory(clearHistory()) }}>清空全部</button>
              <button className="btn btn-icon" title="关闭" onClick={() => setDrawer(false)}>×</button>
            </div>
            <div className="drawer-body">
              {history.length === 0 ? (
                <div className="empty-hint">还没有记录。粘贴过的合法 JSON 会自动保存到这里。</div>
              ) : history.map((item) => (
                <div className="history-item" key={item.id}>
                  <button className="history-main" title="点击恢复到输入框" onClick={() => {
                    setCurrentText(item.text)
                    window.dispatchEvent(new CustomEvent('restore-text', { detail: item.text }))
                    setMode('format')
                    setDrawer(false)
                  }}>
                    <span className="history-preview">{item.text.slice(0, 120).replace(/\n/g, ' ')}</span>
                    <span className="history-meta">
                      <span>{new Date(item.time).toLocaleString()}</span>
                      <span className="tag">{byteSize(item.text)} B</span>
                      <span className="tag">当前</span>
                    </span>
                  </button>
                  <button className="btn btn-icon btn-danger" title="删除这条" onClick={() => setHistory(removeHistory(item.id))}>×</button>
                </div>
              ))}
            </div>
          </aside>
        </div>
      )}

      {shareOpen && (
        <div className="overlay overlay-center" onClick={() => setShareOpen(false)}>
          <div className="dialog" onClick={(e) => e.stopPropagation()}>
            <div className="drawer-head"><strong>分享链接</strong><span className="toolbar-gap" /><button className="btn btn-icon" onClick={() => setShareOpen(false)}>×</button></div>
            <div className="dialog-body">
              <p className="faint">内容经过压缩后直接放在链接的 # 后面，不会上传到任何服务器。也就是说，拿到链接的人都能看到这份内容，别用它发敏感数据。</p>
              <ShareDialog text={currentText} push={push} />
            </div>
          </div>
        </div>
      )}

      <Toasts toasts={toasts} />
    </div>
  )
}

function ShareDialog({ text, push }: { text: string; push: (s: string, e?: boolean) => void }) {
  // LZ 压缩对大文本较贵，只在内容变化时算一次
  const url = useMemo(() => `${location.origin}${location.pathname}#${compressToEncodedURIComponent(text)}`, [text])
  const [copied, setCopied] = useState(false)
  return (
    <>
      <textarea className="share-url" readOnly value={url} onFocus={(e) => e.currentTarget.select()} />
      {url.length > 4000 && <p className="faint">内容太大，这个链接很可能打不开。这种大小建议直接把文件发给对方。</p>}
      <p className="faint">链接比较长，有些聊天软件或邮件会把它截断，对方打开后内容会不完整。</p>
      <button className="btn btn-primary" onClick={async () => {
        try { await navigator.clipboard.writeText(url); setCopied(true); push('已复制'); setTimeout(() => setCopied(false), 1500) }
        catch { push('复制失败，浏览器没有给剪贴板权限', true) }
      }}><ClipboardCopy size={14} /> {copied ? '已复制' : '复制链接'}</button>
    </>
  )
}
