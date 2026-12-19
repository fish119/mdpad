import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { open } from '@tauri-apps/plugin-dialog'
import type { ContextMenuState, NameDialogState, Tab, TreeNode, Workspace } from './types'
import {
  errMsg,
  readFile,
} from './api'
import { FileTree } from './components/FileTree'
import { ContextMenu } from './components/ContextMenu'
import { NameDialog } from './components/NameDialog'
import { SettingsDialog } from './components/SettingsDialog'
import { TabBar } from './components/TabBar'
import { StrongExitBar } from './components/StrongExitBar'
import type { TiptapEditorHandle } from './components/TiptapEditor'
import { TocPanel, extractToc, type TocItem } from './components/TocPanel'
import { SaveGuardDialog } from './components/dialogs/SaveGuardDialog'
import { PromptDialog } from './components/dialogs/PromptDialog'
import { ExternalChangeDialog } from './components/dialogs/ExternalChangeDialog'
import { NoticeToast } from './components/dialogs/NoticeToast'
import { StatusBar } from './components/StatusBar'
import { EmptyState } from './components/EmptyState'
import type { PromptChoice, PromptState, SaveGuardAction, SaveGuardState } from './components/dialogs/types'
import type { Editor } from '@tiptap/core'
import {
  closeTab as closeTabLogic,
  closeTabsMatching,
  createDraftTab,
  createFileTab,
  dirOf,
  fileNameOf,
  isSupportedOpenPath,
  isUnder,
  reorderTabs,
} from './utils/tabs'
import { readStoredInt, writeStoredValue } from './utils/safeStorage'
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

// 编辑器依赖最重，拆成独立 chunk；先显示三栏框架，再异步挂载编辑器。
const TiptapEditor = lazy(() =>
  import('./components/TiptapEditor').then((module) => ({ default: module.TiptapEditor })),
)

const LS_LEFT = 'mdpad.leftWidth'
const LS_RIGHT = 'mdpad.rightWidth'
const DEFAULT_LEFT = 256
const DEFAULT_RIGHT = 208
const MIN_LEFT = 256
const MIN_RIGHT = 208
const MIN_MIDDLE = 240

/** 可拖拽的竖向分割条：mousedown → document mousemove/mouseup，清理彻底，支持夹逼最小值。 */
function ResizeBar({
  side,
  width,
  onChange,
  onCommit,
}: {
  side: 'left' | 'right'
  width: number
  onChange: (next: number) => void
  /** 拖拽结束（mouseup）时回调最终宽度，用于单次持久化；拖拽过程中不触发 */
  onCommit: (next: number) => void
}) {
  function onMouseDown(e: React.MouseEvent) {
    e.preventDefault()
    const startX = e.clientX
    const startWidth = width
    let latest = startWidth

    function onMove(ev: globalThis.MouseEvent) {
      const total = window.innerWidth
      const delta = ev.clientX - startX
      let next = side === 'left' ? startWidth + delta : startWidth - delta
      if (side === 'left') {
        next = Math.max(MIN_LEFT, Math.min(total - MIN_RIGHT - MIN_MIDDLE, next))
      } else {
        next = Math.max(MIN_RIGHT, Math.min(total - MIN_LEFT - MIN_MIDDLE, next))
      }
      latest = next
      onChange(next)
    }
    function onUp() {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
      if (latest !== startWidth) onCommit(latest)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
  }

  return (
    <div
      onMouseDown={onMouseDown}
      className="mdp-no-print group relative w-1 shrink-0 cursor-col-resize bg-transparent"
      title="拖动调整宽度"
    >
      <div className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-slate-200 transition-colors group-hover:bg-sky-400" />
    </div>
  )
}

export default function App() {
  // ---------------- 工作区 & 目录树 ----------------
  const [workspaces, setWorkspaces] = useState<Workspace[]>([])
  const [trees, setTrees] = useState<Record<string, TreeNode[]>>({})
  const [expanded, setExpanded] = useState<Set<string>>(new Set())

  // ---------------- 标签状态（状态流收拢在 useTabs） ----------------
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
  } = useTabs()
  const activeTab = tabs.find((t) => t.id === activeTabId) ?? null
  /** 当前标签的磁盘路径；null 表示草稿或空态 */
  const currentPath = activeTab?.path ?? null
  const dirty = activeTab?.dirty ?? false

  // ---------------- UI 状态 ----------------
  const [menu, setMenu] = useState<ContextMenuState | null>(null)
  const [dialog, setDialog] = useState<NameDialogState | null>(null)
  const [error, setError] = useState<string | null>(null)
  /** 轻提示（例如文件被外部修改后已自动重载），几秒后自动消失 */
  const [notice, setNotice] = useState<string | null>(null)
  /** dirty 保护弹窗 */
  const [guard, setGuard] = useState<SaveGuardState>(null)
  /** 通用弹窗：写盘保护确认 / 另存为覆盖确认 / 文件解析失败提示 */
  const [prompt, setPrompt] = useState<PromptState | null>(null)
  /** 编辑器正文字体；null 表示使用系统默认字体 */
  const [editorFontFamily, setEditorFontFamily] = useState<string | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  /** 左栏宽度（px），localStorage 持久化 */
  const [leftWidth, setLeftWidth] = useState(() => readStoredInt(LS_LEFT, DEFAULT_LEFT))
  /** 右栏宽度（px），localStorage 持久化 */
  const [rightWidth, setRightWidth] = useState(() => readStoredInt(LS_RIGHT, DEFAULT_RIGHT))
  /** 正文区域占中间栏的百分比，默认 70 */
  const [contentWidthPercent, setContentWidthPercent] = useState<number>(70)
  /** 最近选中的工作区目录（另存为时默认定位） */
  const lastSelectedDirRef = useRef<string | null>(null)
  /** 编辑器实例是否已创建 */
  const [editorReady, setEditorReady] = useState(false)
  /** 首屏壳渲染后再挂载编辑器，避免 Tiptap 阻塞窗口显示 */
  const [editorMounted, setEditorMounted] = useState(false)
  /** 打开文件统一入口：冷启动 / 单实例 / Ctrl+O / 拖拽都先到这里，再走 openOrFocus */
  function queueOpenFile(path: string) {
    if (!isSupportedOpenPath(path)) return
    if (bootReadyRef.current) {
      void openOrFocus(path)
    } else {
      pendingOpensRef.current.push(path)
    }
  }

  // ---------------- 编辑器 / 保存相关 ref ----------------
  const editorRef = useRef<TiptapEditorHandle | null>(null)
  /** 编辑画布的滚动容器：切标签时记忆 / 恢复每个标签的滚动位置 */
  const scrollRef = useRef<HTMLDivElement | null>(null)
  /** 编辑器当前已载入的标签 id：切标签 / 显式重载（needsReload 语义）时据此决定是否 loadContent */
  const loadedTabIdRef = useRef<string | null>(null)
  const guardResolveRef = useRef<((action: SaveGuardAction) => void) | null>(null)
  const noticeTimerRef = useRef<number | null>(null)
  /** 存储写入失败提示只弹一次，避免拖拽 / 多次操作反复打扰 */
  const storageAlertedRef = useRef(false)
  const promptResolveRef = useRef<((choice: PromptChoice) => void) | null>(null)

  // 监听回调只在挂载时订阅一次，用 ref 读取最新状态，避免闭包陈旧
  const workspacesRef = useRef<Workspace[]>(workspaces)
  useEffect(() => {
    workspacesRef.current = workspaces
  })

  // ---------------- 保存管线（防抖 / 在飞写盘 / 写入版本号收拢在 useSavePipeline） ----------------
  const savePipeline = useSavePipeline({
    getTab,
    updateTab,
    contentRef,
    editVersionRef,
    setError,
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
  const { discardTabChanges, saveTabOrDraft, saveAsDraft, saveActive } = useSaveActions({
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
  })

  // ---------------- 关闭 / 退出结算（收拢在 useExitGuard） ----------------
  const { settleAutoSave, handleCloseRequest, handleExitRequest } = useExitGuard({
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

  // ---------------- 关闭拦截 / 二次强退（窗口关闭事件收拢在 useCloseGuard） ----------------
  const closeGuard = useCloseGuard({ resolveClose: handleCloseRequest })

  /** 弹出通用确认 / 提示弹窗；同一时刻只保留一个，后弹出的会取消先前的（按 cancel 结算） */
  function openPrompt(title: string, message: string, options: Partial<PromptState> = {}) {
    promptResolveRef.current?.('cancel')
    return new Promise<PromptChoice>((resolve) => {
      promptResolveRef.current = resolve
      setPrompt({ title, message, cancel: true, confirmLabel: '确定', ...options })
    })
  }

  function closePrompt(choice: PromptChoice) {
    const cb = promptResolveRef.current
    promptResolveRef.current = null
    setPrompt(null)
    cb?.(choice)
  }

  // ---------------- 文件操作 / 外部变更 hooks ----------------
  const {
    refreshAll,
    handleAddWorkspace,
    handleRemoveWorkspace,
    toggleExpand,
    openMenu,
    handleMenuSelect,
    handleDelete,
    handleDialogConfirm,
    handleSidebarRename,
    handleMove,
    handleAddCurrentDir,
  } = useFileOps({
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

  const {
    externalPrompt,
    externalPromptRef,
    hideExternalPrompt,
    resolveExternalChange,
    handleExternalFileChange,
    handlePathRemoved,
    keepLocalChanges,
    confirmReloadExternal,
  } = useExternalChanges({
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
  })

  function showNotice(text: string) {
    setNotice(text)
    if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current)
    noticeTimerRef.current = window.setTimeout(() => setNotice(null), 4000)
  }

  /** 栏宽拖拽结束后持久化一次；写入失败（配额满 / 存储被禁用）只提示，不影响继续使用 */
  function persistWidth(key: string, value: number) {
    if (writeStoredValue(key, String(value))) return
    if (storageAlertedRef.current) return
    storageAlertedRef.current = true
    showNotice('本地设置无法保存（存储不可用或空间已满），本次调整仅在当前会话生效')
  }

  // ---------------- TOC ----------------
  const [tocItems, setTocItems] = useState<TocItem[]>([])
  const [activeHeadingId, setActiveHeadingId] = useState<string | null>(null)

  // ---------------- 标签切换与快照（收拢在 useTabSwitch） ----------------
  const { activateTab } = useTabSwitch({
    activeTabIdRef,
    getTab,
    updateTab,
    setActiveTabId,
    editorRef,
    scrollRef,
    loadedTabIdRef,
    onActiveTabChange: () => setActiveHeadingId(null),
  })

  // 每次 onChange 都扫 —— 最可靠的信号
  function rescanTocNow() {
    const ed = editorRef.current?.getEditor()
    if (ed) setTocItems(extractToc(ed))
  }

  // ==========================================================================
  // 初始化 & 启动恢复（收拢在 useBootstrap）
  // ==========================================================================
  const { bootReadyRef, pendingOpensRef } = useBootstrap({
    setWorkspaces,
    setTrees,
    setExpanded,
    setEditorFontFamily,
    setContentWidthPercent,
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

  // ==========================================================================
  // 打开 / 切换 / 关闭标签
  // ==========================================================================
  /** 已打开则聚焦，未打开则读取并新增标签；目标文件的读盘失败不改变现有状态 */
  async function openOrFocus(path: string) {
    if (!isSupportedOpenPath(path)) return
    lastSelectedDirRef.current = dirOf(path)
    const existing = findTabByPath(path)
    if (existing) {
      void activateTab(existing.id)
      return
    }
    let md: string
    try {
      md = await readFile(path)
    } catch (e) {
      setError(errMsg(e))
      return
    }
    // 读盘期间可能已被其它请求打开
    const raced = findTabByPath(path)
    if (raced) {
      void activateTab(raced.id)
      return
    }
    const again = findTabByPath(path)
    if (again) {
      void activateTab(again.id)
      return
    }
    const tab = createFileTab(path, fileNameOf(path), md)
    contentRef.current.set(tab.id, md)
    commitTabs([...tabsRef.current, tab])
    void activateTab(tab.id)
  }

  /** 把标签内容载入常驻编辑器，并恢复光标 / 滚动位置。返回是否载入成功 */
  function showTabInEditor(tab: Tab | undefined, options?: { force?: boolean }): boolean {
    const handle = editorRef.current
    if (!tab || !handle) {
      if (!tab) setTocItems([])
      return false
    }
    const md = contentRef.current.get(tab.id) ?? tab.lastSavedContent
    // S3：只按「当前载入的是哪个标签」判断；显式重载 / 弃改回退通过 force 强制刷新
    const mustLoad = options?.force === true || loadedTabIdRef.current !== tab.id
    if (mustLoad) {
      const result = handle.loadContent(md, tab.selection)
      if (result === 'failed') {
        // 载入失败：编辑器已清空，与当前标签保持对应（不会把别的标签正文写进本标签）；
        // 同时进入写盘保护，避免把空白内容自动保存回原文件
        loadedTabIdRef.current = tab.id
        contentRef.current.set(tab.id, '')
        updateTab(tab.id, {
          dirty: false,
          externalChange: null,
          unsupportedReason: '内容解析失败，当前仅显示空白',
        })
        setTocItems([])
        setActiveHeadingId(null)
        // 延后到宏任务再弹窗：此刻仍在 React 提交阶段，同步弹窗会与编辑器的同步重渲染打架
        window.setTimeout(() => {
          void openPrompt(
            '无法打开文件',
            `「${tab.title}」的内容无法被编辑器解析，已按空白显示。为避免损坏原文件，该标签已暂停自动保存；关闭后重新打开可再次尝试。`,
            { cancel: false },
          )
        }, 0)
        return false
      }
      if (result === 'degraded' && tab.unsupportedReason === null) {
        // 部分内容无法解析（已尽量显示其余部分）：未知的语法损耗同样要停自动保存，等用户裁决
        updateTab(tab.id, { unsupportedReason: '有部分内容无法解析，未按原样显示' })
      }
      loadedTabIdRef.current = tab.id
      const ed = handle.getEditor()
      if (ed) setTocItems(extractToc(ed))
      setActiveHeadingId(null)
      if (result === 'degraded') showNotice(`「${tab.title}」有部分内容无法解析，已暂停自动保存`)
    }
    const top = tab.scrollTop
    window.requestAnimationFrame(() => {
      if (activeTabIdRef.current !== tab.id) return
      const el = scrollRef.current
      if (el) el.scrollTop = top
    })
    // 后台标签被外部修改过：切回时再读取最新内容并处理
    if (tab.externalChange && tab.path) {
      updateTab(tab.id, { externalChange: null })
      void resolveExternalChange(tab.id, tab.path)
    }
    return true
  }

  // activeTabId 变化、或编辑器实例新建后，把当前标签载入编辑器
  useLayoutEffect(() => {
    if (!editorReady) return
    showTabInEditor(getTab(activeTabIdRef.current))
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTabId, editorReady])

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

  async function handleOpenFileDialog() {
    try {
      const path = await open({
        multiple: false,
        title: '打开 Markdown 或文本文件',
        filters: [
          { name: 'Markdown', extensions: ['md', 'markdown', 'mdown', 'mkd', 'mkdn'] },
          { name: '文本文件', extensions: ['txt', 'text'] },
          { name: '所有文件', extensions: ['*'] },
        ],
      })
      if (typeof path === 'string' && isSupportedOpenPath(path)) queueOpenFile(path)
    } catch (e) {
      setError(errMsg(e))
    }
  }

  /** 新建草稿：新增一个草稿标签（允许同时存在多个草稿） */
  async function handleNewDraft() {
    const tab = createDraftTab()
    contentRef.current.set(tab.id, '')
    commitTabs([...tabsRef.current, tab])
    // 走统一切换入口：先快照旧标签选区 / 滚动位置，草稿标签不触发任何写盘
    void activateTab(tab.id)
  }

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
    inst.on('update', () => {
      // 每次 update 再扫一次（兜底）
      setTocItems(extractToc(inst))
    })
    const initialTop = tab?.scrollTop ?? 0
    window.requestAnimationFrame(() => {
      const el = scrollRef.current
      if (el && tab) el.scrollTop = initialTop
    })
  }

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
    dialog,
    prompt,
    externalPrompt,
    settingsOpen,
    closePending: closeGuard.closePending,
    guard,
    notice,
  })

  // ==========================================================================
  // TOC 点击跳转：在 ProseMirror 内查找对应 heading 的 DOM 并平滑滚动
  // ==========================================================================
  function handleTocJump(_id: string, level: number) {
    if (!editorRef.current) return
    const tiptapDom = document.querySelector('.mdp-editor .ProseMirror') as HTMLElement | null
    if (!tiptapDom) return
    const allHeadings = tiptapDom.querySelectorAll<HTMLHeadingElement>('h1, h2, h3, h4')
    const idx = tocItems.findIndex((it) => it.level === level && it.id === _id)
    if (idx >= 0 && allHeadings[idx]) {
      const el = allHeadings[idx]
      el.scrollIntoView({ behavior: 'smooth', block: 'start' })
      setActiveHeadingId(_id)
      // 短暂高亮
      el.style.transition = 'background 0.4s'
      el.style.background = '#fef3c7'
      window.setTimeout(() => {
        el.style.background = ''
      }, 600)
    }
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
  }, [menu])

  // ==========================================================================
  // 渲染
  // ==========================================================================
  const displayName = activeTab?.title ?? ''
  const fullPath = currentPath ?? ''
  const externalPromptTab = externalPrompt
    ? (tabs.find((t) => t.id === externalPrompt.tabId) ?? null)
    : null
  const currentFileOutsideWorkspace =
    currentPath !== null && !workspaces.some((ws) => isUnder(ws.path, currentPath))
  const sidebarShortcutsEnabled =
    dialog === null &&
    prompt === null &&
    externalPrompt === null &&
    !settingsOpen &&
    !closeGuard.closePending &&
    guard === null &&
    menu === null
  const editorFontStack = editorFontFamily
    ? `"${editorFontFamily.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}", 'Segoe UI', 'Microsoft YaHei', system-ui, sans-serif`
    : `'Segoe UI', 'Microsoft YaHei', system-ui, sans-serif`

  return (
    <div
      className="mdp-app flex h-screen w-screen overflow-hidden bg-white text-slate-800"
      style={{
        '--editor-font-family': editorFontStack,
        '--editor-content-width': `${contentWidthPercent}%`,
      } as CSSProperties}
    >
      {/* ===================== 左侧：目录树 ===================== */}
      <aside
        className="mdp-no-print flex shrink-0 flex-col bg-slate-50"
        style={{ width: leftWidth }}
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-3 py-2">
          <span className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
            工作区
          </span>
          <button
            onClick={handleAddWorkspace}
            className="flex h-6 w-6 items-center justify-center rounded text-lg text-slate-500 hover:bg-slate-200"
            title="添加本地文件夹"
          >
            +
          </button>
        </div>
        <FileTree
          workspaces={workspaces}
          trees={trees}
          expanded={expanded}
          selected={currentPath}
          shortcutsEnabled={sidebarShortcutsEnabled}
          onToggle={toggleExpand}
          onSelect={(p) => queueOpenFile(p)}
          onMenu={openMenu}
          onMove={handleMove}
          onRename={handleSidebarRename}
          onDelete={(p) => void handleDelete(p, { confirmTrash: true })}
        />
        <div className="border-t border-slate-200 px-3 py-2">
          <button
            onClick={() => setSettingsOpen(true)}
            className="flex h-8 w-8 items-center justify-center rounded text-base text-slate-400 hover:bg-slate-200 hover:text-slate-700"
            title="设置"
            aria-label="设置"
          >
            <span aria-hidden="true" className="leading-none">
              ⚙
            </span>
          </button>
        </div>
        {error ? (
          <div className="flex items-start justify-between gap-2 border-t border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            <span>{error}</span>
            <button className="font-semibold" onClick={() => setError(null)}>
              ×
            </button>
          </div>
        ) : null}
      </aside>

      <ResizeBar
        side="left"
        width={leftWidth}
        onChange={setLeftWidth}
        onCommit={(next) => persistWidth(LS_LEFT, next)}
      />

      {/* ===================== 中间：编辑画布 ===================== */}
      <main className="mdp-main flex min-w-0 flex-1 flex-col bg-stone-50">
        {tabs.length > 0 ? (
          <TabBar
            tabs={tabs}
            activeId={activeTabId}
            onSelect={(id) => void activateTab(id)}
            onClose={(id) => void handleCloseTab(id)}
            onReorder={handleReorderTabs}
            onCloseOthers={(id) => void handleCloseOthers(id)}
          />
        ) : null}

        <StatusBar
          activeTab={activeTab} dirty={dirty} displayName={displayName} currentPath={currentPath} fullPath={fullPath}
          activeTabId={activeTabId} currentFileOutsideWorkspace={currentFileOutsideWorkspace}
          onAddCurrentDir={handleAddCurrentDir} onCloseTab={handleCloseTab}
        />

        {/* 写盘保护提示：仅当解析降级 / 失败时暂停自动保存并说明原因 */}
        {activeTab?.unsupportedReason ? (
          <div
            role="status"
            className="mdp-no-print flex shrink-0 items-center gap-3 border-b border-amber-200 bg-amber-50 px-4 py-1.5 text-xs text-amber-800"
          >
            <span>
              「{activeTab.title}」{activeTab.unsupportedReason}，已暂停自动保存；覆盖保存会改写或丢失相关内容。
            </span>
            <button
              className="ml-auto shrink-0 rounded border border-amber-300 px-2 py-0.5 font-medium hover:bg-amber-100"
              onClick={() => void saveAsDraft(activeTab.id)}
            >
              另存为副本…
            </button>
          </div>
        ) : null}

        {/*
          编辑区滚动容器：白纸容器靠 mx-auto 居中，靠内容自然撑高。
          有标签时渲染常驻的 TiptapEditor（切换标签不重建）；无标签时显示空态。
        */}
        <div ref={scrollRef} className="mdp-editor-scroll min-h-0 flex-1 overflow-y-auto">
          <div
            className="mdp-editor-paper mx-auto w-full bg-white min-h-[calc(100vh-74px)] shadow-sm"
            style={{ maxWidth: 'var(--editor-content-width)' }}
          >
            {editorMounted && activeTab ? (
              <Suspense
                fallback={
                  <div className="px-8 py-6 text-xs text-slate-400" role="status">
                    正在加载编辑器…
                  </div>
                }
              >
                <TiptapEditor
                  ref={(inst) => {
                    editorRef.current = inst
                  }}
                  initialContent=""
                  onReady={onEditorReady}
                  onChange={onEditorChange}
                  onLoadError={(message) => {
                    void openPrompt(
                      '内容校验提示',
                      `编辑器检测到无法完整解析的内容（${message}），部分内容可能未按原样显示；保存前请留意。`,
                      { cancel: false },
                    )
                  }}
                />
              </Suspense>
            ) : (
              <EmptyState onOpenFile={handleOpenFileDialog} onNewDraft={handleNewDraft} />
            )}
          </div>
        </div>
      </main>

      <ResizeBar
        side="right"
        width={rightWidth}
        onChange={setRightWidth}
        onCommit={(next) => persistWidth(LS_RIGHT, next)}
      />

      {/* ===================== 右侧：TOC ===================== */}
      <aside
        className="mdp-no-print flex shrink-0 flex-col bg-white"
        style={{ width: rightWidth }}
      >
        <div className="border-b border-slate-200 px-3 py-2">
          <span className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
            大纲
          </span>
        </div>
        <div className="toc-scroll flex-1 overflow-auto">
          <TocPanel items={tocItems} activeId={activeHeadingId} onJump={handleTocJump} />
        </div>
      </aside>

      {/* ===================== 右键菜单 ===================== */}
      {menu ? <ContextMenu state={menu} onSelect={(action) => handleMenuSelect(action, menu)} /> : null}
      {dialog ? (
        <NameDialog state={dialog} onConfirm={(value) => handleDialogConfirm(value, dialog)} onCancel={() => setDialog(null)} />
      ) : null}
      {settingsOpen ? (
        <SettingsDialog
          currentFamily={editorFontFamily}
          fontStack={editorFontStack}
          currentContentWidth={contentWidthPercent}
          onChange={setEditorFontFamily}
          onWidthChange={setContentWidthPercent}
          onClose={() => setSettingsOpen(false)}
        />
      ) : null}

      {guard ? <SaveGuardDialog guard={guard} onResolve={(action) => {
        const cb = guard.onResolve
        setGuard(null)
        cb(action)
      }} /> : null}

      {prompt ? <PromptDialog prompt={prompt} onClose={closePrompt} /> : null}

      {externalPrompt ? (
        <ExternalChangeDialog prompt={externalPrompt} tab={externalPromptTab} onKeepLocalChanges={keepLocalChanges} onReload={confirmReloadExternal} />
      ) : null}

      {notice ? <NoticeToast notice={notice} /> : null}

      {/* ===================== 二次强退逃生入口 ===================== */}
      {closeGuard.forceExitVisible ? (
        <StrongExitBar onForceExit={() => void closeGuard.forceExit()} />
      ) : null}
    </div>
  )
}
