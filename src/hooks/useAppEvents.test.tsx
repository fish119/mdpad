// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Workspace } from '../types'
import { useAppEvents } from './useAppEvents'
import type { AppEventsDeps } from './useAppEvents'

type EventHandler = (event: { payload: unknown }) => void
type DropHandler = (event: { payload: { type: string; paths?: string[] } }) => void

const tauri = vi.hoisted(() => ({
  handlers: new Map<string, EventHandler>(),
  listenCalls: [] as string[],
  unlisteners: [] as ReturnType<typeof vi.fn>[],
  dropHandler: null as DropHandler | null,
}))

vi.mock('@tauri-apps/api/event', () => ({
  listen: async (event: string, handler: EventHandler) => {
    tauri.listenCalls.push(event)
    tauri.handlers.set(event, handler)
    const unlisten = vi.fn()
    tauri.unlisteners.push(unlisten)
    return unlisten
  },
}))

vi.mock('@tauri-apps/api/webview', () => ({
  getCurrentWebview: () => ({
    onDragDropEvent: async (handler: DropHandler) => {
      tauri.dropHandler = handler
      const unlisten = vi.fn()
      tauri.unlisteners.push(unlisten)
      return unlisten
    },
  }),
}))

function createDeps(overrides: Partial<AppEventsDeps> = {}): AppEventsDeps {
  return {
    openOrFocus: vi.fn(async (_path: string) => {}),
    handleExternalFileChange: vi.fn(async (_path: string) => {}),
    handlePathRemoved: vi.fn(async (_path: string) => {}),
    handleExitRequest: vi.fn(),
    refreshAll: vi.fn(async (_list: Workspace[]) => {}),
    workspacesRef: { current: [{ path: 'E:\\docs', name: 'docs' }] },
    queueOpenFile: vi.fn((_path: string) => {}),
    ...overrides,
  }
}

function Harness({ deps }: { deps: AppEventsDeps }) {
  useAppEvents(deps)
  return null
}

let host: HTMLElement
let root: ReturnType<typeof createRoot>

async function mount(deps: AppEventsDeps) {
  await act(async () => {
    root.render(<Harness deps={deps} />)
  })
  // listen / onDragDropEvent 均为异步登记，等监听全部落地
  for (let i = 0; i < 5; i++) {
    await act(async () => {})
  }
}

function trigger(event: string, payload?: unknown) {
  act(() => {
    tauri.handlers.get(event)!({ payload })
  })
}

beforeEach(() => {
  ;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  document.body.innerHTML = ''
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  tauri.handlers.clear()
  tauri.listenCalls.length = 0
  tauri.unlisteners.length = 0
  tauri.dropHandler = null
})

afterEach(async () => {
  await act(async () => {
    root.unmount()
  })
  vi.useRealTimers()
})

describe('useAppEvents 单一 ref 轨道（§9.1-a）', () => {
  it('只订阅一次，重渲染后事件仍调用最新依赖实现', async () => {
    const first = createDeps()
    await mount(first)
    expect([...tauri.listenCalls].sort()).toEqual([
      'app:exit-requested',
      'fs://file-changed',
      'fs://path-removed',
      'fs://tree-changed',
      'open-external-file',
    ])
    expect(tauri.unlisteners).toHaveLength(6)

    const second = createDeps()
    await act(async () => {
      root.render(<Harness deps={second} />)
    })
    await act(async () => {})
    // 重渲染不得重复订阅
    expect(tauri.listenCalls).toHaveLength(5)
    expect(tauri.unlisteners).toHaveLength(6)

    trigger('fs://path-removed', 'E:\\docs\\a.md')
    expect(second.handlePathRemoved).toHaveBeenCalledWith('E:\\docs\\a.md')
    expect(first.handlePathRemoved).not.toHaveBeenCalled()

    trigger('fs://file-changed', 'E:\\docs\\a.md')
    expect(second.handleExternalFileChange).toHaveBeenCalledWith('E:\\docs\\a.md')
    expect(first.handleExternalFileChange).not.toHaveBeenCalled()

    trigger('open-external-file', 'E:\\docs\\b.md')
    expect(second.queueOpenFile).toHaveBeenCalledWith('E:\\docs\\b.md')
    expect(first.queueOpenFile).not.toHaveBeenCalled()

    trigger('app:exit-requested')
    expect(second.handleExitRequest).toHaveBeenCalledTimes(1)
    expect(first.handleExitRequest).not.toHaveBeenCalled()

    act(() => {
      tauri.dropHandler!({ payload: { type: 'drop', paths: ['E:\\docs\\c.md', 'E:\\docs\\d.png'] } })
    })
    expect(second.queueOpenFile).toHaveBeenCalledWith('E:\\docs\\c.md')
    expect(second.queueOpenFile).toHaveBeenCalledTimes(2)
    expect(first.queueOpenFile).not.toHaveBeenCalled()
  })

  it('树变更防抖后经最新 deps 调用 refreshAll', async () => {
    vi.useFakeTimers()
    const first = createDeps()
    await mount(first)
    const second = createDeps()
    await act(async () => {
      root.render(<Harness deps={second} />)
    })
    trigger('fs://tree-changed')
    act(() => {
      vi.advanceTimersByTime(250)
    })
    expect(second.refreshAll).toHaveBeenCalledTimes(1)
    expect(second.refreshAll).toHaveBeenCalledWith(second.workspacesRef.current)
    expect(first.refreshAll).not.toHaveBeenCalled()
  })

  it('卸载后取消订阅并停止回调', async () => {
    const deps = createDeps()
    await mount(deps)
    await act(async () => {
      root.unmount()
    })
    for (const unlisten of tauri.unlisteners) {
      expect(unlisten).toHaveBeenCalledTimes(1)
    }
    // 卸载后即使底层仍派发事件也不得回调
    tauri.handlers.get('fs://path-removed')!({ payload: 'E:\\docs\\a.md' })
    tauri.handlers.get('fs://file-changed')!({ payload: 'E:\\docs\\a.md' })
    tauri.handlers.get('open-external-file')!({ payload: 'E:\\docs\\b.md' })
    tauri.handlers.get('app:exit-requested')!({ payload: undefined })
    tauri.dropHandler!({ payload: { type: 'drop', paths: ['E:\\docs\\c.md'] } })
    expect(deps.handlePathRemoved).not.toHaveBeenCalled()
    expect(deps.handleExternalFileChange).not.toHaveBeenCalled()
    expect(deps.queueOpenFile).not.toHaveBeenCalled()
    expect(deps.handleExitRequest).not.toHaveBeenCalled()
  })
})
