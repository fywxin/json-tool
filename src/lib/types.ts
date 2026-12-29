export type Mode = 'format' | 'diff' | 'tools'
export type ResultTab = 'tree' | 'text' | 'table' | 'typescript' | 'yaml' | 'csv'
export type Theme = 'system' | 'light' | 'dark'

export interface Settings {
  theme: Theme
  indent: '2' | '4' | 'tab'
  strict: boolean
  keySort: boolean
  expandNested: boolean
  showIndex: boolean
  wrap: boolean
  split: number
  level: number
  caseSensitive: boolean
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'system',
  indent: '2',
  strict: false,
  keySort: false,
  expandNested: false,
  showIndex: true,
  wrap: true,
  split: 42,
  level: 0,
  caseSensitive: false,
}

export interface HistoryItem {
  id: string
  text: string
  time: number
  bytes: number
}

export const MAX_HISTORY = 30
