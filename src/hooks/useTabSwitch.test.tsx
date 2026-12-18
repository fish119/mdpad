// @vitest-environment happy-dom
import { act, useEffect } from 'react'
import type { MutableRefObject } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { TiptapEditorHandle } from '../components/TiptapEditor'
import type { Tab } from '../types'
import { createDraftTab, createFileTab } from '../utils/tabs'
import { useTabSwitch } from './useTabSwitch'
import type { TabSwitchApi } from './useTabSwitch'

let host: HTMLElement
let root: ReturnType<typeof createRoot>
let apiRef: MutableRefObject<TabSwitchApi | null>
let tabs: Tab[]
let activeTabIdRef: MutableRefObject<string | null>
let contentRef: MutableRefObject<Map<string, string>>
let loadedTabIdRef: MutableRefObject<string | null>
let editorRef: MutableRefObject<TiptapEditorHandle | null>
let scrollRef: MutableRefObject<HTMLDivElement | null>
let updates: { id: string; patch: Partial<Tab> }[]
let activeChanges: number
let selection: { anchor: number; head: number } | null
let scrollTop: number

function Harness() {
  const api = useTabSwitch({
    activeTabIdRef,
    getTab: (id) => (id === null ? undefined : tabs.find((tab) => tab.id === id)),
    updateTab: (id, patch) => {
      updates.push({ id, patch })
      tabs = tabs.map((tab) => (tab.id === id ? { ...tab, ...patch } : tab))
    },
    setActiveTabId: (id) => {
      activeTabIdRef.current = id
    },
    editorRef,
    scrollRef,
    loadedTabIdRef,
    onActiveTabChange: () => {
      activeChanges += 1
    },
  })
  useEffect(() => {
    apiRef.current = api
  })
  return null
}

beforeEach(async () => {
  ;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  document.body.innerHTML = ''
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  apiRef = { current: null }
  const tabA = { ...createFileTab('E:\\docs\\a.md', 'a.md', '# A'), dirty: true }
  const tabB = { ...createDraftTab(), dirty: true }
  tabs = [tabA, tabB]
  activeTabIdRef = { current: tabA.id }
  contentRef = { current: new Map([[tabA.id, '# A!'], [tabB.id, '草稿正文']]) }
  loadedTabIdRef = { current: tabA.id }
  selection = { anchor: 2, head: 4 }
  scrollTop = 120
  editorRef = {
    current: {
      getSelection: () => selection,
    } as unknown as TiptapEditorHandle,
  }
  scrollRef = {
    current: { get scrollTop() { return scrollTop } } as HTMLDivElement,
  }
  updates = []
  activeChanges = 0
  await act(async () => {
    root.render(<Harness />)
  })
  await act(async () => {})
})

afterEach(async () => {
  await act(async () => {
    root.unmount()
  })
})

describe('useTabSwitch 标签切换与快照', () => {
  it('切走前快照选区与滚动位置，切换激活态且不清空 contentRef / tab 状态', async () => {
    const tabA = tabs[0]
    const tabB = tabs[1]
    const keysBefore = [...contentRef.current.entries()]
    let switched = false
    await act(async () => {
      switched = await apiRef.current!.activateTab(tabB.id)
    })
    expect(switched).toBe(true)
    expect(activeTabIdRef.current).toBe(tabB.id)
    expect(activeChanges).toBe(1)
    expect(updates).toEqual([{ id: tabA.id, patch: { selection: { anchor: 2, head: 4 }, scrollTop: 120 } }])
    expect(tabs).toHaveLength(2)
    expect(tabs.map((tab) => tab.id)).toEqual([tabA.id, tabB.id])
    expect([...contentRef.current.entries()]).toEqual(keysBefore)
    expect(tabs[0].dirty).toBe(true)
    expect(tabs[1].dirty).toBe(true)
  })

  it('切到不存在的标签返回 false 且不改变当前状态', async () => {
    let switched = true
    await act(async () => {
      switched = await apiRef.current!.activateTab('missing')
    })
    expect(switched).toBe(false)
    expect(activeTabIdRef.current).toBe(tabs[0].id)
    expect(updates).toEqual([])
    expect(activeChanges).toBe(0)
  })

  it('切换到当前标签直接返回 true，不重复快照', async () => {
    let switched = false
    await act(async () => {
      switched = await apiRef.current!.activateTab(tabs[0].id)
    })
    expect(switched).toBe(true)
    expect(updates).toEqual([])
    expect(activeChanges).toBe(0)
  })

  it('编辑器尚未载入当前标签内容时不覆盖快照', async () => {
    loadedTabIdRef.current = 'other-tab'
    await act(async () => {
      await apiRef.current!.activateTab(tabs[1].id)
    })
    expect(updates).toEqual([])
    expect(activeTabIdRef.current).toBe(tabs[1].id)
  })

  it('scrollRef 为空时回退使用 tab.scrollTop', async () => {
    const tabA = tabs[0]
    tabs[0] = { ...tabA, scrollTop: 77 }
    scrollRef.current = null
    await act(async () => {
      await apiRef.current!.activateTab(tabs[1].id)
    })
    expect(updates).toEqual([
      { id: tabA.id, patch: { selection: { anchor: 2, head: 4 }, scrollTop: 77 } },
    ])
  })
})
