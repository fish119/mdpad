import { describe, expect, it } from 'vitest'
import { countChars, countLines, countWords } from './textStats'

describe('countWords', () => {
  it('纯中文按字计数', () => {
    expect(countWords('你好世界')).toBe(4)
  })

  it('英文按连续非空白字符计数', () => {
    expect(countWords('hello world')).toBe(2)
  })

  it('中英混排各按规则计数', () => {
    expect(countWords('你好 hello world')).toBe(4)
  })

  it('全角标点每字符计 1', () => {
    expect(countWords('你好，世界！')).toBe(6)
  })

  it('换行与空白不计入', () => {
    expect(countWords('  a\tb\n\nc  ')).toBe(3)
  })

  it('纯空白与空串为 0', () => {
    expect(countWords(' \n\t ')).toBe(0)
    expect(countWords('')).toBe(0)
  })
})

describe('countChars', () => {
  it('不计空白字符', () => {
    expect(countChars('你 好\thello\nworld')).toBe(12)
  })

  it('纯空白为 0', () => {
    expect(countChars('  \n\t')).toBe(0)
  })
})

/** 改写前的正则实现，作为口径基准 */
const referenceWords = (text: string) =>
  (text.match(/[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/g)?.length ?? 0) +
  (text.match(/[^\s\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]+/g)?.length ?? 0)
const referenceChars = (text: string) => {
  let count = 0
  for (const ch of text) if (!/\s/.test(ch)) count += 1
  return count
}

describe('统计口径与原正则实现一致', () => {
  it('覆盖全部空白码位、全角符号、中英混排与代理对', () => {
    const whitespaceCodes = [
      0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x20, 0xa0, 0x1680, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000, 0xfeff,
      ...Array.from({ length: 11 }, (_, i) => 0x2000 + i),
    ]
    const samples = [
      '',
      '   ',
      whitespaceCodes.map((code) => String.fromCharCode(code)).join(''),
      '你好，世界！hello\tworld 😀🎉 end',
      `a${String.fromCharCode(0x3000)}b ${String.fromCharCode(0xa0)}n 你好hello世界`,
      'x'.repeat(1000),
    ]
    for (const sample of samples) {
      expect(countWords(sample)).toBe(referenceWords(sample))
      expect(countChars(sample)).toBe(referenceChars(sample))
    }
  })
})

describe('countLines', () => {
  it('单行', () => {
    expect(countLines('abc')).toBe(1)
  })

  it('多行', () => {
    expect(countLines('a\nb\nc')).toBe(3)
  })

  it('末尾换行不计', () => {
    expect(countLines('a\nb\n')).toBe(2)
  })

  it('空串为 0 行，仅换行为 1 行', () => {
    expect(countLines('')).toBe(0)
    expect(countLines('\n')).toBe(1)
  })
})
