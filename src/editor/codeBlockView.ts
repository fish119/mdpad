import type { NodeViewRendererProps } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { TextSelection } from '@tiptap/pm/state'
import type { NodeView } from '@tiptap/pm/view'
import { lowlight } from './highlightLanguages'

/** 下拉可选语言：固定注册子集 + jsx / tsx 别名（与 highlightLanguages 保持一致） */
const LANGUAGES = [...lowlight.listLanguages(), 'jsx', 'tsx'].sort()

/**
 * 代码块原生 DOM NodeView：悬停工具栏（语言下拉 + 一键复制）。
 * 工具栏绝对定位、contenteditable=false，不占布局；其 DOM 变更由 ignoreMutation 忽略，不触发重解析。
 */
export function createCodeBlockView(props: NodeViewRendererProps): NodeView {
  const { view, getPos } = props
  let node: PMNode = props.node

  const dom = document.createElement('div')
  dom.className = 'mdp-code-block'

  const header = document.createElement('div')
  header.className = 'mdp-code-header mdp-no-print'
  header.setAttribute('contenteditable', 'false')

  const select = document.createElement('select')
  select.className = 'mdp-code-language'
  select.setAttribute('aria-label', '代码块语言')
  select.title = '代码块语言'
  const addOption = (value: string, label: string, dynamic = false) => {
    const option = document.createElement('option')
    option.value = value
    option.textContent = label
    if (dynamic) option.dataset.dynamic = 'true'
    select.appendChild(option)
  }
  addOption('', '纯文本')
  for (const language of LANGUAGES) addOption(language, language)

  const syncLanguage = (language: string | null) => {
    const value = language ?? ''
    for (const option of select.querySelectorAll('option[data-dynamic]')) option.remove()
    if (value && !LANGUAGES.includes(value)) addOption(value, value, true)
    select.value = value
  }
  syncLanguage(node.attrs.language ?? null)

  const copyButton = document.createElement('button')
  copyButton.type = 'button'
  copyButton.className = 'mdp-code-copy'
  copyButton.textContent = '复制'
  copyButton.setAttribute('aria-label', '复制代码')
  let copyTimer: ReturnType<typeof setTimeout> | null = null
  copyButton.addEventListener('click', () => {
    const clipboard = navigator.clipboard
    if (!clipboard) return
    void clipboard
      .writeText(node.textContent)
      .then(() => {
        if (copyTimer) clearTimeout(copyTimer)
        copyButton.textContent = '已复制'
        copyTimer = setTimeout(() => {
          copyButton.textContent = '复制'
          copyTimer = null
        }, 1500)
      })
      .catch(() => {})
  })

  select.addEventListener('change', () => {
    const pos = getPos()
    if (typeof pos !== 'number') return
    const { state } = view
    const current = state.doc.nodeAt(pos)
    if (!current || current.type !== node.type) return
    const language = select.value || null
    const tr = state.tr.setNodeMarkup(pos, undefined, { ...current.attrs, language })
    // AttrStep 没有 from/to，lowlight 插件只在选区位于代码块内时才重算装饰
    const inside = state.selection.from > pos && state.selection.to < pos + current.nodeSize
    if (!inside) tr.setSelection(TextSelection.create(tr.doc, pos + 1))
    view.dispatch(tr)
    view.focus()
  })

  // 工具栏按键不穿透到 ProseMirror，避免改写正文
  header.addEventListener('keydown', (event) => event.stopPropagation())

  header.append(select, copyButton)

  const pre = document.createElement('pre')
  const code = document.createElement('code')
  pre.appendChild(code)
  dom.append(header, pre)

  return {
    dom,
    contentDOM: code,
    update(next) {
      if (next.type !== node.type) return false
      node = next
      syncLanguage(next.attrs.language ?? null)
      return true
    },
    // 工具栏内的鼠标 / 键盘事件不交给 ProseMirror（避免 mousedown preventDefault 拦截下拉）
    stopEvent(event) {
      return event.target instanceof Node && header.contains(event.target)
    },
    // 仅 contentDOM 内的变更交给 ProseMirror；工具栏 DOM（含「已复制」文案）变更一律忽略
    ignoreMutation(mutation) {
      return !code.contains(mutation.target)
    },
    destroy() {
      if (copyTimer) clearTimeout(copyTimer)
    },
  }
}
