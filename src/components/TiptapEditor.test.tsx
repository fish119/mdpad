// @vitest-environment happy-dom
import { act, StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { TiptapEditor, type TiptapEditorHandle } from './TiptapEditor'

afterEach(() => {
  document.body.innerHTML = ''
})

function setup() {
  ;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
    true
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  const onReady = vi.fn()
  const onChange = vi.fn()
  const onLoadError = vi.fn()
  let handle: TiptapEditorHandle | null = null
  const render = (initial: string) =>
    root.render(
      <StrictMode>
        <TiptapEditor
          ref={(h) => {
            handle = h
          }}
          initialContent={initial}
          onReady={onReady}
          onChange={onChange}
          onLoadError={onLoadError}
        />
      </StrictMode>,
    )
  return {
    render,
    onChange,
    onLoadError,
    handle: () => handle,
    /** 只在本用例的容器内查询，避免读到其它用例残留的编辑器 */
    text: () => host.querySelector('.ProseMirror')?.textContent ?? '',
    async mount(initial: string) {
      await act(async () => {
        render(initial)
      })
    },
    async unmount() {
      await act(async () => {
        root.unmount()
      })
    },
  }
}

it('挂载后显示初始内容，且不把初始化当作用户输入', async () => {
  const t = setup()
  await t.mount('# A\n\nAAA')
  expect(t.handle()!.getEditor()?.isDestroyed).toBe(false)
  expect(t.text()).toBe('AAAA')
  expect(t.onChange).not.toHaveBeenCalled()
  await t.unmount()
})

// 回归：App 固定以空白构造编辑器再调用 loadContent。空白构造与随后的载入都不能被当成用户输入，
// 否则刚打开的文件会被立即标成未保存
it('空白构造后 loadContent，不触发 onChange', async () => {
  const t = setup()
  await t.mount('')
  expect(t.text()).toBe('')
  expect(t.onChange).not.toHaveBeenCalled()
  await act(async () => {
    expect(t.handle()!.loadContent('# A\n\nAAA', null)).toBe('ok')
  })
  expect(t.text()).toBe('AAAA')
  expect(t.onChange).not.toHaveBeenCalled()
  await t.unmount()
})

// 回归：StrictMode 下 useEditor 会创建两个实例，被丢弃实例的 create 事件后触发。
// 早期实现在 onCreate 里把实例写入 ref，结果 ref 指向已销毁实例，切换标签时内容不变化。
it('StrictMode 下 loadContent 仍能替换文档', async () => {
  const t = setup()
  await t.mount('# A\n\nAAA')
  await act(async () => {
    t.render('# A\n\nAAA')
  })
  await act(async () => {
    t.handle()!.loadContent('# B\n\nBBB', null)
  })
  expect(t.text()).toBe('BBBB')
  await act(async () => {
    t.handle()!.loadContent('# C\n\nCCC', { anchor: 5, head: 9 })
  })
  expect(t.text()).toBe('CCCC')
  expect(t.handle()!.getSelection()).not.toBeNull()
  expect(t.onChange).not.toHaveBeenCalled()
  await t.unmount()
})

it('空内容载入为一个可输入的空段落', async () => {
  const t = setup()
  await t.mount('# A\n\nAAA')
  await act(async () => {
    t.handle()!.loadContent('', null)
  })
  expect(t.text()).toBe('')
  expect(t.handle()!.getEditor()!.state.doc.childCount).toBe(1)
  await t.unmount()
})

// 回归：- [ ] / - [x] 任务列表必须能解析、能序列化回 Markdown，且文档结构合法
it('任务列表可往返，文档结构合法', async () => {
  const t = setup()
  await t.mount('- [ ] 待办\n- [x] 已完成')
  const ed = t.handle()!.getEditor()!
  expect(ed.state.doc.childCount).toBe(1)
  expect(() => ed.state.doc.check()).not.toThrow()
  expect(ed.state.doc.firstChild?.type.name).toBe('taskList')
  const checkboxes = document.querySelectorAll('.ProseMirror input[type="checkbox"]')
  expect(checkboxes.length).toBe(2)
  expect((checkboxes[0] as HTMLInputElement).checked).toBe(false)
  expect((checkboxes[1] as HTMLInputElement).checked).toBe(true)
  const md = ed.getMarkdown()
  expect(md).toContain('- [ ] 待办')
  expect(md).toContain('- [x] 已完成')
  await t.unmount()
})

// P-0-1 回归：图片语法必须解析为纯文本占位徽章，alt / src / title 三属性往返不丢，
// 且绝不渲染真实 <img>（零联网、零读盘）
it('图片语法解析为纯文本占位徽章，往返无损且不渲染 img', async () => {
  const t = setup()
  await t.mount('')
  const ed = t.handle()!.getEditor()!
  const load = async (md: string) => {
    let result: ReturnType<TiptapEditorHandle['loadContent']> = 'failed'
    await act(async () => {
      result = t.handle()!.loadContent(md, null)
    })
    return result
  }

  expect(await load('![封面](assets/cover.png "标题")')).toBe('ok')
  expect(() => ed.state.doc.check()).not.toThrow()
  // ProseMirror 会为“以原子节点结尾的段落”插入无 src 的光标 hack（ProseMirror-separator），
  // 它不加载任何资源；这里断言不存在任何真实图片节点
  expect(document.querySelector('.ProseMirror img:not(.ProseMirror-separator)')).toBeNull()
  expect(document.querySelector('.ProseMirror img[src]')).toBeNull()
  const placeholder = ed.state.doc.firstChild?.firstChild
  expect(placeholder?.type.name).toBe('imagePlaceholder')
  // atom：光标不能进入节点内部
  expect(placeholder?.type.isAtom).toBe(true)
  expect(placeholder?.attrs).toEqual({ src: 'assets/cover.png', alt: '封面', title: '标题' })
  expect(t.text()).toContain('封面')
  expect(t.text()).toContain('assets/cover.png')
  expect(ed.getMarkdown()).toBe('![封面](assets/cover.png "标题")')

  // 空 alt 且无 title：语法仍原样往返
  expect(await load('![](a.png)')).toBe('ok')
  expect(ed.state.doc.firstChild?.firstChild?.attrs).toEqual({ src: 'a.png', alt: '', title: '' })
  expect(ed.getMarkdown()).toBe('![](a.png)')

  // 含编码空格的相对路径不能被改写
  expect(await load('![x](my%20pic.png)')).toBe('ok')
  expect(ed.state.doc.firstChild?.firstChild?.attrs.src).toBe('my%20pic.png')
  expect(ed.getMarkdown()).toBe('![x](my%20pic.png)')
  await t.unmount()
})

// B2 回归（M2）：标题必须由 "..." / '...' / (...) 包裹且与地址之间至少有一个空白符；
// 带未编码空格的裸地址不是合法图片语法，不得被误拆成 src + title
it('带未编码空格的裸地址不会被误拆成 src + title（M2）', async () => {
  const t = setup()
  await t.mount('')
  const ed = t.handle()!.getEditor()!
  const load = async (md: string) => {
    let result: ReturnType<TiptapEditorHandle['loadContent']> = 'failed'
    await act(async () => {
      result = t.handle()!.loadContent(md, null)
    })
    return result
  }
  const hasPlaceholder = () => {
    let found = false
    ed.state.doc.descendants((node) => {
      if (found) return false
      if (node.type.name === 'imagePlaceholder') found = true
      return !found
    })
    return found
  }

  // 未编码空格的裸地址：整体按普通文本保留，不产生占位节点、不丢字
  expect(await load('![a](my pic.png)')).toBe('ok')
  expect(hasPlaceholder()).toBe(false)
  expect(t.text()).toContain('![a](my pic.png)')
  // 序列化 → 再解析稳定
  const asText = ed.getMarkdown()
  expect(await load(asText)).toBe('ok')
  expect(ed.getMarkdown()).toBe(asText)

  // 空白符之后的引号标题才是合法标题
  expect(await load('![a](my "pic.png")')).toBe('ok')
  expect(ed.state.doc.firstChild?.firstChild?.attrs).toEqual({
    src: 'my',
    alt: 'a',
    title: 'pic.png',
  })
  expect(ed.getMarkdown()).toBe('![a](my "pic.png")')
  await t.unmount()
})

// B2 回归（M1）：括号 / 尖括号地址必须「解析 → 序列化 → 再解析」稳定，不得截断
it('括号与尖括号地址稳定往返不截断（M1）', async () => {
  const t = setup()
  await t.mount('')
  const ed = t.handle()!.getEditor()!
  const load = async (md: string) => {
    let result: ReturnType<TiptapEditorHandle['loadContent']> = 'failed'
    await act(async () => {
      result = t.handle()!.loadContent(md, null)
    })
    return result
  }
  const roundTrip = async (input: string) => {
    expect(await load(input)).toBe('ok')
    const node = ed.state.doc.firstChild?.firstChild
    expect(node?.type.name).toBe('imagePlaceholder')
    const first = ed.getMarkdown()
    expect(await load(first)).toBe('ok')
    expect(ed.getMarkdown()).toBe(first)
    return { src: node!.attrs.src as string, md: first }
  }

  expect(await roundTrip('![a](a(b).png)')).toEqual({ src: 'a(b).png', md: '![a](<a(b).png>)' })
  expect(await roundTrip('![a](a(b.png)')).toEqual({ src: 'a(b.png', md: '![a](<a(b.png>)' })
  expect(await roundTrip('![a](<image (1).png>)')).toEqual({
    src: 'image (1).png',
    md: '![a](<image (1).png>)',
  })
  // 任何情况下都不渲染真实图片
  expect(document.querySelector('.ProseMirror img[src]')).toBeNull()
  await t.unmount()
})

// B2 回归（L1）：删除图片占位后 undo，Markdown 必须无损恢复
it('删除图片占位后 undo 可无损恢复（L1）', async () => {
  const t = setup()
  await t.mount('')
  await act(async () => {
    expect(t.handle()!.loadContent('前 ![封面](assets/cover.png "标题") 后', null)).toBe('ok')
  })
  const ed = t.handle()!.getEditor()!
  const before = ed.getMarkdown()
  expect(before).toContain('![封面](assets/cover.png "标题")')

  let pos = -1
  ed.state.doc.descendants((node, p) => {
    if (pos >= 0) return false
    if (node.type.name === 'imagePlaceholder') {
      pos = p
      return false
    }
    return true
  })
  expect(pos).toBeGreaterThan(0)

  await act(async () => {
    ed.commands.deleteRange({ from: pos, to: pos + 1 })
  })
  expect(ed.getMarkdown()).not.toContain('assets/cover.png')
  expect(ed.can().undo()).toBe(true)

  await act(async () => {
    ed.commands.undo()
  })
  expect(ed.getMarkdown()).toBe(before)
  await t.unmount()
})

it('在图片前后编辑文字后，图片语法保持不变', async () => {
  const t = setup()
  await t.mount('')
  await act(async () => {
    expect(t.handle()!.loadContent('前 ![封面](assets/cover.png "标题") 后', null)).toBe('ok')
  })
  const ed = t.handle()!.getEditor()!
  await act(async () => {
    ed.commands.setTextSelection(1)
    ed.commands.insertContent('开头')
    ed.commands.setTextSelection(ed.state.doc.content.size - 1)
    ed.commands.insertContent('结尾')
  })
  const md = ed.getMarkdown()
  expect(md).toContain('开头前')
  expect(md).toContain('![封面](assets/cover.png "标题")')
  expect(md).toContain('后结尾')
  expect(document.querySelector('.ProseMirror img:not(.ProseMirror-separator)')).toBeNull()
  await t.unmount()
})

// 回归：切换标签后撤销，不能把上一篇文档的内容撤销进当前文档
it('loadContent 之后撤销不会回到上一篇文档', async () => {
  const t = setup()
  await t.mount('# A\n\nAAA')
  const ed = t.handle()!.getEditor()!
  // 模拟一次用户输入，产生可撤销的历史记录
  await act(async () => {
    ed.view.dom.querySelector('p:last-of-type')!.append('!')
    await new Promise((resolve) => setTimeout(resolve, 50))
  })
  expect(t.text()).toBe('AAAA!')
  expect(ed.can().undo()).toBe(true)
  await act(async () => {
    t.handle()!.loadContent('# B\n\nBBB', null)
  })
  await act(async () => {
    ed.commands.undo()
  })
  expect(t.text()).toBe('BBBB')
  // onChange 只来自上面模拟的那一次输入；载入与（已被清空的）撤销都不算用户输入
  expect(t.onChange).toHaveBeenCalledTimes(1)
  await t.unmount()
})

// 首次挂载的初始内容不能被误报为「校验失败」，否则每次启动都会弹提示
it('初始内容正常时不触发 onLoadError', async () => {
  const t = setup()
  await t.mount('# 标题\n\n正文 **强调** - [ ] 待办')
  expect(t.text()).toContain('正文')
  expect(t.onLoadError).not.toHaveBeenCalled()
  await t.unmount()
})

/** 收集文档里每个文本节点携带的 mark 名称，供断言「双 mark 同时保留」 */
function marksByText(ed: NonNullable<ReturnType<TiptapEditorHandle['getEditor']>>) {
  const map = new Map<string, string[]>()
  ed.state.doc.descendants((node) => {
    if (node.isText) map.set(node.text ?? '', node.marks.map((mark) => mark.type.name))
  })
  return map
}

// 回归：StarterKit 的 Code mark 默认 excludes: '_'（与所有 mark 互斥），
// Markdown 解析出的「粗体内嵌行内代码」在 schema.text() 处抛 Invalid collection of marks，
// 导致整段载入失败并降级。修复后必须返回 ok，且 bold / code 两个 mark 同时保留。
it('粗体内嵌行内代码可载入，两种 mark 同时保留并往返', async () => {
  const t = setup()
  await t.mount('')
  let result: ReturnType<TiptapEditorHandle['loadContent']> = 'failed'
  await act(async () => {
    result = t.handle()!.loadContent('**A `b` C**', null)
  })
  expect(result).toBe('ok')
  const ed = t.handle()!.getEditor()!
  expect(() => ed.state.doc.check()).not.toThrow()
  expect(marksByText(ed).get('b')).toEqual(expect.arrayContaining(['bold', 'code']))
  // 往返：`**` 必须包住反引号，两种格式同时保留
  expect(ed.getMarkdown()).toContain('**A `b` C**')
  expect(t.onLoadError).not.toHaveBeenCalled()
  await t.unmount()
})

// 回归：blockquote / listItem 内的双 mark 曾因 text 节点构造抛错而被整块丢弃
it('blockquote / listItem 内的粗体内嵌代码保留结构与全部文字', async () => {
  const t = setup()
  await t.mount('')
  let result: ReturnType<TiptapEditorHandle['loadContent']> = 'failed'
  await act(async () => {
    result = t.handle()!.loadContent('> **A `b` C**\n\n- **D `e` F**\n', null)
  })
  expect(result).toBe('ok')
  const doc = t.handle()!.getEditor()!.state.doc
  expect(doc.firstChild?.type.name).toBe('blockquote')
  expect(doc.firstChild?.textContent).toBe('A b C')
  const list = doc.child(1)
  expect(list.type.name).toBe('bulletList')
  expect(list.firstChild?.type.name).toBe('listItem')
  expect(list.textContent).toBe('D e F')
  await t.unmount()
})

// 回归：docs/workflow.md 的真实复现样本（L3 / L86 原文行）
it('workflow.md 的 L3 / L86 原文行可完整载入并往返', async () => {
  const t = setup()
  await t.mount('')
  const l3 =
    '> 存放位置：`docs/workflow.md`（**按需引用文档，严禁放入 `.trae/rules/` 自动常驻加载**，避免日常白占上下文 Token）'
  const l86 = '- **完成后标记归档（如 `✅` 或移入已归档列表），严禁删除历史记录**，确保后续版本可追溯。'
  let result: ReturnType<TiptapEditorHandle['loadContent']> = 'failed'
  await act(async () => {
    result = t.handle()!.loadContent(`${l3}\n\n${l86}\n`, null)
  })
  expect(result).toBe('ok')
  const ed = t.handle()!.getEditor()!
  expect(() => ed.state.doc.check()).not.toThrow()
  expect(t.text()).toContain('按需引用文档，严禁放入')
  expect(t.text()).toContain('✅')
  expect(t.onLoadError).not.toHaveBeenCalled()
  const md = ed.getMarkdown()
  expect(md).toContain('**按需引用文档，严禁放入 `.trae/rules/` 自动常驻加载**')
  expect(md).toContain('**完成后标记归档（如 `✅` 或移入已归档列表），严禁删除历史记录**')
  await t.unmount()
})

// 回归：含无法解析的节点时，不能整篇变空白，也不能把别的文档残留在画布上
it('loadContent 部分内容无法解析时降级载入，失败时返回 failed 且画布被清空', async () => {
  const t = setup()
  await t.mount('# A\n\nAAA')
  const ed = t.handle()!.getEditor()!
  // 严格校验遇到未知节点：应退回宽松载入，正文照常显示，结果标记为降级
  const parse = vi.spyOn(ed.markdown!, 'parse').mockImplementation(() => ({
    type: 'doc',
    content: [
      { type: 'unknownNodeX' },
      { type: 'paragraph', content: [{ type: 'text', text: '正文' }] },
    ],
  }))
  let result = 'failed' as ReturnType<TiptapEditorHandle['loadContent']>
  await act(async () => {
    result = t.handle()!.loadContent('# 降级\n\n正文\n', null)
  })
  expect(result).toBe('degraded')
  expect(t.text()).toBe('正文')
  expect(t.onLoadError).not.toHaveBeenCalled()
  // 连宽松载入也失败：画布清空并如实报告
  parse.mockImplementation(() => {
    throw new Error('boom')
  })
  await act(async () => {
    result = t.handle()!.loadContent('# B\n\nBBB', null)
  })
  expect(result).toBe('failed')
  expect(t.text()).toBe('')
  expect(ed.state.doc.childCount).toBe(1)
  parse.mockRestore()
  // 恢复后可以正常载入，编辑器没有坏掉
  await act(async () => {
    expect(t.handle()!.loadContent('# C\n\nCCC', null)).toBe('ok')
  })
  expect(t.text()).toBe('CCCC')
  await t.unmount()
})
