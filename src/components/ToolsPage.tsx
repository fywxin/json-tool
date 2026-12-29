import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import {
  Link2,
  Link,
  Binary,
  Clock,
  KeyRound,
  Type,
  Code2,
  Fingerprint,
  Sparkles,
  Trash2,
  ClipboardCopy,
  ClipboardPaste,
  CornerDownLeft,
  Plus,
  RefreshCw,
  Copy,
  type LucideIcon,
} from 'lucide-react'
import {
  urlEncode,
  urlDecode,
  parseUrlParams,
  buildUrl,
  base64Encode,
  base64Decode,
  unicodeEncode,
  unicodeDecode,
  asciiEncode,
  asciiDecode,
  timestampToDate,
  dateToTimestamp,
  parseTimestampInput,
  timestampToISO,
  weekdayLabel,
  relativeTime,
  toDateTimeLocal,
  normalizeDateTimeInput,
  timezoneLabel,
  COMMON_TIMEZONES,
  timestampToDateInZone,
  weekdayLabelInZone,
  zoneDiffLabel,
  analyzeJWT,
  hashDigest,
  type UrlCodecMode,
  type TimestampUnit,
  type ParsedUrl,
  type JWTInfo,
  type HashAlgorithm,
} from '../lib/tools'
import type { Settings } from '../lib/types'

interface Props {
  settings: Settings
  push: (s: string, e?: boolean) => void
  currentText: string // 从格式化页带来的当前内容，部分工具可“填入当前”
}

type Push = Props['push']

/** 八个工具的标识 */
type ToolId = 'url' | 'urlparams' | 'base64' | 'timestamp' | 'jwt' | 'unicode' | 'ascii' | 'hash'

interface ToolDef {
  id: ToolId
  label: string
  icon: LucideIcon
}

const TOOLS: ToolDef[] = [
  { id: 'timestamp', label: '时间戳', icon: Clock },
  { id: 'url', label: 'URL 编解码', icon: Link2 },
  { id: 'urlparams', label: 'URL 参数', icon: Link },
  { id: 'base64', label: 'Base64', icon: Binary },
  { id: 'jwt', label: 'JWT 查看', icon: KeyRound },
  { id: 'unicode', label: 'Unicode', icon: Type },
  { id: 'ascii', label: 'ASCII', icon: Code2 },
  { id: 'hash', label: 'Hash 摘要', icon: Fingerprint },
]

/** 把未知异常转成可展示的中文错误信息 */
function errMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/** 标题 + 描述，所有工具统一结构 */
function ToolHeader({ title, description }: { title: string; description: string }) {
  return (
    <>
      <h2>{title}</h2>
      <p className="tool-description">{description}</p>
    </>
  )
}

interface DemoToolbarProps {
  onDemo: () => void
  onClear: () => void
  onFillCurrent?: () => void
  hasCurrent?: boolean
}

/** 通用的“示例 / 清空 / 填入当前”工具栏 */
function DemoToolbar({ onDemo, onClear, onFillCurrent, hasCurrent }: DemoToolbarProps) {
  return (
    <div className="tool-actions">
      <button className="btn" onClick={onDemo}><Sparkles size={14} /> 示例</button>
      <button className="btn btn-ghost" onClick={onClear}><Trash2 size={14} /> 清空</button>
      {onFillCurrent && (
        <button
          className="btn"
          title="填入格式化页带来的当前内容"
          disabled={!hasCurrent}
          onClick={onFillCurrent}
        >
          <ClipboardPaste size={14} /> 填入当前
        </button>
      )}
    </div>
  )
}

/** 结果区：有错误时展示错误块，否则展示只读结果框 */
function ResultArea({ result, error, placeholder }: { result: string; error: string | null; placeholder?: string }) {
  if (error) return <div className="tool-error">{error}</div>
  return (
    <textarea
      className="tool-result"
      readOnly
      value={result}
      placeholder={placeholder ?? '结果会显示在这里'}
      onFocus={(e) => e.currentTarget.select()}
    />
  )
}

/** 结果的通用操作：复制结果、结果放回输入 */
function ResultActions({ result, push, onBackToInput }: { result: string; push: Push; onBackToInput: () => void }) {
  const copy = async () => {
    if (!result) return
    try {
      await navigator.clipboard.writeText(result)
      push('已复制')
    } catch {
      push('复制失败，浏览器没有给剪贴板权限', true)
    }
  }
  return (
    <div className="tool-actions">
      <button className="btn" disabled={!result} onClick={() => { void copy() }}>
        <ClipboardCopy size={14} /> 复制结果
      </button>
      <button className="btn" disabled={!result} onClick={onBackToInput}>
        <CornerDownLeft size={14} /> 结果放回输入
      </button>
    </div>
  )
}

interface ResultPanelProps {
  result: string
  error: string | null
  push: Push
  onBackToInput: () => void
  placeholder?: string
}

/** 单输入单结果工具的完整结果面板 */
function ResultPanel({ result, error, push, onBackToInput, placeholder }: ResultPanelProps) {
  return (
    <div className="tool-field">
      <label>结果</label>
      <ResultArea result={result} error={error} placeholder={placeholder} />
      <ResultActions result={result} push={push} onBackToInput={onBackToInput} />
    </div>
  )
}

export default function ToolsPage({ settings, push, currentText }: Props) {
  const [active, setActive] = useState<ToolId>('timestamp')

  // 深色主题跟随 settings.theme（system 时再读取系统偏好）
  const dark = settings.theme === 'dark'
    || (settings.theme === 'system' && typeof matchMedia !== 'undefined' && matchMedia('(prefers-color-scheme: dark)').matches)
  const themeStyle: CSSProperties = { colorScheme: dark ? 'dark' : 'light' }

  return (
    <div className="toolbox" style={themeStyle}>
      <nav className="tool-nav">
        {TOOLS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            className={'btn' + (active === id ? ' tool-selected' : '')}
            onClick={() => setActive(id)}
          >
            <Icon size={15} /> {label}
          </button>
        ))}
      </nav>
      <div className="tool-workspace">
        {active === 'url' && <UrlCodecTool push={push} currentText={currentText} />}
        {active === 'urlparams' && <UrlParamsTool push={push} currentText={currentText} />}
        {active === 'base64' && <Base64Tool push={push} currentText={currentText} />}
        {active === 'timestamp' && <TimestampTool push={push} />}
        {active === 'jwt' && <JwtTool push={push} currentText={currentText} />}
        {active === 'unicode' && <UnicodeTool push={push} currentText={currentText} />}
        {active === 'ascii' && <AsciiTool push={push} currentText={currentText} />}
        {active === 'hash' && <HashTool push={push} currentText={currentText} />}
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* 1. URL 编解码                                                       */
/* ------------------------------------------------------------------ */

function UrlCodecTool({ push, currentText }: { push: Push; currentText: string }) {
  const [input, setInput] = useState('')
  const [mode, setMode] = useState<UrlCodecMode>('component')
  const [result, setResult] = useState('')
  const [error, setError] = useState<string | null>(null)

  const reset = () => { setResult(''); setError(null) }

  const run = (decode: boolean) => {
    reset()
    try {
      setResult(decode ? urlDecode(input, mode) : urlEncode(input, mode))
    } catch (err) {
      setError(errMessage(err))
    }
  }

  return (
    <section className="tool-content">
      <ToolHeader title="URL 编解码" description="参数值、完整 URI 与表单编码，每次解码一层。" />
      <DemoToolbar
        onDemo={() => { setInput('https://example.com/搜索?q=你好 world&x=1'); reset() }}
        onClear={() => { setInput(''); reset() }}
        onFillCurrent={() => { setInput(currentText); reset() }}
        hasCurrent={!!currentText}
      />
      <div className="tool-actions">
        <label>
          模式
          <select value={mode} onChange={(e) => setMode(e.target.value as UrlCodecMode)}>
            <option value="component">参数值</option>
            <option value="uri">完整 URI</option>
            <option value="form">表单值</option>
          </select>
        </label>
        <button className="btn btn-primary" onClick={() => run(false)}>编码</button>
        <button className="btn" onClick={() => run(true)}>解码</button>
      </div>
      <div className="tool-field">
        <label>输入</label>
        <textarea value={input} onChange={(e) => setInput(e.target.value)} placeholder="输入要编码或解码的内容" />
      </div>
      <ResultPanel result={result} error={error} push={push} onBackToInput={() => setInput(result)} />
    </section>
  )
}

/* ------------------------------------------------------------------ */
/* 2. URL 参数解析                                                     */
/* ------------------------------------------------------------------ */

function UrlParamsTool({ push, currentText }: { push: Push; currentText: string }) {
  const [input, setInput] = useState('')
  const [parts, setParts] = useState<ParsedUrl | null>(null)
  const [result, setResult] = useState('')
  const [error, setError] = useState<string | null>(null)

  const parse = () => {
    setResult('')
    setError(null)
    try {
      setParts(parseUrlParams(input))
    } catch (err) {
      setParts(null)
      setError(errMessage(err))
    }
  }

  // 修改某个参数的键或值
  const updateParam = (index: number, field: 'key' | 'value', value: string) => {
    setParts((prev) => {
      if (!prev) return prev
      const params = prev.params.map((p, i) => (i === index ? { ...p, [field]: value } : p))
      return { ...prev, params }
    })
  }
  const addParam = () => {
    setParts((prev) => (prev ? { ...prev, params: [...prev.params, { key: '', value: '' }] } : prev))
  }
  const removeParam = (index: number) => {
    setParts((prev) => (prev ? { ...prev, params: prev.params.filter((_, i) => i !== index) } : prev))
  }

  const generate = () => {
    if (!parts) {
      setError('请先解析 URL')
      return
    }
    setError(null)
    try {
      setResult(buildUrl(parts))
    } catch (err) {
      setError(errMessage(err))
    }
  }

  const clear = () => {
    setInput('')
    setParts(null)
    setResult('')
    setError(null)
  }

  return (
    <section className="tool-content">
      <ToolHeader title="URL 参数解析" description="编辑查询参数，保留重复参数与空值。生成时编码形式可能规范化。" />
      <DemoToolbar
        onDemo={() => { setInput('https://example.com:8080/api/search?q=hello+world&page=1&q=重复&empty='); setParts(null); setResult(''); setError(null) }}
        onClear={clear}
        onFillCurrent={() => { setInput(currentText); setParts(null); setResult(''); setError(null) }}
        hasCurrent={!!currentText}
      />
      <div className="tool-field">
        <label>URL</label>
        <textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          style={{ minHeight: 60 }}
          placeholder="输入绝对 HTTP/HTTPS URL"
        />
      </div>
      <div className="tool-actions">
        <button className="btn btn-primary" onClick={parse}>解析 URL</button>
      </div>
      {error && <div className="tool-error">{error}</div>}
      {parts && (
        <div className="tool-url-parts">
          <dl>
            <div><dt>协议</dt><dd>{parts.protocol}</dd></div>
            <div><dt>主机</dt><dd>{parts.host}</dd></div>
            <div><dt>端口</dt><dd>{parts.port || '（默认）'}</dd></div>
            <div><dt>路径</dt><dd>{parts.path}</dd></div>
          </dl>
          <div className="tool-actions"><strong>Query 参数</strong></div>
          {parts.params.length === 0 && <div className="faint">没有查询参数</div>}
          {parts.params.map((param, index) => (
            <div className="tool-param" key={index}>
              <input value={param.key} onChange={(e) => updateParam(index, 'key', e.target.value)} placeholder="参数名" />
              <input value={param.value} onChange={(e) => updateParam(index, 'value', e.target.value)} placeholder="参数值" />
              <button className="btn btn-ghost" title="删除该参数" onClick={() => removeParam(index)}>
                <Trash2 size={14} />
              </button>
            </div>
          ))}
          <div className="tool-actions">
            <button className="btn" onClick={addParam}><Plus size={14} /> 添加参数</button>
            <button className="btn btn-primary" onClick={generate}>生成 URL</button>
          </div>
          <ResultPanel result={result} error={null} push={push} onBackToInput={() => setInput(result)} />
        </div>
      )}
    </section>
  )
}

/* ------------------------------------------------------------------ */
/* 3. Base64                                                           */
/* ------------------------------------------------------------------ */

function Base64Tool({ push, currentText }: { push: Push; currentText: string }) {
  const [input, setInput] = useState('')
  const [urlSafe, setUrlSafe] = useState(false)
  const [result, setResult] = useState('')
  const [error, setError] = useState<string | null>(null)

  const reset = () => { setResult(''); setError(null) }
  const run = (decode: boolean) => {
    reset()
    try {
      setResult(decode ? base64Decode(input, urlSafe) : base64Encode(input, urlSafe))
    } catch (err) {
      setError(errMessage(err))
    }
  }

  return (
    <section className="tool-content">
      <ToolHeader title="Base64" description="UTF-8 文本与 Base64 / Base64URL 转换。" />
      <DemoToolbar
        onDemo={() => { setInput('你好 world + & /'); reset() }}
        onClear={() => { setInput(''); reset() }}
        onFillCurrent={() => { setInput(currentText); reset() }}
        hasCurrent={!!currentText}
      />
      <div className="tool-actions">
        <label>
          形式
          <select value={urlSafe ? 'url' : 'standard'} onChange={(e) => setUrlSafe(e.target.value === 'url')}>
            <option value="standard">标准 Base64</option>
            <option value="url">Base64URL</option>
          </select>
        </label>
        <button className="btn btn-primary" onClick={() => run(false)}>编码</button>
        <button className="btn" onClick={() => run(true)}>解码</button>
      </div>
      <div className="tool-field">
        <label>输入</label>
        <textarea value={input} onChange={(e) => setInput(e.target.value)} placeholder="输入要编码或解码的 UTF-8 文本" />
      </div>
      <ResultPanel result={result} error={error} push={push} onBackToInput={() => setInput(result)} />
    </section>
  )
}

/* ------------------------------------------------------------------ */
/* 4. 时间戳                                                           */
/* ------------------------------------------------------------------ */

/** 一行可单独复制的结果 */
function TimeValueRow({ label, value, mono = true, onCopy }: { label: string; value: string; mono?: boolean; onCopy: () => void }) {
  return (
    <div className="ts-value-row">
      <span className="ts-value-label">{label}</span>
      <code className={mono ? 'ts-value-code' : 'ts-value-code ts-value-sans'}>{value}</code>
      <button className="btn btn-icon btn-copy" aria-label={`复制${label}`} onClick={onCopy}>
        <Copy size={13} />
      </button>
    </div>
  )
}

/** 常用时区对照：固定 UTC 偏移，不随夏令时变化；strip 用于结果区的单行紧凑版 */
function ZoneClockGrid({ ms, onCopy, variant = 'card' }: {
  ms: number
  onCopy: (text: string, label?: string) => void
  variant?: 'card' | 'strip'
}) {
  if (variant === 'strip') {
    return (
      <div className="ts-zone-strip">
        {COMMON_TIMEZONES.map((zone) => {
          const full = timestampToDateInZone(ms, zone.offset)
          const time = full.split(' ')[1].slice(0, 8)
          return (
            <button
              className="ts-zone-pill"
              key={zone.id}
              aria-label={`复制 ${zone.name} 时间 ${full}`}
              onClick={() => onCopy(full, `已复制 ${zone.name} 时间`)}
            >
              <span className="ts-zone-name">{zone.name}</span>
              <span className="ts-zone-pill-time">{time}</span>
              <Copy size={11} />
            </button>
          )
        })}
      </div>
    )
  }
  return (
    <div className="ts-zone-grid">
      {COMMON_TIMEZONES.map((zone) => {
        const full = timestampToDateInZone(ms, zone.offset)
        const [date, time] = full.split(' ')
        return (
          <div className="ts-zone-card" key={zone.id}>
            <div className="ts-zone-head">
              <span className="ts-zone-name">{zone.name}</span>
              <span className="ts-zone-time">{time.slice(0, 8)}</span>
              <button
                className="btn btn-icon btn-copy"
                aria-label={`复制 ${zone.name} 时间`}
                onClick={() => onCopy(full, `已复制 ${zone.name} 时间`)}
              ><Copy size={12} /></button>
            </div>
            <div className="ts-zone-meta">{date} · {weekdayLabelInZone(ms, zone.offset)} · {zone.city} · {zoneDiffLabel(zone.offset)}</div>
          </div>
        )
      })}
    </div>
  )
}

function TimestampTool({ push }: { push: Push }) {
  const [now, setNow] = useState(() => Date.now())
  const [utc, setUtc] = useState(false)
  const [unit, setUnit] = useState<TimestampUnit>('auto')
  // 打开工具即带当前时间，常用场景无需先手动输入
  const [tsInput, setTsInput] = useState(() => String(Date.now()))
  const [dateInput, setDateInput] = useState(() => toDateTimeLocal(Date.now(), false).replace('T', ' '))
  const [picker, setPicker] = useState(() => toDateTimeLocal(Date.now(), false).replace(/\.\d{3}$/, ''))

  // 每秒刷新「当前时间」卡片
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [])

  const tz = useMemo(() => timezoneLabel(), [])
  const nowSec = Math.floor(now / 1000)
  const nowLocal = timestampToDate(now, false)
  const nowUtc = timestampToDate(now, true)
  const nowISO = timestampToISO(now)

  const copy = async (text: string, label = '已复制') => {
    try {
      await navigator.clipboard.writeText(text)
      push(label)
    } catch {
      push('复制失败，浏览器没有给剪贴板权限', true)
    }
  }

  // 时间戳 → 日期：输入即实时转换
  const tsParsed = useMemo(() => {
    if (!tsInput.trim()) return { ms: null as number | null, error: null as string | null }
    try {
      const ms = parseTimestampInput(tsInput, unit)
      timestampToISO(ms) // 校验 Date 范围
      return { ms, error: null }
    } catch (err) {
      return { ms: null, error: errMessage(err) }
    }
  }, [tsInput, unit])

  // 日期 → 时间戳：输入即实时转换
  const dateParsed = useMemo(() => {
    if (!dateInput.trim()) return { ms: null as number | null, error: null as string | null }
    try {
      return { ms: dateToTimestamp(normalizeDateTimeInput(dateInput), utc), error: null }
    } catch (err) {
      return { ms: null, error: errMessage(err) }
    }
  }, [dateInput, utc])

  /** 把当前时间填入下方两个转换区 */
  const fillNow = () => {
    const ts = unit === 's' ? nowSec : now
    setTsInput(String(ts))
    const local = toDateTimeLocal(now, utc)
    setDateInput(local.replace('T', ' '))
    setPicker(local.replace(/\.\d{3}$/, ''))
  }

  /** 日期时间控件变化 → 同步文本框 */
  const onPickerChange = (val: string) => {
    setPicker(val)
    setDateInput(val ? val.replace('T', ' ').replace(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(?!:)/, '$1:00') : '')
  }

  /** 文本框变化 → 尽量同步日期时间控件 */
  const onDateInput = (val: string) => {
    setDateInput(val)
    const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(?::(\d{2}))?(?:\.(\d{1,3}))?/.exec(val.trim())
    if (m) setPicker(`${m[1]}T${m[2]}${m[3] ? ':' + m[3] : ''}`)
    else setPicker('')
  }

  const clear = () => {
    setTsInput('')
    setDateInput('')
    setPicker('')
  }

  const demo = () => {
    setTsInput('1700000000')
    setUnit('auto')
    setDateInput('2023-11-14 22:13:20.000')
    setPicker('2023-11-14T22:13:20')
  }

  return (
    <section className="tool-content ts-page">
      <ToolHeader title="时间戳" description="实时当前时间、时间戳与日期互转；支持秒 / 毫秒 / 微秒 / 纳秒自动识别，精确到毫秒。" />

      {/* 实时当前时间 */}
      <div className="ts-now">
        <div className="ts-now-head">
          <div className="ts-now-title">
            <span className="tag tag-accent">当前时间</span>
            <strong className="ts-now-main">{nowLocal}</strong>
            <span className="faint">{weekdayLabel(now)} · {tz}</span>
          </div>
          <div className="tool-actions ts-now-btns">
            <button className="btn btn-primary" onClick={fillNow}><RefreshCw size={14} /> 填入当前时间</button>
            <button className="btn" onClick={() => void copy(String(nowSec), '已复制秒级时间戳')}><Copy size={14} /> 复制秒级</button>
            <button className="btn" onClick={() => void copy(String(now), '已复制毫秒时间戳')}><Copy size={14} /> 复制毫秒</button>
          </div>
        </div>
        <div className="ts-now-grid">
          <TimeValueRow label="秒级时间戳" value={String(nowSec)} onCopy={() => void copy(String(nowSec), '已复制秒级时间戳')} />
          <TimeValueRow label="毫秒时间戳" value={String(now)} onCopy={() => void copy(String(now), '已复制毫秒时间戳')} />
          <TimeValueRow label="本地时间" value={nowLocal} onCopy={() => void copy(nowLocal, '已复制本地时间')} />
          <TimeValueRow label="UTC 时间" value={nowUtc} onCopy={() => void copy(nowUtc, '已复制 UTC 时间')} />
          <TimeValueRow label="ISO 8601" value={nowISO} onCopy={() => void copy(nowISO, '已复制 ISO 8601')} />
        </div>
        <div className="ts-zone-section">
          <div className="ts-zone-title">常用时区 <span className="faint">固定 UTC 偏移，不随夏令时变化；点击图标复制完整时间</span></div>
          <ZoneClockGrid ms={now} onCopy={copy} />
        </div>
      </div>

      <div className="tool-actions">
        <label>
          单位
          <select value={unit} onChange={(e) => setUnit(e.target.value as TimestampUnit)}>
            <option value="auto">自动识别</option>
            <option value="s">秒</option>
            <option value="ms">毫秒</option>
          </select>
        </label>
        <label className="check" title="日期 → 时间戳 时按 UTC 解析；不勾选则按本地时区">
          <input type="checkbox" checked={utc} onChange={(e) => setUtc(e.target.checked)} /> 使用 UTC（默认本地时区）
        </label>
        <button className="btn" onClick={demo}><Sparkles size={14} /> 示例</button>
        <button className="btn btn-ghost" onClick={clear}><Trash2 size={14} /> 清空</button>
      </div>

      {/* 时间戳 → 日期 */}
      <div className="tool-field">
        <label>时间戳 → 日期</label>
        <textarea
          value={tsInput}
          onChange={(e) => setTsInput(e.target.value)}
          rows={1}
          style={{ minHeight: 34 }}
          spellCheck={false}
          placeholder="输入时间戳，如 1700000000（秒）或 1700000000000（毫秒）"
        />
      </div>
      {tsParsed.error && <div className="tool-error">{tsParsed.error}</div>}
      {tsParsed.ms !== null && (
        <div className="ts-result">
          <TimeValueRow label="本地时间" value={timestampToDate(tsParsed.ms, false)} onCopy={() => void copy(timestampToDate(tsParsed.ms!, false), '已复制本地时间')} />
          <TimeValueRow label="UTC 时间" value={timestampToDate(tsParsed.ms, true)} onCopy={() => void copy(timestampToDate(tsParsed.ms!, true), '已复制 UTC 时间')} />
          <TimeValueRow label="ISO 8601" value={timestampToISO(tsParsed.ms)} onCopy={() => void copy(timestampToISO(tsParsed.ms!), '已复制 ISO 8601')} />
          <TimeValueRow label="星期" value={weekdayLabel(tsParsed.ms, utc)} mono={false} onCopy={() => void copy(weekdayLabel(tsParsed.ms!, utc), '已复制星期')} />
          <TimeValueRow label="相对时间" value={relativeTime(tsParsed.ms, now)} mono={false} onCopy={() => void copy(relativeTime(tsParsed.ms!, now), '已复制相对时间')} />
          <div className="ts-zone-section ts-zone-in-result">
            <div className="ts-zone-title">常用时区对照 <span className="faint">点击复制完整时间</span></div>
            <ZoneClockGrid ms={tsParsed.ms} onCopy={copy} variant="strip" />
          </div>
        </div>
      )}

      {/* 日期 → 时间戳 */}
      <div className="tool-field" style={{ marginTop: 12 }}>
        <label>日期 → 时间戳</label>
        <div className="ts-picker-row">
          <input
            type="datetime-local"
            className="ts-picker"
            step="1"
            value={picker}
            aria-label="选择日期和时间"
            onChange={(e) => onPickerChange(e.target.value)}
          />
          <button className="btn" onClick={() => {
            const v = toDateTimeLocal(now, utc)
            setPicker(v.replace(/\.\d{3}$/, ''))
            setDateInput(v.replace('T', ' '))
          }}><RefreshCw size={14} /> 现在</button>
        </div>
        <textarea
          value={dateInput}
          onChange={(e) => onDateInput(e.target.value)}
          rows={1}
          style={{ minHeight: 34 }}
          spellCheck={false}
          placeholder="YYYY-MM-DD HH:mm:ss.SSS（也可直接用上方时间控件选择）"
        />
      </div>
      {dateParsed.error && <div className="tool-error">{dateParsed.error}</div>}
      {dateParsed.ms !== null && (
        <div className="ts-result">
          <TimeValueRow label="毫秒时间戳" value={String(dateParsed.ms)} onCopy={() => void copy(String(dateParsed.ms), '已复制毫秒时间戳')} />
          <TimeValueRow label="秒级时间戳" value={String(Math.floor(dateParsed.ms / 1000))} onCopy={() => void copy(String(Math.floor(dateParsed.ms! / 1000)), '已复制秒级时间戳')} />
          <TimeValueRow label="ISO 8601" value={timestampToISO(dateParsed.ms)} onCopy={() => void copy(timestampToISO(dateParsed.ms!), '已复制 ISO 8601')} />
          <TimeValueRow label="相对时间" value={relativeTime(dateParsed.ms, now)} mono={false} onCopy={() => void copy(relativeTime(dateParsed.ms!, now), '已复制相对时间')} />
        </div>
      )}
    </section>
  )
}

/* ------------------------------------------------------------------ */
/* 5. JWT 查看                                                         */
/* ------------------------------------------------------------------ */

function JwtTool({ push, currentText }: { push: Push; currentText: string }) {
  const [input, setInput] = useState('')
  const [info, setInfo] = useState<JWTInfo | null>(null)
  const [error, setError] = useState<string | null>(null)

  const parse = () => {
    setInfo(null)
    setError(null)
    try {
      setInfo(analyzeJWT(input))
    } catch (err) {
      setError(errMessage(err))
    }
  }

  // 示例 Token 在运行时拼装，保证 header / payload 一定是合法的 Base64URL JSON
  const demo = () => {
    const header = base64Encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }), true)
    const payload = base64Encode(JSON.stringify({
      sub: '1234567890',
      name: '张三',
      iat: 1700000000,
      nbf: 1699000000,
      exp: 4102444800,
    }), true)
    setInput(`${header}.${payload}.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c`)
    setInfo(null)
    setError(null)
  }

  // 结果文本：把解码后的 header / payload / signature 整理成一份 JSON
  const result = info
    ? JSON.stringify({ header: info.header, payload: info.payload, signature: info.signature }, null, 2)
    : ''

  return (
    <section className="tool-content">
      <ToolHeader title="JWT 查看" description="仅解码，未验证签名。时间状态基于当前浏览器时钟，不代表 Token 有效。" />
      <DemoToolbar
        onDemo={demo}
        onClear={() => { setInput(''); setInfo(null); setError(null) }}
        onFillCurrent={() => { setInput(currentText); setInfo(null); setError(null) }}
        hasCurrent={!!currentText}
      />
      <div className="tool-field">
        <label>Token</label>
        <textarea value={input} onChange={(e) => setInput(e.target.value)} placeholder="粘贴三段式 JWT：header.payload.signature" />
      </div>
      <div className="tool-actions">
        <button className="btn btn-primary" onClick={parse}>解析</button>
      </div>
      {error && <div className="tool-error">{error}</div>}
      {info && (
        <>
          <ResultPanel result={result} error={null} push={push} onBackToInput={() => setInput(result)} />
          <div className="tool-field" style={{ marginTop: 16 }}>
            <label>时间信息（基于浏览器当前时钟）</label>
            <div className="tool-time-status">
              {info.times.length === 0 && <span className="faint">没有 iat / nbf / exp 声明</span>}
              {info.times.map((item) => (
                <div key={item.label} style={{ marginBottom: 6 }}>
                  <span className="tag">{item.label}</span>{' '}
                  {timestampToDate(item.value * 1000)}{' '}
                  <span className={'tag ' + (item.status === '已过期' || item.status === '尚未生效' || item.status === '签发时间在未来' ? 'tag-warn' : 'tag-accent')}>
                    {item.status}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </section>
  )
}

/* ------------------------------------------------------------------ */
/* 6. Unicode                                                          */
/* ------------------------------------------------------------------ */

function UnicodeTool({ push, currentText }: { push: Push; currentText: string }) {
  const [input, setInput] = useState('')
  const [all, setAll] = useState(false)
  const [result, setResult] = useState('')
  const [error, setError] = useState<string | null>(null)

  const reset = () => { setResult(''); setError(null) }
  const run = (decode: boolean) => {
    reset()
    try {
      setResult(decode ? unicodeDecode(input) : unicodeEncode(input, all))
    } catch (err) {
      setError(errMessage(err))
    }
  }

  return (
    <section className="tool-content">
      <ToolHeader title="Unicode" description={'支持 \\uXXXX 与 \\u{码点}；不处理 \\n 等 JSON 转义。'} />
      <DemoToolbar
        onDemo={() => { setInput('你好 😀'); reset() }}
        onClear={() => { setInput(''); reset() }}
        onFillCurrent={() => { setInput(currentText); reset() }}
        hasCurrent={!!currentText}
      />
      <div className="tool-actions">
        <label className="check">
          <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> 编码全部字符
        </label>
        <button className="btn btn-primary" onClick={() => run(false)}>编码</button>
        <button className="btn" onClick={() => run(true)}>解码</button>
      </div>
      <div className="tool-field">
        <label>输入</label>
        <textarea value={input} onChange={(e) => setInput(e.target.value)} placeholder="输入文本或 Unicode 转义" />
      </div>
      <ResultPanel result={result} error={error} push={push} onBackToInput={() => setInput(result)} />
    </section>
  )
}

/* ------------------------------------------------------------------ */
/* 7. ASCII                                                            */
/* ------------------------------------------------------------------ */

function AsciiTool({ push, currentText }: { push: Push; currentText: string }) {
  const [input, setInput] = useState('')
  const [result, setResult] = useState('')
  const [error, setError] = useState<string | null>(null)

  const reset = () => { setResult(''); setError(null) }
  const run = (decode: boolean) => {
    reset()
    try {
      setResult(decode ? asciiDecode(input) : asciiEncode(input))
    } catch (err) {
      setError(errMessage(err))
    }
  }

  return (
    <section className="tool-content">
      <ToolHeader title="ASCII" description="仅支持 0–127；数值以空白或逗号分隔。" />
      <DemoToolbar
        onDemo={() => { setInput('Hello, World! 123'); reset() }}
        onClear={() => { setInput(''); reset() }}
        onFillCurrent={() => { setInput(currentText); reset() }}
        hasCurrent={!!currentText}
      />
      <div className="tool-actions">
        <button className="btn btn-primary" onClick={() => run(false)}>编码</button>
        <button className="btn" onClick={() => run(true)}>解码</button>
      </div>
      <div className="tool-field">
        <label>输入</label>
        <textarea value={input} onChange={(e) => setInput(e.target.value)} placeholder="输入文本或 ASCII 数值序列" />
      </div>
      <ResultPanel result={result} error={error} push={push} onBackToInput={() => setInput(result)} />
    </section>
  )
}

/* ------------------------------------------------------------------ */
/* 8. Hash 摘要                                                        */
/* ------------------------------------------------------------------ */

function HashTool({ push, currentText }: { push: Push; currentText: string }) {
  const [input, setInput] = useState('')
  const [algo, setAlgo] = useState<HashAlgorithm>('SHA-256')
  const [result, setResult] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const reset = () => { setResult(''); setError(null) }
  const compute = async () => {
    setResult('')
    setError(null)
    setBusy(true)
    try {
      setResult(await hashDigest(input, algo))
    } catch (err) {
      setError(errMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="tool-content">
      <ToolHeader title="Hash 摘要" description="摘要不可逆，不能解密。MD5 不适合密码存储。按原始 UTF-8 文本计算。" />
      <DemoToolbar
        onDemo={() => { setInput('你好，world！'); reset() }}
        onClear={() => { setInput(''); reset() }}
        onFillCurrent={() => { setInput(currentText); reset() }}
        hasCurrent={!!currentText}
      />
      <div className="tool-actions">
        <label>
          算法
          <select value={algo} onChange={(e) => setAlgo(e.target.value as HashAlgorithm)}>
            <option value="MD5">MD5</option>
            <option value="SHA-1">SHA-1</option>
            <option value="SHA-256">SHA-256</option>
            <option value="SHA-512">SHA-512</option>
          </select>
        </label>
        <button className="btn btn-primary" disabled={busy || !input} onClick={() => { void compute() }}>
          {busy ? '计算中…' : '计算摘要'}
        </button>
      </div>
      <div className="tool-field">
        <label>输入</label>
        <textarea value={input} onChange={(e) => setInput(e.target.value)} placeholder="输入要计算摘要的文本" />
      </div>
      <ResultPanel result={result} error={error} push={push} onBackToInput={() => setInput(result)} />
    </section>
  )
}
