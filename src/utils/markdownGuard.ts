/**
 * 原文保护（纯函数，无副作用）：
 * 1. 检测本版本编辑器无法完整往返的语法 —— 命中后暂停自动保存，避免一次编辑就把原文改写；
 * 2. 记录原文的行尾风格与末尾换行，写盘前原样还原（编辑器统一输出 \n）。
 */

export interface SourceFormat {
  lineEnding: '\r\n' | '\n'
  /** 原文是否以换行结尾 */
  trailingNewline: boolean
}

/** 行尾统一为 \n，用于与磁盘读回的内容做比较 */
export function normalizeLineEndings(text: string): string {
  return text.replace(/\r\n/g, '\n')
}

export function detectSourceFormat(raw: string): SourceFormat {
  return {
    lineEnding: raw.includes('\r\n') ? '\r\n' : '\n',
    trailingNewline: raw.endsWith('\n'),
  }
}

/** 把编辑器输出的 Markdown 还原为原文的行尾风格与末尾换行习惯 */
export function restoreSourceFormat(md: string, format: SourceFormat): string {
  const body = normalizeLineEndings(md).replace(/\n+$/, '')
  const withEnding = format.trailingNewline ? `${body}\n` : body
  return format.lineEnding === '\r\n' ? withEnding.replace(/\n/g, '\r\n') : withEnding
}

/**
 * 轻量检测无法完整往返的语法，返回给用户看的原因；未命中返回 null。
 * 仅应在文件载入 / 外部重载时调用一次，不要放进编辑器的 onUpdate。
 */
export function detectUnsupportedMarkdown(raw: string): string | null {
  // 代码块与行内代码里的同名写法不会被改写，先排除以减少误报
  const text = raw.replace(/```[\s\S]*?(?:```|$)/g, '').replace(/`+[^`\n]*`+/g, '')
  const found: string[] = []
  if (/!\[[^\]]*\]\([^)]*\)/.test(text)) found.push('图片')
  if (/^\uFEFF?---[ \t]*\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.test(text)) {
    found.push('YAML Front Matter')
  }
  // 同时覆盖脚注引用 / 定义与引用式链接定义（[label]: url），两者在所见即所得里都会丢失
  if (/\[\^[^\]\s]+\]/.test(text) || /^\s{0,3}\[[^\]\n]+\]:\s*(?:\S|$)/m.test(text)) {
    found.push('脚注或引用式链接定义')
  }
  // 返回值是直接拼进提示文案的短语，因此带上「包含本版本不支持的语法」
  return found.length > 0 ? `包含本版本不支持的语法（${found.join('、')}）` : null
}
