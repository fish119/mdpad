import { Node } from '@tiptap/core'
import type {
  JSONContent,
  MarkdownParseHelpers,
  MarkdownToken,
  MarkdownTokenizer,
} from '@tiptap/core'

/**
 * 图片安全占位（P-0-1）：把 `![alt](src "title")` 解析成行内原子节点，
 * 只输出带徽章样式的纯文本，绝不渲染 <img>、绝不发起任何 URL 请求或读盘。
 * 保存时按原语义写回 Markdown，保证 alt / src / title 三属性无损。
 */
export interface ImagePlaceholderAttrs {
  src: string
  alt: string
  title: string
}

/** 徽章文本：有 alt 时 `[图: alt | url]`，无 alt 时只显示 `[图 | url]`。 */
export function imagePlaceholderText(attrs: Partial<ImagePlaceholderAttrs> | null | undefined): string {
  const src = attrs?.src ?? ''
  const alt = attrs?.alt ?? ''
  return alt ? `[图: ${alt} | ${src}]` : `[图 | ${src}]`
}

/** 序列化回 Markdown：`![alt](src "title")`，title 为空时省略。 */
export function imagePlaceholderMarkdown(
  attrs: Partial<ImagePlaceholderAttrs> | null | undefined,
): string {
  const src = attrs?.src ?? ''
  const alt = (attrs?.alt ?? '').replace(/\r?\n/g, ' ').replace(/\\/g, '\\\\').replace(/[[\]]/g, '\\$&')
  const title = (attrs?.title ?? '').replace(/\r?\n/g, ' ').replace(/\\/g, '\\\\').replace(/"/g, '\\"')
  // 目标地址含空白、括号或尖括号时用 <...> 包裹（内部 < / > 需转义），
  // 否则地址会被空格或括号边界截断，导致往返丢内容
  const destination = /[\s()<>]/.test(src)
    ? `<${src.replace(/</g, '\\<').replace(/>/g, '\\>')}>`
    : src
  return `![${alt}](${destination}${title ? ` "${title}"` : ''})`
}

/** 去掉反斜杠转义，得到真实的目标地址 / 标题文本。 */
function unescapeMarkdown(value: string): string {
  return value.replace(/\\([\\`*_{}[\]()#+\-.!|"'<>~])/g, '$1')
}

/** index 处的字符是否被反斜杠转义（前置连续反斜杠为奇数个） */
function isEscaped(src: string, index: number): boolean {
  let count = 0
  for (let i = index - 1; i >= 0 && src[i] === '\\'; i -= 1) count += 1
  return count % 2 === 1
}

function isSpace(ch: string | undefined): boolean {
  return ch === ' ' || ch === '\t'
}

interface ImageInnerMatch {
  src: string
  title: string
  /** 右括号之后的位置 */
  end: number
}

/** 解析地址之后的「可选标题 + `)`」；不合法时返回 undefined。 */
function parseImageTail(
  src: string,
  start: number,
): { title: string; end: number } | undefined {
  let i = start
  let sawSpace = false
  while (isSpace(src[i])) {
    i += 1
    sawSpace = true
  }
  let title = ''
  // 标题必须与地址之间至少有一个空白符，且必须由引号或括号包裹
  if (sawSpace && (src[i] === '"' || src[i] === "'" || src[i] === '(')) {
    const closer = src[i] === '(' ? ')' : src[i]
    const from = i + 1
    let to = -1
    for (i = from; i < src.length; i += 1) {
      const ch = src[i]
      if (ch === '\\') {
        i += 1
        continue
      }
      if (ch === '\n') return undefined
      if (ch === closer) {
        to = i
        break
      }
    }
    if (to < 0) return undefined
    title = unescapeMarkdown(src.slice(from, to))
    i = to + 1
    while (isSpace(src[i])) i += 1
  }
  if (src[i] !== ')') return undefined
  return { title, end: i + 1 }
}

/**
 * 解析 `(` 之后的内容：目标地址 + 可选标题 + `)`。
 * 严格对齐 CommonMark：标题必须由 `"..."` / `'...'` / `(...)` 包裹，且与地址之间至少有一个空白符；
 * 裸地址不允许未转义空白，只允许成对（可嵌套）的括号。
 * 唯一放宽处：裸地址括号未配对时取行内最后一个 `)` 收尾，避免语法被 marked 默认图片规则截断成纯 alt 文本。
 */
function parseImageInner(src: string, start: number): ImageInnerMatch | undefined {
  let i = start
  while (isSpace(src[i])) i += 1

  if (src[i] === '<') {
    const from = i + 1
    let to = -1
    for (i = from; i < src.length; i += 1) {
      const ch = src[i]
      if (ch === '\\') {
        i += 1
        continue
      }
      if (ch === '\n' || ch === '<') return undefined
      if (ch === '>') {
        to = i
        break
      }
    }
    if (to < 0) return undefined
    const destination = unescapeMarkdown(src.slice(from, to))
    const tail = parseImageTail(src, to + 1)
    if (!tail) return undefined
    return { src: destination, title: tail.title, end: tail.end }
  }

  const from = i
  let parenDepth = 0
  for (; i < src.length; i += 1) {
    const ch = src[i]
    if (ch === '\\') {
      i += 1
      continue
    }
    if (ch === '\n' || isSpace(ch)) break
    if (ch === '(') {
      parenDepth += 1
      continue
    }
    if (ch === ')') {
      if (parenDepth === 0) break
      parenDepth -= 1
    }
  }
  const destination = unescapeMarkdown(src.slice(from, i))
  const tail = parseImageTail(src, i)
  if (tail) return { src: destination, title: tail.title, end: tail.end }

  // 未配对括号：取行内最后一个未转义的 `)` 作为图片收尾
  let lineEnd = from
  while (lineEnd < src.length && src[lineEnd] !== '\n') lineEnd += 1
  const segment = src.slice(from, lineEnd)
  const closeAt = segment.lastIndexOf(')')
  if (closeAt <= 0 || isEscaped(segment, closeAt)) return undefined
  const raw = segment.slice(0, closeAt)
  // 含未转义空白的裸地址不是合法图片语法，整体不匹配（按普通文本保留）
  if (/\s/.test(raw)) return undefined
  return { src: unescapeMarkdown(raw), title: '', end: from + closeAt + 1 }
}

interface ImageTokenMatch {
  raw: string
  alt: string
  src: string
  title: string
}

/** 解析 `![alt](src "title")` 行内图片语法，不匹配时返回 undefined。 */
function matchImageToken(src: string): ImageTokenMatch | undefined {
  if (!src.startsWith('![')) return undefined

  // alt：允许嵌套方括号，`\]` 不算结束
  let i = 2
  let bracketDepth = 0
  let altEnd = -1
  for (; i < src.length; i += 1) {
    const ch = src[i]
    if (ch === '\\') {
      i += 1
      continue
    }
    if (ch === '\n') return undefined
    if (ch === '[') {
      bracketDepth += 1
      continue
    }
    if (ch === ']') {
      if (bracketDepth === 0) {
        altEnd = i
        break
      }
      bracketDepth -= 1
    }
  }
  if (altEnd < 0 || src[altEnd + 1] !== '(') return undefined

  const inner = parseImageInner(src, altEnd + 2)
  if (!inner) return undefined
  return {
    raw: src.slice(0, inner.end),
    alt: unescapeMarkdown(src.slice(2, altEnd)),
    src: inner.src,
    title: inner.title,
  }
}

/**
 * 用自定义 inline tokenizer 接管图片语法：产出独立的 imagePlaceholder token，
 * 避免 @tiptap/markdown 把“独占一段的图片”按块级节点上提（那会破坏行内原子节点）。
 */
const imagePlaceholderTokenizer: MarkdownTokenizer = {
  name: 'imagePlaceholder',
  level: 'inline',
  start: (src: string) => src.indexOf('!'),
  tokenize(src: string) {
    const match = matchImageToken(src)
    if (!match) return undefined
    return {
      type: 'imagePlaceholder',
      raw: match.raw,
      src: match.src,
      alt: match.alt,
      title: match.title,
    }
  },
}

export const ImagePlaceholder = Node.create({
  name: 'imagePlaceholder',
  group: 'inline',
  inline: true,
  // atom：光标不能进入节点内部，整体作为一个不可分割的占位块
  atom: true,
  selectable: true,
  draggable: false,
  markdownTokenName: 'imagePlaceholder',
  markdownTokenizer: imagePlaceholderTokenizer,

  addAttributes() {
    return {
      src: {
        default: '',
        parseHTML: (element: HTMLElement) => element.getAttribute('data-src') ?? '',
        renderHTML: (attributes: ImagePlaceholderAttrs) => ({ 'data-src': attributes.src }),
      },
      alt: {
        default: '',
        parseHTML: (element: HTMLElement) => element.getAttribute('data-alt') ?? '',
        renderHTML: (attributes: ImagePlaceholderAttrs) => ({ 'data-alt': attributes.alt }),
      },
      title: {
        default: '',
        parseHTML: (element: HTMLElement) => element.getAttribute('data-title') ?? '',
        renderHTML: (attributes: ImagePlaceholderAttrs) => ({ 'data-title': attributes.title }),
      },
    }
  },

  parseHTML() {
    return [{ tag: 'span[data-image-placeholder]' }]
  },

  renderHTML({ node }) {
    const attrs = node.attrs as ImagePlaceholderAttrs
    return [
      'span',
      {
        class: 'mdp-image-badge',
        'data-image-placeholder': '',
        // 悬停提示只显示本地已解析出的路径，不触发任何加载
        title: attrs.title || attrs.src || undefined,
      },
      imagePlaceholderText(attrs),
    ]
  },

  parseMarkdown(token: MarkdownToken, helpers: MarkdownParseHelpers) {
    return helpers.createNode('imagePlaceholder', {
      src: typeof token.src === 'string' ? token.src : '',
      alt: typeof token.alt === 'string' ? token.alt : '',
      title: typeof token.title === 'string' ? token.title : '',
    })
  },

  renderMarkdown(node: JSONContent) {
    return imagePlaceholderMarkdown(node.attrs as ImagePlaceholderAttrs)
  },
})
