import { useImperativeHandle, forwardRef, useEffect, useRef, useState } from 'react'
import { EditorContent, useEditor } from '@tiptap/react'
import type { Editor } from '@tiptap/core'
import { findParentNodeClosestToPos } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { Markdown } from '@tiptap/markdown'
import { TableKit } from '@tiptap/extension-table'
import { CellSelection, TableMap } from '@tiptap/pm/tables'
import type { Node as PMNode, Node as PMDoc } from '@tiptap/pm/model'
import { AllSelection, Selection, TextSelection } from '@tiptap/pm/state'
import type { TabSelection } from '../types'
import {
  matrixToHtmlTable,
  matrixToTsv,
  parseClipboard,
  type TableMatrix,
} from '../utils/tableClipboard'

export interface TiptapEditorHandle {
  /** 取 editor 实例，供父组件做 TOC 订阅等 */
  getEditor: () => Editor | null
  /** 程序化载入内容（切换标签 / 外部重载）：不触发 onUpdate，撤销栈从零开始 */
  loadContent: (md: string, selection?: TabSelection | null) => void
  /** 当前选区快照（绝对偏移），供切走标签时保存 */
  getSelection: () => TabSelection | null
}

/**
 * 程序化切换文档：不触发 onUpdate（否则会被当成用户输入而置 dirty）。
 * Tiptap v3 签名为 setContent(content, { contentType, emitUpdate })：
 * Markdown 扩展只有显式传 contentType='markdown' 才会走 Markdown 解析，否则字符串按 HTML 处理。
 */
function replaceDocContent(ed: Editor, md: string) {
  if (md.trim() === '') {
    // 空内容用空段落兜底，否则会得到无段落的空 doc，导致无法点击 / 输入
    ed.commands.setContent('<p></p>', { emitUpdate: false })
  } else {
    ed.commands.setContent(md, { contentType: 'markdown', emitUpdate: false })
  }
}

/**
 * 清空撤销栈：setContent 不会重置 history，不清的话切回标签后 Ctrl+Z 会把上一个标签的文档
 * 撤销回来（并被自动保存写进当前文件）。实现方式是向 history 插件写入一份空历史状态。
 * 通过状态结构（done / undo 两个分支数组）定位 history 插件，失败时静默（仅丢失「栈清零」这一保证）。
 */
function resetUndoHistory(ed: Editor) {
  try {
    const state = ed.state
    const plugin = state.plugins.find((p) => {
      const s = p.getState(state) as { done?: unknown; undo?: unknown } | null | undefined
      return (
        s !== null &&
        typeof s === 'object' &&
        Array.isArray((s as { done?: unknown }).done) &&
        Array.isArray((s as { undo?: unknown }).undo)
      )
    })
    if (!plugin) return
    const history = plugin.getState(state) as
      | (Record<string, unknown> & { done: { constructor: { empty: unknown } } })
      | null
    const emptyBranch = history?.done?.constructor?.empty
    if (!history || !emptyBranch) return
    const HistoryState = Object.getPrototypeOf(history).constructor
    const tr = ed.state.tr.setMeta(plugin, {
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
  /** 仅在编辑器实例首次挂载时生效；之后的内容切换由父组件调用 loadContent */
  initialContent: string
  /** 编辑器实例就绪时回调（每次新建 editor 都会触发，标签切换不会） */
  onReady: (editor: Editor) => void
  /** 用户输入导致内容变更时回调，传入当前 Markdown 字符串；程序化载入不触发 */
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
  // 实例常驻、不随标签切换重建，因此初始内容只在首次渲染取一次；之后的切换全部走 loadContent
  const [initialMd] = useState(initialContent)
  const isEmpty = initialMd.trim() === ''
  const hostRef = useRef<HTMLDivElement | null>(null)
  const lastBtnKeyRef = useRef<string | null>(null)
  /** 仅用于编辑器事件回调（粘贴等）取当前实例；用 effect 同步，避免 StrictMode 下 onCreate 时序问题 */
  const editorRef = useRef<Editor | null>(null)
  const [tableBtn, setTableBtn] = useState<{ top: number; left: number } | null>(null)

  const editor = useEditor({
    extensions,
    // 空内容用一个空段落兜底，否则 Markdown 解析空串会得到无段落的空 doc，导致无法点击/输入
    content: isEmpty ? '<p></p>' : initialMd,
    contentType: isEmpty ? 'html' : 'markdown',
    editorProps: {
      // 粘贴拦截：来自 Excel 的 HTML <table> 或 \t TSV 先清洗成干净表格再插入
      handlePaste: (_view, event) => {
        const ed = editorRef.current
        if (!ed || ed.isDestroyed) return false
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
      // 注意：这里不回调 onChange。程序化载入 / 初始化不算用户输入，dirty 由真实 update 显式置位
      // 也不要把实例存进 ref：StrictMode 下会创建两个实例，被丢弃实例的 create 事件反而后触发，
      // ref 会指向已销毁的实例。统一使用 useEditor 的返回值。
      onReady(editor)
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

  useImperativeHandle(ref, () => ({
    getEditor() {
      return editor ?? null
    },
    loadContent(md: string, selection?: TabSelection | null) {
      const ed = editor
      if (!ed || ed.isDestroyed) return
      replaceDocContent(ed, md)
      resetUndoHistory(ed)
      if (selection) {
        try {
          const next = resolveSelection(ed.state.doc, selection)
          // preventUpdate：选区恢复不是用户输入，不能触发 onUpdate
          ed.view.dispatch(ed.state.tr.setSelection(next).setMeta('preventUpdate', true))
        } catch {
          // 选区恢复失败不影响内容，光标停在文档开头即可
        }
      }
      updateTableButton(ed)
    },
    getSelection() {
      const ed = editor
      if (!ed || ed.isDestroyed) return null
      const sel = ed.state.selection
      return { anchor: sel.anchor, head: sel.head }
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
