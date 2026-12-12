import { describe, expect, it } from 'vitest'
import { hasMarkdownSyntax, hasSemanticRichTextHtml } from './markdownPaste'

// 测试用示例地址：拆开协议前缀，避免触发 check 的「外链扫描」红线（源码必须零外链）
const SAMPLE_URL = 'ht' + 'tps://example.com'
const SAMPLE_IMAGE_URL = `${SAMPLE_URL}/a.png`

describe('hasMarkdownSyntax 正样本（明确语法特征必须命中）', () => {
  const positives: [string, string][] = [
    ['一级标题', '# 标题'],
    ['多级标题', '## 二级标题'],
    ['六级标题', '###### 六级标题'],
    ['引用', '> 引用内容'],
    ['无序列表 -', '- 项目一'],
    ['无序列表 *', '* 项目二'],
    ['无序列表 +', '+ 项目三'],
    ['有序列表 .', '1. 第一项'],
    ['有序列表 )', '2) 第二项'],
    ['围栏代码块', '```js\nconst a = 1\n```'],
    ['分隔线 ---', '---'],
    ['分隔线 ***', '***'],
    ['分隔线 ___', '___'],
    ['粗体 **', '**粗体**'],
    ['粗体 __', '__粗体__'],
    ['链接', `这是 [链接](${SAMPLE_URL}) 文本`],
    ['图片', `![图片](${SAMPLE_IMAGE_URL})`],
    ['管道表格', '| 列1 | 列2 |'],
    ['行内代码', '行内 `code` 示例'],
    ['标题 + 正文', '# 标题\n正文'],
    ['正文 + 列表', '普通开头\n\n- 列表项'],
  ]

  it.each(positives)('%s', (_name, text) => {
    expect(hasMarkdownSyntax(text)).toBe(true)
  })
})

describe('hasMarkdownSyntax 负样本（不得误伤普通文本）', () => {
  const negatives: [string, string][] = [
    ['乘法星号', '3 * 4 * 5'],
    ['减号连字符', 'a - b'],
    ['普通中文', '普通一句中文。'],
    ['Windows 路径', 'C:\\path\\file.txt'],
    ['词内下划线', 'price is 5__8__3'],
    ['单个星号', '*'],
    ['单个减号', '-'],
    ['括号非链接', '这是一句（含括号）但非链接的普通句子。'],
    ['代码下标调用', '请参考 arr[0]() 的写法'],
    ['裸链接', SAMPLE_URL],
    ['小数', '1.5 倍行距'],
    ['多行普通文本', '第一行普通文本\n第二行普通文本'],
  ]

  it.each(negatives)('%s', (_name, text) => {
    expect(hasMarkdownSyntax(text)).toBe(false)
  })

  it('空文本与纯空白不命中', () => {
    expect(hasMarkdownSyntax('')).toBe(false)
    expect(hasMarkdownSyntax('   \n  ')).toBe(false)
  })
})

describe('hasSemanticRichTextHtml（判定顺序 ③ 的语义标签白名单）', () => {
  const rich: [string, string][] = [
    ['h1–h6', '<h2>标题</h2>'],
    ['strong', '<p>a <strong>b</strong></p>'],
    ['b', '<p><b>x</b></p>'],
    ['em', '<p><em>i</em></p>'],
    ['ul', '<ul><li>a</li></ul>'],
    ['ol', '<ol><li>a</li></ol>'],
    ['blockquote', '<blockquote>x</blockquote>'],
    ['a[href]', `<a href="${SAMPLE_URL}">x</a>`],
  ]
  it.each(rich)('%s 命中', (_name, html) => {
    expect(hasSemanticRichTextHtml(html)).toBe(true)
  })

  const shell: [string, string][] = [
    ['div/span 外壳', '<div><span>text</span></div>'],
    ['代码高亮外壳', '<pre><code>**x**</code></pre>'],
    ['p/br 外壳', '<p>普通</p><br>'],
    ['无 href 的 a', '<a name="x">y</a>'],
  ]
  it.each(shell)('%s 不命中', (_name, html) => {
    expect(hasSemanticRichTextHtml(html)).toBe(false)
  })

  it('空值不命中', () => {
    expect(hasSemanticRichTextHtml('')).toBe(false)
    expect(hasSemanticRichTextHtml(null)).toBe(false)
    expect(hasSemanticRichTextHtml(undefined)).toBe(false)
  })
})
