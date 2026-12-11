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
        />
      </StrictMode>,
    )
  return {
    render,
    onChange,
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
