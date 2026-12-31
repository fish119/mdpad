import { useImperativeHandle, forwardRef, useEffect, useRef, useState } from 'react'
import { EditorContent, useEditor } from '@tiptap/react'
import type { Editor } from '@tiptap/core'
import { CellSelection } from '@tiptap/pm/tables'
import type { TabSelection } from '../types'
import { matrixToHtmlTable, matrixToTsv, parseClipboard } from '../utils/tableClipboard'
import { hasMarkdownSyntax, hasSemanticRichTextHtml } from '../utils/markdownPaste'
import { extensions } from '../editor/extensions'
import {
  MARKDOWN_FLUSH_DELAY_MS,
  loadIntoEditor,
  programmaticLoadSet,
  readMarkdown,
} from '../utils/tiptapDoc'
import type { TiptapEditorHandle } from '../utils/tiptapDoc'
import {
  isSelectionInCodeBlock,
  insertPlainText,
  insertMarkdown,
  matrixToTableJson,
  cellSelectionToMatrix,
} from '../utils/tiptapClipboard'
import {
  useForcePlainPaste,
  useTableButton,
  useEditorMenu,
  useMenuHint,
  runTableCommand as runTableCommandAction,
  copyTableAsExcel as copyTableAsExcelAction,
  runEditorCommand as runEditorCommandAction,
  copyMarkdownSource as copyMarkdownSourceAction,
  pasteFromMenu as pasteFromMenuAction,
  type TableCommand,
} from './editorActions'
import { EDITOR_FONT_SIZE_DEFAULT, createWheelZoomStepper, isResetZoomKey, zoomFontSize } from '../utils/editorZoom'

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
  /**
   * 用户输入导致内容变更时回调，传入当前 Markdown 字符串；程序化载入不触发。
   * 全文序列化开销大，不在输入的同步路径上做：停止输入 250ms 后上报一次；
   * 期间若有保存、切换标签等读取方要求（flushMarkdown / loadContent），会立即上报。
   */
  onChange: (md: string) => void
  /** 初始内容未通过编辑器校验时回调（程序化载入的结果由 loadContent 返回值表达），由父组件提示用户 */
  onLoadError: (message: string) => void
  /** 编辑区正文字号（px），由上层持有并持久化 */
  fontSize: number
  /** Ctrl+滚轮 / Ctrl+0 调整字号后回调，传入新字号 */
  onFontSizeChange: (size: number) => void
}

export const TiptapEditor = forwardRef<TiptapEditorHandle, Props>(function TiptapEditor(
  { initialContent, onReady, onChange, onLoadError, fontSize, onFontSizeChange },
  ref,
) {
  // 实例常驻、不随标签切换重建，因此初始内容只在首次渲染取一次；之后的切换全部走 loadContent
  const [initialMd] = useState(initialContent)
  const isEmpty = initialMd.trim() === ''
  const hostRef = useRef<HTMLDivElement | null>(null)
  const { tableBtn, updateTableButton } = useTableButton(hostRef)
  /** 仅用于编辑器事件回调（粘贴等）取当前实例；用 effect 同步，避免 StrictMode 下 onCreate 时序问题 */
  const editorRef = useRef<Editor | null>(null)
  const { forcePlainPasteRef, forcePlainTimerRef, consumeForcePlainPaste } = useForcePlainPaste()
  const { editorMenu, setEditorMenu } = useEditorMenu()
  const { menuHint, menuHintTimerRef, showMenuHint } = useMenuHint()
  /** 正文上报的最新回调，供延迟序列化的定时器读取 */
  const onChangeRef = useRef(onChange)
  /** 尚未序列化上报的用户编辑：所属实例与去抖定时器 */
  const pendingFlushRef = useRef<{ instance: Editor; timer: number } | null>(null)
  useEffect(() => {
    onChangeRef.current = onChange
  })

  /** 立即上报待处理的编辑；返回是否有待处理内容 */
  function flushMarkdown(): boolean {
    const pending = pendingFlushRef.current
    if (!pending) return false
    pendingFlushRef.current = null
    window.clearTimeout(pending.timer)
    if (!pending.instance.isDestroyed) onChangeRef.current(readMarkdown(pending.instance))
    return true
  }

  /** 用户输入后先登记，停止输入 MARKDOWN_FLUSH_DELAY_MS 后再序列化一次；继续输入则重新计时 */
  function scheduleMarkdownFlush(instance: Editor) {
    const pending = pendingFlushRef.current
    if (pending && pending.instance === instance) window.clearTimeout(pending.timer)
    const timer = window.setTimeout(() => {
      // 登记仍是最新时才上报；期间若已 flush（保存 / 切换标签）或被更新的登记替换，这里不再动作
      if (pendingFlushRef.current?.timer === timer) flushMarkdown()
    }, MARKDOWN_FLUSH_DELAY_MS)
    pendingFlushRef.current = { instance, timer }
  }

  /** 缩放用到的最新值经 ref 供只绑定一次的滚轮监听读取；滚轮连续触发时以本地值为准，不等上层状态更新 */
  const fontSizeRef = useRef(fontSize)
  const onFontSizeChangeRef = useRef(onFontSizeChange)
  const showMenuHintRef = useRef(showMenuHint)
  useEffect(() => {
    fontSizeRef.current = fontSize
    onFontSizeChangeRef.current = onFontSizeChange
    showMenuHintRef.current = showMenuHint
  })

  /** 应用新字号并给出短暂提示；字号未变化（已在边界或是默认值）时只提示不回调 */
  function applyFontSize(next: number) {
    if (next !== fontSizeRef.current) {
      fontSizeRef.current = next
      onFontSizeChangeRef.current(next)
    }
    showMenuHintRef.current(`字号 ${next} px`)
  }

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
        // ② Excel 表格优先：剪贴板含 HTML <table> 时插入干净表格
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
        // Ctrl+0：正文字号恢复默认
        if (isResetZoomKey(event)) {
          event.preventDefault()
          applyFontSize(EDITOR_FONT_SIZE_DEFAULT)
          return true
        }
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
      updateTableButton(editor)
      scheduleMarkdownFlush(editor)
    },
    onSelectionUpdate: ({ editor }) => {
      updateTableButton(editor)
    },
  })

  useEffect(() => {
    editorRef.current = editor
  }, [editor])

  // Ctrl+滚轮缩放正文。必须用原生非 passive 监听：React 的 onWheel 是 passive 的，无法阻止页面滚动。
  // 监听随编辑器实例绑定（宿主节点在实例创建后才会渲染）。
  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const step = createWheelZoomStepper()
    const onWheel = (event: WheelEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return
      // 带 Ctrl 的滚轮一律不滚动页面，即使字号已在边界
      event.preventDefault()
      const steps = step(event.deltaY, event.deltaMode)
      if (steps !== 0) applyFontSize(zoomFontSize(fontSizeRef.current, steps))
    }
    host.addEventListener('wheel', onWheel, { passive: false })
    return () => host.removeEventListener('wheel', onWheel)
    // applyFontSize 只读写 ref，不依赖渲染值
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [editor])

  // 卸载时清掉 Ctrl+Shift+V 的兜底复位定时器与右键菜单提示定时器
  useEffect(() => {
    return () => {
      if (forcePlainTimerRef.current !== null) window.clearTimeout(forcePlainTimerRef.current)
      if (menuHintTimerRef.current !== null) window.clearTimeout(menuHintTimerRef.current)
      const pending = pendingFlushRef.current
      if (pending) window.clearTimeout(pending.timer)
    }
  }, [])

  useImperativeHandle(ref, () => ({
    getEditor() {
      return editor ?? null
    },
    flushMarkdown,
    loadContent(md: string, selection?: TabSelection | null) {
      const ed = editor
      if (!ed || ed.isDestroyed) return 'failed'
      // 编辑器即将换成另一篇文档：先把当前文档尚未上报的编辑交给上层，否则会随替换一起丢失
      flushMarkdown()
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

  const runTableCommand = (command: TableCommand) => runTableCommandAction(editor, command)
  const copyTableAsExcel = () => copyTableAsExcelAction(editor)
  const runEditorCommand = (command: 'cut' | 'copy') =>
    runEditorCommandAction(editor, command, setEditorMenu, showMenuHint)
  const copyMarkdownSource = () => copyMarkdownSourceAction(editor, setEditorMenu, showMenuHint)
  const pasteFromMenu = () => pasteFromMenuAction(editor, setEditorMenu, showMenuHint)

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
          // 工具条位于编辑区滚动容器内：阻止 click 冒泡，避免容器的「点空白处聚焦末尾」逻辑移动光标
          onClick={(e) => e.stopPropagation()}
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
              className="rounded border border-line bg-surface-lowest px-1.5 py-0.5 text-[11px] text-fg-muted opacity-70 shadow-sm hover:bg-primary-container hover:text-on-primary-container hover:opacity-100 disabled:cursor-default disabled:opacity-30 disabled:hover:bg-surface-lowest disabled:hover:text-fg-muted"
              title={title}
            >
              {label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => void copyTableAsExcel()}
            onMouseDown={(e) => e.preventDefault()}
            className="rounded border border-line bg-surface-lowest px-1.5 py-0.5 text-[11px] text-fg-muted opacity-70 shadow-sm hover:bg-primary-container hover:text-on-primary-container hover:opacity-100"
            title="复制为 Excel"
          >
            复制为 Excel
          </button>
        </div>
      ) : null}
      {editorMenu ? (
        <div
          className="fixed z-50 min-w-44 rounded-md border border-line bg-surface-lowest py-1 shadow-lg"
          style={{ left: editorMenu.x, top: editorMenu.y }}
          onMouseDown={(e) => e.stopPropagation()}
          // 同上：点击菜单项不得冒泡到滚动容器，否则光标被聚焦到文件末尾
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            disabled={!editorMenu.hasSelection}
            onClick={() => runEditorCommand('cut')}
            onMouseDown={(e) => e.preventDefault()}
            className="block w-full px-3 py-1.5 text-left text-sm text-fg enabled:hover:bg-surface-low disabled:cursor-default disabled:text-fg-muted"
          >
            剪切
          </button>
          <button
            type="button"
            disabled={!editorMenu.hasSelection}
            onClick={() => runEditorCommand('copy')}
            onMouseDown={(e) => e.preventDefault()}
            className="block w-full px-3 py-1.5 text-left text-sm text-fg enabled:hover:bg-surface-low disabled:cursor-default disabled:text-fg-muted"
          >
            复制
          </button>
          <button
            type="button"
            disabled={!editorMenu.hasSelection}
            onClick={() => void copyMarkdownSource()}
            onMouseDown={(e) => e.preventDefault()}
            className="block w-full px-3 py-1.5 text-left text-sm text-fg enabled:hover:bg-surface-low disabled:cursor-default disabled:text-fg-muted"
          >
            复制 Markdown 源码
          </button>
          <button
            type="button"
            onClick={() => void pasteFromMenu()}
            onMouseDown={(e) => e.preventDefault()}
            className="block w-full px-3 py-1.5 text-left text-sm text-fg enabled:hover:bg-surface-low disabled:cursor-default disabled:text-fg-muted"
          >
            粘贴
          </button>
        </div>
      ) : null}
      {menuHint ? (
        <div className="pointer-events-none fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-md bg-fg/90 px-3 py-1.5 text-xs text-surface-lowest shadow">
          {menuHint}
        </div>
      ) : null}
    </div>
  )
})
