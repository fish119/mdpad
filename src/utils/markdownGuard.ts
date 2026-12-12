/**
 * 原文保护（纯函数，无副作用）：
 * 记录原文的行尾风格与末尾换行，写盘前原样还原（编辑器统一输出 \n）。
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
