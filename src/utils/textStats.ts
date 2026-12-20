// ===================== 文本统计（纯函数） =====================
// 口径固定：汉字及全角符号每字计 1，其余连续非空白字符每段计 1。

const CJK_CHAR_RE = /[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/g
const WORD_RE = /[^\s\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]+/g

/** 字数：汉字及全角符号按字计数，其余连续非空白字符计 1。 */
export function countWords(text: string): number {
  if (!text) return 0
  const cjk = text.match(CJK_CHAR_RE)?.length ?? 0
  const words = text.match(WORD_RE)?.length ?? 0
  return cjk + words
}

/** 字符数：可见文本中不计空白的字符数。 */
export function countChars(text: string): number {
  let count = 0
  for (const ch of text) {
    if (!/\s/.test(ch)) count += 1
  }
  return count
}

/** 行数：Markdown 源文本的行数，末尾换行不计。 */
export function countLines(md: string): number {
  if (md === '') return 0
  const lines = md.split('\n').length
  return md.endsWith('\n') ? lines - 1 : lines
}
