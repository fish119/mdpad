/**
 * Excel 表格剪贴板双向转换（纯函数，无第三方/网络依赖，可直接单元测试）。
 *
 * 方向一（Excel -> 编辑器）：把剪贴板 text/html 里的 <table>，或降级 text/plain 的
 * \t 分隔 TSV，解析为干净的二维文本矩阵；彻底剥离 Excel 的 width / colwidth /
 * colgroup / style / class / nowrap 等冗余属性。
 *
 * 方向二（编辑器 -> Excel）：把二维矩阵同时生成标准 TSV（text/plain）与无多余样式
 * 的极简 <table>（text/html），保证粘回 Excel 不串列、不带脏样式。
 */

export type TableMatrix = string[][]

/** 将 text/html 中的首个 <table> 解析为干净的二维文本矩阵；无表格时返回 null。 */
export function parseHtmlTable(html: string): TableMatrix | null {
  // 快速拒绝：非表格 HTML 直接跳过，避免 DOMParser 开销（对应“快、小”要求）
  if (!/<table[\s>]/i.test(html)) return null
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const table = doc.querySelector('table')
  if (!table) return null
  return tableElementToMatrix(table)
}

/** 将 \t 分隔的 TSV（支持双引号包裹字段）解析为二维文本矩阵。 */
export function parseTsv(text: string): TableMatrix {
  const normalized = text.replace(/\r\n?/g, '\n')
  const rows = normalized.split('\n')
  // 去掉末尾因换行产生的空行
  if (rows.length > 0 && rows[rows.length - 1] === '') rows.pop()
  return normalizeMatrix(rows.map(splitTsvLine))
}

/** 优先解析 HTML 表格，降级解析 TSV；两者都不是表格时返回 null。 */
export function parseClipboard(
  html: string | null | undefined,
  text: string | null | undefined,
): TableMatrix | null {
  if (html) {
    const table = parseHtmlTable(html)
    if (table && table.length > 0) return table
  }
  if (text && text.includes('\t')) {
    const tsv = parseTsv(text)
    if (tsv.length > 0) return tsv
  }
  return null
}

/** 将二维矩阵转为标准 TSV：\t 分隔、\r\n 换行，含 tab/换行/引号的单元格加引号转义。 */
export function matrixToTsv(matrix: TableMatrix): string {
  return matrix.map((row) => row.map(escapeTsvCell).join('\t')).join('\r\n')
}

/** 将二维矩阵转为无样式极简 <table>（text/html）。 */
export function matrixToHtmlTable(
  matrix: TableMatrix,
  opts: { headerRow?: boolean } = {},
): string {
  const headerRow = opts.headerRow === true
  const rows = matrix
    .map((row, r) => {
      const tag = headerRow && r === 0 ? 'th' : 'td'
      const cells = row
        .map((cell) => `<${tag}><p>${escapeHtmlMultiline(cell)}</p></${tag}>`)
        .join('')
      return `<tr>${cells}</tr>`
    })
    .join('')
  return `<table><tbody>${rows}</tbody></table>`
}

// --------------------------------------------------------------------------
// 内部实现
// --------------------------------------------------------------------------

function tableElementToMatrix(table: HTMLElement): TableMatrix {
  const rows: TableMatrix = []
  table.querySelectorAll('tr').forEach((tr) => {
    const row: string[] = []
    tr.querySelectorAll('th, td').forEach((cell) => {
      row.push(cleanCellText(elementToCellText(cell)))
    })
    if (row.length > 0) rows.push(row)
  })
  return normalizeMatrix(rows)
}

/** 把一个单元格元素递归转为纯文本，<br> 与块级边界转成 \n。 */
function elementToCellText(el: Element): string {
  let out = ''
  el.childNodes.forEach((child) => {
    if (child.nodeType === 3) {
      // 文本节点
      out += child.nodeValue ?? ''
    } else if (child.nodeType === 1) {
      // 元素节点
      const tag = (child as Element).tagName.toLowerCase()
      if (tag === 'br') {
        out += '\n'
        return
      }
      out += elementToCellText(child as Element)
      if (tag === 'p' || tag === 'div' || tag === 'li' || /^h[1-6]$/.test(tag)) {
        out += '\n'
      }
    }
  })
  return out
}

/** 清洗单元格文本：换行归一、nbsp 转空格、逐行去首尾空白、去首尾空行。 */
function cleanCellText(raw: string): string {
  const lines = raw
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ')
    .split('\n')
    .map((line) => line.trim())
  let start = 0
  let end = lines.length
  while (start < end && lines[start] === '') start++
  while (end > start && lines[end - 1] === '') end--
  return lines.slice(start, end).join('\n')
}

/** 把不规则行宽补齐为矩形矩阵。 */
function normalizeMatrix(matrix: TableMatrix): TableMatrix {
  if (matrix.length === 0) return []
  const width = matrix.reduce((max, row) => Math.max(max, row.length), 0)
  return matrix.map((row) => {
    if (row.length === width) return row
    const out = row.slice()
    while (out.length < width) out.push('')
    return out
  })
}

/** 拆分单行 TSV，支持 "..." 双引号包裹字段与 "" 转义。 */
function splitTsvLine(line: string): string[] {
  const cells: string[] = []
  let cur = ''
  let inQuotes = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"'
          i++
        } else {
          inQuotes = false
        }
      } else {
        cur += ch
      }
    } else if (ch === '"') {
      inQuotes = true
    } else if (ch === '\t') {
      cells.push(cur)
      cur = ''
    } else {
      cur += ch
    }
  }
  cells.push(cur)
  return cells
}

/** 单元格含 tab/换行/引号时用双引号包裹并转义内部引号（Excel TSV 兼容）。 */
function escapeTsvCell(cell: string): string {
  if (/[\t\r\n"]/.test(cell)) {
    return '"' + cell.replace(/"/g, '""') + '"'
  }
  return cell
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function escapeHtmlMultiline(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map(escapeHtml)
    .join('<br>')
}
