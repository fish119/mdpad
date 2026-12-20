import { Extension, InputRule } from '@tiptap/core'
import { TextSelection } from '@tiptap/pm/state'

/**
 * 手敲表格输入规则：新段落内逐字输入 `| a | b |`，敲完最后一个 `|` 时
 * 立即替换为「表头行 + 空行」的两行表格，光标落在空行第一格。
 * 表格节点直接由 schema 构造，不走 HTML 字符串（避免 enableContentCheck 误报）。
 */
export function parseTableHeaderRow(text: string): string[] | null {
  const cells = text.split('|').map((cell) => cell.trim())
  if (cells.length > 0 && cells[0] === '') cells.shift()
  if (cells.length > 0 && cells[cells.length - 1] === '') cells.pop()
  return cells.length >= 2 ? cells : null
}

export const TableInputRule = Extension.create({
  name: 'tableInputRule',

  addInputRules() {
    return [
      new InputRule({
        find: /^\|([^|]+\|){2,}$/,
        handler: ({ state, range, match }) => {
          const $from = state.doc.resolve(range.from)
          if ($from.parent.type.name !== 'paragraph') return null
          // 匹配必须覆盖整段文本：长段落的 500 字符匹配窗口可能落在段落中段，
          // 若按整段替换会把窗口之前的内容一起吞掉
          if (range.from !== $from.start() || range.to !== $from.end()) return null
          // 代码块 / 已有表格 / 列表项 / 任务项内不触发（其中的段落同样会匹配正则）
          for (let depth = $from.depth; depth > 0; depth -= 1) {
            const name = $from.node(depth).type.name
            if (name === 'codeBlock' || name === 'table' || name === 'listItem' || name === 'taskItem') return null
          }
          const headers = parseTableHeaderRow(match[0])
          if (!headers) return null
          const { schema } = state
          const { table, tableRow, tableHeader, tableCell, paragraph } = schema.nodes
          const cell = (type: typeof tableCell, text: string) =>
            type.create(null, paragraph.create(null, text ? schema.text(text) : undefined))
          const headerRow = tableRow.create(
            null,
            headers.map((text) => cell(tableHeader, text)),
          )
          const emptyRow = tableRow.create(
            null,
            headers.map(() => tableCell.create(null, paragraph.create(null))),
          )
          const tableNode = table.create(null, [headerRow, emptyRow])
          const start = $from.before()
          const tr = state.tr.replaceWith(start, $from.after(), tableNode)
          // table → 第 2 行 → 第 1 格 → 空段落内的文本光标
          const cursor = start + 1 + headerRow.nodeSize + 3
          tr.setSelection(TextSelection.create(tr.doc, cursor))
        },
      }),
    ]
  },
})
