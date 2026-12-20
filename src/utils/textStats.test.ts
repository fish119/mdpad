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
