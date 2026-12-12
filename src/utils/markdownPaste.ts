/**
 * 智能粘贴（P-0-0）的纯函数检测模块。
 *
 * 设计原则：只认「明确 Markdown 语法特征」，宁可漏判也不误判——
 * 未列入白名单的语法一律按字面纯文本粘贴，避免误伤普通文本（如 `a - b`、`3 * 4 * 5`）。
 */

/** 行首 `#{1,6} ` 标题 */
const HEADING_RE = /^#{1,6} +\S/
/** 行首 `>` 引用 */
const BLOCKQUOTE_RE = /^>+\s*\S/
/** 行首 `-` / `*` / `+` 无序列表（必须有空格与内容，排除单个 `*`、`-`） */
const BULLET_LIST_RE = /^[-*+] +\S/
/** 行首 `1.` / `1)` 有序列表 */
const ORDERED_LIST_RE = /^\d{1,9}[.)] +\S/
/** 行首 ``` 围栏代码块 */
const FENCE_RE = /^```/
/** 独占一行的 --- / *** / ___ 分隔线 */
const THEMATIC_BREAK_RE = /^(?:-{3,}|\*{3,}|_{3,})$/
/** `|…|` 管道表格行 */
const PIPE_TABLE_RE = /^\|.*\|$/

/** 成对行内反引号 */
const INLINE_CODE_RE = /`[^`\n]+`/
/** 成对 `**…**` 粗体（闭合符后不能再跟 `*`，避免 `***` 干扰） */
const BOLD_STAR_RE = /\*\*(?=\S)(?:[^*\n]*?\S)?\*\*/
/** 成对 `__…__` 粗体；要求两侧不是单词字符，排除 `5__8__3` 这类词内下划线 */
const BOLD_UNDERSCORE_RE = /(?<![\w])__(?=\S)(?:[^_\n]*?\S)?__(?![\w])/
/** `[text](url)` 链接（url 必须非空，排除 `arr[0]()` 这类代码片段） */
const LINK_RE = /(?<!!)\[[^\]\n]+\]\([^()\s]+(?:\([^()]*\)[^()\s]*)*\)/
/** `![alt](url)` 图片（alt 允许为空） */
const IMAGE_RE = /!\[[^\]\n]*\]\([^()\s]+(?:\([^()]*\)[^()\s]*)*\)/

/**
 * 网页富文本语义标签：命中说明剪贴板来自浏览器富文本，应走默认 HTML 粘贴而不是 Markdown 识别。
 * 只白名单语义标签；`div` / `span` / `p` / `pre` / `code` / `br` 等代码高亮或外壳标签不算。
 */
const RICH_TEXT_TAG_RE = /<(?:h[1-6]|strong|b|em|ul|ol|blockquote)\b[^>]*>/i
/** 带 href 的链接标签（`<a>` 无 href 不算富文本语义） */
const ANCHOR_WITH_HREF_RE = /<a\b[^>]*\bhref\s*=/i

/** 单个逻辑行（去掉最多 3 个前导空格）是否命中明确块级特征 */
function isBlockFeatureLine(line: string): boolean {
  return (
    HEADING_RE.test(line) ||
    BLOCKQUOTE_RE.test(line) ||
    BULLET_LIST_RE.test(line) ||
    ORDERED_LIST_RE.test(line) ||
    FENCE_RE.test(line) ||
    THEMATIC_BREAK_RE.test(line) ||
    PIPE_TABLE_RE.test(line)
  )
}

/** 文本是否命中明确行内特征（粗体 / 行内代码 / 链接 / 图片） */
function hasInlineFeature(text: string): boolean {
  return (
    BOLD_STAR_RE.test(text) ||
    BOLD_UNDERSCORE_RE.test(text) ||
    INLINE_CODE_RE.test(text) ||
    LINK_RE.test(text) ||
    IMAGE_RE.test(text)
  )
}

/**
 * 纯文本是否值得按 Markdown 解析（保守白名单）：
 * - 任意一行命中明确块级特征（标题 / 引用 / 列表 / 围栏 / 分隔线 / 管道表格）→ 整体解析；
 * - 单行文本额外允许明确行内特征（粗体 / 行内代码 / 链接 / 图片）；
 * - 多行文本只有行内特征、没有块级特征时按普通纯文本处理（宁可漏判）。
 */
export function hasMarkdownSyntax(text: string): boolean {
  if (!text || !text.trim()) return false
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  for (const raw of lines) {
    if (isBlockFeatureLine(raw.replace(/^ {0,3}/, ''))) return true
  }
  return lines.length === 1 && hasInlineFeature(text)
}

/**
 * 剪贴板 text/html 是否含语义富文本标签（h1–h6 / strong / b / em / ul / ol / blockquote / a[href]）。
 * 只含 div / span / p / pre / code / br 等代码高亮外壳时返回 false，仍可进入 Markdown 特征识别。
 */
export function hasSemanticRichTextHtml(html: string | null | undefined): boolean {
  if (!html) return false
  return RICH_TEXT_TAG_RE.test(html) || ANCHOR_WITH_HREF_RE.test(html)
}
