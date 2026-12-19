// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { TreeNode } from '../types'
import { QuickOpenDialog } from './QuickOpenDialog'

let host: HTMLElement
let root: ReturnType<typeof createRoot>

beforeEach(() => {
  ;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
    true
  document.body.innerHTML = ''
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => {
    root.unmount()
  })
})

function file(name: string, dir = 'E:\\ws'): TreeNode {
  return { name, path: `${dir}\\${name}`, isDir: false }
}

const TREES: Record<string, TreeNode[]> = {
  'E:\\ws': [file('c.md'), file('a.md'), file('b.md')],
}

interface Handlers {
  onOpen: ReturnType<typeof vi.fn>
  onClose: ReturnType<typeof vi.fn>
}

async function renderDialog(trees: Record<string, TreeNode[]> = TREES): Promise<Handlers> {
  const onOpen = vi.fn()
  const onClose = vi.fn()
  await act(async () => {
    root.render(<QuickOpenDialog trees={trees} onOpen={onOpen} onClose={onClose} />)
  })
  return { onOpen, onClose }
}

function getInput(): HTMLInputElement {
  return host.querySelector('input')!
}

async function typeQuery(value: string) {
  const input = getInput()
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  await act(async () => {
    setter.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

function keydown(target: EventTarget, key: string, init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent('keydown', {
    key,
    bubbles: true,
    cancelable: true,
    ...init,
  })
  target.dispatchEvent(event)
  return event
}

function selected(): string {
  return host.querySelector('[role=option][aria-selected=true]')?.textContent ?? ''
}

function optionPaths(): string[] {
  return [...host.querySelectorAll('[role=option]')].map(
    (el) => el.querySelector('span')?.textContent ?? '',
  )
}

it('打开后输入框自动聚焦', async () => {
  await renderDialog()
  expect(document.activeElement).toBe(getInput())
})

it('Enter 调用打开回调一次且带正确 path，并关闭弹窗', async () => {
  const { onOpen, onClose } = await renderDialog()
  expect(selected()).toContain('a.md')
  await act(async () => {
    keydown(getInput(), 'Enter')
  })
  expect(onOpen).toHaveBeenCalledTimes(1)
  expect(onOpen).toHaveBeenCalledWith('E:\\ws\\a.md')
  expect(onClose).toHaveBeenCalledTimes(1)
})

it('↑↓ 循环移动高亮', async () => {
  const { onOpen } = await renderDialog()
  // 初始在第一条 a.md
  expect(selected()).toContain('a.md')
  await act(async () => {
    keydown(getInput(), 'ArrowDown')
  })
  expect(selected()).toContain('b.md')
  await act(async () => {
    keydown(getInput(), 'ArrowDown')
  })
  expect(selected()).toContain('c.md')
  // 末条向下循环到第一条
  await act(async () => {
    keydown(getInput(), 'ArrowDown')
  })
  expect(selected()).toContain('a.md')
  // 第一条向上循环到末条
  await act(async () => {
    keydown(getInput(), 'ArrowUp')
  })
  expect(selected()).toContain('c.md')
  await act(async () => {
    keydown(getInput(), 'Enter')
  })
  expect(onOpen).toHaveBeenCalledTimes(1)
  expect(onOpen).toHaveBeenCalledWith('E:\\ws\\c.md')
})

it('Esc 关闭弹窗', async () => {
  const { onClose } = await renderDialog()
  await act(async () => {
    keydown(getInput(), 'Escape')
  })
  expect(onClose).toHaveBeenCalledTimes(1)
})

it('点击遮罩关闭弹窗，点击弹窗内部不关闭', async () => {
  const { onOpen, onClose } = await renderDialog()
  const overlay = host.firstElementChild as HTMLElement
  await act(async () => {
    getInput().dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
  })
  expect(onClose).not.toHaveBeenCalled()
  await act(async () => {
    overlay.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
  })
  expect(onClose).toHaveBeenCalledTimes(1)
  expect(onOpen).not.toHaveBeenCalled()
})

it('输入过滤与无结果空态', async () => {
  const { onOpen } = await renderDialog()
  await typeQuery('B')
  expect(optionPaths()).toEqual(['b.md'])
  await typeQuery('不存在')
  expect(host.querySelectorAll('[role=option]')).toHaveLength(0)
  expect(host.textContent).toContain('未找到匹配的文件')
  // 无结果时 Enter 不触发打开
  await act(async () => {
    keydown(getInput(), 'Enter')
  })
  expect(onOpen).not.toHaveBeenCalled()
})

it('超过 50 条时显示截断提示，且只渲染 50 条', async () => {
  const many: Record<string, TreeNode[]> = {
    'E:\\ws': Array.from({ length: 60 }, (_, i) =>
      file(`file-${String(i).padStart(2, '0')}.md`),
    ),
  }
  await renderDialog(many)
  expect(host.querySelectorAll('[role=option]')).toHaveLength(50)
  expect(host.textContent).toContain('仅显示前 50 条，请输入更多字符')
  // 输入更多字符缩小范围后提示消失
  await typeQuery('file-59')
  expect(host.querySelectorAll('[role=option]')).toHaveLength(1)
  expect(host.textContent).not.toContain('仅显示前 50 条，请输入更多字符')
})

it('点击列表项打开对应文件', async () => {
  const { onOpen, onClose } = await renderDialog()
  const options = [...host.querySelectorAll<HTMLElement>('[role=option]')]
  await act(async () => {
    options[1].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
    options[1].click()
  })
  expect(onOpen).toHaveBeenCalledTimes(1)
  expect(onOpen).toHaveBeenCalledWith('E:\\ws\\b.md')
  expect(onClose).toHaveBeenCalledTimes(1)
})

it('弹窗内按键不继续冒泡到 window（不外泄）', async () => {
  await renderDialog()
  const leaked = vi.fn()
  window.addEventListener('keydown', leaked)
  try {
    await act(async () => {
      keydown(getInput(), 'Enter')
    })
  } finally {
    window.removeEventListener('keydown', leaked)
  }
  // 注意：window 捕获监听仍会先于弹窗执行，这里验证的是冒泡阶段不再触达
  expect(leaked).toHaveBeenCalledTimes(0)
})
