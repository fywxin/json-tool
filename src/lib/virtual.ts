/**
 * 可变行高虚拟列表的行高索引。
 * 用 Fenwick 树维护每行高度的前缀和，支持：
 *   - O(log n) 更新某行的实测高度
 *   - O(log n) 查询前 k 行的总高度
 *   - O(log n) 按像素位置二分定位行下标（滚动时找起始行）
 * 这样即使某些行因为换行变高，滚动窗口依然能对齐，且不需要遍历全部行。
 */
export class RowHeights {
  private tree: Float64Array
  private heights: Float64Array

  constructor(count: number, defaultHeight: number, measured?: Map<number, number>) {
    this.heights = new Float64Array(count)
    this.tree = new Float64Array(count + 1)
    for (let i = 0; i < count; i++) {
      const h = measured?.get(i) ?? defaultHeight
      this.heights[i] = h
      this.tree[i + 1] += h
      const parent = (i + 1) + ((i + 1) & -(i + 1))
      if (parent <= count) this.tree[parent] += this.tree[i + 1]
    }
  }

  /** 前 k 行（不含第 k 行）的总高度 */
  prefix(k: number): number {
    let sum = 0
    let i = Math.max(0, Math.min(k, this.heights.length))
    while (i > 0) { sum += this.tree[i]; i -= i & -i }
    return sum
  }

  total(): number {
    return this.prefix(this.heights.length)
  }

  get(i: number): number {
    return this.heights[i] ?? 0
  }

  /** 设置第 i 行高度；返回是否有变化 */
  set(i: number, height: number): boolean {
    if (i < 0 || i >= this.heights.length) return false
    const delta = height - this.heights[i]
    if (Math.abs(delta) < 0.5) return false
    this.heights[i] = height
    for (let j = i + 1; j < this.tree.length; j += j & -j) this.tree[j] += delta
    return true
  }

  /** 找到最大的 idx，使 prefix(idx) <= y（即 y 落在第 idx 行内） */
  lowerBound(y: number): number {
    const n = this.heights.length
    if (n === 0) return 0
    let idx = 0
    let bit = 1
    while ((bit << 1) <= n) bit <<= 1
    let acc = 0
    for (; bit > 0; bit >>= 1) {
      const next = idx + bit
      if (next <= n && acc + this.tree[next] <= y) {
        idx = next
        acc += this.tree[next]
      }
    }
    return Math.min(idx, n - 1)
  }
}
