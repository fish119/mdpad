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
  // 目标地址含空白或括号时用 <...> 包裹，避免被当成链接语法的边界
  const destination = /[\s()<>]/.test(src) ? `<${src}>` : src
  return `![${alt}](${destination}${title ? ` "${title}"` : ''})`
}

/** 去掉尖括号包裹与反斜杠转义，得到真实的目标地址 / 标题文本。 */
function unescapeMarkdown(value: string): string {
  return value.replace(/\\([\\`*_{}[\]()#+\-.!|"'<>~])/g, '$1')
}

// 行内图片：![alt](src "title")，支持 <含空格地址> 与单/双引号标题
const IMAGE_TOKEN_PATTERN =
  /^!\[((?:\\.|[^\\\]])*)\]\(\s*(<(?:\\.|[^\\>])*>|(?:\\.|[^\s()\\]|\((?:\\.|[^\s()\\])*\))*)(?:\s+("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\((?:\\.|[^)\\])*\)))?\s*\)/

/**
 * 用自定义 inline tokenizer 接管图片语法：产出独立的 imagePlaceholder token，
 * 避免 @tiptap/markdown 把“独占一段的图片”按块级节点上提（那会破坏行内原子节点）。
 */
const imagePlaceholderTokenizer: MarkdownTokenizer = {
  name: 'imagePlaceholder',
  level: 'inline',
  start: (src: string) => src.indexOf('!'),
  tokenize(src: string) {
    const match = IMAGE_TOKEN_PATTERN.exec(src)
    if (!match) return undefined
    const rawTitle = match[3]
    return {
      type: 'imagePlaceholder',
      raw: match[0],
      src: unescapeMarkdown(match[2].replace(/^<(.*)>$/s, '$1')),
      alt: unescapeMarkdown(match[1]),
      title: rawTitle ? unescapeMarkdown(rawTitle.slice(1, -1)) : '',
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
