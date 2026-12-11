import { useRef, useState } from 'react'
import type { MutableRefObject } from 'react'
import type { Tab } from '../types'
import { samePath } from '../utils/tabs'

/**
 * 标签状态流：标签列表、激活标签、正文/编辑版本的 ref 镜像，
 * 以及对这些状态的最小更新原语。正文与编辑版本只放 ref，不进 state，
 * 避免每次输入都触发整个组件重渲染。
 */
export interface TabsApi {
  tabs: Tab[]
  activeTabId: string | null
  tabsRef: MutableRefObject<Tab[]>
  activeTabIdRef: MutableRefObject<string | null>
  contentRef: MutableRefObject<Map<string, string>>
  editVersionRef: MutableRefObject<Map<string, number>>
  commitTabs: (next: Tab[]) => void
  setActiveTabId: (id: string | null) => void
  getTab: (id: string | null) => Tab | undefined
  findTabByPath: (path: string) => Tab | undefined
  updateTab: (id: string, patch: Partial<Tab>) => void
}

export function useTabs(): TabsApi {
  const [tabs, setTabsState] = useState<Tab[]>([])
  const [activeTabId, setActiveTabIdState] = useState<string | null>(null)
  const tabsRef = useRef<Tab[]>([])
  const activeTabIdRef = useRef<string | null>(null)
  const contentRef = useRef(new Map<string, string>())
  const editVersionRef = useRef(new Map<string, number>())

  function commitTabs(next: Tab[]) {
    tabsRef.current = next
    setTabsState(next)
  }

  function setActiveTabId(id: string | null) {
    activeTabIdRef.current = id
    setActiveTabIdState(id)
  }

  function getTab(id: string | null): Tab | undefined {
    if (id === null) return undefined
    return tabsRef.current.find((t) => t.id === id)
  }

  function findTabByPath(path: string): Tab | undefined {
    return tabsRef.current.find((t) => t.path !== null && samePath(t.path, path))
  }

  function updateTab(id: string, patch: Partial<Tab>) {
    if (!tabsRef.current.some((t) => t.id === id)) return
    commitTabs(tabsRef.current.map((t) => (t.id === id ? { ...t, ...patch } : t)))
  }

  return {
    tabs,
    activeTabId,
    tabsRef,
    activeTabIdRef,
    contentRef,
    editVersionRef,
    commitTabs,
    setActiveTabId,
    getTab,
    findTabByPath,
    updateTab,
  }
}
