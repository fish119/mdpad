import { useEffect, useRef, useState } from 'react'
import type { Editor } from '@tiptap/core'
import { findParentNodeClosestToPos } from '@tiptap/core'
import { TableMap } from '@tiptap/pm/tables'
import { writeClipboard, selectionToMarkdown, pasteTextLikeCtrlV, tableNodeToMatrix } from '../utils/tiptapClipboard'

export type TableCommand = 'add-row' | 'delete-row' | 'add-column' | 'delete-column'

export interface TableButtonState {
  top: number
  left: number
  canDeleteRow: boolean
  canDeleteColumn: boolean
}

export interface EditorMenuState {
  x: number
  y: number
  hasSelection: boolean
}

type SetState<T> = (value: T) => void
type Current<T> = { current: T }

/** 消费一次性「强制纯文本」标志：命中后立即复位并清掉兜底定时器。 */
export function consumeForcePlainPaste(
  forcePlainPasteRef: Current<boolean>,
  forcePlainTimerRef: Current<number | null>,
): boolean {
  if (!forcePlainPasteRef.current) return false
  forcePlainPasteRef.current = false
  if (forcePlainTimerRef.current !== null) {
    window.clearTimeout(forcePlainTimerRef.current)
    forcePlainTimerRef.current = null
  }
  return true
}

/** 光标在表格内时，计算表格悬浮工具条相对宿主容器的位置与删行/删列可用性。 */
export function updateTableButton(
  ed: Editor,
  hostRef: Current<HTMLDivElement | null>,
  lastBtnKeyRef: Current<string | null>,
  setTableBtn: SetState<TableButtonState | null>,
) {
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
export function runTableCommand(editor: Editor | null, command: TableCommand) {
  const ed = editor
  if (!ed || ed.isDestroyed) return
  const chain = ed.chain().focus()
  if (command === 'add-row') chain.addRowAfter().run()
  else if (command === 'delete-row') chain.deleteRow().run()
  else if (command === 'add-column') chain.addColumnAfter().run()
  else chain.deleteColumn().run()
}

/** 悬浮按钮：复制整张表为 Excel。 */
export async function copyTableAsExcel(editor: Editor | null) {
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
export function showMenuHint(
  message: string,
  setMenuHint: SetState<string | null>,
  menuHintTimerRef: Current<number | null>,
) {
  setMenuHint(message)
  if (menuHintTimerRef.current !== null) window.clearTimeout(menuHintTimerRef.current)
  menuHintTimerRef.current = window.setTimeout(() => {
    setMenuHint(null)
    menuHintTimerRef.current = null
  }, 2600)
}

/** 剪切 / 复制：走原生命令，保留 ProseMirror 与表格选区既有的 copy / cut 处理（零权限弹窗） */
export function runEditorCommand(
  editor: Editor | null,
  command: 'cut' | 'copy',
  setEditorMenu: SetState<EditorMenuState | null>,
  showMenuHint: (message: string) => void,
) {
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
export async function copyMarkdownSource(
  editor: Editor | null,
  setEditorMenu: SetState<EditorMenuState | null>,
  showMenuHint: (message: string) => void,
) {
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
export async function pasteFromMenu(
  editor: Editor | null,
  setEditorMenu: SetState<EditorMenuState | null>,
  showMenuHint: (message: string) => void,
) {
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

export function useForcePlainPaste() {
  /**
   * Ctrl+Shift+V 一次性「强制纯文本」标志（方案 B）：
   * 只在 keydown 时置位、由紧随其后的 handlePaste 消费，500ms 内没有粘贴则自动复位。
   * 不调用 navigator.clipboard.readText()，避免 WebView2 弹剪贴板权限提示。
   */
  const forcePlainPasteRef = useRef(false)
  const forcePlainTimerRef = useRef<number | null>(null)
  return {
    forcePlainPasteRef,
    forcePlainTimerRef,
    consumeForcePlainPaste: () => consumeForcePlainPaste(forcePlainPasteRef, forcePlainTimerRef),
  }
}

export function useTableButton(hostRef: Current<HTMLDivElement | null>) {
  const [tableBtn, setTableBtn] = useState<TableButtonState | null>(null)
  const lastBtnKeyRef = useRef<string | null>(null)
  return {
    tableBtn,
    updateTableButton: (ed: Editor) => updateTableButton(ed, hostRef, lastBtnKeyRef, setTableBtn),
  }
}

export function useEditorMenu() {
  /** 编辑区右键菜单（#4）：位置 + 打开时选区是否非空（决定剪切/复制/复制源码是否可用） */
  const [editorMenu, setEditorMenu] = useState<EditorMenuState | null>(null)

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

  return { editorMenu, setEditorMenu }
}

export function useMenuHint() {
  /** 右键菜单操作的温和提示（剪贴板权限被拒等），不弹窗打断输入 */
  const [menuHint, setMenuHint] = useState<string | null>(null)
  const menuHintTimerRef = useRef<number | null>(null)
  return {
    menuHint,
    menuHintTimerRef,
    showMenuHint: (message: string) => showMenuHint(message, setMenuHint, menuHintTimerRef),
  }
}
