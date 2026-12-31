// @vitest-environment happy-dom
import { act, useEffect } from 'react'
import type { MutableRefObject } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Tab } from '../types'
import { createDraftTab, createFileTab } from '../utils/tabs'

const api = vi.hoisted(() => ({ writeFile: vi.fn(async (_path: string, _content: string) => {}) }))

vi.mock('../api', () => ({
  writeFile: api.writeFile,
  errMsg: (e: unknown) => (e instanceof Error ? e.message : String(e)),
}))

import { useSavePipeline, isAutoSaveSuspended } from './useSavePipeline'
import type { SavePipelineApi } from './useSavePipeline'

type Deps = Parameters<typeof useSavePipeline>[0]

function Harness({ deps, apiRef }: { deps: Deps; apiRef: MutableRefObject<SavePipelineApi | null> }) {
  const instance = useSavePipeline(deps)
  useEffect(() => {
    apiRef.current = instance
  })
  return null
}

let host: HTMLElement
let root: ReturnType<typeof createRoot>
let apiRef: MutableRefObject<SavePipelineApi | null>
let tabs: Tab[]
let errors: string[]

function makeDeps(): Deps {
  const contentRef = { current: new Map<string, string>() }
  const editVersionRef = { current: new Map<string, number>() }
  return {
    getTab: (id) => tabs.find((tab) => tab.id === id),
    updateTab: (id, patch) => {
      tabs = tabs.map((tab) => (tab.id === id ? { ...tab, ...patch } : tab))
    },
    contentRef,
    editVersionRef,
    setError: (message) => errors.push(message),
  } as Deps
}

async function mount(deps = makeDeps()) {
  await act(async () => {
    root.render(<Harness deps={deps} apiRef={apiRef} />)
  })
  await act(async () => {})
  return deps
}

beforeEach(() => {
  vi.useFakeTimers()
  ;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  document.body.innerHTML = ''
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  apiRef = { current: null }
  api.writeFile.mockClear()
  errors = []
  const tab = createFileTab('E:\\docs\\a.md', 'a.md', '# A\n\nAAA')
  tabs = [{ ...tab, dirty: true }]
})

afterEach(async () => {
  await act(async () => {
    root.unmount()
  })
  vi.useRealTimers()
})

describe('useSavePipeline 自动保存暂停', () => {
  it('暂停后取消已排队任务：1000ms 内不产生写盘，恢复后也不会自动补写', async () => {
    const deps = await mount()
    const id = tabs[0].id
    deps.contentRef.current.set(id, '# A\n\nAAA!')
    act(() => {
      apiRef.current!.scheduleSave(id)
    })
    act(() => {
      apiRef.current!.suspendAutoSave()
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000)
    })
    expect(api.writeFile).not.toHaveBeenCalled()
    // 恢复自动保存只放行后续排队，不补写确认期间被取消的内容
    act(() => {
      apiRef.current!.resumeAutoSave()
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000)
    })
    expect(api.writeFile).not.toHaveBeenCalled()
    // 恢复后新的编辑照常自动保存
    act(() => {
      apiRef.current!.scheduleSave(id)
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600)
    })
    expect(api.writeFile).toHaveBeenCalledTimes(1)
    expect(tabs[0].dirty).toBe(false)
  })

  it('暂停期间新的 scheduleSave 被忽略，不排队也不写盘', async () => {
    const deps = await mount()
    act(() => {
      apiRef.current!.suspendAutoSave()
    })
    deps.contentRef.current.set(tabs[0].id, '# A\n\nAAA!')
    act(() => {
      apiRef.current!.scheduleSave(tabs[0].id)
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000)
    })
    expect(api.writeFile).not.toHaveBeenCalled()
    expect(tabs[0].dirty).toBe(true)
  })

  it('暂停期间显式 saveTab（force）仍然落盘（「保存并退出」依赖）', async () => {
    const deps = await mount()
    const id = tabs[0].id
    deps.contentRef.current.set(id, '# A\n\nAAA!')
    act(() => {
      apiRef.current!.suspendAutoSave()
    })
    await act(async () => {
      await apiRef.current!.saveTab(id, { force: true })
    })
    expect(api.writeFile).toHaveBeenCalledTimes(1)
    expect(tabs[0].dirty).toBe(false)
  })

  it('暂停期间自动路径 saveTab（不带 force）被最后一道闸门拦住', async () => {
    const deps = await mount()
    const id = tabs[0].id
    deps.contentRef.current.set(id, '# A\n\nAAA!')
    act(() => {
      apiRef.current!.suspendAutoSave()
    })
    let result = true
    await act(async () => {
      result = await apiRef.current!.saveTab(id)
    })
    expect(result).toBe(false)
    expect(api.writeFile).not.toHaveBeenCalled()
    expect(tabs[0].dirty).toBe(true)
    expect(isAutoSaveSuspended()).toBe(true)
  })

  it('模块级暂停协调器：一个实例暂停后，另一个实例的防抖也不写盘', async () => {
    const depsA = makeDeps()
    const depsB = makeDeps()
    const refA: MutableRefObject<SavePipelineApi | null> = { current: null }
    const refB: MutableRefObject<SavePipelineApi | null> = { current: null }
    await act(async () => {
      root.render(
        <>
          <Harness deps={depsA} apiRef={refA} />
          <Harness deps={depsB} apiRef={refB} />
        </>,
      )
    })
    await act(async () => {})
    expect(refA.current).not.toBeNull()
    expect(refB.current).not.toBeNull()
    const id = tabs[0].id
    depsB.contentRef.current.set(id, '# A\n\nBBB')
    act(() => {
      refB.current!.scheduleSave(id)
    })
    // 由另一个实例发起暂停：B 的防抖回调也必须看到暂停标记
    act(() => {
      refA.current!.suspendAutoSave()
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000)
    })
    expect(api.writeFile).not.toHaveBeenCalled()
    expect(isAutoSaveSuspended()).toBe(true)
    act(() => {
      refA.current!.resumeAutoSave()
    })
    expect(isAutoSaveSuspended()).toBe(false)
  })

  it('卸载时取消待执行防抖：scheduleSave 后卸载，推进 1000ms 不写盘', async () => {
    const deps = await mount()
    const id = tabs[0].id
    deps.contentRef.current.set(id, '# A\n\nAAA!')
    act(() => {
      apiRef.current!.scheduleSave(id)
    })
    await act(async () => {
      root.unmount()
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000)
    })
    expect(api.writeFile).not.toHaveBeenCalled()
  })
})

describe('useSavePipeline 跨标签防抖保存', () => {
  it('旧文件标签有 pending timer 时新文件标签 scheduleSave：各写各的路径与内容，不丢不串写', async () => {
    const deps = await mount()
    const tabA = tabs[0]
    const tabB = { ...createFileTab('E:\\docs\\b.md', 'b.md', '# B\n\nBBB'), dirty: true }
    tabs = [...tabs, tabB]
    deps.contentRef.current.set(tabA.id, '# A\n\nAAA!')
    deps.contentRef.current.set(tabB.id, '# B\n\nBBB?')

    act(() => {
      apiRef.current!.scheduleSave(tabA.id)
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200)
    })
    // 旧文件防抖尚未到期时，新标签开始输入并排队
    act(() => {
      apiRef.current!.scheduleSave(tabB.id)
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600)
    })

    expect(api.writeFile).toHaveBeenCalledTimes(2)
    expect(api.writeFile).toHaveBeenNthCalledWith(1, 'E:\\docs\\a.md', '# A\n\nAAA!')
    expect(api.writeFile).toHaveBeenNthCalledWith(2, 'E:\\docs\\b.md', '# B\n\nBBB?')
    expect(tabs.find((tab) => tab.id === tabA.id)!.dirty).toBe(false)
    expect(tabs.find((tab) => tab.id === tabB.id)!.dirty).toBe(false)
  })

  it('草稿 / 降级标签不排队自动保存，也不吞掉旧文件待保存任务', async () => {
    const deps = await mount()
    const file = tabs[0]
    const draft = { ...createDraftTab(), dirty: true }
    const degraded = {
      ...createFileTab('E:\\docs\\d.md', 'd.md', '正文'),
      dirty: true,
      unsupportedReason: '有部分内容无法解析',
    }
    tabs = [file, draft, degraded]
    deps.contentRef.current.set(file.id, '# A\n\nAAA!')
    deps.contentRef.current.set(draft.id, '草稿正文')
    deps.contentRef.current.set(degraded.id, '降级正文')

    act(() => {
      apiRef.current!.scheduleSave(file.id)
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100)
    })
    // 草稿 / 降级标签即使被误调 scheduleSave，也不能覆盖旧文件已排队的防抖任务
    act(() => {
      apiRef.current!.scheduleSave(draft.id)
      apiRef.current!.scheduleSave(degraded.id)
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600)
    })

    expect(api.writeFile).toHaveBeenCalledTimes(1)
    expect(api.writeFile).toHaveBeenCalledWith('E:\\docs\\a.md', '# A\n\nAAA!')
    expect(tabs.find((tab) => tab.id === file.id)!.dirty).toBe(false)
    expect(tabs.find((tab) => tab.id === draft.id)!.dirty).toBe(true)
    expect(tabs.find((tab) => tab.id === degraded.id)!.dirty).toBe(true)
  })

  it('暂停取消的 pending 普通文件任务在恢复后可按原 tabId 重排落盘', async () => {
    const deps = await mount()
    const file = tabs[0]
    deps.contentRef.current.set(file.id, '# A\n\nAAA!')
    act(() => {
      apiRef.current!.scheduleSave(file.id)
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100)
    })
    act(() => {
      apiRef.current!.suspendAutoSave()
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000)
    })
    expect(api.writeFile).not.toHaveBeenCalled()

    act(() => {
      apiRef.current!.resumeAutoSave()
      apiRef.current!.restoreSuspendedPendingSave()
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600)
    })
    expect(api.writeFile).toHaveBeenCalledTimes(1)
    expect(api.writeFile).toHaveBeenCalledWith('E:\\docs\\a.md', '# A\n\nAAA!')
    expect(tabs.find((tab) => tab.id === file.id)!.dirty).toBe(false)
  })
})

describe('useSavePipeline 读取正文前先 flushMarkdown', () => {
  function makeEditorRef(flush: () => boolean) {
    return {
      current: {
        getEditor: () => null,
        loadContent: () => 'ok' as const,
        getSelection: () => null,
        flushMarkdown: vi.fn(flush),
      },
    }
  }

  it('手动保存（force）前先 flushMarkdown：写入包含最后一次按键的正文', async () => {
    const deps = makeDeps()
    const id = tabs[0].id
    // 正文缓存还是 250ms 延迟上报前的旧内容
    deps.contentRef.current.set(id, '# A\n\nAAA')
    deps.editorRef = makeEditorRef(() => {
      deps.contentRef.current.set(id, '# A\n\nAAA!')
      return true
    })
    await mount(deps)
    await act(async () => {
      await apiRef.current!.saveTab(id, { force: true })
    })
    expect(deps.editorRef.current!.flushMarkdown).toHaveBeenCalledTimes(1)
    expect(api.writeFile).toHaveBeenCalledWith('E:\\docs\\a.md', '# A\n\nAAA!')
    expect(tabs[0].dirty).toBe(false)
  })

  it('自动保存防抖到期写盘前先 flushMarkdown：不丢 250ms 内的最后一次按键', async () => {
    const deps = makeDeps()
    const id = tabs[0].id
    deps.contentRef.current.set(id, '# A\n\nAAA')
    deps.editorRef = makeEditorRef(() => {
      deps.contentRef.current.set(id, '# A\n\nAAA!')
      return true
    })
    await mount(deps)
    act(() => {
      apiRef.current!.scheduleSave(id)
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500)
    })
    expect(deps.editorRef.current!.flushMarkdown).toHaveBeenCalledTimes(1)
    expect(api.writeFile).toHaveBeenCalledWith('E:\\docs\\a.md', '# A\n\nAAA!')
  })

  it('切换文件标签前的补写（旧标签 pending 被新标签挤出）先 flushMarkdown：旧标签写盘包含最后一次按键', async () => {
    const deps = makeDeps()
    const tabA = tabs[0]
    const tabB = { ...createFileTab('E:\\docs\\b.md', 'b.md', '# B\n\nBBB'), dirty: true }
    tabs = [...tabs, tabB]
    deps.contentRef.current.set(tabA.id, '# A\n\nAAA')
    deps.contentRef.current.set(tabB.id, '# B\n\nBBB?')
    let pending = true
    deps.editorRef = makeEditorRef(() => {
      if (!pending) return false
      pending = false
      // 编辑器里挂着的仍是旧标签 A 尚未上报的正文
      deps.contentRef.current.set(tabA.id, '# A\n\nAAA!')
      return true
    })
    await mount(deps)
    act(() => {
      apiRef.current!.scheduleSave(tabA.id)
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100)
    })
    // 旧标签防抖尚未到期时，新标签开始输入并排队 → 先补写旧标签
    act(() => {
      apiRef.current!.scheduleSave(tabB.id)
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600)
    })
    // 第一次是补写旧标签 A（有待上报内容），第二次是 B 自身保存（已无待上报内容）
    expect(deps.editorRef.current!.flushMarkdown).toHaveBeenCalledTimes(2)
    expect(deps.editorRef.current!.flushMarkdown).toHaveReturnedWith(true)
    expect(deps.editorRef.current!.flushMarkdown).toHaveReturnedWith(false)
    expect(api.writeFile).toHaveBeenNthCalledWith(1, 'E:\\docs\\a.md', '# A\n\nAAA!')
    expect(api.writeFile).toHaveBeenNthCalledWith(2, 'E:\\docs\\b.md', '# B\n\nBBB?')
  })
})
