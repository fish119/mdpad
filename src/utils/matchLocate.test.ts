import { describe, expect, it } from 'vitest'
import { Schema } from '@tiptap/pm/model'
import { countMatchesBeforeLine, findNthMatchRange } from './matchLocate'

const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { content: 'inline*', group: 'block' },
    text: { group: 'inline' },
  },
  marks: {},
})

function docOf(...texts: string[]) {
  return schema.node(
    'doc',
    null,
    texts.map((text) => schema.node('paragraph', null, [schema.text(text)])),
  )
}

describe('countMatchesBeforeLine', () => {
  it('统计第 1~line-1 行不重叠匹配（不分大小写）；空 query 或 line < 1 返回 -1', () => {
    expect(countMatchesBeforeLine('a\nA\na', 'a', 3)).toBe(2)
    expect(countMatchesBeforeLine('a\nA\na', 'a', 1)).toBe(0)
    expect(countMatchesBeforeLine('a\nA\na', 'a', 0)).toBe(-1)
    expect(countMatchesBeforeLine('a\nA\na', '', 2)).toBe(-1)
    expect(countMatchesBeforeLine('aaaa\nx', 'aa', 2)).toBe(2)
    expect(countMatchesBeforeLine('foo\r\nFOO\r\nbar', 'foo', 3)).toBe(2)
    expect(countMatchesBeforeLine('line1', 'line', 5)).toBe(1)
  })
})

describe('findNthMatchRange', () => {
  // 段落文本起始位置：1、6、11、16（每段文本 3 字符 + 2 个边界 token）
  const doc = docOf('aaa aaa', 'BBB', 'aaa')

  it('返回第 occurrence 处匹配的 { from, to }（不分大小写、不重叠）', () => {
    expect(findNthMatchRange(doc, 'aaa', 1)).toEqual({ from: 1, to: 4 })
    expect(findNthMatchRange(doc, 'aaa', 2)).toEqual({ from: 5, to: 8 })
    expect(findNthMatchRange(doc, 'aaa', 3)).toEqual({ from: 15, to: 18 })
    expect(findNthMatchRange(doc, 'bbb', 1)).toEqual({ from: 10, to: 13 })
  })

  it('匹配不足返回最后一处；无匹配或空 query 返回 null', () => {
    expect(findNthMatchRange(doc, 'aaa', 99)).toEqual({ from: 15, to: 18 })
    expect(findNthMatchRange(doc, 'zzz', 1)).toBeNull()
    expect(findNthMatchRange(doc, '', 1)).toBeNull()
  })

  it('不跨文本节点匹配', () => {
    expect(findNthMatchRange(docOf('fo', 'obar'), 'foo', 1)).toBeNull()
  })

  it('不重叠计数', () => {
    const aaaa = docOf('aaaa')
    expect(findNthMatchRange(aaaa, 'aa', 1)).toEqual({ from: 1, to: 3 })
    expect(findNthMatchRange(aaaa, 'aa', 2)).toEqual({ from: 3, to: 5 })
    expect(findNthMatchRange(aaaa, 'aa', 3)).toEqual({ from: 3, to: 5 })
  })
})
