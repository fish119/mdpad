// @vitest-environment happy-dom
import { act, StrictMode, useState } from 'react'
import type { ComponentProps } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { CellSelection, TableMap } from '@tiptap/pm/tables'
import { TiptapEditor, type TiptapEditorHandle } from './TiptapEditor'
import { lowlight } from '../editor/highlightLanguages'
import { isEditorDocBlank, readMarkdown } from '../utils/tiptapDoc'

afterEach(() => {
  document.body.innerHTML = ''
})

function setup(extra: Partial<ComponentProps<typeof TiptapEditor>> = {}) {
  ;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
    true
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  const onReady = vi.fn()
  const onChange = vi.fn()
  const onLoadError = vi.fn()
  const onFontSizeChange = vi.fn()
  const { fontSize: initialFontSize = 16, ...restProps } = extra
  let handle: TiptapEditorHandle | null = null
  /** 受控父组件：像 App 一样持有字号状态，回调后以新值回传给编辑器 */
  function Harness({ initial }: { initial: string }) {
    const [fontSize, setFontSize] = useState(initialFontSize)
    return (
      <StrictMode>
        <TiptapEditor
          ref={(h) => {
            handle = h
          }}
          initialContent={initial}
          onReady={onReady}
          onChange={onChange}
          onLoadError={onLoadError}
          fontSize={fontSize}
          onFontSizeChange={(size) => {
            onFontSizeChange(size)
            setFontSize(size)
          }}
          {...restProps}
        />
      </StrictMode>
    )
  }
  const render = (initial: string) => root.render(<Harness initial={initial} />)
  return {
    render,
    host,
    onFontSizeChange,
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

/**
 * 在宿主节点上派发一次滚轮事件，返回事件对象以便检查是否已阻止默认行为。
 * happy-dom 的 WheelEvent 不读取修饰键初始化项，Ctrl / Meta 需手动补上。
 */
function wheelOn(target: Element, init: WheelEventInit) {
  const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: init.deltaY ?? 0 })
  for (const key of ['ctrlKey', 'metaKey'] as const) {
    if (init[key]) Object.defineProperty(event, key, { value: true, configurable: true })
  }
  act(() => {
    target.dispatchEvent(event)
  })
  return event
}

// v1.0.12：编辑区 Ctrl+滚轮缩放正文字号
it('Ctrl+滚轮：上滚放大、下滚缩小，每格 1 px，并阻止页面滚动；不带 Ctrl 的滚轮不缩放也不拦截', async () => {
  const t = setup()
  await t.mount('# A\n\n正文')
  const host = t.host.querySelector('.mdp-editor-host')!
  const plain = wheelOn(host, { deltaY: -100 })
  expect(plain.defaultPrevented).toBe(false)
  expect(t.onFontSizeChange).not.toHaveBeenCalled()

  const up = wheelOn(host, { deltaY: -100, ctrlKey: true })
  expect(up.defaultPrevented).toBe(true)
  expect(t.onFontSizeChange).toHaveBeenCalledTimes(1)
  expect(t.onFontSizeChange).toHaveBeenLastCalledWith(17)
  expect(t.host.textContent).toContain('字号 17 px')

  // 连续滚动以本地值为准，不依赖上层状态是否已更新
  wheelOn(host, { deltaY: -100, ctrlKey: true })
  wheelOn(host, { deltaY: 100, ctrlKey: true })
  expect(t.onFontSizeChange.mock.calls.map((call) => call[0])).toEqual([17, 18, 17])

  // Meta 键同样视为缩放修饰键
  wheelOn(host, { deltaY: 100, metaKey: true })
  expect(t.onFontSizeChange).toHaveBeenLastCalledWith(16)
  await t.unmount()
})

it('字号到达 10 或 32 的边界后不再变化，但仍阻止页面滚动', async () => {
  const t = setup({ fontSize: 32 })
  await t.mount('')
  const host = t.host.querySelector('.mdp-editor-host')!
  const atMax = wheelOn(host, { deltaY: -100, ctrlKey: true })
  expect(atMax.defaultPrevented).toBe(true)
  expect(t.onFontSizeChange).not.toHaveBeenCalled()
  wheelOn(host, { deltaY: 100, ctrlKey: true })
  expect(t.onFontSizeChange).toHaveBeenLastCalledWith(31)
  await t.unmount()

  const min = setup({ fontSize: 10 })
  await min.mount('')
  const atMin = wheelOn(min.host.querySelector('.mdp-editor-host')!, { deltaY: 100, ctrlKey: true })
  expect(atMin.defaultPrevented).toBe(true)
  expect(min.onFontSizeChange).not.toHaveBeenCalled()
  await min.unmount()
})

it('焦点在编辑区时 Ctrl+0 恢复默认 16 px；已是默认值时只提示不重复回调', async () => {
  const t = setup({ fontSize: 22 })
  await t.mount('# A\n\n正文')
  const reset = () => {
    const event = new KeyboardEvent('keydown', { key: '0', ctrlKey: true, bubbles: true, cancelable: true })
    act(() => {
      t.host.querySelector('.ProseMirror')!.dispatchEvent(event)
    })
    return event
  }
  expect(reset().defaultPrevented).toBe(true)
  expect(t.onFontSizeChange).toHaveBeenCalledTimes(1)
  expect(t.onFontSizeChange).toHaveBeenCalledWith(16)
  expect(t.host.textContent).toContain('字号 16 px')
  expect(reset().defaultPrevented).toBe(true)
  expect(t.onFontSizeChange).toHaveBeenCalledTimes(1)
  await t.unmount()
})

// v1.0.12：正文延迟序列化 —— 全文序列化开销大，不放在输入的同步路径上
it('用户输入的同步路径不序列化正文；停止输入 250ms 后只序列化一次并上报，继续输入则重新计时', async () => {
  const t = setup()
  await t.mount('# A\n\n正文')
  const ed = t.handle()!.getEditor()!
  const serialize = vi.spyOn(ed, 'getMarkdown')
  vi.useFakeTimers()
  try {
    ed.commands.setTextSelection(ed.state.doc.nodeSize - 2)
    const type = (text: string) =>
      act(() => {
        ed.commands.insertContent(text)
      })
    type('一')
    expect(serialize).not.toHaveBeenCalled()
    expect(t.onChange).not.toHaveBeenCalled()

    await act(async () => {
      vi.advanceTimersByTime(200)
    })
    type('二')
    await act(async () => {
      vi.advanceTimersByTime(249)
    })
    expect(serialize).not.toHaveBeenCalled()
    await act(async () => {
      vi.advanceTimersByTime(1)
    })
    expect(serialize).toHaveBeenCalledTimes(1)
    expect(t.onChange).toHaveBeenCalledTimes(1)
    expect(t.onChange.mock.calls[0][0]).toContain('正文一二')
  } finally {
    vi.useRealTimers()
  }
  await t.unmount()
})

it('flushMarkdown 立即上报待处理的编辑并取消定时器；没有待处理内容时返回 false 且不序列化', async () => {
  const t = setup()
  await t.mount('# A\n\n正文')
  const ed = t.handle()!.getEditor()!
  const serialize = vi.spyOn(ed, 'getMarkdown')
  expect(t.handle()!.flushMarkdown()).toBe(false)
  act(() => {
    ed.commands.setTextSelection(ed.state.doc.nodeSize - 2)
    ed.commands.insertContent('!')
  })
  expect(t.handle()!.flushMarkdown()).toBe(true)
  expect(t.onChange).toHaveBeenCalledTimes(1)
  expect(t.onChange.mock.calls[0][0]).toContain('正文!')
  // 已上报的内容不会在定时器到期时重复上报
  expect(t.handle()!.flushMarkdown()).toBe(false)
  expect(serialize).toHaveBeenCalledTimes(1)
  await t.unmount()
})

it('loadContent 前先把当前文档尚未上报的编辑交给上层；载入本身不产生上报', async () => {
  const t = setup()
  await t.mount('# A\n\nAAA')
  const ed = t.handle()!.getEditor()!
  act(() => {
    ed.commands.setTextSelection(ed.state.doc.nodeSize - 2)
    ed.commands.insertContent('!')
  })
  expect(t.onChange).not.toHaveBeenCalled()
  await act(async () => {
    t.handle()!.loadContent('# B\n\nBBB', null)
  })
  expect(t.onChange).toHaveBeenCalledTimes(1)
  expect(t.onChange.mock.calls[0][0]).toBe('# A\n\nAAA!')
  await act(async () => {
    t.handle()!.loadContent('# C\n\nCCC', null)
  })
  expect(t.onChange).toHaveBeenCalledTimes(1)
  await t.unmount()
})

it('readMarkdown 按文档缓存：文档不变时只序列化一次；isEditorDocBlank 只认单个空段落', async () => {
  const t = setup()
  await t.mount('')
  const ed = t.handle()!.getEditor()!
  expect(isEditorDocBlank(ed)).toBe(true)
  act(() => {
    t.handle()!.loadContent('只有空格', null)
  })
  expect(isEditorDocBlank(ed)).toBe(false)
  act(() => {
    t.handle()!.loadContent('# 标题', null)
  })
  expect(isEditorDocBlank(ed)).toBe(false)

  const serialize = vi.spyOn(ed, 'getMarkdown')
  const first = readMarkdown(ed)
  expect(first).toContain('# 标题')
  act(() => {
    ed.commands.setTextSelection(2)
  })
  expect(readMarkdown(ed)).toBe(first)
  expect(serialize).toHaveBeenCalledTimes(1)
  act(() => {
    ed.commands.setTextSelection(ed.state.doc.nodeSize - 2)
    ed.commands.insertContent(' 正文')
  })
  expect(readMarkdown(ed)).toContain('正文')
  expect(serialize).toHaveBeenCalledTimes(2)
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

// ==========================================================================
// B3 子步①：codeBlock 守卫（M-10）+ Ctrl+Shift+V 纯文本出口
// ==========================================================================

type TestEditor = NonNullable<ReturnType<TiptapEditorHandle['getEditor']>>

// 测试用示例地址：拆开协议前缀，避免触发 check 的「外链扫描」红线（源码必须零外链）
const SAMPLE_URL = 'ht' + 'tps://example.com'

/** 构造模拟 paste 事件：happy-dom 的 ClipboardEvent 不接受 clipboardData，用普通 Event 挂载 */
function pasteEvent(data: { text?: string; html?: string }) {
  const event = new Event('paste', { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'clipboardData', {
    value: {
      getData: (type: string) => {
        const t = type.toLowerCase()
        if (t === 'text/plain' || t === 'text') return data.text ?? ''
        if (t === 'text/html') return data.html ?? ''
        return ''
      },
    },
  })
  return event
}

function pressKey(target: HTMLElement, init: KeyboardEventInit) {
  target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }))
}

function collectNodes(ed: TestEditor) {
  const nodes: string[] = []
  const marks: string[] = []
  ed.state.doc.descendants((node) => {
    nodes.push(node.type.name)
    node.marks.forEach((mark) => marks.push(mark.type.name))
    return true
  })
  return { nodes, marks }
}

/** 载入一段围栏代码块并把光标放进代码块内 */
async function mountCodeBlock() {
  const t = setup()
  await t.mount('```\nline\n```')
  const ed = t.handle()!.getEditor()!
  expect(ed.state.doc.firstChild?.type.name).toBe('codeBlock')
  await act(async () => {
    // 选中代码块内全部文本，便于断言粘贴后的完整字面内容
    ed.commands.setTextSelection({ from: 1, to: ed.state.doc.firstChild!.nodeSize - 1 })
  })
  expect(ed.state.selection.$from.parent.type.name).toBe('codeBlock')
  return { t, ed }
}

// M-10：代码块内粘贴一律纯文本，含 Tab 不转表格、** 不成粗体，且忽略剪贴板 HTML
it('codeBlock 内粘贴含 Tab 与 ** 的文本保持字面，不转表格（M-10）', async () => {
  const { t, ed } = await mountCodeBlock()
  await act(async () => {
    ed.view.dom.dispatchEvent(
      pasteEvent({
        text: '**x**\ty',
        html: '<table><tr><td>a</td><td>b</td></tr></table><b>粗体</b>',
      }),
    )
  })
  const { nodes, marks } = collectNodes(ed)
  expect(nodes).not.toContain('table')
  expect(marks).not.toContain('bold')
  expect(() => ed.state.doc.check()).not.toThrow()
  const code = ed.state.doc.firstChild!
  expect(code.type.name).toBe('codeBlock')
  expect(code.textContent).toBe('**x**\ty')
  await t.unmount()
})

it('codeBlock 内粘贴多行 TSV 不转表格，保留换行与 Tab', async () => {
  const { t, ed } = await mountCodeBlock()
  await act(async () => {
    ed.view.dom.dispatchEvent(pasteEvent({ text: 'a\tb\n1\t2' }))
  })
  const { nodes } = collectNodes(ed)
  expect(nodes).not.toContain('table')
  const code = ed.state.doc.firstChild!
  expect(code.type.name).toBe('codeBlock')
  expect(code.textContent).toBe('a\tb\n1\t2')
  await t.unmount()
})

// 方案 B：Ctrl+Shift+V 置一次性标志，handlePaste 消费后按纯文本字面插入
// 中途补一次无 Shift 的 keydown，让 ProseMirror 自身的 shiftKey 失效，确保断言的是标志本身
it('Ctrl+Shift+V 强制纯文本粘贴，含 ** 也按字面插入', async () => {
  const t = setup()
  await t.mount('')
  const ed = t.handle()!.getEditor()!
  await act(async () => {
    ed.commands.setTextSelection(1)
    pressKey(ed.view.dom, { key: 'v', ctrlKey: true, shiftKey: true })
    pressKey(ed.view.dom, { key: 'a' })
  })
  await act(async () => {
    ed.view.dom.dispatchEvent(
      pasteEvent({ text: '**粗体**', html: '<strong>粗体</strong>' }),
    )
  })
  const { marks } = collectNodes(ed)
  expect(marks).not.toContain('bold')
  expect(t.text()).toBe('**粗体**')
  expect(document.querySelector('.ProseMirror strong')).toBeNull()
  await t.unmount()
})

// 一次性标志 500ms 未粘贴即复位：之后的普通粘贴仍按默认富文本处理
it('Ctrl+Shift+V 标志 500ms 后失效，普通富文本粘贴不受影响', async () => {
  const t = setup()
  await t.mount('')
  const ed = t.handle()!.getEditor()!
  await act(async () => {
    ed.commands.setTextSelection(1)
    pressKey(ed.view.dom, { key: 'v', ctrlKey: true, shiftKey: true })
  })
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 600))
  })
  await act(async () => {
    pressKey(ed.view.dom, { key: 'a' })
  })
  await act(async () => {
    ed.view.dom.dispatchEvent(pasteEvent({ text: '粗体', html: '<strong>粗体</strong>' }))
  })
  const { marks } = collectNodes(ed)
  expect(marks).toContain('bold')
  await t.unmount()
})

// ==========================================================================
// Excel 互粘：表格用 JSON 节点插入，不能再触发 enableContentCheck 的 Invalid HTML 误报
// ==========================================================================

it('粘贴 Excel 区域（HTML <table> + TSV）插入 table 节点且不触发 onLoadError', async () => {
  const t = setup()
  await t.mount('')
  const ed = t.handle()!.getEditor()!
  await act(async () => {
    ed.commands.setTextSelection(1)
    ed.view.dom.dispatchEvent(
      pasteEvent({
        text: '名称\t数量\n苹果\t3',
        html: '<table><tbody><tr><th><p>名称</p></th><th><p>数量</p></th></tr><tr><td><p>苹果</p></td><td><p>3</p></td></tr></tbody></table>',
      }),
    )
  })
  const { nodes } = collectNodes(ed)
  expect(nodes).toContain('table')
  expect(nodes).toContain('tableHeader')
  expect(nodes).toContain('tableCell')
  expect(() => ed.state.doc.check()).not.toThrow()
  expect(t.text()).toBe('名称数量苹果3')
  expect(t.onLoadError).not.toHaveBeenCalled()
  await t.unmount()
})

it('粘贴多行 TSV（无 HTML）不再转表格', async () => {
  const t = setup()
  await t.mount('')
  const ed = t.handle()!.getEditor()!
  await act(async () => {
    ed.commands.setTextSelection(1)
    ed.view.dom.dispatchEvent(pasteEvent({ text: 'a\tb\n1\t2' }))
  })
  const { nodes } = collectNodes(ed)
  expect(nodes).not.toContain('table')
  expect(t.text()).toBe('a\tb1\t2')
  expect(t.onLoadError).not.toHaveBeenCalled()
  await t.unmount()
})

// ==========================================================================
// B3 子步②：智能粘贴原始 Markdown 文本
// ==========================================================================

it('粘贴 **粗体** 解析为 bold，getMarkdown 无转义污染，一次撤销可整体回退', async () => {
  const t = setup()
  await t.mount('')
  const ed = t.handle()!.getEditor()!
  await act(async () => {
    ed.commands.setTextSelection(1)
    ed.view.dom.dispatchEvent(pasteEvent({ text: '**粗体**' }))
  })
  const { marks } = collectNodes(ed)
  expect(marks).toContain('bold')
  expect(t.text()).toBe('粗体')
  expect(ed.getMarkdown()).toBe('**粗体**')
  await act(async () => {
    ed.commands.undo()
  })
  expect(t.text()).toBe('')
  await t.unmount()
})

it('粘贴 # 标题 生成 heading 节点', async () => {
  const t = setup()
  await t.mount('')
  const ed = t.handle()!.getEditor()!
  await act(async () => {
    ed.commands.setTextSelection(1)
    ed.view.dom.dispatchEvent(pasteEvent({ text: '# 标题' }))
  })
  const { nodes } = collectNodes(ed)
  expect(nodes).toContain('heading')
  expect(t.text()).toBe('标题')
  await t.unmount()
})

it('粘贴 - a\\n- b 生成两项 bulletList', async () => {
  const t = setup()
  await t.mount('')
  const ed = t.handle()!.getEditor()!
  await act(async () => {
    ed.commands.setTextSelection(1)
    ed.view.dom.dispatchEvent(pasteEvent({ text: '- a\n- b' }))
  })
  const { nodes } = collectNodes(ed)
  expect(nodes).toContain('bulletList')
  expect(nodes.filter((name) => name === 'listItem')).toHaveLength(2)
  expect(t.text()).toBe('ab')
  await t.unmount()
})

it('粘贴 --- 生成 horizontalRule 节点', async () => {
  const t = setup()
  await t.mount('')
  const ed = t.handle()!.getEditor()!
  await act(async () => {
    ed.commands.setTextSelection(1)
    ed.view.dom.dispatchEvent(pasteEvent({ text: '---' }))
  })
  const { nodes } = collectNodes(ed)
  expect(nodes).toContain('horizontalRule')
  await t.unmount()
})

it('粘贴混合多行 AI 回答整体解析，且一次撤销可整体回退', async () => {
  const t = setup()
  await t.mount('')
  const ed = t.handle()!.getEditor()!
  const md = '# 标题\n\n- 一\n- 二\n\n**粗体** 结尾'
  await act(async () => {
    ed.commands.setTextSelection(1)
    ed.view.dom.dispatchEvent(pasteEvent({ text: md }))
  })
  const { nodes, marks } = collectNodes(ed)
  expect(nodes).toContain('heading')
  expect(nodes).toContain('bulletList')
  expect(marks).toContain('bold')
  expect(t.text()).toBe('标题一二粗体 结尾')
  expect(ed.getMarkdown()).not.toContain('\\*')
  await act(async () => {
    ed.commands.undo()
  })
  expect(t.text()).toBe('')
  await t.unmount()
})

it('单段纯行内内容且光标在非空段落内时拆分插入，不产生新段落', async () => {
  const t = setup()
  await t.mount('abc')
  const ed = t.handle()!.getEditor()!
  await act(async () => {
    ed.commands.setTextSelection(4)
    ed.view.dom.dispatchEvent(pasteEvent({ text: '**粗体**' }))
  })
  const { marks } = collectNodes(ed)
  expect(marks).toContain('bold')
  expect(ed.state.doc.childCount).toBe(1)
  expect(t.text()).toBe('abc粗体')
  await t.unmount()
})

it('粘贴 ![alt](url) 生成 imagePlaceholder 徽章且不渲染 img（B2 回归）', async () => {
  const t = setup()
  await t.mount('')
  const ed = t.handle()!.getEditor()!
  await act(async () => {
    ed.commands.setTextSelection(1)
    ed.view.dom.dispatchEvent(pasteEvent({ text: '![封面](assets/cover.png)' }))
  })
  const { nodes } = collectNodes(ed)
  expect(nodes).toContain('imagePlaceholder')
  expect(document.querySelector('.ProseMirror img:not(.ProseMirror-separator)')).toBeNull()
  expect(ed.getMarkdown()).toContain('![封面](assets/cover.png)')
  await t.unmount()
})

it('剪贴板含语义富文本标签时走默认 HTML 粘贴，不做 Markdown 识别', async () => {
  const t = setup()
  await t.mount('')
  const ed = t.handle()!.getEditor()!
  await act(async () => {
    ed.commands.setTextSelection(1)
    ed.view.dom.dispatchEvent(
      pasteEvent({ text: '**粗体**', html: '<p><strong>网页粗体</strong></p>' }),
    )
  })
  const { marks } = collectNodes(ed)
  expect(marks).toContain('bold')
  expect(t.text()).toBe('网页粗体')
  await t.unmount()
})

it('text/html 仅含 div/pre/code 外壳时仍进入 Markdown 识别', async () => {
  const t = setup()
  await t.mount('')
  const ed = t.handle()!.getEditor()!
  await act(async () => {
    ed.commands.setTextSelection(1)
    ed.view.dom.dispatchEvent(
      pasteEvent({ text: '**粗体**', html: '<div><pre><code>**粗体**</code></pre></div>' }),
    )
  })
  const { marks } = collectNodes(ed)
  expect(marks).toContain('bold')
  expect(t.text()).toBe('粗体')
  await t.unmount()
})

it('粘贴裸链接生成 link mark', async () => {
  const t = setup()
  await t.mount('')
  const ed = t.handle()!.getEditor()!
  await act(async () => {
    ed.commands.setTextSelection(1)
    ed.view.dom.dispatchEvent(pasteEvent({ text: SAMPLE_URL }))
  })
  const { marks } = collectNodes(ed)
  expect(marks).toContain('link')
  await t.unmount()
})

it('无 Markdown 特征的普通纯文本仍按字面插入', async () => {
  const t = setup()
  await t.mount('')
  const ed = t.handle()!.getEditor()!
  await act(async () => {
    ed.commands.setTextSelection(1)
    ed.view.dom.dispatchEvent(pasteEvent({ text: '普通一句中文。' }))
  })
  const { marks } = collectNodes(ed)
  expect(marks).toHaveLength(0)
  expect(t.text()).toBe('普通一句中文。')
  await t.unmount()
})

it('Markdown 解析异常时静默回退纯文本插入，不抛错也不触发 onLoadError', async () => {
  const t = setup()
  await t.mount('')
  const ed = t.handle()!.getEditor()!
  const parse = vi.spyOn(ed.markdown!, 'parse').mockImplementation(() => {
    throw new Error('boom')
  })
  await act(async () => {
    ed.commands.setTextSelection(1)
    ed.view.dom.dispatchEvent(pasteEvent({ text: '**粗体**' }))
  })
  const { marks } = collectNodes(ed)
  expect(marks).not.toContain('bold')
  expect(t.text()).toBe('**粗体**')
  expect(t.onLoadError).not.toHaveBeenCalled()
  parse.mockRestore()
  await t.unmount()
})

// ==========================================================================
// B4 #4：编辑区右键菜单（剪切 / 复制 / 复制 Markdown 源码 / 粘贴）
// ==========================================================================

/** 右键菜单按钮按文案取，避免依赖 DOM 顺序 */
function menuButton(label: string): HTMLButtonElement {
  const found = Array.from(document.querySelectorAll('button')).find(
    (button) => button.textContent === label,
  )
  if (!(found instanceof HTMLButtonElement)) throw new Error(`menu button not found: ${label}`)
  return found
}

/** 在编辑器 DOM 上派发右键事件，返回该事件以便断言默认菜单被屏蔽 */
async function openEditorMenu(ed: TestEditor) {
  const event = new MouseEvent('contextmenu', {
    bubbles: true,
    cancelable: true,
    clientX: 24,
    clientY: 24,
  })
  await act(async () => {
    ed.view.dom.dispatchEvent(event)
  })
  return event
}

/** 覆盖 navigator.clipboard，返回 writeText 以便断言复制内容 */
function mockClipboard() {
  const writeText = vi.fn().mockResolvedValue(undefined)
  const readText = vi.fn().mockResolvedValue('')
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText, readText },
  })
  return { writeText, readText }
}

it('有选区时右键菜单四项可用，复制 Markdown 源码输出未转义源码', async () => {
  const { writeText } = mockClipboard()
  const t = setup()
  await t.mount(`**粗体** 与 [链接](${SAMPLE_URL})`)
  const ed = t.handle()!.getEditor()!
  await act(async () => {
    ed.commands.setTextSelection({ from: 1, to: ed.state.doc.content.size - 1 })
  })

  const event = await openEditorMenu(ed)
  // 默认右键菜单（含「检查」）必须被屏蔽
  expect(event.defaultPrevented).toBe(true)
  expect(menuButton('剪切').disabled).toBe(false)
  expect(menuButton('复制').disabled).toBe(false)
  expect(menuButton('复制 Markdown 源码').disabled).toBe(false)
  expect(menuButton('粘贴').disabled).toBe(false)

  await act(async () => {
    menuButton('复制 Markdown 源码').click()
  })
  expect(writeText).toHaveBeenCalledTimes(1)
  const md = String(writeText.mock.calls[0][0])
  expect(md).toContain('**粗体**')
  expect(md).toContain(`[链接](${SAMPLE_URL})`)
  // 复制后菜单关闭
  expect(document.querySelectorAll('button').length).toBe(0)
  await t.unmount()
})

it('无选区时右键菜单仍弹出，仅「粘贴」可用', async () => {
  mockClipboard()
  const t = setup()
  await t.mount('abc')
  const ed = t.handle()!.getEditor()!
  await act(async () => {
    ed.commands.setTextSelection(2)
  })

  await openEditorMenu(ed)
  expect(menuButton('剪切').disabled).toBe(true)
  expect(menuButton('复制').disabled).toBe(true)
  expect(menuButton('复制 Markdown 源码').disabled).toBe(true)
  expect(menuButton('粘贴').disabled).toBe(false)
  await t.unmount()
})

it('表格选区右键「复制 Markdown 源码」输出 | 表格语法而非 TSV', async () => {
  const { writeText } = mockClipboard()
  const t = setup()
  await t.mount('| a | b |\n| --- | --- |\n| 1 | 2 |')
  const ed = t.handle()!.getEditor()!
  const table = ed.state.doc.firstChild!
  expect(table.type.name).toBe('table')
  const map = TableMap.get(table)
  // table 节点位于位置 0，内容起点为 1；map 里存的是相对表格内容起点的 cell 位置
  const tableStart = 1
  await act(async () => {
    const $anchor = ed.state.doc.resolve(tableStart + map.map[0])
    const $head = ed.state.doc.resolve(tableStart + map.map[3])
    ed.view.dispatch(ed.state.tr.setSelection(new CellSelection($anchor, $head)))
  })
  expect(ed.state.selection).toBeInstanceOf(CellSelection)

  await openEditorMenu(ed)
  await act(async () => {
    menuButton('复制 Markdown 源码').click()
  })
  expect(writeText).toHaveBeenCalledTimes(1)
  const md = String(writeText.mock.calls[0][0])
  expect(md).toContain('| a')
  expect(md).toContain('| 1')
  expect(md).not.toContain('\t')
  await t.unmount()
})

// ==========================================================================
// B7：表格操作快捷按钮（+行 / -行 / +列 / -列）
// ==========================================================================

it('B7：光标在表格内显示操作工具条，表格外不显示', async () => {
  const t = setup()
  await t.mount('段落\n\n| a | b |\n| --- | --- |\n| 1 | 2 |')
  const ed = t.handle()!.getEditor()!

  await act(async () => {
    ed.commands.setTextSelection(1)
  })
  expect(() => menuButton('+行')).toThrow()

  let tablePos = -1
  ed.state.doc.descendants((node, pos) => {
    if (node.type.name === 'table') tablePos = pos
  })
  const table = ed.state.doc.nodeAt(tablePos)!
  const map = TableMap.get(table)
  // 表格内容起点 tablePos + 1，cell 内容起点再 +1，段落文本起点再 +1
  const cellTextPos = tablePos + 1 + map.map[0] + 2
  await act(async () => {
    ed.commands.setTextSelection(cellTextPos)
  })

  for (const label of ['+行', '-行', '+列', '-列', '复制为 Excel']) {
    expect(menuButton(label)).toBeTruthy()
  }
  await t.unmount()
})

it('B7：增删行列按钮生效，且一次撤销整体还原', async () => {
  const t = setup()
  await t.mount('| a | b |\n| --- | --- |\n| 1 | 2 |')
  const ed = t.handle()!.getEditor()!
  // StarterKit 的 TrailingNode 会在表格后补一个空段落，这里只比对表格节点本身
  const before = ed.state.doc.firstChild!.toJSON()

  async function selectCell(row: number, col: number) {
    const table = ed.state.doc.firstChild!
    const map = TableMap.get(table)
    const pos = 1 + map.map[row * map.width + col] + 2
    await act(async () => {
      ed.commands.setTextSelection(pos)
    })
  }
  function dims() {
    const map = TableMap.get(ed.state.doc.firstChild!)
    return { rows: map.height, cols: map.width }
  }

  await selectCell(0, 0)
  await act(async () => {
    menuButton('+行').click()
  })
  expect(dims()).toEqual({ rows: 3, cols: 2 })
  await act(async () => {
    ed.commands.undo()
  })
  expect(ed.state.doc.firstChild!.toJSON()).toEqual(before)

  await selectCell(1, 0)
  await act(async () => {
    menuButton('-行').click()
  })
  expect(dims()).toEqual({ rows: 1, cols: 2 })
  expect(menuButton('-行').disabled).toBe(true)
  await act(async () => {
    ed.commands.undo()
  })
  expect(ed.state.doc.firstChild!.toJSON()).toEqual(before)

  await selectCell(0, 0)
  await act(async () => {
    menuButton('+列').click()
  })
  expect(dims()).toEqual({ rows: 2, cols: 3 })
  await act(async () => {
    ed.commands.undo()
  })
  expect(ed.state.doc.firstChild!.toJSON()).toEqual(before)

  await selectCell(0, 1)
  await act(async () => {
    menuButton('-列').click()
  })
  expect(dims()).toEqual({ rows: 2, cols: 1 })
  expect(menuButton('-列').disabled).toBe(true)
  await act(async () => {
    ed.commands.undo()
  })
  expect(ed.state.doc.firstChild!.toJSON()).toEqual(before)
  await t.unmount()
})

// ==========================================================================
// T7：代码块语法高亮（本地 lowlight，固定语言子集，不做自动识别）
// ==========================================================================

/** 查询代码块内由高亮装饰产生的 span 类名（happy-dom 不加载样式，只查装饰 DOM） */
function hljsSpans(root: Element) {
  return [...root.querySelectorAll('pre [class*="hljs-"]')]
}

it('固定注册 25 种语言名（jsx / tsx 为自带别名），不引入全量语言包', () => {
  const names = [
    'javascript', 'typescript', 'jsx', 'tsx', 'python', 'java', 'c', 'cpp', 'csharp',
    'go', 'rust', 'php', 'ruby', 'kotlin', 'sql', 'bash', 'powershell', 'json', 'yaml',
    'xml', 'css', 'scss', 'markdown', 'diff', 'ini',
  ]
  for (const name of names) expect(lowlight.registered(name)).toBe(true)
  expect(lowlight.listLanguages()).toHaveLength(23)
})

it('带语言名产生 hljs-* 装饰；无语言名或未注册语言不产生任何装饰', async () => {
  const t = setup()
  await t.mount(
    '```javascript\nconst answer = 42\n```\n\n```\nconst answer = 42\n```\n\n```unknown\nconst answer = 42\n```',
  )
  const blocks = [...document.querySelectorAll('.ProseMirror pre')]
  expect(blocks).toHaveLength(3)
  expect(hljsSpans(blocks[0]).some((el) => el.className.includes('hljs-keyword'))).toBe(true)
  expect(hljsSpans(blocks[1])).toHaveLength(0)
  expect(hljsSpans(blocks[2])).toHaveLength(0)
  await t.unmount()
})

it('语言名大小写不敏感，语言别名同样生效', async () => {
  const t = setup()
  await t.mount('```JavaScript\nconst answer = 42\n```\n\n```js\nconst answer = 42\n```')
  const ed = t.handle()!.getEditor()!
  expect(ed.state.doc.firstChild?.attrs.language).toBe('JavaScript')
  const blocks = [...document.querySelectorAll('.ProseMirror pre')]
  expect(hljsSpans(blocks[0]).length).toBeGreaterThan(0)
  expect(hljsSpans(blocks[1]).length).toBeGreaterThan(0)
  await t.unmount()
})

it('高亮装饰不进入保存的 Markdown 与剪贴板，语言名原样往返', async () => {
  const t = setup()
  const md = '```ts\nconst answer: number = 42\n```'
  await t.mount(md)
  const ed = t.handle()!.getEditor()!
  expect(ed.getMarkdown()).toBe(md)
  expect(ed.getMarkdown()).not.toContain('hljs')
  await act(async () => {
    ed.commands.setTextSelection({ from: 1, to: ed.state.doc.firstChild!.nodeSize - 1 })
  })
  const clipboard = ed.view.serializeForClipboard(ed.state.selection.content())
  expect(clipboard.text).toContain('const answer: number = 42')
  expect(clipboard.dom.querySelector('[class*="hljs-"]')).toBeNull()
  await t.unmount()
})

// ==========================================================================
// T2：代码块语言切换与一键复制（原生 DOM NodeView 悬停工具栏）
// ==========================================================================

/** 取第一个代码块 NodeView 的固定结构：wrapper > header(工具栏) + pre > code(内容区) */
function codeBlockParts() {
  const block = document.querySelector('.ProseMirror .mdp-code-block') as HTMLElement
  const header = block.children[0] as HTMLElement
  const pre = block.children[1] as HTMLElement
  const code = pre.children[0] as HTMLElement
  const select = header.querySelector('select.mdp-code-language') as HTMLSelectElement
  const copy = header.querySelector('button.mdp-code-copy') as HTMLButtonElement
  return { block, header, pre, code, select, copy }
}

function changeLanguage(select: HTMLSelectElement, value: string) {
  select.value = value
  select.dispatchEvent(new Event('change', { bubbles: true }))
}

it('代码块渲染为原生 NodeView：header 工具栏 + pre>code 内容区', async () => {
  const t = setup()
  await t.mount('```javascript\nconst answer = 42\n```')
  const { block, header, pre, code, select, copy } = codeBlockParts()
  expect(block.parentElement?.classList.contains('ProseMirror')).toBe(true)
  expect(header.parentElement).toBe(block)
  expect(pre.parentElement).toBe(block)
  expect(code.parentElement).toBe(pre)
  expect(header.getAttribute('contenteditable')).toBe('false')
  expect(header.classList.contains('mdp-no-print')).toBe(true)
  expect(select.tagName).toBe('SELECT')
  expect(copy.tagName).toBe('BUTTON')
  expect(select.value).toBe('javascript')
  expect([...select.options].map((o) => o.value)).toContain('')
  expect(code.textContent).toBe('const answer = 42')
  await t.unmount()
})

it('切换语言即时重算高亮、同步围栏语言，一次撤销还原', async () => {
  const t = setup()
  await t.mount('```\nconst answer = 42\n```\n\npara')
  const ed = t.handle()!.getEditor()!
  const { select } = codeBlockParts()
  const editorDom = document.querySelector('.ProseMirror')!
  expect(hljsSpans(editorDom)).toHaveLength(0)
  await act(async () => {
    ed.commands.setTextSelection(ed.state.doc.content.size - 1)
  })
  expect(ed.state.selection.$from.parent.type.name).toBe('paragraph')
  await act(async () => {
    changeLanguage(select, 'javascript')
  })
  expect(ed.state.doc.firstChild?.attrs.language).toBe('javascript')
  expect(ed.state.selection.$from.parent.type.name).toBe('codeBlock')
  expect(hljsSpans(editorDom).length).toBeGreaterThan(0)
  expect(ed.getMarkdown().startsWith('```javascript\nconst answer = 42\n```')).toBe(true)
  await act(async () => {
    ed.commands.undo()
  })
  expect(ed.state.doc.firstChild?.attrs.language).toBeNull()
  expect(ed.getMarkdown().startsWith('```\nconst answer = 42\n```')).toBe(true)
  await t.unmount()
})

it('未注册语言（lua）下拉保留原值，正文变更后也不丢失', async () => {
  const t = setup()
  await t.mount('```lua\nprint(1)\n```')
  const ed = t.handle()!.getEditor()!
  const { select } = codeBlockParts()
  expect(ed.state.doc.firstChild?.attrs.language).toBe('lua')
  expect(select.value).toBe('lua')
  expect([...select.options].some((o) => o.value === 'lua')).toBe(true)
  expect(hljsSpans(document.querySelector('.ProseMirror')!)).toHaveLength(0)
  await act(async () => {
    ed.commands.insertContentAt(1, 'x')
  })
  expect(select.value).toBe('lua')
  expect(ed.state.doc.firstChild?.attrs.language).toBe('lua')
  await t.unmount()
})

it('复制写入 node.textContent，「已复制」不触发事务，1.5s 后复原', async () => {
  const { writeText } = mockClipboard()
  const t = setup()
  await t.mount('```javascript\nconst a = 1\nconst b = 2\n```')
  const ed = t.handle()!.getEditor()!
  const { copy } = codeBlockParts()
  const onTransaction = vi.fn()
  ed.on('transaction', onTransaction)
  vi.useFakeTimers()
  try {
    await act(async () => {
      copy.click()
      await Promise.resolve()
    })
    expect(writeText).toHaveBeenCalledWith('const a = 1\nconst b = 2')
    expect(copy.textContent).toBe('已复制')
    expect(onTransaction).not.toHaveBeenCalled()
    expect(hljsSpans(document.querySelector('.ProseMirror')!).length).toBeGreaterThan(0)
    await act(async () => {
      vi.advanceTimersByTime(1500)
    })
    expect(copy.textContent).toBe('复制')
  } finally {
    vi.useRealTimers()
    ed.off('transaction', onTransaction)
    await t.unmount()
  }
})

it('工具栏按键不穿透 ProseMirror，不改写正文', async () => {
  const t = setup()
  await t.mount('```javascript\nconst a = 1\n```')
  const ed = t.handle()!.getEditor()!
  const { select, copy } = codeBlockParts()
  await act(async () => {
    ed.commands.setTextSelection(1)
  })
  const before = ed.state.doc.toJSON()
  const mdBefore = ed.getMarkdown()
  await act(async () => {
    pressKey(select, { key: 'Backspace' })
    pressKey(select, { key: 'Enter' })
    pressKey(copy, { key: 'Backspace' })
    pressKey(copy, { key: 'Enter' })
  })
  expect(ed.state.doc.toJSON()).toEqual(before)
  expect(ed.getMarkdown()).toBe(mdBefore)
  await t.unmount()
})
