// ===================== 文本统计（纯函数） =====================
// 口径固定：汉字及全角符号每字计 1，其余连续非空白字符每段计 1。

/**
 * 是否为 JS 正则 `\s` 认定的空白，按码值判断（避免逐字符执行正则）：
 * 制表符、换行、垂直制表、换页、回车、空格、不间断空格、行 / 段落分隔符，
 * 以及 Unicode 空白 U+1680、U+2000～U+200A、U+202F、U+205F、U+3000、U+FEFF。
 */
function isWhitespaceCode(code: number): boolean {
  return (
    (code >= 0x09 && code <= 0x0d) ||
    code === 0x20 ||
    code === 0xa0 ||
    code === 0x1680 ||
    (code >= 0x2000 && code <= 0x200a) ||
    code === 0x2028 ||
    code === 0x2029 ||
    code === 0x202f ||
    code === 0x205f ||
    code === 0x3000 ||
    code === 0xfeff
  )
}

/** 汉字及全角符号（CJK 统一表意文字、CJK 符号与标点、全角形式），每字计 1 */
function isCjkFullwidthCode(code: number): boolean {
  return (
    (code >= 0x4e00 && code <= 0x9fff) ||
    (code >= 0x3000 && code <= 0x303f) ||
    (code >= 0xff00 && code <= 0xffef)
  )
}

/**
 * 字数：汉字及全角符号按字计数，其余连续非空白字符计 1。
 * 单次遍历完成，不为每个字创建中间字符串。
 */
export function countWords(text: string): number {
  if (!text) return 0
  let count = 0
  let inWord = false
  for (const ch of text) {
    const code = ch.charCodeAt(0)
    // 全角范围先于空白判断：全角空格 U+3000 在原口径里按「全角符号」计 1
    if (isCjkFullwidthCode(code)) {
      count += 1
      inWord = false
    } else if (isWhitespaceCode(code)) {
      inWord = false
    } else if (!inWord) {
      count += 1
      inWord = true
    }
  }
  return count
}

/** 字符数：可见文本中不计空白的字符数；代理对（如表情）按 1 个字符计。 */
export function countChars(text: string): number {
  let count = 0
  for (const ch of text) {
    if (!isWhitespaceCode(ch.charCodeAt(0))) count += 1
  }
  return count
}

/** 行数：Markdown 源文本的行数，末尾换行不计。 */
export function countLines(md: string): number {
  if (md === '') return 0
  const lines = md.split('\n').length
  return md.endsWith('\n') ? lines - 1 : lines
}
