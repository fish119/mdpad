import { useImperativeHandle, forwardRef, useEffect, useRef, useState } from 'react'
import { EditorContent, useEditor } from '@tiptap/react'
import type { Editor, JSONContent } from '@tiptap/core'
import { findParentNodeClosestToPos } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { Code } from '@tiptap/extension-code'
import { Markdown } from '@tiptap/markdown'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { TableKit } from '@tiptap/extension-table'
import { CellSelection, TableMap } from '@tiptap/pm/tables'
import {
  Fragment,
  Slice,
  type Mark,
  type Node as PMNode,
  type Node as PMDoc,
  type Schema,
} from '@tiptap/pm/model'
import { AllSelection, Selection, TextSelection } from '@tiptap/pm/state'
import type { TabSelection } from '../types'
import {
  matrixToHtmlTable,
  matrixToTsv,
  parseClipboard,
  type TableMatrix,
} from '../utils/tableClipboard'
import { hasMarkdownSyntax, hasSemanticRichTextHtml } from '../utils/markdownPaste'
import {
  ImagePlaceholder,
  imagePlaceholderText,
  type ImagePlaceholderAttrs,
} from '../extensions/imagePlaceholder'

export interface TiptapEditorHandle {
  /** 取 editor 实例，供父组件做 TOC 订阅等 */
  getEditor: () => Editor | null
  /**
   * 程序化载入内容（切换标签 / 外部重载）：不触发 onUpdate，撤销栈从零开始。
   * 返回载入结果；failed 时编辑器为空白文档，不会残留别的标签的正文。
   */
  loadContent: (md: string, selection?: TabSelection | null) => LoadResult
  /** 当前选区快照（绝对偏移），供切走标签时保存 */
  getSelection: () => TabSelection | null
}

/**
 * 程序化切换文档：不触发 onUpdate（否则会被当成用户输入而置 dirty）。
 * Tiptap v3 签名为 setContent(content, { contentType, emitUpdate })：
 * Markdown 扩展只有显式传 contentType='markdown' 才会走 Markdown 解析，否则字符串按 HTML 处理。
 */
/** 程序化载入的结果：ok = 完整载入；degraded = 部分内容无法解析、已按宽松方式载入其余部分；failed = 画布已清空 */
type LoadResult = 'ok' | 'degraded' | 'failed'

/**
 * 宽松载入前清洗 Markdown 解析出的 JSON：自底向上丢掉 schema 不认识的节点、所在位置不允许的子节点，
 * 以及结构仍不合法的节点（例如独立成段的图片会被解析成直接挂在 doc 下的文本节点）。
 * 不清洗的话编辑器会持有 doc.check() 不通过的文档，光标与输入行为不可预期。
 */
function sanitizeParsedJson(schema: Schema, json: unknown): PMNode | null {
  if (!json || typeof json !== 'object') return null
  const data = json as {
    type?: string
    attrs?: Record<string, unknown>
    text?: string
    marks?: { type?: string; attrs?: Record<string, unknown> }[]
    content?: unknown[]
  }
  if (data.type === 'text') {
    const marks = (data.marks ?? [])
      .map((mark) => schema.marks[mark.type ?? '']?.create(mark.attrs))
      .filter((mark): mark is Mark => mark !== undefined)
    return schema.text(data.text ?? '', marks)
  }
  const type = schema.nodes[data.type ?? '']
  if (!type) return null
  let match = type.contentMatch
  const kept: PMNode[] = []
  for (const childJson of data.content ?? []) {
    const child = sanitizeParsedJson(schema, childJson)
    const next = child ? match.matchType(child.type) : null
    if (!child || !next) continue
    match = next
    kept.push(child)
  }
  try {
    const node = type.create(data.attrs, Fragment.fromArray(kept))
    node.check()
    return node
  } catch {
    return null
  }
}

function replaceDocContent(ed: Editor, md: string): LoadResult {
  if (md.trim() === '') {
    // 空内容用空段落兜底，否则会得到无段落的空 doc，导致无法点击 / 输入
    ed.commands.setContent('<p></p>', { emitUpdate: false })
    return 'ok'
  }
  // 开启内容校验后，setContent 遇到不合法内容会抛出异常（内容保持不变），
  // 必须单独捕获，否则会跳过下面的宽松载入
  let strictOk = false
  try {
    strictOk = ed.commands.setContent(md, { contentType: 'markdown', emitUpdate: false })
  } catch {
    // 严格校验未通过
  }
  if (strictOk) return 'ok'
  try {
    // 严格校验未通过：退回宽松载入，能显示的内容尽量显示；被丢弃的语法由调用方提示用户并暂停自动保存，
    // 避免把被丢弃的内容写回原文件。载入前先清洗解析结果，保证交给编辑器的是结构合法的文档
    if (!ed.markdown) return 'failed'
    const json = ed.markdown.parse(md) as { content?: unknown[] }
    const nodes = (Array.isArray(json.content) ? json.content : [])
      .map((item) => sanitizeParsedJson(ed.schema, item))
      .filter((node): node is PMNode => node !== null)
    const content = nodes.length > 0 ? Fragment.fromArray(nodes) : ed.schema.nodes.paragraph.create()
    if (ed.commands.setContent(content, { contentType: 'json', emitUpdate: false })) {
      return 'degraded'
    }
  } catch {
    // 宽松载入也失败：按 failed 处理
  }
  return 'failed'
}

/**
 * 清空撤销 / 重做历史。setContent 不会重置 history：不清的话切换标签后按 Ctrl+Z，会把上一篇文档
 * 「撤销」进当前标签，再被自动保存写进当前文件。
 * 实现方式：向 history 插件写入一份空的 historyState（prosemirror-history 的既定接口）。
 * 必须按插件 key 精确定位；早期版本按状态结构猜插件（done 是 Branch 而非数组），从未命中，
 * 撤销栈实际上一直没清。
 */
function resetUndoHistory(ed: Editor) {
  try {
    const { state } = ed
    // 'history$' 是 prosemirror-history（StarterKit 的 UndoRedo 所用）插件的固定 key
    const plugin = state.plugins.find(
      (item) => (item as unknown as { key?: string }).key === 'history$',
    )
    if (!plugin) return
    const history = plugin.getState(state) as
      | (Record<string, unknown> & { done: { constructor: { empty: unknown } } })
      | null
    const emptyBranch = history?.done?.constructor?.empty
    if (!history || !emptyBranch) return
    const HistoryState = Object.getPrototypeOf(history).constructor
    const tr = state.tr.setMeta(plugin, {
      historyState: new HistoryState(emptyBranch, emptyBranch, null, 0, -1, false),
    })
    tr.setMeta('preventUpdate', true)
    ed.view.dispatch(tr)
  } catch {
    // 拿不到 history 插件时跳过
  }
}

/** 把保存的选区映射到新文档：越界截断；位置不再合法（如落在表格里）时回退到文档末尾 */
function resolveSelection(doc: PMDoc, saved: TabSelection): Selection {
  const size = doc.content.size
  const clamp = (n: number) => Math.max(0, Math.min(Math.trunc(n), size))
  try {
    const anchor = clamp(saved.anchor)
    const head = clamp(saved.head)
    const $anchor = doc.resolve(anchor)
    const $head = doc.resolve(head)
    if ($anchor.parent.inlineContent && $head.parent.inlineContent) {
      return TextSelection.create(doc, anchor, head)
    }
    const near = Selection.near($head, 1)
    if (!(near instanceof AllSelection)) return near
  } catch {
    // 落到末尾
  }
  return Selection.atEnd(doc)
}

interface Props {
  /**
   * 仅在编辑器实例首次挂载时生效；之后的内容切换由父组件调用 loadContent。
   * 必须是编辑器能完整解析的内容：含不支持语法时请传空并改用 loadContent，
   * 否则 Tiptap 对不合法初始内容的内置回退会留下结构非法的文档
   */
  initialContent: string
  /** 编辑器实例就绪时回调（每次新建 editor 都会触发，标签切换不会） */
  onReady: (editor: Editor) => void
  /** 用户输入导致内容变更时回调，传入当前 Markdown 字符串；程序化载入不触发 */
  onChange: (md: string) => void
  /** 初始内容未通过编辑器校验时回调（程序化载入的结果由 loadContent 返回值表达），由父组件提示用户 */
  onLoadError: (message: string) => void
}

/**
 * 扩展配置严格对齐 Tiptap v3 官方 Markdown Demo 的组合方式：
 * StarterKit 负责所有基础 node / mark / inputRule / keyboardShortcut，
 * Markdown 仅负责 parseMarkdown / renderMarkdown 能力（不覆盖输入规则），
 * TableKit 一次性注入 Table + TableRow + TableCell + TableHeader，
 * TaskList / TaskItem 来自官方 extension-list，提供 `- [ ]` 任务列表的解析与渲染。
 *
 * 行内 code mark 单独接管：StarterKit 内置的 Code 把 `excludes` 写死在扩展配置里（默认 '_'，即与所有 mark 互斥），
 * 只能通过 `Code.extend` 覆盖，`StarterKit.configure({ code: { excludes: '' } })` 改不动它（excludes 不在 options 里）。
 * 不解除互斥时，Markdown 里「粗体内嵌行内代码」（如 **A `b` C**）解析出的双 mark 文本会在 schema.text() 处
 * 抛 Invalid collection of marks，导致整段乃至所在 blockquote / listItem 被丢弃。
 */
const extensions = [
  StarterKit.configure({
    heading: { levels: [1, 2, 3, 4] },
    codeBlock: { languageClassPrefix: 'language-' },
    // 关掉内置 code mark，由下面的 Code.extend 替换（同名 mark 不能重复注册）
    code: false,
  }),
  Code.extend({ excludes: '' }),
  Markdown,
  // 图片占位：自研极简节点，只显示纯文本徽章，不加载真实图片
  ImagePlaceholder,
  TableKit.configure({
    table: { resizable: true },
  }),
  TaskList,
  TaskItem.configure({ nested: true }),
]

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
function tableNodeToMatrix(table: PMNode): TableMatrix {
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
function cellSelectionToMatrix(sel: CellSelection): TableMatrix {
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

/**
 * 程序化载入：不触发 onUpdate（否则会被当成用户输入而置 dirty），撤销栈从零开始。
 * 返回载入结果；failed 时编辑器为空白文档，不会残留别的标签的正文。
 */
function loadIntoEditor(ed: Editor, md: string, selection?: TabSelection | null): LoadResult {
  programmaticLoadSet.add(ed)
  let result: LoadResult
  try {
    result = replaceDocContent(ed, md)
  } finally {
    programmaticLoadSet.delete(ed)
  }
  if (result === 'failed') {
    // 载入失败：清空画布，避免画布上残留的上一篇正文被当成当前标签内容写回磁盘
    ed.commands.setContent('<p></p>', { emitUpdate: false })
  }
  resetUndoHistory(ed)
  if (result === 'ok' && selection) {
    try {
      const next = resolveSelection(ed.state.doc, selection)
      // preventUpdate：选区恢复不是用户输入，不能触发 onUpdate
      ed.view.dispatch(ed.state.tr.setSelection(next).setMeta('preventUpdate', true))
    } catch {
      // 选区恢复失败不影响内容，光标停在文档开头即可
    }
  }
  return result
}

/** 正在程序化载入的编辑器实例：此期间的 contentError 由载入返回值表达，不再经 onLoadError 上报 */
const programmaticLoadSet = new WeakSet<Editor>()

/** 同时向系统剪贴板写入干净的 text/plain (TSV) 与极简 text/html (<table>)。 */
async function writeClipboard(matrix: TableMatrix, headerRow: boolean): Promise<boolean> {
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
function isSelectionInCodeBlock(ed: Editor): boolean {
  return ed.state.selection.$from.parent.type.spec.code === true
}

/**
 * 以纯文本方式插入剪贴板内容（M-10）：
 * - 代码块内整段作为单个文本节点落库，保留原始 \n / \t，绝不走 Markdown 或 HTML 解析；
 * - 其余位置单行直接字面插入，多行按行拆成段落，内容不做任何语法解释。
 * 只产生一次事务 / 一次 insertContent，保证一次 Ctrl+Z 可整体撤销本次粘贴。
 */
function insertPlainText(ed: Editor, text: string, inCodeBlock: boolean): boolean {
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
function insertMarkdown(ed: Editor, text: string): boolean {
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
function matrixToTableJson(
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
function selectionToMarkdown(ed: Editor): string {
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
function pasteTextLikeCtrlV(ed: Editor, text: string): void {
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

export const TiptapEditor = forwardRef<TiptapEditorHandle, Props>(function TiptapEditor(
  { initialContent, onReady, onChange, onLoadError },
  ref,
) {
  // 实例常驻、不随标签切换重建，因此初始内容只在首次渲染取一次；之后的切换全部走 loadContent
  const [initialMd] = useState(initialContent)
  const isEmpty = initialMd.trim() === ''
  const hostRef = useRef<HTMLDivElement | null>(null)
  const lastBtnKeyRef = useRef<string | null>(null)
  /** 仅用于编辑器事件回调（粘贴等）取当前实例；用 effect 同步，避免 StrictMode 下 onCreate 时序问题 */
  const editorRef = useRef<Editor | null>(null)
  /**
   * Ctrl+Shift+V 一次性「强制纯文本」标志（方案 B）：
   * 只在 keydown 时置位、由紧随其后的 handlePaste 消费，500ms 内没有粘贴则自动复位。
   * 不调用 navigator.clipboard.readText()，避免 WebView2 弹剪贴板权限提示。
   */
  const forcePlainPasteRef = useRef(false)
  const forcePlainTimerRef = useRef<number | null>(null)
  const [tableBtn, setTableBtn] = useState<{
    top: number
    left: number
    canDeleteRow: boolean
    canDeleteColumn: boolean
  } | null>(null)
  /** 编辑区右键菜单（#4）：位置 + 打开时选区是否非空（决定剪切/复制/复制源码是否可用） */
  const [editorMenu, setEditorMenu] = useState<{
    x: number
    y: number
    hasSelection: boolean
  } | null>(null)
  /** 右键菜单操作的温和提示（剪贴板权限被拒等），不弹窗打断输入 */
  const [menuHint, setMenuHint] = useState<string | null>(null)
  const menuHintTimerRef = useRef<number | null>(null)

  const editor = useEditor({
    extensions,
    // 空内容用一个空段落兜底，否则 Markdown 解析空串会得到无段落的空 doc，导致无法点击/输入
    content: isEmpty ? '<p></p>' : initialMd,
    contentType: isEmpty ? 'html' : 'markdown',
    // 内容校验：不合法的内容不再被静默丢弃，统一交由 onLoadError 提示
    enableContentCheck: true,
    onContentError: ({ editor: source, error }) => {
      // 程序化载入期间的结果由其返回值表达，不重复上报
      if (programmaticLoadSet.has(source)) return
      onLoadError(error instanceof Error ? error.message : String(error))
    },
    editorProps: {
      // 粘贴拦截：优先处理纯文本出口与代码块守卫，其次 Excel 表格清洗，其余交给默认粘贴
      handlePaste: (_view, event) => {
        const ed = editorRef.current
        if (!ed || ed.isDestroyed) return false
        const dt = event.clipboardData
        const text = dt?.getData('text/plain') || ''
        // ① 强制纯文本（Ctrl+Shift+V）或光标在 codeBlock 内：只插 text/plain 原文，
        //    不解析 Markdown、含 Tab 也不转表格（M-10）、忽略剪贴板 HTML
        const inCodeBlock = isSelectionInCodeBlock(ed)
        const forcePlain = consumeForcePlainPaste()
        if (forcePlain || inCodeBlock) {
          if (!text) return false
          return insertPlainText(ed, text, inCodeBlock)
        }
        // ② Excel 表格优先：剪贴板含 HTML <table> 或多行/含 \t 的 TSV 时仍插入干净表格
        const html = dt?.getData('text/html') || ''
        const matrix = parseClipboard(html || null, text || null)
        if (matrix) {
          return ed.chain().insertContent(matrixToTableJson(matrix, { headerRow: true })).run()
        }
        // ③ 非表格网页富文本（含 h1–h6 / strong / em / 列表 / 引用 / 带 href 链接）：
        //    交给默认 HTML 粘贴，避免与富文本语义冲突
        if (hasSemanticRichTextHtml(html)) return false
        // ④ 纯文本命中明确 Markdown 特征：解析为富文本插入（异常静默回退字面粘贴）
        if (hasMarkdownSyntax(text)) return insertMarkdown(ed, text)
        // ⑤ 未命中：保持默认字面粘贴
        return false
      },
      // Ctrl+Shift+V：仅置一次性标志，不阻止默认粘贴（由 handlePaste 消费后走纯文本分支）
      handleKeyDown: (_view, event) => {
        if (!(event.ctrlKey || event.metaKey) || !event.shiftKey || event.altKey) return false
        if ((event.key || '').toLowerCase() !== 'v') return false
        forcePlainPasteRef.current = true
        if (forcePlainTimerRef.current !== null) window.clearTimeout(forcePlainTimerRef.current)
        forcePlainTimerRef.current = window.setTimeout(() => {
          forcePlainPasteRef.current = false
          forcePlainTimerRef.current = null
        }, 500)
        return false
      },
      // 复制拦截：表格选区 Ctrl+C 时写入干净 TSV + 极简 HTML
      handleDOMEvents: {
        copy: (view, event) => {
          const sel = view.state.selection
          if (!(sel instanceof CellSelection)) return false
          event.preventDefault()
          const matrix = cellSelectionToMatrix(sel)
          const dt = event.clipboardData
          if (dt) {
            dt.setData('text/plain', matrixToTsv(matrix))
            dt.setData('text/html', matrixToHtmlTable(matrix))
          }
          return true
        },
        // 编辑区右键：屏蔽 WebView2 默认菜单（含「检查」），改弹自研极简菜单（#4 / #8）
        contextmenu: (_view, event) => {
          const ed = editorRef.current
          if (!ed || ed.isDestroyed) return false
          event.preventDefault()
          setEditorMenu({
            x: Math.min(event.clientX, Math.max(4, window.innerWidth - 190)),
            y: Math.min(event.clientY, Math.max(4, window.innerHeight - 152)),
            hasSelection: !ed.state.selection.empty,
          })
          return true
        },
      },
    },
    onCreate: ({ editor: instance }) => {
      // 注意：这里不回调 onChange。程序化载入 / 初始化不算用户输入，dirty 由真实 update 显式置位
      // 也不要把实例存进 ref：StrictMode 下会创建两个实例，被丢弃实例的 create 事件反而后触发，
      // ref 会指向已销毁的实例。统一使用 useEditor 的返回值。
      onReady(instance)
    },
    onUpdate: ({ editor }) => {
      onChange(editor.getMarkdown())
      updateTableButton(editor)
    },
    onSelectionUpdate: ({ editor }) => {
      updateTableButton(editor)
    },
  })

  useEffect(() => {
    editorRef.current = editor
  }, [editor])

  // 卸载时清掉 Ctrl+Shift+V 的兜底复位定时器与右键菜单提示定时器
  useEffect(() => {
    return () => {
      if (forcePlainTimerRef.current !== null) window.clearTimeout(forcePlainTimerRef.current)
      if (menuHintTimerRef.current !== null) window.clearTimeout(menuHintTimerRef.current)
    }
  }, [])

  // 右键菜单开启期间：点击别处 / Esc / 滚动 / 窗口尺寸变化均关闭
  useEffect(() => {
    if (!editorMenu) return
    const close = () => setEditorMenu(null)
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('mousedown', close)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('resize', close)
    }
  }, [editorMenu])

  /** 消费一次性「强制纯文本」标志：命中后立即复位并清掉兜底定时器。 */
  function consumeForcePlainPaste(): boolean {
    if (!forcePlainPasteRef.current) return false
    forcePlainPasteRef.current = false
    if (forcePlainTimerRef.current !== null) {
      window.clearTimeout(forcePlainTimerRef.current)
      forcePlainTimerRef.current = null
    }
    return true
  }

  useImperativeHandle(ref, () => ({
    getEditor() {
      return editor ?? null
    },
    loadContent(md: string, selection?: TabSelection | null) {
      const ed = editor
      if (!ed || ed.isDestroyed) return 'failed'
      const result = loadIntoEditor(ed, md, selection)
      updateTableButton(ed)
      return result
    },
    getSelection() {
      const ed = editor
      if (!ed || ed.isDestroyed) return null
      const sel = ed.state.selection
      return { anchor: sel.anchor, head: sel.head }
    },
  }))

  /** 光标在表格内时，计算表格悬浮工具条相对宿主容器的位置与删行/删列可用性。 */
  function updateTableButton(ed: Editor) {
    const found = findParentNodeClosestToPos(
      ed.state.selection.$from,
      (n) => n.type.name === 'table',
    )
    const host = hostRef.current
    if (!found || !host) {
      if (lastBtnKeyRef.current !== null) {
        lastBtnKeyRef.current = null
        setTableBtn(null)
      }
      return
    }
    const dom = ed.view.nodeDOM(found.pos) as HTMLElement | null
    if (!dom) {
      if (lastBtnKeyRef.current !== null) {
        lastBtnKeyRef.current = null
        setTableBtn(null)
      }
      return
    }
    const r = dom.getBoundingClientRect()
    const h = host.getBoundingClientRect()
    const top = Math.max(0, r.top - h.top - 26)
    const left = r.left - h.left
    const map = TableMap.get(found.node)
    const canDeleteRow = map.height > 1
    const canDeleteColumn = map.width > 1
    const key = `${top.toFixed(1)},${left.toFixed(1)},${canDeleteRow},${canDeleteColumn}`
    if (lastBtnKeyRef.current === key) return
    lastBtnKeyRef.current = key
    setTableBtn({ top, left, canDeleteRow, canDeleteColumn })
  }

  /** 表格悬浮工具条：增删行列，每次操作只产生一个事务，可被一次撤销整体还原。 */
  function runTableCommand(command: 'add-row' | 'delete-row' | 'add-column' | 'delete-column') {
    const ed = editor
    if (!ed || ed.isDestroyed) return
    const chain = ed.chain().focus()
    if (command === 'add-row') chain.addRowAfter().run()
    else if (command === 'delete-row') chain.deleteRow().run()
    else if (command === 'add-column') chain.addColumnAfter().run()
    else chain.deleteColumn().run()
  }

  /** 悬浮按钮：复制整张表为 Excel。 */
  async function copyTableAsExcel() {
    const ed = editor
    if (!ed || ed.isDestroyed) return
    const found = findParentNodeClosestToPos(
      ed.state.selection.$from,
      (n) => n.type.name === 'table',
    )
    if (!found) return
    const hasHeader = found.node.firstChild?.firstChild?.type.name === 'tableHeader'
    await writeClipboard(tableNodeToMatrix(found.node), hasHeader)
  }

  /** 温和提示：剪贴板被拒等场景，用短提示替代弹窗 */
  function showMenuHint(message: string) {
    setMenuHint(message)
    if (menuHintTimerRef.current !== null) window.clearTimeout(menuHintTimerRef.current)
    menuHintTimerRef.current = window.setTimeout(() => {
      setMenuHint(null)
      menuHintTimerRef.current = null
    }, 2600)
  }

  /** 剪切 / 复制：走原生命令，保留 ProseMirror 与表格选区既有的 copy / cut 处理（零权限弹窗） */
  function runEditorCommand(command: 'cut' | 'copy') {
    const ed = editor
    setEditorMenu(null)
    if (!ed || ed.isDestroyed) return
    // 菜单按钮的 mousedown 已 preventDefault，这里再确保焦点回到编辑器
    ed.view.focus()
    let ok = false
    try {
      ok = document.execCommand(command)
    } catch {
      ok = false
    }
    if (!ok) {
      showMenuHint(command === 'cut' ? '剪切失败，请使用 Ctrl+X' : '复制失败，请使用 Ctrl+C')
    }
  }

  /** 复制 Markdown 源码：选区（含表格选区）序列化为 Markdown 后写入系统剪贴板 */
  async function copyMarkdownSource() {
    const ed = editor
    setEditorMenu(null)
    if (!ed || ed.isDestroyed) return
    const md = selectionToMarkdown(ed)
    try {
      await navigator.clipboard.writeText(md)
    } catch {
      showMenuHint('复制失败，请使用 Ctrl+C')
    }
  }

  /** 粘贴：读取剪贴板纯文本，按与 Ctrl+V 相同的优先级插入；权限被拒时提示改用 Ctrl+V */
  async function pasteFromMenu() {
    const ed = editor
    setEditorMenu(null)
    if (!ed || ed.isDestroyed) return
    let text: string
    try {
      text = await navigator.clipboard.readText()
    } catch {
      showMenuHint('无法读取剪贴板，请使用 Ctrl+V 粘贴')
      return
    }
    if (!text) return
    ed.view.focus()
    pasteTextLikeCtrlV(ed, text)
  }

  if (!editor) return null

  return (
    <div ref={hostRef} className="mdp-editor-host relative">
      <EditorContent
        editor={editor}
        className="mdp-editor w-full"
        spellCheck={false}
      />
      {tableBtn ? (
        <div
          className="mdp-no-print absolute z-10 flex items-center gap-1"
          style={{ top: tableBtn.top, left: tableBtn.left }}
        >
          {(
            [
              ['+行', '在下方插入一行', 'add-row', false],
              ['-行', '删除当前行', 'delete-row', !tableBtn.canDeleteRow],
              ['+列', '在右侧插入一列', 'add-column', false],
              ['-列', '删除当前列', 'delete-column', !tableBtn.canDeleteColumn],
            ] as const
          ).map(([label, title, action, disabled]) => (
            <button
              key={action}
              type="button"
              disabled={disabled}
              onClick={() => runTableCommand(action)}
              onMouseDown={(e) => e.preventDefault()}
              className="rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[11px] text-slate-500 opacity-70 shadow-sm hover:bg-emerald-50 hover:text-emerald-700 hover:opacity-100 disabled:cursor-default disabled:opacity-30 disabled:hover:bg-white disabled:hover:text-slate-500"
              title={title}
            >
              {label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => void copyTableAsExcel()}
            onMouseDown={(e) => e.preventDefault()}
            className="rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[11px] text-slate-500 opacity-70 shadow-sm hover:bg-emerald-50 hover:text-emerald-700 hover:opacity-100"
            title="复制为 Excel"
          >
            复制为 Excel
          </button>
        </div>
      ) : null}
      {editorMenu ? (
        <div
          className="fixed z-50 min-w-44 rounded-md border border-slate-200 bg-white py-1 shadow-lg"
          style={{ left: editorMenu.x, top: editorMenu.y }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            disabled={!editorMenu.hasSelection}
            onClick={() => runEditorCommand('cut')}
            onMouseDown={(e) => e.preventDefault()}
            className="block w-full px-3 py-1.5 text-left text-sm text-slate-700 enabled:hover:bg-slate-100 disabled:cursor-default disabled:text-slate-300"
          >
            剪切
          </button>
          <button
            type="button"
            disabled={!editorMenu.hasSelection}
            onClick={() => runEditorCommand('copy')}
            onMouseDown={(e) => e.preventDefault()}
            className="block w-full px-3 py-1.5 text-left text-sm text-slate-700 enabled:hover:bg-slate-100 disabled:cursor-default disabled:text-slate-300"
          >
            复制
          </button>
          <button
            type="button"
            disabled={!editorMenu.hasSelection}
            onClick={() => void copyMarkdownSource()}
            onMouseDown={(e) => e.preventDefault()}
            className="block w-full px-3 py-1.5 text-left text-sm text-slate-700 enabled:hover:bg-slate-100 disabled:cursor-default disabled:text-slate-300"
          >
            复制 Markdown 源码
          </button>
          <button
            type="button"
            onClick={() => void pasteFromMenu()}
            onMouseDown={(e) => e.preventDefault()}
            className="block w-full px-3 py-1.5 text-left text-sm text-slate-700 enabled:hover:bg-slate-100 disabled:cursor-default disabled:text-slate-300"
          >
            粘贴
          </button>
        </div>
      ) : null}
      {menuHint ? (
        <div className="pointer-events-none fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-md bg-slate-800/90 px-3 py-1.5 text-xs text-white shadow">
          {menuHint}
        </div>
      ) : null}
    </div>
  )
})
