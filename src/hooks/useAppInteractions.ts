import { useEffect, useRef } from 'react'
import type { Dispatch, MutableRefObject, SetStateAction } from 'react'
import type { Editor } from '@tiptap/core'
import type { ContextMenuState, Tab } from '../types'
import type { PromptChoice, PromptState, SaveGuardAction, SaveGuardState } from '../components/dialogs/types'
import { extractToc, type TocItem } from '../components/TocPanel'
import type { TiptapEditorHandle } from '../components/TiptapEditor'
import type { ExternalPromptState } from './useExternalChanges'
import { usePromptNotice } from './usePromptNotice'
import { useFileActions } from './useFileActions'
import { useTabActions } from './useTabActions'

export interface AppInteractionsDeps {
  // ---------------- 状态 setter ----------------
  setEditorReady: Dispatch<SetStateAction<boolean>>
  setNotice: Dispatch<SetStateAction<string | null>>
  setPrompt: Dispatch<SetStateAction<PromptState | null>>
  setGuard: Dispatch<SetStateAction<SaveGuardState>>
  setTocItems: Dispatch<SetStateAction<TocItem[]>>
  setActiveHeadingId: Dispatch<SetStateAction<string | null>>
  setError: Dispatch<SetStateAction<string | null>>
  setMenu: Dispatch<SetStateAction<ContextMenuState | null>>
  // ---------------- refs ----------------
  editorRef: MutableRefObject<TiptapEditorHandle | null>
  scrollRef: MutableRefObject<HTMLDivElement | null>
  loadedTabIdRef: MutableRefObject<string | null>
  guardResolveRef: MutableRefObject<((action: SaveGuardAction) => void) | null>
  noticeTimerRef: MutableRefObject<number | null>
  storageAlertedRef: MutableRefObject<boolean>
  promptResolveRef: MutableRefObject<((choice: PromptChoice) => void) | null>
  lastSelectedDirRef: MutableRefObject<string | null>
  externalPromptRef: MutableRefObject<ExternalPromptState | null>
  bootReadyRef: MutableRefObject<boolean>
  pendingOpensRef: MutableRefObject<string[]>
  // ---------------- 标签状态 ----------------
  tabsRef: MutableRefObject<Tab[]>
  activeTabIdRef: MutableRefObject<string | null>
  contentRef: MutableRefObject<Map<string, string>>
  editVersionRef: MutableRefObject<Map<string, number>>
  commitTabs: (next: Tab[]) => void
  setActiveTabId: (id: string | null) => void
  getTab: (id: string | null) => Tab | undefined
  findTabByPath: (path: string) => Tab | undefined
  updateTab: (id: string, patch: Partial<Tab>) => void
  activeTabId: string | null
  // ---------------- 保存管线 / 结算 ----------------
  scheduleSave: (tabId: string) => void
  cancelPendingSave: (tabId?: string) => void
  suspendAutoSave: () => void
  resumeAutoSave: () => void
  discardTabChanges: (tabId: string) => void
  saveTabOrDraft: (tabId: string) => Promise<boolean>
  settleAutoSave: (allowed: boolean) => boolean
  // ---------------- 外部变更 ----------------
  hideExternalPrompt: () => void
  resolveExternalChange: (tabId: string, path: string) => Promise<void>
  // ---------------- 标签切换 ----------------
  activateTab: (id: string | null) => Promise<boolean>
  // ---------------- 源码模式 ----------------
  /** 旧调用方可缺省；缺省时使用内部默认实现（不影响生产路径注入） */
  sourceModeRef?: MutableRefObject<boolean>
  setSourceMode?: Dispatch<SetStateAction<boolean>>
  setSourceReloadTick?: Dispatch<SetStateAction<number>>
  // ---------------- UI / TOC ----------------
  editorReady: boolean
  menu: ContextMenuState | null
  tocItems: TocItem[]
  /** 标签载入编辑器后的回调（转发给 useFileActions） */
  onTabShown?: () => void
}

export function useAppInteractions(deps: AppInteractionsDeps) {
  const {
    setEditorReady,
    setNotice,
    setPrompt,
    setGuard,
    setTocItems,
    setActiveHeadingId,
    setMenu,
    editorRef,
    scrollRef,
    guardResolveRef,
    noticeTimerRef,
    storageAlertedRef,
    promptResolveRef,
    activeTabIdRef,
    contentRef,
    editVersionRef,
    getTab,
    updateTab,
    scheduleSave,
    discardTabChanges,
    saveTabOrDraft,
    menu,
  } = deps

  /** 当前挂在活实例上的 TOC update 监听，供实例重建 / 销毁时解绑 */
  const tocUpdateRef = useRef<{ inst: Editor; handler: () => void } | null>(null)

  const { openPrompt, closePrompt, showNotice, persistWidth } = usePromptNotice({
    setNotice,
    setPrompt,
    noticeTimerRef,
    storageAlertedRef,
    promptResolveRef,
  })

  // ==========================================================================
  // 未保存确认（关闭标签 / 关闭窗口 / 退出共用；切换与新建不再弹确认）
  // ==========================================================================
  /** 返回 true 表示可以继续目标动作，false 表示用户取消 */
  function guardDirtyTab(
    tabId: string | null,
    options?: { title?: string; note?: string },
  ): Promise<boolean> {
    const tab = getTab(tabId)
    if (!tab || !tab.dirty) return Promise.resolve(true)
    return new Promise<boolean>((resolve) => {
      // 同一时刻只应有一个确认流程；兜底先取消旧流程
      guardResolveRef.current?.('cancel')
      const resolveGuard = (action: SaveGuardAction) => {
        guardResolveRef.current = null
        if (action === 'cancel') {
          resolve(false)
        } else if (action === 'discard') {
          discardTabChanges(tab.id)
          resolve(true)
        } else {
          void saveTabOrDraft(tab.id).then(resolve)
        }
      }
      guardResolveRef.current = resolveGuard
      setGuard({ name: tab.title, title: options?.title, note: options?.note, onResolve: resolveGuard })
    })
  }

  const tabActions = useTabActions({ ...deps, openPrompt, guardDirtyTab })
  const fileActions = useFileActions({
    ...deps,
    sourceModeRef: deps.sourceModeRef ?? { current: false },
    setSourceMode: deps.setSourceMode ?? (() => {}),
    setSourceReloadTick: deps.setSourceReloadTick ?? (() => {}),
    openPrompt,
    showNotice,
  })

  // 每次 onChange 都扫 —— 最可靠的信号
  function rescanTocNow() {
    const ed = editorRef.current?.getEditor()
    if (ed) setTocItems(extractToc(ed))
  }

  // ==========================================================================
  // 编辑器回调
  // ==========================================================================
  /** 用户输入：正文写入 contentRef，dirty 显式置位；文件标签安排自动保存 */
  function onEditorChange(md: string) {
    const id = activeTabIdRef.current
    const tab = id === null ? undefined : getTab(id)
    if (id === null || !tab) return
    contentRef.current.set(id, md)
    editVersionRef.current.set(id, (editVersionRef.current.get(id) ?? 0) + 1)
    // 文件标签只要编辑过就算未保存；草稿仅在真的有内容时才算
    const nextDirty = tab.path !== null || md.trim().length > 0
    if (tab.dirty !== nextDirty) updateTab(id, { dirty: nextDirty })
    // 写盘保护中的标签不安排自动保存，改动保留在标签里等用户裁决
    if (tab.path !== null && tab.unsupportedReason === null) scheduleSave(id)
    // 每次内容变更立刻重扫 TOC —— 这是最可靠的时机，不会漏掉任何用户输入
    rescanTocNow()
  }

  function onEditorReady(inst: Editor) {
    // 编辑器固定以空白挂载，当前标签的内容由 showTabInEditor 统一载入（含不支持语法的降级 / 保护判断）
    const tab = activeTabIdRef.current === null ? undefined : getTab(activeTabIdRef.current)
    // StrictMode 下会创建两个实例，被丢弃实例的 create 事件异步晚到（见 TiptapEditor 的 onCreate 注释）。
    // 用它的空文档重扫会把恢复后刚算好的 TOC 覆盖成 []，且程序化载入不产生补偿事务，TOC 会一直空着。
    // 因此只认 handle 上的活实例：身份不符 或 已销毁时一律忽略。
    if (inst.isDestroyed) return
    const live = editorRef.current?.getEditor() ?? null
    if (live !== null && live !== inst) return
    setEditorReady(true)
    // 统一以 handle 上的活实例重扫，不信任回调参数里的实例
    rescanTocNow()
    // 解绑旧实例上的 update 监听：实例重建（含 StrictMode 双实例）时不累积
    const prev = tocUpdateRef.current
    if (prev) prev.inst.off('update', prev.handler)
    const onUpdate = () => {
      // 每次 update 再扫一次（兜底）
      setTocItems(extractToc(inst))
    }
    inst.on('update', onUpdate)
    // 实例销毁时解绑（Tiptap destroy() 先 emit('destroy') 再清理全部监听）
    inst.on('destroy', () => {
      inst.off('update', onUpdate)
      if (tocUpdateRef.current?.handler === onUpdate) tocUpdateRef.current = null
    })
    tocUpdateRef.current = { inst, handler: onUpdate }
    const initialTop = tab?.scrollTop ?? 0
    window.requestAnimationFrame(() => {
      const el = scrollRef.current
      if (el && tab) el.scrollTop = initialTop
    })
  }

  // ==========================================================================
  // TOC 点击跳转：按 id 中的 heading 文档位置（pos）在 ProseMirror 视图里精确定位 DOM 并平滑滚动
  // ==========================================================================
  function handleTocJump(id: string, _level: number) {
    const ed = editorRef.current?.getEditor()
    if (!ed || ed.isDestroyed) return
    // id 形如 h-<pos>-<encodeURIComponent(标题前 40 字)>，pos 为 heading 在文档中的位置
    const match = /^h-(\d+)-(.+)$/.exec(id)
    if (!match) return
    const pos = Number(match[1])
    const node = ed.state.doc.nodeAt(pos)
    if (!node || node.type.name !== 'heading') return
    // 文档已变化导致位置失效时放弃，避免跳到错误的标题
    if (encodeURIComponent(node.textContent.trim().slice(0, 40)) !== match[2]) return
    const el = ed.view.nodeDOM(pos)
    if (!(el instanceof HTMLElement)) return
    el.scrollIntoView({ behavior: 'smooth', block: 'start' })
    setActiveHeadingId(id)
    // 短暂高亮
    el.style.transition = 'background 0.4s'
    el.style.background = '#fef3c7'
    window.setTimeout(() => {
      el.style.background = ''
    }, 600)
  }

  // ==========================================================================
  // 其它：菜单关闭
  // ==========================================================================
  useEffect(() => {
    if (!menu) return
    function close() {
      setMenu(null)
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setMenu(null)
    }
    window.addEventListener('mousedown', close)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [menu, setMenu])

  return {
    queueOpenFile: fileActions.queueOpenFile,
    openPrompt,
    closePrompt,
    showNotice,
    persistWidth,
    rescanTocNow,
    forceCloseTabs: tabActions.forceCloseTabs,
    enterEmptyState: tabActions.enterEmptyState,
    openOrFocus: fileActions.openOrFocus,
    showTabInEditor: fileActions.showTabInEditor,
    toggleSourceMode: fileActions.toggleSourceMode,
    handleCloseTab: tabActions.handleCloseTab,
    handleCloseOthers: tabActions.handleCloseOthers,
    handleReorderTabs: tabActions.handleReorderTabs,
    removeTab: tabActions.removeTab,
    handleOpenFileDialog: fileActions.handleOpenFileDialog,
    handleNewDraft: fileActions.handleNewDraft,
    guardDirtyTab,
    onEditorChange,
    onEditorReady,
    handleTocJump,
  }
}

export type AppInteractions = ReturnType<typeof useAppInteractions>
