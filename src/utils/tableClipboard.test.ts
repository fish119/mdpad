// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import {
  matrixToHtmlTable,
  matrixToTsv,
  parseClipboard,
  parseHtmlTable,
  parseTsv,
} from './tableClipboard'

describe('parseHtmlTable', () => {
  it('解析普通多列表格', () => {
    const html =
      '<table><tr><td>a</td><td>b</td><td>c</td></tr><tr><td>1</td><td>2</td><td>3</td></tr></table>'
    expect(parseHtmlTable(html)).toEqual([
      ['a', 'b', 'c'],
      ['1', '2', '3'],
    ])
  })

  it('剥离 Excel 冗余属性（width/colwidth/style/class/nowrap/colgroup）', () => {
    const html = `<html><body><table style="border-collapse:collapse" width="600">
      <colgroup><col width="100" style="width:100px"><col width="200"></colgroup>
      <tr><td width="100" style="font-weight:bold" class="xl24" nowrap>foo</td><td>bar</td></tr>
    </table></body></html>`
    expect(parseHtmlTable(html)).toEqual([['foo', 'bar']])
  })

  it('处理空单元格（含 &nbsp; 与空 td）', () => {
    const html = '<table><tr><td></td><td>&nbsp;</td><td>x</td></tr></table>'
    expect(parseHtmlTable(html)).toEqual([['', '', 'x']])
  })

  it('处理首尾空格', () => {
    const html = '<table><tr><td>  hello  </td><td> a  b </td></tr></table>'
    expect(parseHtmlTable(html)).toEqual([['hello', 'a  b']])
  })

  it('处理单元格内 <br> 换行', () => {
    const html = '<table><tr><td>line1<br>line2</td></tr></table>'
    expect(parseHtmlTable(html)).toEqual([['line1\nline2']])
  })

  it('补齐不规则行宽', () => {
    const html = '<table><tr><td>a</td><td>b</td></tr><tr><td>1</td></tr></table>'
    expect(parseHtmlTable(html)).toEqual([
      ['a', 'b'],
      ['1', ''],
    ])
  })

  it('无 <table> 时返回 null', () => {
    expect(parseHtmlTable('<p>hello</p>')).toBeNull()
  })
})

describe('parseTsv', () => {
  it('解析多行多列 TSV', () => {
    expect(parseTsv('a\tb\tc\n1\t2\t3')).toEqual([
      ['a', 'b', 'c'],
      ['1', '2', '3'],
    ])
  })

  it('处理空单元格与不规则行宽（补齐）', () => {
    expect(parseTsv('a\tb\n1\t2\t3')).toEqual([
      ['a', 'b', ''],
      ['1', '2', '3'],
    ])
  })

  it('处理双引号包裹字段', () => {
    expect(parseTsv('"a\tb"\tc')).toEqual([['a\tb', 'c']])
  })
})

describe('parseClipboard', () => {
  it('优先解析 HTML 表格', () => {
    const html = '<table><tr><td>x</td></tr></table>'
    expect(parseClipboard(html, 'ignored')).toEqual([['x']])
  })

  it('纯文本含 Tab 不再转表格', () => {
    expect(parseClipboard(null, 'a\tb\n1\t2')).toBeNull()
  })

  it('行首 Tab 的多行文本返回 null', () => {
    expect(parseClipboard(null, '\t缩进段落一\n\t缩进段落二')).toBeNull()
    expect(parseClipboard(null, '第一行\n第二行')).toBeNull()
  })

  it('纯文本（无表格）返回 null', () => {
    expect(parseClipboard(null, 'just a line')).toBeNull()
    expect(parseClipboard('<p>no table</p>', 'just a line')).toBeNull()
  })
})

describe('matrixToTsv', () => {
  it('生成标准 TSV', () => {
    expect(matrixToTsv([['a', 'b'], ['1', '2']])).toBe('a\tb\r\n1\t2')
  })

  it('对含 tab/换行/引号的单元格加引号转义', () => {
    expect(matrixToTsv([['a\tb', 'he said "hi"']])).toBe('"a\tb"\t"he said ""hi"""')
  })
})

describe('matrixToHtmlTable', () => {
  it('生成无样式极简 <table>', () => {
    const out = matrixToHtmlTable([
      ['a', 'b'],
      ['1', '2'],
    ])
    expect(out).toBe(
      '<table><tbody><tr><td><p>a</p></td><td><p>b</p></td></tr><tr><td><p>1</p></td><td><p>2</p></td></tr></tbody></table>',
    )
    expect(out).not.toContain('style')
    expect(out).not.toContain('colgroup')
    expect(out).not.toContain('width')
  })

  it('headerRow 时首行为 <th>', () => {
    const out = matrixToHtmlTable(
      [
        ['h1', 'h2'],
        ['a', 'b'],
      ],
      { headerRow: true },
    )
    expect(out).toContain('<th><p>h1</p></th>')
    expect(out).toContain('<td><p>a</p></td>')
  })

  it('转义 HTML 特殊字符', () => {
    const out = matrixToHtmlTable([['<b>&"</b>']])
    expect(out).toContain('&lt;b&gt;&amp;&quot;&lt;/b&gt;')
  })
})
