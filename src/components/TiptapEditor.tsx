import { useImperativeHandle, forwardRef, useEffect, useRef, useState } from 'react'
import { EditorContent, useEditor } from '@tiptap/react'
import type { Editor } from '@tiptap/core'
import { findParentNodeClosestToPos } from '@tiptap/core'
import { CellSelection, TableMap } from '@tiptap/pm/tables'
import type { TabSelection } from '../types'
import { matrixToHtmlTable, matrixToTsv, parseClipboard } from '../utils/tableClipboard'
import { hasMarkdownSyntax, hasSemanticRichTextHtml } from '../utils/markdownPaste'
import { extensions } from '../editor/extensions'
import { loadIntoEditor, programmaticLoadSet } from '../utils/tiptapDoc'
import type { TiptapEditorHandle } from '../utils/tiptapDoc'
import {
  writeClipboard,
  isSelectionInCodeBlock,
  insertPlainText,
  insertMarkdown,
  matrixToTableJson,
  selectionToMarkdown,
  pasteTextLikeCtrlV,
  cellSelectionToMatrix,
  tableNodeToMatrix,
} from '../utils/tiptapClipboard'

export type { LoadResult, TiptapEditorHandle } from '../utils/tiptapDoc'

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
