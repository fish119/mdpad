import type { Node as PMNode } from '@tiptap/pm/model'

export interface MatchRange {
  from: number
  to: number
}

/** 统计第 1~line-1 行内的不重叠匹配数（不分大小写）；query 为空或 line < 1 返回 -1 */
export function countMatchesBeforeLine(md: string, query: string, line: number): number {
  if (query.length === 0 || line < 1) return -1
  if (line === 1) return 0
  const needle = query.toLowerCase()
  const lines = md.split(/\r?\n/)
  let count = 0
  for (let i = 0; i < Math.min(line - 1, lines.length); i += 1) {
    const hay = lines[i].toLowerCase()
    let from = 0
    for (;;) {
      const idx = hay.indexOf(needle, from)
      if (idx < 0) break
      count += 1
      from = idx + needle.length
    }
  }
  return count
}

/**
 * 遍历文档文本节点（不跨节点），返回第 occurrence 处匹配的选区（不分大小写、不重叠）；
 * 匹配不足时返回最后一处，无匹配返回 null。
 */
export function findNthMatchRange(
  doc: PMNode,
  query: string,
  occurrence: number,
): MatchRange | null {
  if (query.length === 0 || occurrence < 1) return null
  const needle = query.toLowerCase()
  let count = 0
  let last: MatchRange | null = null
  let found: MatchRange | null = null
  doc.descendants((node, pos) => {
    if (found !== null) return false
    if (!node.isText) return true
    const text = (node.text ?? '').toLowerCase()
    let from = 0
    for (;;) {
      const idx = text.indexOf(needle, from)
      if (idx < 0) break
      count += 1
      last = { from: pos + idx, to: pos + idx + needle.length }
      if (count === occurrence) {
        found = last
        return false
      }
      from = idx + needle.length
    }
    return true
  })
  return found ?? last
}
