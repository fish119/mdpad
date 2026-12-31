import { Schema } from '@tiptap/pm/model'
import { describe, expect, it } from 'vitest'
import { countChars, countWords } from './textStats'
import { docTextForStats } from './tiptapDoc'

const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { content: 'inline*', group: 'block', toDOM: () => ['p', 0] },
    text: { group: 'inline' },
    hardBreak: {
      inline: true,
      group: 'inline',
      atom: true,
      selectable: false,
      toDOM: () => ['br'],
    },
    imagePlaceholder: {
      inline: true,
      group: 'inline',
      atom: true,
      attrs: { alt: { default: '' } },
      toDOM: () => ['span', 0],
    },
  },
})

describe('docTextForStats', () => {
  it('硬换行映射为换行分隔符，与软换行文本的词数、字符数一致', () => {
    const hardDoc = schema.nodes.doc.create(null, [
      schema.nodes.paragraph.create(null, [
        schema.text('SMOKE-SRC'),
        schema.nodes.hardBreak.create(),
        schema.text('EXTERNAL-EDIT-1'),
      ]),
    ])
    const softDoc = schema.nodes.doc.create(null, [
      schema.nodes.paragraph.create(null, [schema.text('SMOKE-SRC\nEXTERNAL-EDIT-1')]),
    ])
    const hardText = docTextForStats(hardDoc)
    const softText = docTextForStats(softDoc)
    expect(hardText).toBe('SMOKE-SRC\nEXTERNAL-EDIT-1')
    expect(hardText).toBe(softText)
    expect(countWords(hardText)).toBe(2)
    expect(countWords(softText)).toBe(2)
    expect(countChars(hardText)).toBe(countChars(softText))
    // 对照：旧口径的 doc.textContent 会把硬换行两侧拼成一个词
    expect(countWords(hardDoc.textContent)).toBe(1)
  })

  it('其他叶子节点仍不计入文本；无硬换行时与 doc.textContent 完全一致', () => {
    const imageDoc = schema.nodes.doc.create(null, [
      schema.nodes.paragraph.create(null, [
        schema.text('甲'),
        schema.nodes.imagePlaceholder.create({ alt: '配图' }),
        schema.text('乙'),
      ]),
    ])
    expect(docTextForStats(imageDoc)).toBe('甲乙')
    expect(docTextForStats(imageDoc)).toBe(imageDoc.textContent)

    const blocksDoc = schema.nodes.doc.create(null, [
      schema.nodes.paragraph.create(null, [schema.text('A')]),
      schema.nodes.paragraph.create(null, [schema.text('AAA')]),
    ])
    // 块边界不插入分隔符，保持现有跨块计数口径
    expect(docTextForStats(blocksDoc)).toBe('AAAA')
    expect(docTextForStats(blocksDoc)).toBe(blocksDoc.textContent)
  })
})
