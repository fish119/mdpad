import type { Editor, JSONContent } from '@tiptap/core'
import {
  Fragment,
  type Mark,
  type Node as PMNode,
  type Node as PMDoc,
  type Schema,
} from '@tiptap/pm/model'
import { AllSelection, Selection, TextSelection } from '@tiptap/pm/state'
import type { TabSelection } from '../types'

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
  /**
   * 立即上报尚未序列化的用户编辑（正常情况下停止输入 250ms 后才上报），返回是否有待上报内容。
   * 保存、切换标签等要读取正文的路径先调用它，随后读到的才是最新内容。
   */
  flushMarkdown: () => boolean
}

/** 正文变更的来源：富文本编辑器（延迟上报）或源码模式文本框（直接给出全文） */
export type EditorChangeOrigin = 'editor' | 'source'

/** 用户停止输入多久后，编辑器把正文序列化为 Markdown 上报；必须短于自动保存的 500ms 防抖 */
export const MARKDOWN_FLUSH_DELAY_MS = 250

/** 各编辑器实例最近一次序列化的正文，按文档对象缓存 */
const markdownCache = new WeakMap<Editor, { doc: PMDoc; md: string }>()

/**
 * 读取编辑器当前文档的 Markdown：同一份文档只序列化一次，之后直接复用。
 * ProseMirror 文档不可变，对象相同即内容相同，缓存不会过期；文档一变（对象不同）就重新序列化。
 */
export function readMarkdown(ed: Editor): string {
  const { doc } = ed.state
  const cached = markdownCache.get(ed)
  if (cached && cached.doc === doc) return cached.md
  const md = ed.getMarkdown()
  markdownCache.set(ed, { doc, md })
  return md
}

/**
 * 统计用的纯文本提取：在 doc.textContent 的基础上把硬换行（hardBreak）映射为换行分隔符，
 * 使软换行（文本里的 \n）与硬换行（行尾两空格 / Shift+Enter）得到相同的词数口径。
 * 其他叶子节点仍不计入文本；块边界不插入分隔符，保持现有跨块计数口径不变。
 */
export function docTextForStats(doc: PMDoc): string {
  return doc.textBetween(0, doc.content.size, '', (node) =>
    node.type.name === 'hardBreak' ? '\n' : (node.type.spec.leafText?.(node) ?? ''),
  )
}

/** 文档是否只有一个空段落：草稿据此在按键时保守判断「有没有内容」，精确判断以序列化后的正文为准 */
export function isEditorDocBlank(ed: Editor): boolean {
  const { doc } = ed.state
  if (doc.childCount !== 1) return false
  const first = doc.firstChild
  return first !== null && first.type.name === 'paragraph' && first.content.size === 0
}

/**
 * 程序化切换文档：不触发 onUpdate（否则会被当成用户输入而置 dirty）。
 * Tiptap v3 签名为 setContent(content, { contentType, emitUpdate })：
 * Markdown 扩展只有显式传 contentType='markdown' 才会走 Markdown 解析，否则字符串按 HTML 处理。
 */
/** 程序化载入的结果：ok = 完整载入；degraded = 部分内容无法解析、已按宽松方式载入其余部分；failed = 画布已清空 */
export type LoadResult = 'ok' | 'degraded' | 'failed'

/**
 * 宽松载入前清洗 Markdown 解析出的 JSON：自底向上丢掉 schema 不认识的节点、所在位置不允许的子节点，
 * 以及结构仍不合法的节点（例如独立成段的图片会被解析成直接挂在 doc 下的文本节点）。
 * 不清洗的话编辑器会持有 doc.check() 不通过的文档，光标与输入行为不可预期。
 */
export function sanitizeParsedJson(schema: Schema, json: unknown): PMNode | null {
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
  if (!ed.markdown) return 'failed'
  // 只解析一次 Markdown：严格校验未通过时复用同一份 JSON 做宽松清洗，避免全文重复解析
  let json: JSONContent
  try {
    json = ed.markdown.parse(md)
  } catch {
    return 'failed'
  }
  // 开启内容校验后，setContent 遇到不合法内容会抛出异常（内容保持不变），
  // 必须单独捕获，否则会跳过下面的宽松载入
  try {
    if (ed.commands.setContent(json, { emitUpdate: false })) return 'ok'
  } catch {
    // 严格校验未通过
  }
  try {
    // 严格校验未通过：退回宽松载入，能显示的内容尽量显示；被丢弃的语法由调用方提示用户并暂停自动保存，
    // 避免把被丢弃的内容写回原文件。载入前先清洗解析结果，保证交给编辑器的是结构合法的文档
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

/**
 * 程序化载入：不触发 onUpdate（否则会被当成用户输入而置 dirty），撤销栈从零开始。
 * 返回载入结果；failed 时编辑器为空白文档，不会残留别的标签的正文。
 */
export function loadIntoEditor(ed: Editor, md: string, selection?: TabSelection | null): LoadResult {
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
export const programmaticLoadSet = new WeakSet<Editor>()
