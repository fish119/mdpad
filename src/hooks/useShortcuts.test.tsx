// @vitest-environment happy-dom
import { act, useLayoutEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useShortcuts } from './useShortcuts'
import type { ShortcutsDeps } from './useShortcuts'

interface Actions {
  handleNewDraft: () => Promise<void>
  handleOpenFileDialog: () => Promise<void>
  saveActive: () => Promise<void>
  openQuickOpen: () => void
  openSearch: () => void
  toggleSourceMode: () => void
}

function createActions(): Actions {
  return {
    handleNewDraft: vi.fn(async () => {}),
    handleOpenFileDialog: vi.fn(async () => {}),
    saveActive: vi.fn(async () => {}),
    openQuickOpen: vi.fn(),
    openSearch: vi.fn(),
    toggleSourceMode: vi.fn(),
  }
}

function createDeps(actions: Actions, overrides: Partial<ShortcutsDeps> = {}): ShortcutsDeps {
  return {
    ...actions,
    dialog: null,
    prompt: null,
    externalPrompt: null,
    settingsOpen: false,
    closePending: false,
    guard: null,
    notice: null,
    quickOpen: false,
    searchOpen: false,
    ...overrides,
  }
}

function dispatchKey(key: string, init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent('keydown', {
    key,
    ctrlKey: true,
    cancelable: true,
    ...init,
  })
  window.dispatchEvent(event)
  return event
}

function Probe({ deps }: { deps: ShortcutsDeps }) {
  useShortcuts(deps)
  return null
}

/** 在 layout effect（提交阶段，早于 passive effect）里派发一次按键 */
function CommitDispatch({ when, onCommit }: { when: boolean; onCommit: () => void }) {
  const firedRef = useRef(false)
  useLayoutEffect(() => {
    if (when && !firedRef.current) {
      firedRef.current = true
      onCommit()
    }
  }, [when, onCommit])
  return null
}

/** 挂载时在 layout effect 里把模态打开，触发同一提交周期内的再渲染 */
function OpenInLayoutEffect({ deps, onCommit }: { deps: ShortcutsDeps; onCommit: () => void }) {
  const [open, setOpen] = useState(false)
  useLayoutEffect(() => {
    setOpen(true)
  }, [])
  return (
    <>
      <Probe deps={{ ...deps, quickOpen: open }} />
      <CommitDispatch when={open} onCommit={onCommit} />
    </>
  )
}

let host: HTMLElement
let root: ReturnType<typeof createRoot>

beforeEach(() => {
  ;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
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

describe('useShortcuts 快捷键分流与阻断', () => {
  it('Ctrl+S / Ctrl+O / Ctrl+Shift+O / Ctrl+N 分流，均阻止 WebView2 默认行为', async () => {
    const actions = createActions()
    await act(async () => {
      root.render(<Probe deps={createDeps(actions)} />)
    })

    const saveEvent = dispatchKey('s')
    expect(actions.saveActive).toHaveBeenCalledTimes(1)
    expect(saveEvent.defaultPrevented).toBe(true)

    const openEvent = dispatchKey('o')
    expect(actions.handleOpenFileDialog).toHaveBeenCalledTimes(1)
    expect(actions.openQuickOpen).not.toHaveBeenCalled()
    expect(openEvent.defaultPrevented).toBe(true)

    // T2：Ctrl+Shift+O 走快开分流，不得回落到 Ctrl+O 的打开文件对话框
    const quickOpenEvent = dispatchKey('O', { shiftKey: true })
    expect(actions.openQuickOpen).toHaveBeenCalledTimes(1)
    expect(actions.handleOpenFileDialog).toHaveBeenCalledTimes(1)
    expect(quickOpenEvent.defaultPrevented).toBe(true)

    const newEvent = dispatchKey('n')
    expect(actions.handleNewDraft).toHaveBeenCalledTimes(1)
    expect(newEvent.defaultPrevented).toBe(true)

    // Ctrl+/：切换 Markdown 源码模式
    const slashEvent = dispatchKey('/')
    expect(actions.toggleSourceMode).toHaveBeenCalledTimes(1)
    expect(slashEvent.defaultPrevented).toBe(true)

    // Ctrl+Shift+F：先阻止默认行为再打开搜索；不带 Shift 的 Ctrl+F 不拦截
    const searchEvent = dispatchKey('F', { shiftKey: true })
    expect(actions.openSearch).toHaveBeenCalledTimes(1)
    expect(searchEvent.defaultPrevented).toBe(true)
    const findEvent = dispatchKey('f')
    expect(findEvent.defaultPrevented).toBe(false)
    expect(actions.openSearch).toHaveBeenCalledTimes(1)

    // 长按 repeat 不重复触发
    dispatchKey('s', { repeat: true })
    expect(actions.saveActive).toHaveBeenCalledTimes(1)

    // 非组合键 / 非目标键不拦截也不触发
    const plainEvent = dispatchKey('k')
    expect(plainEvent.defaultPrevented).toBe(false)
    const noCtrlEvent = dispatchKey('s', { ctrlKey: false })
    expect(noCtrlEvent.defaultPrevented).toBe(false)
    expect(actions.saveActive).toHaveBeenCalledTimes(1)
  })

  it('任一模态（含 quickOpen 快开弹窗）开启时阻断 Ctrl+N/O/S，但仍阻止默认行为', async () => {
    const cases: Partial<ShortcutsDeps>[] = [
      { dialog: { mode: 'rename' } },
      { prompt: {} },
      { externalPrompt: {} },
      { settingsOpen: true },
      { closePending: true },
      { guard: {} },
      { notice: '提示' },
      { quickOpen: true },
      { searchOpen: true },
    ]
    for (const override of cases) {
      const actions = createActions()
      const localHost = document.createElement('div')
      document.body.appendChild(localHost)
      const localRoot = createRoot(localHost)
      await act(async () => {
        localRoot.render(<Probe deps={createDeps(actions, override)} />)
      })
      for (const [key, init] of [
        ['n', {}],
        ['o', {}],
        ['o', { shiftKey: true }],
        ['s', {}],
        ['f', { shiftKey: true }],
        ['/', {}],
      ] as [string, KeyboardEventInit][]) {
        const event = dispatchKey(key, init)
        expect(event.defaultPrevented).toBe(true)
      }
      expect(actions.handleNewDraft).not.toHaveBeenCalled()
      expect(actions.handleOpenFileDialog).not.toHaveBeenCalled()
      expect(actions.openQuickOpen).not.toHaveBeenCalled()
      expect(actions.saveActive).not.toHaveBeenCalled()
      expect(actions.openSearch).not.toHaveBeenCalled()
      expect(actions.toggleSourceMode).not.toHaveBeenCalled()
      await act(async () => {
        localRoot.unmount()
      })
      localHost.remove()
    }
  })

  it('重渲染后快捷键动作读取最新回调', async () => {
    const first = createActions()
    await act(async () => {
      root.render(<Probe deps={createDeps(first)} />)
    })
    const second = createActions()
    await act(async () => {
      root.render(<Probe deps={createDeps(second)} />)
    })
    dispatchKey('s')
    expect(second.saveActive).toHaveBeenCalledTimes(1)
    expect(first.saveActive).not.toHaveBeenCalled()
  })
})

describe('useShortcuts 模态开启同帧阻断（§9.1-b）', () => {
  it('模态在同一次提交中由无到有：浏览器随后的同帧按键已被阻断', async () => {
    const actions = createActions()
    const events: KeyboardEvent[] = []
    await act(async () => {
      root.render(
        <OpenInLayoutEffect
          deps={createDeps(actions)}
          onCommit={() => {
            events.push(dispatchKey('s'))
          }}
        />,
      )
    })
    // dispatch 发生在模态开启后的提交阶段，此时 passive effect 尚未运行
    expect(events).toHaveLength(1)
    expect(events[0].defaultPrevented).toBe(true)
    expect(actions.saveActive).not.toHaveBeenCalled()

    // 后续按键仍被阻断，且未因渲染期写 ref 破坏状态
    const later = dispatchKey('o')
    expect(later.defaultPrevented).toBe(true)
    expect(actions.handleOpenFileDialog).not.toHaveBeenCalled()
  })

  it('模态关闭后快捷键恢复可用', async () => {
    const actions = createActions()
    await act(async () => {
      root.render(<Probe deps={createDeps(actions, { quickOpen: true })} />)
    })
    dispatchKey('s')
    expect(actions.saveActive).not.toHaveBeenCalled()

    await act(async () => {
      root.render(<Probe deps={createDeps(actions, { quickOpen: false })} />)
    })
    dispatchKey('s')
    expect(actions.saveActive).toHaveBeenCalledTimes(1)
  })
})
