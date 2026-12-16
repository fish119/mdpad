// @vitest-environment happy-dom
import { act, StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Mock } from 'vitest'

/** 兜底页接管的 Tauri 通道：捕获关闭回调、退出事件与销毁调用 */
const tauri = vi.hoisted(() => ({
  closeHandlers: [] as ((event: { preventDefault: () => void }) => void)[],
  destroy: vi.fn(async () => {}),
  unlistenClose: vi.fn(),
  eventListeners: {} as Record<string, () => void>,
  unlistenEvent: vi.fn(),
  listenCount: 0,
}))

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    onCloseRequested: async (handler: (event: { preventDefault: () => void }) => void) => {
      tauri.closeHandlers.push(handler)
      return tauri.unlistenClose
    },
    destroy: tauri.destroy,
  }),
}))

vi.mock('@tauri-apps/api/event', () => ({
  listen: async (name: string, handler: () => void) => {
    tauri.listenCount += 1
    tauri.eventListeners[name] = handler
    return tauri.unlistenEvent
  },
}))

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

/** 等待兜底页里异步登记的关闭通道就绪 */
async function flush() {
  for (let i = 0; i < 3; i++) {
    await act(async () => {})
  }
}

async function unmountTree() {
  await act(async () => {
    root.unmount()
  })
  host.remove()
}

function findButton(text: string) {
  return [...host.querySelectorAll('button')].find((b) => b.textContent === text)
}

beforeEach(() => {
  ;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  shouldThrow = true
  window.sessionStorage.clear()
  document.body.innerHTML = ''
  tauri.closeHandlers.length = 0
  tauri.destroy.mockClear()
  tauri.unlistenClose.mockClear()
  tauri.unlistenEvent.mockClear()
  tauri.listenCount = 0
  for (const key of Object.keys(tauri.eventListeners)) delete tauri.eventListeners[key]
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
    expect(findButton('重新加载')).toBeDefined()
    // 崩溃态的逃生出口必须始终可见
    expect(findButton('强制关闭应用')).toBeDefined()
    // 兜底页顶替了崩溃的子树，而不是空白
    expect(host.textContent).not.toContain('三栏界面已恢复')
  })

  it('点击「重新加载」触发页面重载', () => {
    renderTree()
    act(() => {
      findButton('重新加载')!.click()
    })
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('同一异常会话内二次崩溃：降级为静态提示，不再给重新加载按钮', async () => {
    renderTree()
    act(() => {
      findButton('重新加载')!.click()
    })
    await unmountTree()
    // 重载后仍是同一异常：重新挂载应直接降级，避免无限重载循环
    renderTree()
    expect(host.textContent).toContain('重新加载后仍出现同样的错误')
    expect(findButton('重新加载')).toBeUndefined()
    // 降级后仍保留强制关闭入口
    expect(findButton('强制关闭应用')).toBeDefined()
  })

  it('异常消失后正常渲染，并清掉重载标记', async () => {
    renderTree()
    act(() => {
      findButton('重新加载')!.click()
    })
    await unmountTree()
    shouldThrow = false
    renderTree()
    expect(host.textContent).toContain('三栏界面已恢复')
    expect(window.sessionStorage.getItem('mdpad.errorBoundary.reloadAttempted')).toBeNull()
  })
})

describe('FallbackView 崩溃态关闭通道', () => {
  it('「强制关闭应用」按钮销毁窗口', async () => {
    renderTree()
    await flush()
    await act(async () => {
      findButton('强制关闭应用')!.click()
    })
    expect(tauri.destroy).toHaveBeenCalledTimes(1)
  })

  it('点右上角 X：onCloseRequested 同步拦截后销毁窗口', async () => {
    renderTree()
    await flush()
    const event = { preventDefault: vi.fn() }
    act(() => {
      tauri.closeHandlers.at(-1)!(event)
    })
    expect(event.preventDefault).toHaveBeenCalledTimes(1)
    await flush()
    expect(tauri.destroy).toHaveBeenCalledTimes(1)
  })

  it('后端 app:exit-requested 也能销毁窗口', async () => {
    renderTree()
    await flush()
    expect(tauri.eventListeners['app:exit-requested']).toBeDefined()
    await act(async () => {
      tauri.eventListeners['app:exit-requested']!()
    })
    expect(tauri.destroy).toHaveBeenCalledTimes(1)
  })

  it('重复触发（按钮 + 关闭请求 + 退出事件）只销毁一次', async () => {
    renderTree()
    await flush()
    const event = { preventDefault: vi.fn() }
    await act(async () => {
      findButton('强制关闭应用')!.click()
      tauri.closeHandlers.at(-1)!(event)
      tauri.eventListeners['app:exit-requested']!()
    })
    expect(event.preventDefault).toHaveBeenCalledTimes(1)
    expect(tauri.destroy).toHaveBeenCalledTimes(1)
  })

  it('兜底页卸载时注销两条关闭通道', async () => {
    renderTree()
    await flush()
    await unmountTree()
    await flush()
    // StrictMode 下 effect 会挂载两次：每次注册都必须有对应的 unlisten
    expect(tauri.closeHandlers.length).toBeGreaterThan(0)
    expect(tauri.unlistenClose).toHaveBeenCalledTimes(tauri.closeHandlers.length)
    expect(tauri.unlistenEvent).toHaveBeenCalledTimes(tauri.listenCount)
  })
})
