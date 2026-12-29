/**
 * 数据转换工具：JSON → TypeScript 类型 / YAML / CSV。
 * 全部为纯函数，不依赖 DOM。
 */

import { stringify as yamlStringify } from 'yaml'
import { bigIntRaw } from './json'

/* ------------------------------------------------------------------ */
/* TypeScript 类型推断                                                 */
/* ------------------------------------------------------------------ */

/** 推断过程中使用的类型节点 */
type TypeNode =
  | { kind: 'string' | 'number' | 'boolean' | 'null' | 'unknown' }
  | { kind: 'object'; props: Map<string, { node: TypeNode; optional: boolean }> }
  | { kind: 'array'; element: TypeNode }
  | { kind: 'union'; members: TypeNode[] }

type ObjectNode = Extract<TypeNode, { kind: 'object' }>
type ArrayNode = Extract<TypeNode, { kind: 'array' }>

/** 把任意文本整理成合法的 TS 标识符 */
function safeIdentifier(raw: string): string {
  let name = raw.trim().replace(/[^\w$]/g, '_')
  if (!name) name = 'Root'
  if (/^\d/.test(name)) name = `_${name}`
  return name
}

/** 判断属性名能否直接作为 TS 标识符使用 */
function isPlainKey(key: string): boolean {
  return /^[A-Za-z_$][\w$]*$/.test(key)
}

/**
 * 为类型节点生成规范化的唯一键，用于去重与相等比较。
 * 注意：对象属性按插入顺序输出，union 成员排序，避免顺序造成的重复。
 */
function nodeKey(node: TypeNode): string {
  switch (node.kind) {
    case 'object': {
      const props = Array.from(node.props.entries())
        .map(([key, p]) => `${JSON.stringify(key)}${p.optional ? '?' : ''}:${nodeKey(p.node)}`)
        .join(',')
      return `{${props}}`
    }
    case 'array':
      return `[${nodeKey(node.element)}]`
    case 'union':
      return node.members.map(nodeKey).sort().join('|')
    default:
      return node.kind
  }
}

/** 推断单个值的类型节点 */
function inferNode(value: unknown): TypeNode {
  if (value === null) return { kind: 'null' }
  if (bigIntRaw(value) !== null) return { kind: 'number' }
  switch (typeof value) {
    case 'string':
      return { kind: 'string' }
    case 'number':
      return { kind: 'number' }
    case 'boolean':
      return { kind: 'boolean' }
    case 'object': {
      if (Array.isArray(value)) {
        // 数组：合并所有元素的类型
        return { kind: 'array', element: mergeNodes(value.map(inferNode)) }
      }
      const props = new Map<string, { node: TypeNode; optional: boolean }>()
      for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
        props.set(key, { node: inferNode(child), optional: false })
      }
      return { kind: 'object', props }
    }
    default:
      return { kind: 'unknown' }
  }
}

/** 合并多个对象节点：字段取并集，缺失的字段标记为可选 */
function mergeObjects(objects: ObjectNode[]): TypeNode {
  const total = objects.length
  const counts = new Map<string, number>()
  const collected = new Map<string, TypeNode[]>()

  for (const obj of objects) {
    for (const [key, prop] of obj.props) {
      counts.set(key, (counts.get(key) ?? 0) + 1)
      const list = collected.get(key) ?? []
      list.push(prop.node)
      collected.set(key, list)
    }
  }

  const props = new Map<string, { node: TypeNode; optional: boolean }>()
  for (const [key, count] of counts) {
    props.set(key, {
      node: mergeNodes(collected.get(key) ?? []),
      optional: count < total,
    })
  }
  return { kind: 'object', props }
}

/** 合并同类的多个类型节点；不同类型退化为联合类型 */
function mergeNodes(nodes: TypeNode[]): TypeNode {
  if (nodes.length === 0) return { kind: 'unknown' }

  // 去重（保持首次出现的顺序）
  const unique: TypeNode[] = []
  const seen = new Set<string>()
  for (const node of nodes) {
    const key = nodeKey(node)
    if (!seen.has(key)) {
      seen.add(key)
      unique.push(node)
    }
  }
  if (unique.length === 1) return unique[0]

  // 全是对象：合并字段
  if (unique.every((n) => n.kind === 'object')) {
    return mergeObjects(unique as ObjectNode[])
  }
  // 全是数组：合并元素类型
  if (unique.every((n) => n.kind === 'array')) {
    return { kind: 'array', element: mergeNodes((unique as ArrayNode[]).map((a) => a.element)) }
  }
  // 其余情况：联合类型
  return { kind: 'union', members: unique }
}

/** 把类型节点渲染成 TypeScript 类型文本 */
function renderNode(node: TypeNode, depth: number): string {
  const pad = '  '.repeat(depth)
  switch (node.kind) {
    case 'object': {
      if (node.props.size === 0) return '{}'
      const lines = Array.from(node.props.entries()).map(([key, prop]) => {
        const name = isPlainKey(key) ? key : JSON.stringify(key)
        const optional = prop.optional ? '?' : ''
        return `${pad}  ${name}${optional}: ${renderNode(prop.node, depth + 1)};`
      })
      return `{\n${lines.join('\n')}\n${pad}}`
    }
    case 'array':
      return `Array<${renderNode(node.element, depth)}>`
    case 'union':
      return node.members.map((member) => renderNode(member, depth)).join(' | ')
    default:
      return node.kind
  }
}

/**
 * 从 JSON 值推断并生成 TypeScript 类型声明。
 * - 根为对象时生成 interface，否则生成 type 别名。
 * - 数组元素的字段会被合并，非共有字段标记为可选。
 */
export function toTypeScriptTypes(value: unknown, rootName = 'Root'): string {
  const name = safeIdentifier(rootName)
  const node = inferNode(value)
  return node.kind === 'object'
    ? `export interface ${name} ${renderNode(node, 0)}`
    : `export type ${name} = ${renderNode(node, 0)}`
}

/* ------------------------------------------------------------------ */
/* YAML                                                                */
/* ------------------------------------------------------------------ */

/**
 * 转为 YAML 文本。
 * yaml 包默认保留 Unicode 原字符（不转义），此处关闭折行以获得稳定输出。
 */
export function toYAML(value: unknown): string {
  // 大整数占位对象转成 BigInt，yaml 会输出为裸数字（不丢精度）
  const toBigInt = (v: unknown): unknown => {
    const raw = bigIntRaw(v)
    if (raw !== null) return BigInt(raw)
    if (Array.isArray(v)) return v.map(toBigInt)
    if (v && typeof v === 'object') {
      const out: Record<string, unknown> = {}
      for (const [k, child] of Object.entries(v as Record<string, unknown>)) out[k] = toBigInt(child)
      return out
    }
    return v
  }
  return yamlStringify(toBigInt(value), { indent: 2, lineWidth: 0 })
}

/* ------------------------------------------------------------------ */
/* CSV                                                                 */
/* ------------------------------------------------------------------ */

/** 是否为普通对象（排除数组与 null） */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** 把一行对象扁平化：嵌套对象写成 a.b，数组留待按 JSON 文本输出 */
function flattenRow(row: unknown, prefix: string, out: Record<string, unknown>): void {
  const bigRaw = bigIntRaw(row)
  if (bigRaw !== null) { out[prefix || 'value'] = bigRaw; return }
  if (isPlainObject(row)) {
    for (const [key, child] of Object.entries(row)) {
      const path = prefix ? `${prefix}.${key}` : key
      if (isPlainObject(child)) {
        flattenRow(child, path, out)
      } else {
        out[path] = child
      }
    }
  } else {
    // 非对象行（例如原始值数组）统一放进 value 列
    out[prefix || 'value'] = row
  }
}

/** 单元格转义：数组序列化为 JSON 文本，含逗号/引号/换行时加双引号 */
function csvCell(value: unknown): string {
  if (value === null || value === undefined) return ''
  const bigRaw = bigIntRaw(value)
  const raw = bigRaw !== null ? bigRaw : Array.isArray(value) ? JSON.stringify(value, (_k, v) => bigIntRaw(v) ?? v) : String(value)
  return /[",\n\r]/.test(raw) ? `"${raw.replace(/"/g, '""')}"` : raw
}

/**
 * 把对象数组导出为 CSV（含表头）。
 * 单个值（含 null）会抛错；嵌套对象展开为 a.b 列名，数组保留为 JSON 文本。
 */
export function toCSV(value: unknown): string {
  if (!Array.isArray(value) && !isPlainObject(value)) {
    throw new Error('CSV 需要一个数组或对象，当前内容是单个值。')
  }

  const rows: unknown[] = Array.isArray(value) ? value : [value]
  const flatRows: Array<Record<string, unknown>> = []
  const columns: string[] = []
  const columnSet = new Set<string>()

  for (const row of rows) {
    const flat: Record<string, unknown> = {}
    flattenRow(row, '', flat)
    flatRows.push(flat)
    for (const key of Object.keys(flat)) {
      if (!columnSet.has(key)) {
        columnSet.add(key)
        columns.push(key)
      }
    }
  }

  if (columns.length === 0) return ''

  const lines: string[] = [columns.map(csvCell).join(',')]
  for (const flat of flatRows) {
    lines.push(columns.map((key) => csvCell(flat[key])).join(','))
  }
  return lines.join('\n')
}
