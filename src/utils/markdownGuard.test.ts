import { describe, expect, it } from 'vitest'
import {
  detectSourceFormat,
  detectUnsupportedMarkdown,
  normalizeLineEndings,
  restoreSourceFormat,
} from './markdownGuard'

describe('detectUnsupportedMarkdown', () => {
  it('普通 Markdown 不触发保护', () => {
    expect(detectUnsupportedMarkdown('# 标题\n\n正文 [链接](www.example.com) 与 **强调**')).toBeNull()
    expect(detectUnsupportedMarkdown('')).toBeNull()
  })

  it('图片、Front Matter、脚注、引用式链接定义都会被识别', () => {
    expect(detectUnsupportedMarkdown('![封面](cover.png)')).toContain('图片')
    expect(detectUnsupportedMarkdown('---\r\ntitle: 示例\r\n---\r\n正文')).toContain('YAML Front Matter')
    expect(detectUnsupportedMarkdown('正文[^1]\n\n[^1]: 脚注内容')).toContain('脚注')
    expect(detectUnsupportedMarkdown('参见 [文档][doc]\n\n[doc]: www.example.com/doc')).toContain('引用式链接定义')
  })

  it('代码块与行内代码里的同名写法不会被改写，不触发保护', () => {
    const sample = '```md\n![x](y.png)\n```\n\n行内 `![a](b.png)` 说明'
    expect(detectUnsupportedMarkdown(sample)).toBeNull()
  })

  it('正文中的分隔线不是 Front Matter', () => {
    expect(detectUnsupportedMarkdown('第一段\n\n---\n\n第二段')).toBeNull()
  })
})

describe('行尾风格还原', () => {
  it('CRLF 且以换行结尾的文件，保存后风格不变', () => {
    const format = detectSourceFormat('# A\r\n\r\nAAA\r\n')
    expect(format).toEqual({ lineEnding: '\r\n', trailingNewline: true })
    expect(restoreSourceFormat('# A\n\nAAA!', format)).toBe('# A\r\n\r\nAAA!\r\n')
  })

  it('LF 且不以换行结尾的文件，保存后风格不变', () => {
    const format = detectSourceFormat('# A\n\nAAA')
    expect(restoreSourceFormat('# A\n\nAAA!\n', format)).toBe('# A\n\nAAA!')
  })

  it('仅行尾风格不同的两份内容视为相同', () => {
    expect(normalizeLineEndings('a\r\nb\r\n')).toBe('a\nb\n')
  })
})
