import type { Editor, JSONContent } from '@tiptap/core'
import { CellSelection, TableMap } from '@tiptap/pm/tables'
import { Fragment, Slice, type Node as PMNode } from '@tiptap/pm/model'
import {
  matrixToHtmlTable,
  matrixToTsv,
  parseClipboard,
  type TableMatrix,
} from './tableClipboard'
import { hasMarkdownSyntax } from './markdownPaste'
import {
  imagePlaceholderText,
  type ImagePlaceholderAttrs,
} from '../extensions/imagePlaceholder'
import { sanitizeParsedJson } from './tiptapDoc'

// ==========================================================================
// ProseMirror 节点 -> 文本 / 矩阵 抽取（用于“复制到 Excel”）
// ==========================================================================

/** 递归抽取 ProseMirror 节点文本，块级子节点间用 \n 分隔，hardBreak 转 \n。 */
function nodeToText(node: PMNode): string {
  if (node.isText) return node.text ?? ''
  if (node.type.name === 'hardBreak') return '\n'
  // 图片占位节点是叶子节点：复制到 Excel 时给出与徽章一致的纯文本
  if (node.type.name === 'imagePlaceholder') {
    return imagePlaceholderText(node.attrs as ImagePlaceholderAttrs)
  }
  if (node.isLeaf) return ''
  let out = ''
  let first = true
  node.forEach((child) => {
    if (!first && child.isBlock) out += '\n'
    out += nodeToText(child)
    first = false
  })
  return out
}

/** 把整张表节点抽取为二维矩阵（借助 TableMap 处理列对齐）。 */
export function tableNodeToMatrix(table: PMNode): TableMatrix {
  const map = TableMap.get(table)
  const rows: TableMatrix = []
  for (let r = 0; r < map.height; r++) {
    const row: string[] = []
    for (let c = 0; c < map.width; c++) {
      const cell = table.nodeAt(map.map[r * map.width + c])
      row.push(cell ? nodeToText(cell) : '')
    }
    rows.push(row)
  }
  return rows
}

/** 把 CellSelection（表格选区）抽取为二维矩阵。 */
export function cellSelectionToMatrix(sel: CellSelection): TableMatrix {
  const table = sel.$anchorCell.node(-1)
  const map = TableMap.get(table)
  const tableStart = sel.$anchorCell.start(-1)
  const rect = map.rectBetween(
    sel.$anchorCell.pos - tableStart,
    sel.$headCell.pos - tableStart,
  )
  const rows: TableMatrix = []
  for (let r = rect.top; r < rect.bottom; r++) {
    const row: string[] = []
    for (let c = rect.left; c < rect.right; c++) {
      const cell = table.nodeAt(map.map[r * map.width + c])
      row.push(cell ? nodeToText(cell) : '')
    }
    rows.push(row)
  }
  return rows
}

/** 同时向系统剪贴板写入干净的 text/plain (TSV) 与极简 text/html (<table>)。 */
export async function writeClipboard(matrix: TableMatrix, headerRow: boolean): Promise<boolean> {
  const tsv = matrixToTsv(matrix)
  const html = matrixToHtmlTable(matrix, { headerRow })
  try {
    await navigator.clipboard.write([
      new ClipboardItem({
        'text/plain': new Blob([tsv], { type: 'text/plain' }),
        'text/html': new Blob([html], { type: 'text/html' }),
      }),
    ])
    return true
  } catch {
    return false
  }
}

/** 光标是否位于代码块内（StarterKit 的 codeBlock 在 schema spec 中带 code: true）。 */
export function isSelectionInCodeBlock(ed: Editor): boolean {
  return ed.state.selection.$from.parent.type.spec.code === true
}

/**
 * 以纯文本方式插入剪贴板内容（M-10）：
 * - 代码块内整段作为单个文本节点落库，保留原始 \n / \t，绝不走 Markdown 或 HTML 解析；
 * - 其余位置单行直接字面插入，多行按行拆成段落，内容不做任何语法解释。
 * 只产生一次事务 / 一次 insertContent，保证一次 Ctrl+Z 可整体撤销本次粘贴。
 */
export function insertPlainText(ed: Editor, text: string, inCodeBlock: boolean): boolean {
  const normalized = text.replace(/\r\n?/g, '\n')
  if (inCodeBlock || !normalized.includes('\n')) {
    // 不写 uiEvent: 'paste' 元数据，避免触发 Tiptap 的 paste rules（如 **x** → bold）
    ed.view.dispatch(ed.state.tr.insertText(normalized))
    return true
  }
  const paragraphs = normalized.split('\n').map((line) => {
    const node = ed.schema.nodes.paragraph.create(null, line ? ed.schema.text(line) : null)
    return node
  })
  const tr = ed.state.tr.replaceSelection(new Slice(Fragment.fromArray(paragraphs), 0, 0))
  ed.view.dispatch(tr)
  return true
}

/**
 * 智能粘贴（P-0-0）：把纯文本按 Markdown 解析后插入富文本。
 * - 解析结果先经 sanitizeParsedJson 清洗，避免 schema 不认识的节点让文档不合法；
 * - 单段纯行内节点且光标在非空段落内时拆出行内节点插入，避免意外换行；
 * - 解析或插入异常时静默回退为纯文本字面插入，不阻塞粘贴。
 * 只产生一次事务，保证一次 Ctrl+Z 可整体撤销。
 */
export function insertMarkdown(ed: Editor, text: string): boolean {
  try {
    if (!ed.markdown) return insertPlainText(ed, text, false)
    const json = ed.markdown.parse(text) as { content?: unknown[] }
    const nodes = (Array.isArray(json.content) ? json.content : [])
      .map((item) => sanitizeParsedJson(ed.schema, item))
      .filter((node): node is PMNode => node !== null)
    if (nodes.length === 0) return insertPlainText(ed, text, false)
    const first = nodes[0]
    const inlineOnly =
      nodes.length === 1 &&
      first.type.name === 'paragraph' &&
      first.childCount > 0 &&
      first.content.content.every((child) => child.isInline)
    const { $from } = ed.state.selection
    if (inlineOnly && $from.parent.type.name === 'paragraph' && $from.parent.content.size > 0) {
      ed.view.dispatch(ed.state.tr.replaceSelection(new Slice(first.content, 0, 0)))
      return true
    }
    ed.view.dispatch(ed.state.tr.replaceSelection(new Slice(Fragment.fromArray(nodes), 0, 0)))
    return true
  } catch {
    return insertPlainText(ed, text, false)
  }
}

/**
 * 把剪贴板矩阵构造成标准 Tiptap table JSON（table → tableRow → tableHeader/tableCell → paragraph → text）。
 * 不能走 HTML 字符串：`enableContentCheck` 会用「catch-all 未知节点」校验 HTML，
 * `<tbody>` 等外壳标签会被判成 Invalid HTML content，虽然表格能插入却误报内容错误。
 */
export function matrixToTableJson(
  matrix: TableMatrix,
  opts: { headerRow?: boolean } = {},
): JSONContent {
  const headerRow = opts.headerRow === true
  return {
    type: 'table',
    content: matrix.map((row, r) => ({
      type: 'tableRow',
      content: row.map((cell) => ({
        type: headerRow && r === 0 ? 'tableHeader' : 'tableCell',
        content: [{ type: 'paragraph', content: cellInlineContent(cell) }],
      })),
    })),
  }
}

/** 单元格内文本按行拆成 text + hardBreak，与 matrixToHtmlTable 的 <br> 语义保持一致 */
function cellInlineContent(cell: string): JSONContent[] | undefined {
  const content: JSONContent[] = []
  cell
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .forEach((line, i) => {
      if (i > 0) content.push({ type: 'hardBreak' })
      if (line) content.push({ type: 'text', text: line })
    })
  return content.length > 0 ? content : undefined
}

/**
 * 当前选区 -> Markdown 源码（右键「复制 Markdown 源码」）。
 * - 表格选区（CellSelection）：把选中的行列重新包回 table 节点，输出 `| a | b |` 语法，不走 TSV；
 * - 其余选区：按顶层块收集，行内节点包裹成段落，保证构造出的 doc 结构合法；
 * - 序列化异常或结果为空时回退纯文本，保证菜单动作不会无声失败。
 */
export function selectionToMarkdown(ed: Editor): string {
  const sel = ed.state.selection
  const schema = ed.schema
  try {
    let blocks: PMNode[] = []
    if (sel instanceof CellSelection) {
      const content = sel.content().content
      const first = content.firstChild
      // 整表选区时 content 里已经是 table 节点，行列选区则是一串 tableRow
      const table =
        first && first.type.name === 'table'
          ? first
          : schema.nodes.table.createAndFill(null, content)
      if (table) blocks = [table]
    } else {
      let inline: PMNode[] = []
      const flushInline = () => {
        if (inline.length === 0) return
        blocks.push(schema.nodes.paragraph.create(null, Fragment.fromArray(inline)))
        inline = []
      }
      sel.content().content.forEach((node) => {
        if (node.isInline) {
          inline.push(node)
          return
        }
        flushInline()
        blocks.push(node)
      })
      flushInline()
    }
    if (blocks.length === 0) return ''
    const doc = schema.nodes.doc.create(null, blocks)
    const md = ed.markdown?.serialize(doc.toJSON() as JSONContent) ?? ''
    const trimmed = md.trim()
    if (trimmed) return trimmed
  } catch {
    // 落到纯文本兜底
  }
  return selectionToPlainText(ed)
}

/** 选区纯文本兜底：表格选区沿用 TSV，其余按块取文本 */
function selectionToPlainText(ed: Editor): string {
  const sel = ed.state.selection
  if (sel instanceof CellSelection) return matrixToTsv(cellSelectionToMatrix(sel))
  const content = sel.content().content
  return content.textBetween(0, content.size, '\n', (leaf) =>
    leaf.type.name === 'imagePlaceholder'
      ? imagePlaceholderText(leaf.attrs as ImagePlaceholderAttrs)
      : '',
  )
}

/**
 * 右键菜单「粘贴」：程序化读取只能拿到 text/plain，按与 Ctrl+V 相同的优先级处理
 * （代码块纯文本 -> 表格矩阵 -> Markdown 语法 -> 字面文本）。
 */
export function pasteTextLikeCtrlV(ed: Editor, text: string): void {
  if (isSelectionInCodeBlock(ed)) {
    insertPlainText(ed, text, true)
    return
  }
  const matrix = parseClipboard(null, text)
  if (matrix) {
    ed.chain().insertContent(matrixToTableJson(matrix, { headerRow: true })).run()
    return
  }
  if (hasMarkdownSyntax(text)) {
    insertMarkdown(ed, text)
    return
  }
  insertPlainText(ed, text, false)
}
