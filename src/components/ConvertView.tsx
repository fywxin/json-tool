import { useMemo } from 'react'
import { toTypeScriptTypes, toYAML, toCSV } from '../lib/convert'

interface Props {
  value: unknown
  tab: 'typescript' | 'yaml' | 'csv'
  onCopy: (text: string) => void
  onBackToInput: (text: string) => void // 把结果放回左侧输入框
  indent: number | '\t'
}

// TypeScript 结果前的说明注释
const TS_TYPE_COMMENT = '// 根据内容推断的类型；数组里各元素的字段会合并，不是每个元素都有的字段标为可选'

// 各标签页对应的下载文件扩展名
const EXTENSIONS: Record<Props['tab'], string> = {
  typescript: 'ts',
  yaml: 'yaml',
  csv: 'csv',
}

/**
 * 把生成文本中每两个前导空格替换为一层缩进单位。
 * 转换函数内部统一用两个空格表示一层，这里按用户选择的缩进设置重新排版。
 */
function applyIndent(text: string, indent: number | '\t'): string {
  if (indent === 2) return text
  const unit = indent === '\t' ? '\t' : ' '.repeat(indent)
  return text.replace(/^(?:  )+/gm, (spaces) => unit.repeat(spaces.length / 2))
}

export default function ConvertView({ value, tab, onCopy, onBackToInput, indent }: Props) {
  // 转换可能失败（例如 CSV 遇到单个值），统一在这里捕获并展示错误
  const { text, error } = useMemo<{ text: string; error: string | null }>(() => {
    try {
      let raw: string
      switch (tab) {
        case 'typescript':
          raw = `${TS_TYPE_COMMENT}\n${toTypeScriptTypes(value)}`
          break
        case 'yaml':
          raw = toYAML(value)
          break
        case 'csv':
          raw = toCSV(value)
          break
      }
      return { text: applyIndent(raw, indent), error: null }
    } catch (err) {
      return { text: '', error: err instanceof Error ? err.message : String(err) }
    }
  }, [value, tab, indent])

  // 用 Blob + 临时 <a> 把结果下载为对应扩展名的文件
  const download = () => {
    if (error) return
    const mime = tab === 'csv' ? 'text/csv' : tab === 'yaml' ? 'text/yaml' : 'text/plain'
    const blob = new Blob([text], { type: `${mime};charset=utf-8` })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `data.${EXTENSIONS[tab]}`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="convert">
      <div className="toolbar">
        <button className="btn btn-primary" disabled={!!error} onClick={() => onCopy(text)}>复制</button>
        <button className="btn" disabled={!!error} onClick={download}>下载</button>
        <button className="btn" disabled={!!error} onClick={() => onBackToInput(text)}>放回输入框</button>
        <span className="toolbar-gap" />
      </div>

      {error ? (
        <div className="tool-error">{error}</div>
      ) : (
        <div className="pane-body">
          <pre style={{
            fontFamily: 'var(--mono)',
            padding: '12px',
            overflow: 'auto',
            flex: 1,
            margin: 0,
            fontSize: 13,
            lineHeight: 1.6,
            whiteSpace: 'pre-wrap',
          }}>{text}</pre>

          {/* CSV 没有表格视图切换回调，这里给出文字提示 */}
          {tab === 'csv' && (
            <div className="notice notice-plain">
              这是一份 CSV 文本，可以用表格软件打开，用表格查看这个数组。
            </div>
          )}
        </div>
      )}
    </div>
  )
}
