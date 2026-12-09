import { useImperativeHandle, forwardRef, useRef, useState } from 'react'
import { EditorContent, useEditor } from '@tiptap/react'
import type { Editor } from '@tiptap/core'
import { findParentNodeClosestToPos } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { Markdown } from '@tiptap/markdown'
import { TableKit } from '@tiptap/extension-table'
import { CellSelection, TableMap } from '@tiptap/pm/tables'
import type { Node as PMNode } from '@tiptap/pm/model'
import {
  matrixToHtmlTable,
  matrixToTsv,
  parseClipboard,
  type TableMatrix,
} from '../utils/tableClipboard'

export interface TiptapEditorHandle {
  /** 取 editor 实例，供父组件做 TOC 订阅等 */
  getEditor: () => Editor | null
}

interface Props {
  initialContent: string
  /** 编辑器实例就绪时回调（每次新建/切换 editor 都会触发） */
  onReady: (editor: Editor) => void
  /** 内容变更时回调，传入当前 Markdown 字符串 */
  onChange: (md: string) => void
}

/**
 * 扩展配置严格对齐 Tiptap v3 官方 Markdown Demo 的组合方式：
 * StarterKit 负责所有基础 node / mark / inputRule / keyboardShortcut，
 * Markdown 仅负责 parseMarkdown / renderMarkdown 能力（不覆盖输入规则），
 * TableKit 一次性注入 Table + TableRow + TableCell + TableHeader。
 */
const extensions = [
  StarterKit.configure({
    heading: { levels: [1, 2, 3, 4] },
    codeBlock: { languageClassPrefix: 'language-' },
  }),
  Markdown,
  TableKit.configure({
    table: { resizable: true },
  }),
]

// ==========================================================================
// ProseMirror 节点 -> 文本 / 矩阵 抽取（用于“复制到 Excel”）
// ==========================================================================

/** 递归抽取 ProseMirror 节点文本，块级子节点间用 \n 分隔，hardBreak 转 \n。 */
function nodeToText(node: PMNode): string {
  if (node.isText) return node.text ?? ''
  if (node.type.name === 'hardBreak') return '\n'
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

export const TiptapEditor = forwardRef<TiptapEditorHandle, Props>(function TiptapEditor(
  { initialContent, onReady, onChange },
  ref,
) {
  const isEmpty = initialContent.trim() === ''
  const editorRef = useRef<Editor | null>(null)
  const hostRef = useRef<HTMLDivElement | null>(null)
  const lastBtnKeyRef = useRef<string | null>(null)
  const [tableBtn, setTableBtn] = useState<{ top: number; left: number } | null>(null)

  const editor = useEditor({
    extensions,
    // 空内容用一个空段落兜底，否则 Markdown 解析空串会得到无段落的空 doc，导致无法点击/输入
    content: isEmpty ? '<p></p>' : initialContent,
    contentType: isEmpty ? 'html' : 'markdown',
    editorProps: {
      // 粘贴拦截：来自 Excel 的 HTML <table> 或 \t TSV 先清洗成干净表格再插入
      handlePaste: (_view, event) => {
        const ed = editorRef.current
        if (!ed) return false
        const dt = event.clipboardData
        const matrix = parseClipboard(
          dt?.getData('text/html') || null,
          dt?.getData('text/plain') || null,
        )
        if (!matrix) return false
        const html = matrixToHtmlTable(matrix, { headerRow: true })
        return ed.chain().insertContent(html).run()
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
      },
    },
    onCreate: ({ editor }) => {
      editorRef.current = editor
      onReady(editor)
      onChange(editor.getMarkdown())
    },
    onUpdate: ({ editor }) => {
      onChange(editor.getMarkdown())
      updateTableButton(editor)
    },
    onSelectionUpdate: ({ editor }) => {
      updateTableButton(editor)
    },
  })

  useImperativeHandle(ref, () => ({
    getEditor() {
      return editor ?? null
    },
  }))

  /** 光标在表格内时，计算“复制为 Excel”悬浮按钮相对宿主容器的位置。 */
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
    const key = `${top.toFixed(1)},${left.toFixed(1)}`
    if (lastBtnKeyRef.current === key) return
    lastBtnKeyRef.current = key
    setTableBtn({ top, left })
  }

  /** 悬浮按钮：复制整张表为 Excel。 */
  async function copyTableAsExcel() {
    const ed = editorRef.current
    if (!ed) return
    const found = findParentNodeClosestToPos(
      ed.state.selection.$from,
      (n) => n.type.name === 'table',
    )
    if (!found) return
    const hasHeader = found.node.firstChild?.firstChild?.type.name === 'tableHeader'
    await writeClipboard(tableNodeToMatrix(found.node), hasHeader)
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
        <button
          type="button"
          onClick={() => void copyTableAsExcel()}
          onMouseDown={(e) => e.preventDefault()}
          className="absolute z-10 rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[11px] text-slate-500 opacity-70 shadow-sm hover:bg-emerald-50 hover:text-emerald-700 hover:opacity-100"
          style={{ top: tableBtn.top, left: tableBtn.left }}
          title="复制为 Excel"
        >
          复制为 Excel
        </button>
      ) : null}
    </div>
  )
})
