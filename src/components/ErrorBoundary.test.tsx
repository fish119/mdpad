// @vitest-environment happy-dom
import { act, StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Mock } from 'vitest'
import { ErrorBoundary } from './ErrorBoundary'

/** 可切换的崩溃源：模拟渲染期异常 */
let shouldThrow = true

function Bomb() {
  if (shouldThrow) throw new Error('B1-inject')
  return <p>三栏界面已恢复</p>
}

let host: HTMLElement
let root: ReturnType<typeof createRoot>
let reload: Mock<() => void>

function renderTree() {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => {
    root.render(
      <StrictMode>
        <ErrorBoundary>
          <Bomb />
        </ErrorBoundary>
      </StrictMode>,
    )
  })
}

async function unmountTree() {
  await act(async () => {
    root.unmount()
  })
  host.remove()
}

beforeEach(() => {
  ;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  shouldThrow = true
  window.sessionStorage.clear()
  document.body.innerHTML = ''
  reload = vi.fn<() => void>()
  vi.spyOn(window.location, 'reload').mockImplementation(() => reload())
  // React 捕获异常后仍会向控制台打印堆栈，测试里静音
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(async () => {
  await unmountTree()
  vi.restoreAllMocks()
})

describe('ErrorBoundary', () => {
  it('捕获渲染异常：显示兜底页与错误摘要，不白屏', () => {
    renderTree()
    expect(host.textContent).toContain('界面渲染出错')
    expect(host.textContent).toContain('B1-inject')
    const button = [...host.querySelectorAll('button')].find((b) => b.textContent === '重新加载')
    expect(button).toBeDefined()
    // 兜底页顶替了崩溃的子树，而不是空白
    expect(host.textContent).not.toContain('三栏界面已恢复')
  })

  it('点击「重新加载」触发页面重载', () => {
    renderTree()
    const button = [...host.querySelectorAll('button')].find((b) => b.textContent === '重新加载')
    act(() => {
      button!.click()
    })
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('同一异常会话内二次崩溃：降级为静态提示，不再给重新加载按钮', async () => {
    renderTree()
    const button = [...host.querySelectorAll('button')].find((b) => b.textContent === '重新加载')
    act(() => {
      button!.click()
    })
    await unmountTree()
    // 重载后仍是同一异常：重新挂载应直接降级，避免无限重载循环
    renderTree()
    expect(host.textContent).toContain('重新加载后仍出现同样的错误')
    expect([...host.querySelectorAll('button')].some((b) => b.textContent === '重新加载')).toBe(false)
  })

  it('异常消失后正常渲染，并清掉重载标记', async () => {
    renderTree()
    const button = [...host.querySelectorAll('button')].find((b) => b.textContent === '重新加载')
    act(() => {
      button!.click()
    })
    await unmountTree()
    shouldThrow = false
    renderTree()
    expect(host.textContent).toContain('三栏界面已恢复')
    expect(window.sessionStorage.getItem('mdpad.errorBoundary.reloadAttempted')).toBeNull()
  })
})
