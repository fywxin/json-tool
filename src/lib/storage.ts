import { DEFAULT_SETTINGS, MAX_HISTORY, type HistoryItem, type Settings } from './types'
import { byteSize } from './json'

const SETTINGS_KEY = 'json-formatter:settings'
const HISTORY_KEY = 'json-formatter:history'

/**
 * 超过这个大小的内容不写入历史。
 * localStorage 通常只有 5MB，且每次入栈都要 JSON.parse/stringify 全部历史；
 * 大 JSON 入历史会让每次编辑都变成几十 MB 的同步 IO。
 */
const MAX_HISTORY_TEXT = 256 * 1024

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY)
    if (!raw) return { ...DEFAULT_SETTINGS }
    return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) }
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

export function saveSettings(s: Settings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(s))
  } catch {
    /* 存储不可用，静默忽略 */
  }
}

export function loadHistory(): HistoryItem[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY)
    if (!raw) return []
    const items = JSON.parse(raw)
    return Array.isArray(items) ? items.slice(0, MAX_HISTORY) : []
  } catch {
    return []
  }
}

/** 保存一条历史；相同内容不重复，最多 MAX_HISTORY 条。返回最新列表供调用方直接 setState */
export function pushHistory(text: string): HistoryItem[] {
  if (text.length > MAX_HISTORY_TEXT) return loadHistory()
  const items = loadHistory()
  if (items[0]?.text === text) return items
  const item: HistoryItem = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    text,
    time: Date.now(),
    bytes: byteSize(text),
  }
  const next = [item, ...items.filter((i) => i.text !== text)].slice(0, MAX_HISTORY)
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(next))
  } catch {
    /* 忽略：配额不足时保持内存中的列表不变 */
  }
  return next
}

export function removeHistory(id: string): HistoryItem[] {
  const next = loadHistory().filter((i) => i.id !== id)
  try { localStorage.setItem(HISTORY_KEY, JSON.stringify(next)) } catch { /* 忽略 */ }
  return next
}

export function clearHistory(): HistoryItem[] {
  try { localStorage.removeItem(HISTORY_KEY) } catch { /* 忽略 */ }
  return []
}
