import type { Dispatch, MutableRefObject, SetStateAction } from 'react'
import type { Tab } from '../types'
import type { PromptChoice, PromptState } from '../components/dialogs/types'
import type { TocItem } from '../components/TocPanel'
import type { ExternalPromptState } from './useExternalChanges'
import {
  closeTab as closeTabLogic,
  closeTabsMatching,
  reorderTabs,
} from '../utils/tabs'

export interface TabActionsDeps {
  // ---------------- 状态 setter ----------------
  setEditorReady: Dispatch<SetStateAction<boolean>>
  setTocItems: Dispatch<SetStateAction<TocItem[]>>
  setActiveHeadingId: Dispatch<SetStateAction<string | null>>
  // ---------------- refs ----------------
  loadedTabIdRef: MutableRefObject<string | null>
  externalPromptRef: MutableRefObject<ExternalPromptState | null>
  // ---------------- 标签状态 ----------------
  tabsRef: MutableRefObject<Tab[]>
  activeTabIdRef: MutableRefObject<string | null>
  contentRef: MutableRefObject<Map<string, string>>
  editVersionRef: MutableRefObject<Map<string, number>>
  commitTabs: (next: Tab[]) => void
  setActiveTabId: (id: string | null) => void
  getTab: (id: string | null) => Tab | undefined
  // ---------------- 保存管线 / 结算 ----------------
  cancelPendingSave: (tabId?: string) => void
  suspendAutoSave: () => void
  resumeAutoSave: () => void
  settleAutoSave: (allowed: boolean) => boolean
  // ---------------- 外部变更 ----------------
  hideExternalPrompt: () => void
  // ---------------- 跨 hook 依赖 ----------------
  openPrompt: (
    title: string,
    message: string,
    options?: Partial<PromptState>,
  ) => Promise<PromptChoice>
  guardDirtyTab: (
    tabId: string | null,
    options?: { title?: string; note?: string },
  ) => Promise<boolean>
}

export function useTabActions(deps: TabActionsDeps) {
  const {
    setEditorReady,
    setTocItems,
    setActiveHeadingId,
    loadedTabIdRef,
    externalPromptRef,
    tabsRef,
    activeTabIdRef,
    contentRef,
    editVersionRef,
    commitTabs,
    setActiveTabId,
    getTab,
    cancelPendingSave,
    suspendAutoSave,
    resumeAutoSave,
    settleAutoSave,
    hideExternalPrompt,
    openPrompt,
    guardDirtyTab,
  } = deps

  /** 关闭所有满足条件的标签；dirty 标签先确认，返回是否真的执行了关闭（未命中视为 true） */
  async function forceCloseTabs(
    shouldClose: (tab: Tab) => boolean,
    options?: { skipConfirm?: boolean },
  ): Promise<boolean> {
    const matched = tabsRef.current.filter(shouldClose)
    if (matched.length === 0) return true
    if (!options?.skipConfirm) {
      const dirtyMatched = matched.filter((tab) => tab.dirty)
      if (dirtyMatched.length > 0) {
        const names = dirtyMatched.slice(0, 3).map((tab) => `「${tab.title}」`).join('、')
        const more = dirtyMatched.length > 3 ? ` 等 ${dirtyMatched.length} 个` : ''
        // 与标签 X / 窗口关闭同一套语义：确认框打开期间不得自动落盘
        suspendAutoSave()
        let choice: PromptChoice
        try {
          choice = await openPrompt(
            '关闭未保存的标签？',
            `${names}${more} 有未保存的修改，关闭后将丢失这些内容。确认期间已暂停自动保存。`,
            { confirmLabel: '关闭并放弃', danger: true },
          )
        } catch (e) {
          resumeAutoSave()
          throw e
        }
        if (!settleAutoSave(choice === 'confirm')) return false
      }
    }
    // S2：只精确取消命中标签的待保存任务，绝不无条件取消全局保存
    for (const tab of matched) cancelPendingSave(tab.id)
    const result = closeTabsMatching(tabsRef.current, activeTabIdRef.current, shouldClose)
    for (const tab of matched) {
      contentRef.current.delete(tab.id)
      editVersionRef.current.delete(tab.id)
      if (externalPromptRef.current?.tabId === tab.id) hideExternalPrompt()
    }
    commitTabs(result.tabs)
    if (result.activeId !== activeTabIdRef.current) {
      setActiveTabId(result.activeId)
      setActiveHeadingId(null)
    }
    if (result.tabs.length === 0) enterEmptyState()
    return true
  }

  function enterEmptyState() {
    setEditorReady(false)
    loadedTabIdRef.current = null
    setTocItems([])
    setActiveHeadingId(null)
  }

  async function handleCloseTab(id: string) {
    const tab = getTab(id)
    if (!tab) return
    if (!tab.dirty) {
      removeTab(id)
      return
    }
    // 关闭标签的确认期间同样暂停自动保存：否则用户抉择（必然 >500ms）时内容先落盘，
    // 「不保存」失效、确认框变成过期提示。与窗口关闭（B1-8）同一套语义。
    suspendAutoSave()
    let allowed: boolean
    try {
      allowed = await guardDirtyTab(id, {
        title: '关闭未保存的标签？',
        note: '确认期间已暂停自动保存。',
      })
    } catch (e) {
      resumeAutoSave()
      throw e
    }
    if (!settleAutoSave(allowed)) return
    if (!getTab(id)) return
    removeTab(id)
  }

  /** 关闭除 keepId 外的所有标签；脏标签沿用 forceCloseTabs 的确认与自动保存暂停语义 */
  async function handleCloseOthers(keepId: string): Promise<void> {
    await forceCloseTabs((tab) => tab.id !== keepId)
  }

  /** 标签拖拽重排：只调整顺序，不触碰 contentRef / activeTabId，持久化由既有 open_tabs 效果完成 */
  function handleReorderTabs(fromId: string, toId: string) {
    const next = reorderTabs(tabsRef.current, fromId, toId)
    if (next !== tabsRef.current) commitTabs(next)
  }

  /** 关闭标签（已通过未保存确认）：取消其待保存任务，关闭后激活右邻 */
  function removeTab(id: string) {
    cancelPendingSave(id)
    contentRef.current.delete(id)
    editVersionRef.current.delete(id)
    if (externalPromptRef.current?.tabId === id) hideExternalPrompt()
    const result = closeTabLogic(tabsRef.current, id, activeTabIdRef.current)
    commitTabs(result.tabs)
    if (result.activeId !== activeTabIdRef.current) {
      setActiveTabId(result.activeId)
      setActiveHeadingId(null)
    }
    if (result.tabs.length === 0) enterEmptyState()
  }

  return {
    forceCloseTabs,
    enterEmptyState,
    handleCloseTab,
    handleCloseOthers,
    handleReorderTabs,
    removeTab,
  }
}
