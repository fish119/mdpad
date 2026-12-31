import { lazy, useCallback, useEffect, useRef } from 'react'
import { setEditorFontSize as persistEditorFontSize } from './api'
import type { TiptapEditorHandle } from './components/TiptapEditor'
import { AppLayout } from './components/AppLayout'
import type { AppInteractions } from './hooks/useAppInteractions'
import { useAppInteractions } from './hooks/useAppInteractions'
import { useAppState } from './hooks/useAppState'
import { useTabs } from './hooks/useTabs'
import { useSavePipeline } from './hooks/useSavePipeline'
import { useSaveActions } from './hooks/useSaveActions'
import { useExitGuard } from './hooks/useExitGuard'
import { useCloseGuard } from './hooks/useCloseGuard'
import { useTabSwitch } from './hooks/useTabSwitch'
import { useFileOps } from './hooks/useFileOps'
import { useExternalChanges } from './hooks/useExternalChanges'
import { useBootstrap } from './hooks/useBootstrap'
import { useAppEvents } from './hooks/useAppEvents'
import { useShortcuts } from './hooks/useShortcuts'
import { useSearchReveal } from './hooks/useSearchReveal'

// 编辑器依赖最重，拆成独立 chunk；先显示三栏框架，再异步挂载编辑器。
const TiptapEditor = lazy(() =>
  import('./components/TiptapEditor').then((module) => ({ default: module.TiptapEditor })),
)

export default function App() {
  // ---------------- 标签状态（状态流收拢在 useTabs） ----------------
  const tabsApi = useTabs()
  const {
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
  } = tabsApi
  const activeTab = tabs.find((t) => t.id === activeTabId) ?? null
  /** 当前标签的磁盘路径；null 表示草稿或空态 */
  const currentPath = activeTab?.path ?? null
  /** 源码模式展示的原文：优先取正文缓存（含未保存改动），其次磁盘快照 */
  const sourceText =
    activeTabId === null ? '' : (contentRef.current.get(activeTabId) ?? activeTab?.lastSavedContent ?? '')

  // ---------------- 界面状态与 ref（收拢在 useAppState） ----------------
  const state = useAppState()
  const {
    setWorkspaces,
    setTrees,
    setExpanded,
    setMenu,
    setDialog,
    setError,
    notice,
    guard,
    prompt,
    dialog,
    settingsOpen,
    quickOpen,
    setQuickOpen,
    searchOpen,
    setSearchOpen,
    setEditorFontFamily,
    setContentWidthPercent,
    setEditorFontSize,
    lastSelectedDirRef,
    setEditorMounted,
    scrollRef,
    loadedTabIdRef,
    noticeTimerRef,
    workspacesRef,
    setActiveHeadingId,
  } = state

  // ---------------- 编辑器 / 保存相关 ref ----------------
  const editorRef = useRef<TiptapEditorHandle | null>(null)

  /** 正文字号变化后防抖写入配置：连续滚动缩放只落盘一次 */
  const fontSizeSaveTimerRef = useRef<number | null>(null)
  const changeEditorFontSize = useCallback(
    (size: number) => {
      setEditorFontSize(size)
      if (fontSizeSaveTimerRef.current !== null) window.clearTimeout(fontSizeSaveTimerRef.current)
      fontSizeSaveTimerRef.current = window.setTimeout(() => {
        fontSizeSaveTimerRef.current = null
        // 写盘失败不影响本次显示的字号，下次调整时会再次写入
        void persistEditorFontSize(size).catch(() => {})
      }, 400)
    },
    [setEditorFontSize],
  )

  // 全局搜索命中定位：目标标签载入后由 useFileActions 的布局 effect 末尾回调消费待定位项
  const { revealSearchHit, consumePendingReveal } = useSearchReveal({
    editorRef,
    activeTabIdRef,
    loadedTabIdRef,
    contentRef,
    findTabByPath,
  })

  // 交互实现收拢在 useAppInteractions（在其它 hooks 之后调用），
  // 先以 ref 转发，供之前的 hooks 在事件 / 副作用中调用当前渲染的实现。
  const actionsRef = useRef<AppInteractions | null>(null)
  const openPrompt: AppInteractions['openPrompt'] = (...args) => actionsRef.current!.openPrompt(...args)
  const showTabInEditor: AppInteractions['showTabInEditor'] = (...args) => actionsRef.current!.showTabInEditor(...args)
  const removeTab: AppInteractions['removeTab'] = (...args) => actionsRef.current!.removeTab(...args)
  const showNotice: AppInteractions['showNotice'] = (...args) => actionsRef.current!.showNotice(...args)
  const forceCloseTabs: AppInteractions['forceCloseTabs'] = (...args) => actionsRef.current!.forceCloseTabs(...args)
  const queueOpenFile: AppInteractions['queueOpenFile'] = (...args) => actionsRef.current!.queueOpenFile(...args)
  const openOrFocus: AppInteractions['openOrFocus'] = (...args) => actionsRef.current!.openOrFocus(...args)
  const handleNewDraft: AppInteractions['handleNewDraft'] = (...args) => actionsRef.current!.handleNewDraft(...args)
  const handleOpenFileDialog: AppInteractions['handleOpenFileDialog'] = (...args) => actionsRef.current!.handleOpenFileDialog(...args)
  const toggleSourceMode: AppInteractions['toggleSourceMode'] = (...args) => actionsRef.current!.toggleSourceMode(...args)

  // ---------------- 保存管线（防抖 / 在飞写盘 / 写入版本号收拢在 useSavePipeline） ----------------
  const savePipeline = useSavePipeline({
    getTab,
    updateTab,
    contentRef,
    editVersionRef,
    setError,
    editorRef,
  })
  const {
    scheduleSave,
    cancelPendingSave,
    saveTab,
    waitForPendingWritesFor,
    suspendAutoSave,
    resumeAutoSave,
    restoreSuspendedPendingSave,
  } = savePipeline

  // ---------------- 保存 / 另存为 / 弃改（收拢在 useSaveActions） ----------------
  const saveActions = useSaveActions({
    getTab,
    findTabByPath,
    updateTab,
    activeTabIdRef,
    contentRef,
    lastSelectedDirRef,
    workspacesRef,
    cancelPendingSave,
    saveTab,
    showTabInEditor,
    openPrompt,
    setExpanded,
    removeTab,
    activateTab: (id) => activateTab(id),
    refreshAll: (list) => refreshAll(list),
    setError,
    editorRef,
  })
  const { discardTabChanges, saveTabOrDraft, saveActive } = saveActions

  // ---------------- 关闭 / 退出结算（收拢在 useExitGuard） ----------------
  const exitGuard = useExitGuard({
    openPrompt,
    tabsRef,
    getTab,
    activeTabIdRef,
    suspendAutoSave,
    resumeAutoSave,
    restoreSuspendedPendingSave,
    scheduleSave,
    discardTabChanges,
    saveTabOrDraft,
    requestClose: () => closeGuard.requestClose(),
  })
  const { handleCloseRequest, handleExitRequest } = exitGuard

  // ---------------- 关闭拦截 / 二次强退（窗口关闭事件收拢在 useCloseGuard） ----------------
  const closeGuard = useCloseGuard({ resolveClose: handleCloseRequest })

  // ---------------- 文件操作 / 外部变更 hooks ----------------
  const fileOps = useFileOps({
    setWorkspaces,
    setTrees,
    setExpanded,
    setMenu,
    setDialog,
    setError,
    showNotice,
    openPrompt,
    lastSelectedDirRef,
    workspacesRef,
    tabsRef,
    commitTabs,
    waitForPendingWritesFor,
    forceCloseTabs,
    queueOpenFile,
    getCurrentPath: () => currentPath,
  })
  const { refreshAll, handleRemoveWorkspace } = fileOps
  const onHiddenEntriesChanged = () => refreshAll(workspacesRef.current)

  const externalChanges = useExternalChanges({
    getTab,
    findTabByPath,
    activeTabIdRef,
    contentRef,
    updateTab,
    cancelPendingSave,
    scheduleSave,
    showNotice,
    forceCloseTabs,
    workspacesRef,
    handleRemoveWorkspace,
    showTabInEditor,
    editorRef,
  })
  const { externalPrompt, handleExternalFileChange, handlePathRemoved } = externalChanges

  // ---------------- 标签切换与快照（收拢在 useTabSwitch） ----------------
  const tabSwitch = useTabSwitch({
    activeTabIdRef,
    getTab,
    updateTab,
    setActiveTabId,
    editorRef,
    scrollRef,
    loadedTabIdRef,
    onActiveTabChange: () => setActiveHeadingId(null),
  })
  const { activateTab } = tabSwitch

  // ==========================================================================
  // 初始化 & 启动恢复（收拢在 useBootstrap）
  // ==========================================================================
  const bootstrap = useBootstrap({
    setWorkspaces,
    setTrees,
    setExpanded,
    setEditorFontFamily,
    setContentWidthPercent,
    setEditorFontSize,
    setThemeMode: state.setThemeMode,
    setShowHidden: state.setShowHidden,
    setError,
    setEditorMounted,
    tabs,
    activeTabId,
    tabsRef,
    activeTabIdRef,
    contentRef,
    commitTabs,
    setActiveTabId,
    findTabByPath,
    getTab,
    showNotice,
    openOrFocus,
    noticeTimerRef,
  })

  // 挂载时订阅 Rust 端 emit 的事件（只订阅一次，经 actionsRef 调最新实现）
  useAppEvents({
    openOrFocus,
    handleExternalFileChange,
    handlePathRemoved,
    handleExitRequest,
    refreshAll,
    workspacesRef,
    queueOpenFile,
  })

  // ==========================================================================
  // 快捷键（收拢在 useShortcuts）
  // ==========================================================================
  useShortcuts({
    handleNewDraft,
    handleOpenFileDialog,
    saveActive,
    openQuickOpen: () => setQuickOpen(true),
    openSearch: () => setSearchOpen(true),
    toggleSourceMode,
    dialog,
    prompt,
    externalPrompt,
    settingsOpen,
    closePending: closeGuard.closePending,
    guard,
    notice,
    quickOpen,
    searchOpen,
  })

  const interactions = useAppInteractions({
    ...state,
    ...tabsApi,
    ...savePipeline,
    ...saveActions,
    ...exitGuard,
    ...externalChanges,
    ...tabSwitch,
    ...bootstrap,
    editorRef,
    onTabShown: consumePendingReveal,
  })
  useEffect(() => {
    actionsRef.current = interactions
  })

  // ==========================================================================
  // 渲染
  // ==========================================================================
  return (
    <AppLayout
      {...tabsApi}
      {...state}
      {...fileOps}
      {...externalChanges}
      {...tabSwitch}
      {...saveActions}
      {...interactions}
      closeGuard={closeGuard}
      TiptapEditor={TiptapEditor}
      editorRef={editorRef}
      onEditorFontSizeChange={changeEditorFontSize}
      sourceText={sourceText}
      onHiddenEntriesChanged={onHiddenEntriesChanged}
      onPickSearchHit={(hit, query) => revealSearchHit(hit.path, hit.line, query, openOrFocus)}
    />
  )
}
