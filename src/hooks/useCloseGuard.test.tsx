// @vitest-environment happy-dom
import { act, useEffect } from 'react'
import type { MutableRefObject } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  FORCE_EXIT_DELAY_MS,
  countUnsavedTabs,
  useCloseGuard,
} from './useCloseGuard'
import type { CloseGuardApi, CloseGuardOptions } from './useCloseGuard'

const tauri = vi.hoisted(() => ({
  handlers: [] as ((event: { preventDefault: () => void }) => void)[],
  destroy: vi.fn(async () => {}),
  unlisten: vi.fn(),
}))

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    onCloseRequested: async (handler: (event: { preventDefault: () => void }) => void) => {
      tauri.handlers.push(handler)
      return tauri.unlisten
    },
    destroy: tauri.destroy,
  }),
}))

function Harness({
  options,
  apiRef,
}: {
  options: CloseGuardOptions
  apiRef: MutableRefObject<CloseGuardApi | null>
}) {
  const api = useCloseGuard(options)
  useEffect(() => {
    apiRef.current = api
  })
  return (
    <div>
      {api.forceExitVisible ? '强制退出可见' : '无强退入口'}
      {api.closePending ? '·处理中' : ''}
    </div>
  )
}

let host: HTMLElement
let root: ReturnType<typeof createRoot>
let apiRef: MutableRefObject<CloseGuardApi | null>

async function mount(options: CloseGuardOptions) {
  await act(async () => {
    root.render(<Harness options={options} apiRef={apiRef} />)
  })
  // onCloseRequested 返回 Promise：等监听真正登记完成
  for (let i = 0; i < 3; i++) {
    await act(async () => {})
  }
}

/** 触发一次关闭请求，返回被拦截的事件对象 */
function fireClose() {
  const event = { preventDefault: vi.fn() }
  act(() => {
    tauri.handlers.at(-1)!(event)
  })
  return event
}

/** 等待请求内的异步链（确认 / 销毁）落地 */
async function settle() {
  for (let i = 0; i < 5; i++) {
    await act(async () => {})
  }
}

beforeEach(() => {
  ;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  document.body.innerHTML = ''
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  apiRef = { current: null }
  tauri.handlers.length = 0
  tauri.destroy.mockClear()
  tauri.unlisten.mockClear()
})

afterEach(async () => {
  await act(async () => {
    root.unmount()
  })
  vi.useRealTimers()
})

describe('countUnsavedTabs（关闭判定）', () => {
  it('按 dirty 统计需要确认的标签数', () => {
    expect(countUnsavedTabs([])).toBe(0)
    expect(countUnsavedTabs([{ dirty: false }, { dirty: false }])).toBe(0)
    expect(countUnsavedTabs([{ dirty: true }, { dirty: false }, { dirty: true }])).toBe(2)
  })
})

describe('useCloseGuard', () => {
  it('关闭事件在任何 await 之前同步 preventDefault', async () => {
    let release: (value: boolean) => void = () => {}
    await mount({
      resolveClose: () => new Promise<boolean>((resolve) => {
        release = resolve
      }),
    })
    const event = fireClose()
    // 确认还没裁决，窗口就已经被同步拦住
    expect(event.preventDefault).toHaveBeenCalledTimes(1)
    expect(tauri.destroy).not.toHaveBeenCalled()
    await act(async () => {
      release(true)
    })
    await settle()
    expect(tauri.destroy).toHaveBeenCalledTimes(1)
  })

  it('取消关闭：不销毁窗口、不启动强退计时，可再次发起关闭', async () => {
    vi.useFakeTimers()
    const resolveClose = vi.fn(async () => false)
    await mount({ resolveClose })
    fireClose()
    await settle()
    expect(resolveClose).toHaveBeenCalledTimes(1)
    expect(tauri.destroy).not.toHaveBeenCalled()
    await act(async () => {
      vi.advanceTimersByTime(FORCE_EXIT_DELAY_MS + 100)
    })
    expect(host.textContent).toContain('无强退入口')
    // 取消之后再次关闭仍然生效
    resolveClose.mockResolvedValueOnce(true)
    fireClose()
    await settle()
    expect(tauri.destroy).toHaveBeenCalledTimes(1)
  })

  it('确认后 3 秒仍未退出：出现「强制退出」，点击再次销毁窗口', async () => {
    vi.useFakeTimers()
    await mount({ resolveClose: async () => true })
    fireClose()
    await settle()
    expect(tauri.destroy).toHaveBeenCalledTimes(1)
    expect(host.textContent).toContain('无强退入口')
    await act(async () => {
      vi.advanceTimersByTime(FORCE_EXIT_DELAY_MS)
    })
    expect(host.textContent).toContain('强制退出可见')
    await act(async () => {
      await apiRef.current!.forceExit()
    })
    expect(tauri.destroy).toHaveBeenCalledTimes(2)
    expect(host.textContent).toContain('无强退入口')
  })

  it('卸载时清除强退计时器与关闭监听', async () => {
    vi.useFakeTimers()
    await mount({ resolveClose: async () => true })
    fireClose()
    await settle()
    // 计时器在跑：未卸载时应当能弹出强退入口
    expect(vi.getTimerCount()).toBeGreaterThan(0)
    await act(async () => {
      root.unmount()
    })
    expect(tauri.unlisten).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('并发关闭请求只处理一次（关闭事件与后端退出事件去重）', async () => {
    let release: (value: boolean) => void = () => {}
    const resolveClose = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          release = resolve
        }),
    )
    await mount({ resolveClose })
    fireClose()
    await act(async () => {
      await apiRef.current!.requestClose()
    })
    expect(resolveClose).toHaveBeenCalledTimes(1)
    await act(async () => {
      release(true)
    })
    await settle()
    expect(tauri.destroy).toHaveBeenCalledTimes(1)
  })

  // B1-5 回归：取消关闭后 busy 必须立即复位，紧接着的下一次关闭不能被吞掉
  it('取消后 busy 立即复位：紧接着再关闭仍会重新裁决', async () => {
    const resolveClose = vi.fn(async () => false)
    await mount({ resolveClose })
    await act(async () => {
      await apiRef.current!.requestClose()
    })
    expect(resolveClose).toHaveBeenCalledTimes(1)
    // 返回时已退出 busy 态，快捷键等不应继续被短路
    expect(host.textContent).not.toContain('处理中')
    fireClose()
    await settle()
    expect(resolveClose).toHaveBeenCalledTimes(2)
    expect(tauri.destroy).not.toHaveBeenCalled()
  })
})
