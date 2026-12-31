import type { MutableRefObject } from 'react'
import type { TiptapEditorHandle } from '../components/TiptapEditor'
import type { Tab } from '../types'

export interface TabSwitchDeps {
  activeTabIdRef: MutableRefObject<string | null>
  getTab: (id: string | null) => Tab | undefined
  updateTab: (id: string, patch: Partial<Tab>) => void
  setActiveTabId: (id: string | null) => void
  editorRef: MutableRefObject<TiptapEditorHandle | null>
  scrollRef: MutableRefObject<HTMLDivElement | null>
  /** 编辑器当前已载入的标签 id：未载入时不得用错误选区覆盖快照 */
  loadedTabIdRef: MutableRefObject<string | null>
  /** 切换成功后复位依赖当前标签的 UI（如 TOC 高亮） */
  onActiveTabChange?: () => void
}

export interface TabSwitchApi {
  /** 切换标签：先快照当前标签的选区与滚动位置，再切换。返回是否真的切换了 */
  activateTab: (id: string | null) => Promise<boolean>
}

/**
 * 标签切换与快照：只负责「切走前保存光标 / 滚动位置 → 切换激活态」。
 * 不清理任何标签的 contentRef / tab 状态；旧文件标签的 500ms 防抖保存继续由
 * useSavePipeline 按 tabId 保留（新标签排队时会先把旧文件写到旧路径）。
 */
export function useTabSwitch(deps: TabSwitchDeps): TabSwitchApi {
  const {
    activeTabIdRef,
    getTab,
    updateTab,
    setActiveTabId,
    editorRef,
    scrollRef,
    loadedTabIdRef,
    onActiveTabChange,
  } = deps

  // 编辑器的正文是停止输入后才序列化上报的：切走前先完成上报，当前标签的内容才是完整的
  function flushPendingMarkdown() {
    editorRef.current?.flushMarkdown()
  }

  function snapshotActiveTab() {
    const id = activeTabIdRef.current
    const tab = getTab(id)
    const handle = editorRef.current
    if (!tab || !handle) return
    // 编辑器里若不是该标签的内容（尚未载入），不要用错误的选区覆盖快照
    if (loadedTabIdRef.current !== id) return
    updateTab(tab.id, {
      selection: handle.getSelection(),
      scrollTop: scrollRef.current?.scrollTop ?? tab.scrollTop,
    })
  }

  async function activateTab(id: string | null): Promise<boolean> {
    if (id === activeTabIdRef.current) return true
    if (id !== null && !getTab(id)) return false
    flushPendingMarkdown()
    snapshotActiveTab()
    setActiveTabId(id)
    onActiveTabChange?.()
    return true
  }

  return { activateTab }
}
