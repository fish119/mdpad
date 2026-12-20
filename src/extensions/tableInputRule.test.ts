// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import { Editor, type Content } from '@tiptap/core'
import { extensions } from '../editor/extensions'
import { parseTableHeaderRow } from './tableInputRule'

const editors: Editor[] = []
const para = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] })
function createEditor(content: Content = '') {
  const host = document.body.appendChild(document.createElement('div'))
  const editor = new Editor({ element: host, extensions, content })
  editors.push(editor)
  return editor
}
/** 逐字模拟输入：走 handleTextInput，未被规则处理时走默认插入。 */
function typeText(editor: Editor, text: string) {
  for (const ch of text) {
    const { from, to } = editor.state.selection
    const deflt = () => editor.state.tr.insertText(ch, from, to)
    const handled = editor.view.someProp('handleTextInput', (fn) => fn(editor.view, from, to, ch, deflt))
    if (!handled) editor.view.dispatch(deflt())
  }
}
/** 把光标放到文档中最后一个段落的文本末尾。 */
const cursorToLastParagraphEnd = (editor: Editor) => {
  let end = 1
  editor.state.doc.descendants((node, pos) => { if (node.type.name === 'paragraph') end = pos + 1 + node.content.size })
  editor.commands.setTextSelection(end)
}
/** 统计文档中指定类型节点的数量。 */
const countNode = (editor: Editor, name: string) => {
  let count = 0
  editor.state.doc.descendants((node) => { if (node.type.name === name) count += 1 })
  return count
}

afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy()
  document.body.innerHTML = ''
})

describe('parseTableHeaderRow', () => {
  it('解析中英文表头并去掉每格首尾空格', () => {
    expect(parseTableHeaderRow('| 名称 | 数量 |')).toEqual(['名称', '数量'])
    expect(parseTableHeaderRow('|  name  |  qty |')).toEqual(['name', 'qty'])
    expect(parseTableHeaderRow('| a | b | c |')).toEqual(['a', 'b', 'c'])
  })
  it('单列或空内容返回 null', () => {
    expect(parseTableHeaderRow('| a |')).toBeNull()
    expect(parseTableHeaderRow('|')).toBeNull()
    expect(parseTableHeaderRow('||')).toBeNull()
  })
})

describe('TableInputRule', () => {
  it('输入 | a | b | 转为 2 行 2 列表格，光标在第二行第一格', () => {
    const editor = createEditor()
    typeText(editor, '| a | b |')
    expect(() => editor.state.doc.check()).not.toThrow()
    const table = editor.state.doc.firstChild!
    expect(table.type.name).toBe('table')
    expect(table.childCount).toBe(2)
    const header = table.child(0)
    expect(header.childCount).toBe(2)
    expect(header.child(0).type.name).toBe('tableHeader')
    expect(header.child(0).textContent).toBe('a')
    expect(header.child(1).textContent).toBe('b')
    const empty = table.child(1)
    expect(empty.childCount).toBe(2)
    expect(empty.child(0).type.name).toBe('tableCell')
    expect(empty.child(0).textContent).toBe('')
    const { $from } = editor.state.selection
    expect($from.parent.type.name).toBe('paragraph')
    expect($from.parent.content.size).toBe(0)
    expect($from.index(1)).toBe(1) // 第二行
    expect($from.index(2)).toBe(0) // 第一格
  })
  it('| a | 单列不触发', () => {
    const editor = createEditor()
    typeText(editor, '| a |')
    expect(editor.state.doc.firstChild!.type.name).toBe('paragraph')
    expect(editor.state.doc.textContent).toBe('| a |')
  })
  it('代码块内不触发', () => {
    const editor = createEditor({ type: 'doc', content: [{ type: 'codeBlock', content: [{ type: 'text', text: '| a | b' }] }] })
    editor.commands.setTextSelection(editor.state.doc.content.size - 1)
    typeText(editor, '|')
    expect(editor.state.doc.firstChild!.type.name).toBe('codeBlock')
    expect(editor.state.doc.textContent).toBe('| a | b|')
  })
  it('已有表格内不触发', () => {
    const cell = { type: 'tableCell', content: [para('| a | b')] }
    const content = { type: 'doc', content: [{ type: 'table', content: [{ type: 'tableRow', content: [cell] }] }] }
    const editor = createEditor(content)
    cursorToLastParagraphEnd(editor)
    typeText(editor, '|')
    const table = editor.state.doc.firstChild!
    expect(table.type.name).toBe('table')
    expect(table.childCount).toBe(1)
    expect(table.textContent).toBe('| a | b|')
  })
  it('段落内 | 前有其他文字时不触发', () => {
    const editor = createEditor('x | a | b')
    cursorToLastParagraphEnd(editor)
    typeText(editor, '|')
    expect(editor.state.doc.firstChild!.type.name).toBe('paragraph')
    expect(editor.state.doc.textContent).toBe('x | a | b|')
  })
  it('带 marks 的长段落只匹配到窗口内文本时不触发、不吞字', () => {
    const filler = 'x'.repeat(500)
    const row = '|' + 'a'.repeat(494) + ' | b '
    const content = {
      type: 'doc',
      content: [{ type: 'paragraph', content: [
        { type: 'text', marks: [{ type: 'bold' }], text: 'HELLO' },
        { type: 'text', text: filler },
        { type: 'text', marks: [{ type: 'bold' }], text: row },
      ] }],
    }
    const editor = createEditor(content)
    cursorToLastParagraphEnd(editor)
    typeText(editor, '|')
    expect(countNode(editor, 'table')).toBe(0)
    expect(editor.state.doc.firstChild!.type.name).toBe('paragraph')
    expect(editor.state.doc.textContent).toBe('HELLO' + filler + row + '|')
  })
  it.each([
    ['列表项', 'bulletList', 'listItem'],
    ['任务项', 'taskList', 'taskItem'],
  ])('%s内不触发', (_, list, item) => {
    const content = { type: 'doc', content: [{ type: list, content: [{ type: item, content: [para('| a | b ')] }] }] }
    const editor = createEditor(content)
    cursorToLastParagraphEnd(editor)
    typeText(editor, '|')
    expect(countNode(editor, 'table')).toBe(0)
    expect(editor.state.doc.firstChild!.type.name).toBe(list)
    expect(editor.state.doc.textContent).toBe('| a | b |')
  })
  it('undo 后文档合法且不残留残缺表格', () => {
    const editor = createEditor()
    typeText(editor, '| a | b |')
    expect(editor.state.doc.firstChild!.type.name).toBe('table')
    editor.commands.undo()
    expect(() => editor.state.doc.check()).not.toThrow()
    expect(editor.state.doc.firstChild!.type.name).toBe('paragraph')
    expect(editor.state.doc.textContent).toBe('| a | b |')
  })
})
