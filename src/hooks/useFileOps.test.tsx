// @vitest-environment happy-dom
import { act, useEffect } from 'react'
import type { MutableRefObject } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ContextMenuState } from '../types'
import { createFileTab } from '../utils/tabs'
import { useFileOps } from './useFileOps'
import type { FileOpsApi, FileOpsDeps } from './useFileOps'

const api = vi.hoisted(() => ({
  deleteToTrash: vi.fn(async (_path: string) => {}),
  scanDir: vi.fn(async (_path: string) => [] as { name: string; path: string; isDir: boolean }[]),
}))

vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>()
  return {
    ...actual,
    deleteToTrash: api.deleteToTrash,
    scanDir: api.scanDir,
  }
})

vi.mock('@tauri-apps/plugin-dialog', () => ({
  open: vi.fn(async () => null),
}))

let promptChoice: 'confirm' | 'cancel' = 'confirm'

function createDeps(overrides: Partial<FileOpsDeps> = {}): FileOpsDeps {
  return {
    setWorkspaces: vi.fn(),
    setTrees: vi.fn(),
    setExpanded: vi.fn(),
    setMenu: vi.fn(),
    setDialog: vi.fn(),
    setError: vi.fn(),
    showNotice: vi.fn(),
    openPrompt: vi.fn(async () => promptChoice),
    lastSelectedDirRef: { current: null },
    workspacesRef: { current: [{ path: 'E:\\docs', name: 'docs' }] },
    tabsRef: { current: [] },
    commitTabs: vi.fn(),
    waitForPendingWritesFor: vi.fn(async () => {}),
    forceCloseTabs: vi.fn(async () => true),
    queueOpenFile: vi.fn(),
    getCurrentPath: () => null,
    ...overrides,
  }
}

function Harness({
  deps,
  apiRef,
}: {
  deps: FileOpsDeps
  apiRef: MutableRefObject<FileOpsApi | null>
}) {
  const fileOps = useFileOps(deps)
  useEffect(() => {
    apiRef.current = fileOps
  })
  return null
}

let host: HTMLElement
let root: ReturnType<typeof createRoot>
let apiRef: MutableRefObject<FileOpsApi | null>

const DELETE_MENU: ContextMenuState = {
  x: 0,
  y: 0,
  kind: 'file',
  path: 'E:\\docs\\a.md',
  name: 'a.md',
}

async function mount(deps: FileOpsDeps) {
  await act(async () => {
    root.render(<Harness deps={deps} apiRef={apiRef} />)
  })
  await act(async () => {})
}

beforeEach(() => {
  ;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  promptChoice = 'confirm'
  api.deleteToTrash.mockClear()
  api.scanDir.mockClear()
  document.body.innerHTML = ''
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  apiRef = { current: null }
})

afterEach(async () => {
  await act(async () => {
    root.unmount()
  })
})

describe('useFileOps 右键删除确认（P-6）', () => {
  it('无脏标签右键删除：先弹「移入回收站？」确认，确认后走回收站删除', async () => {
    const deps = createDeps()
    await mount(deps)
    await act(async () => {
      await apiRef.current!.handleMenuSelect('delete', DELETE_MENU)
    })
    const openPrompt = vi.mocked(deps.openPrompt)
    expect(openPrompt).toHaveBeenCalledTimes(1)
    const [title, message, options] = openPrompt.mock.calls[0]
    expect(title).toBe('移入回收站？')
    expect(message).toContain('「a.md」')
    expect(options).toMatchObject({ confirmLabel: '移入回收站', danger: true })
    expect(deps.setMenu).toHaveBeenCalledWith(null)
    expect(api.deleteToTrash).toHaveBeenCalledTimes(1)
    expect(api.deleteToTrash).toHaveBeenCalledWith('E:\\docs\\a.md')
    expect(deps.forceCloseTabs).toHaveBeenCalledTimes(1)
    expect(deps.setError).not.toHaveBeenCalled()
  })

  it('取消回收站确认：不调用删除与关闭标签', async () => {
    promptChoice = 'cancel'
    const deps = createDeps()
    await mount(deps)
    await act(async () => {
      await apiRef.current!.handleMenuSelect('delete', DELETE_MENU)
    })
    expect(vi.mocked(deps.openPrompt)).toHaveBeenCalledTimes(1)
    expect(api.deleteToTrash).not.toHaveBeenCalled()
    expect(deps.waitForPendingWritesFor).not.toHaveBeenCalled()
    expect(deps.forceCloseTabs).not.toHaveBeenCalled()
  })

  it('有脏标签右键删除：沿用未保存警告文案，不叠加回收站二次弹窗', async () => {
    const dirtyTab = {
      ...createFileTab('E:\\docs\\a.md', 'a.md', '# A'),
      dirty: true,
    }
    const deps = createDeps({ tabsRef: { current: [dirtyTab] } })
    await mount(deps)
    await act(async () => {
      await apiRef.current!.handleMenuSelect('delete', DELETE_MENU)
    })
    const openPrompt = vi.mocked(deps.openPrompt)
    expect(openPrompt).toHaveBeenCalledTimes(1)
    const [title, message, options] = openPrompt.mock.calls[0]
    expect(title).toBe('删除前确认')
    expect(message).toContain('有未保存的修改')
    expect(message).toContain('「a.md」')
    expect(options).toMatchObject({ confirmLabel: '删除', danger: true })
    expect(openPrompt.mock.calls.some(([t]) => t === '移入回收站？')).toBe(false)
    expect(api.deleteToTrash).toHaveBeenCalledWith('E:\\docs\\a.md')
  })

  it('脏标签警告被取消：不删除且不再弹回收站确认', async () => {
    promptChoice = 'cancel'
    const dirtyTab = {
      ...createFileTab('E:\\docs\\a.md', 'a.md', '# A'),
      dirty: true,
    }
    const deps = createDeps({ tabsRef: { current: [dirtyTab] } })
    await mount(deps)
    await act(async () => {
      await apiRef.current!.handleMenuSelect('delete', DELETE_MENU)
    })
    expect(vi.mocked(deps.openPrompt)).toHaveBeenCalledTimes(1)
    expect(api.deleteToTrash).not.toHaveBeenCalled()
  })
})
