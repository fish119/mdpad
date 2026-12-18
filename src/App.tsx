import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, MouseEvent } from 'react'
import { open, save } from '@tauri-apps/plugin-dialog'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { listen } from '@tauri-apps/api/event'
import type { ContextMenuState, NameDialogState, NodeKind, Tab, TreeNode, Workspace } from './types'
import {
  addWorkspace,
  createFile,
  createFolder,
  deleteToTrash,
  errMsg,
  getEditorContentWidthPercent,
  getEditorFontFamily,
  getOpenTabs,
  listWorkspaces,
  moveEntry,
  pathExists,
  readFile,
  removeWorkspace,
  renameEntry,
  scanDir,
  setOpenTabs,
  setWatchedFiles,
  takePendingOpenFile,
  writeFile,
} from './api'
import { FileTree } from './components/FileTree'
import { ContextMenu } from './components/ContextMenu'
import { NameDialog } from './components/NameDialog'
import { SettingsDialog } from './components/SettingsDialog'
import { TabBar } from './components/TabBar'
import { StrongExitBar } from './components/StrongExitBar'
import type { TiptapEditorHandle } from './components/TiptapEditor'
import { TocPanel, extractToc, type TocItem } from './components/TocPanel'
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
  restoreTabs,
  retargetTabs,
  samePath,
  toOpenTabRecords,
} from './utils/tabs'
import { detectSourceFormat, normalizeLineEndings, restoreSourceFormat } from './utils/markdownGuard'
import { readStoredInt, writeStoredValue } from './utils/safeStorage'
import { useTabs } from './hooks/useTabs'
import { useSavePipeline } from './hooks/useSavePipeline'
import { useCloseGuard, countUnsavedTabs } from './hooks/useCloseGuard'
import { useTabSwitch } from './hooks/useTabSwitch'

// 编辑器依赖最重，拆成独立 chunk；先显示三栏框架，再异步挂载编辑器。
const TiptapEditor = lazy(() =>
  import('./components/TiptapEditor').then((module) => ({ default: module.TiptapEditor })),
)

type SaveGuardAction = 'save' | 'discard' | 'cancel'

/** 通用弹窗的按钮结果：extra 为「另存为」这类第三选项 */
type PromptChoice = 'confirm' | 'extra' | 'cancel'

interface PromptState {
  title: string
  message: string
  /** 是否显示「取消」；为 false 时是只有一个按钮的提示 */
  cancel: boolean
  confirmLabel: string
  extraLabel?: string
  /** 确认按钮为破坏性操作时使用警示色 */
  danger?: boolean
}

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

type SaveGuardState = {
  /** 需要裁决的标签名 */
  name: string
  /** 弹窗标题；关闭标签与切换标签的语义不同，按场景传入 */
  title?: string
  /** 补充说明（例如「确认期间已暂停自动保存。」） */
  note?: string
  onResolve: (action: SaveGuardAction) => void
} | null

/** 当前标签被外部修改、且与未保存内容冲突时的提示 */
interface ExternalPromptState {
  tabId: string
  path: string
  newMd: string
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
  const [externalPrompt, setExternalPrompt] = useState<ExternalPromptState | null>(null)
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
  /** 启动恢复是否完成：完成前不持久化标签（否则会把空列表写回配置） */
  const [bootReady, setBootReady] = useState(false)
  const bootstrappedRef = useRef(false)
  /** bootReady 的同步镜像：事件监听里的 queueOpenFile 只在挂载时绑定一次，读不到新 state */
  const bootReadyRef = useRef(false)
  /** 启动恢复完成前排队的打开请求，恢复完成后统一执行 */
  const pendingOpensRef = useRef<string[]>([])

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

  // 监听回调只在挂载时订阅一次，用 ref 读取最新状态，避免闭包陈旧
  const workspacesRef = useRef<Workspace[]>(workspaces)
  useEffect(() => {
    workspacesRef.current = workspaces
  })
  const externalPromptRef = useRef<ExternalPromptState | null>(null)

  /** 同一时刻只保留一个外部变更提示 */
  function showExternalPrompt(next: ExternalPromptState) {
    externalPromptRef.current = next
    setExternalPrompt(next)
  }

  function hideExternalPrompt() {
    externalPromptRef.current = null
    setExternalPrompt(null)
  }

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
  // 初始化 & 启动恢复
  // ==========================================================================
  useEffect(() => {
    // 窗口初始是 hidden 的（Rust 端 .visible(false)），
    // 三栏框架提交后立刻 show，再异步加载编辑器 chunk。
    void getCurrentWindow().show()
    const frame = window.requestAnimationFrame(() => setEditorMounted(true))
    void loadInitial()
    void bootstrapSession()
    return () => {
      window.cancelAnimationFrame(frame)
      if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current)
    }
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function loadInitial() {
    try {
      const [ws, fontFamily, widthPct] = await Promise.all([
        listWorkspaces(),
        getEditorFontFamily(),
        getEditorContentWidthPercent(),
      ])
      setWorkspaces(ws)
      setEditorFontFamily(fontFamily)
      setContentWidthPercent(widthPct ?? 70)

      // 所有工作区目录树并行扫描 —— 避免逐个扫描导致目录树"一片一片冒出"的布局跳动
      if (ws.length > 0) {
        const nextEntries = await Promise.all(
          ws.map(async (w) => {
            try {
              return [w.path, await scanDir(w.path)] as const
            } catch {
              return [w.path, [] as TreeNode[]] as const
            }
          }),
        )
        const next: Record<string, TreeNode[]> = Object.fromEntries(nextEntries)
        setTrees(next)
      }
      setExpanded(new Set())
    } catch (e) {
      setError(errMsg(e))
    }
  }

  /**
   * 启动恢复：读 open_tabs + active_tab_path，逐个从磁盘读回内容。
   * - 只恢复文件标签，草稿不恢复；文件已不存在的跳过并提示
   * - 冷启动 / 单实例传入的待打开文件优先：已在列表里则只聚焦，不重复打开
   */
  async function bootstrapSession() {
    if (bootstrappedRef.current) return
    bootstrappedRef.current = true
    try {
      const pendingPath = await takePendingOpenFile()
      let skipped = 0
      try {
        const snapshot = await getOpenTabs()
        const restored = await restoreTabs(snapshot.tabs, snapshot.activeTabPath, readFile)
        skipped = snapshot.skipped + restored.skipped
        if (restored.tabs.length > 0) {
          // S1：恢复期间用户可能已抢先打开标签，按规范路径去重后再合并；
          // 是否已抢先操作必须在合并前判定，合并后的列表天然非空
          const userActedFirst = tabsRef.current.length > 0 || activeTabIdRef.current !== null
          const fresh = restored.tabs.filter((tab) => tab.path !== null && !findTabByPath(tab.path))
          for (const tab of fresh) {
            contentRef.current.set(tab.id, tab.lastSavedContent)
          }
          if (fresh.length > 0) {
            commitTabs([...tabsRef.current, ...fresh])
          }
          // 用户已抢先操作则不劫持当前激活态
          if (!userActedFirst) {
            setActiveTabId(restored.activeId)
          }
        }
      } catch {
        // 配置不可读时按空会话启动
      }
      bootReadyRef.current = true
      setBootReady(true)
      if (skipped > 0) {
        showNotice(`有 ${skipped} 个标签对应的文件已不存在或无法读取，未恢复`)
      }
      if (pendingPath && isSupportedOpenPath(pendingPath)) {
        void openOrFocus(pendingPath)
      }
      // 恢复期间排队的打开请求（Ctrl+O / 拖拽 / 单实例）
      const queued = pendingOpensRef.current
      pendingOpensRef.current = []
      for (const path of queued) {
        void openOrFocus(path)
      }
    } catch (e) {
      bootReadyRef.current = true
      setBootReady(true)
      setError(errMsg(e))
    }
  }

  // 持久化标签列表：仅在「打开了什么 / 顺序 / 当前标签」变化时写配置，滚动位置等快照变化不触发
  const persistKey = toOpenTabRecords(tabs, activeTabId)
    .map((r) => `${r.active ? '*' : ''}${r.path}`)
    .join('|')
  useEffect(() => {
    if (!bootReady) return
    const active = getTab(activeTabIdRef.current)
    void setOpenTabs(
      toOpenTabRecords(tabsRef.current, activeTabIdRef.current),
      active?.path ?? null,
    ).catch(() => {})
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [bootReady, persistKey])

  // 已打开文件的路径集合（排序去重后拼成稳定 key）：
  // 工作区内文件已由工作区监听覆盖，工作区外打开的单文件需后端额外监听，否则外部修改无任何提示
  const watchedFilesKey = [...new Set(tabs.map((t) => t.path).filter((p): p is string => p !== null))]
    .sort()
    .join('\n')
  useEffect(() => {
    if (!bootReady) return
    void setWatchedFiles(watchedFilesKey === '' ? [] : watchedFilesKey.split('\n')).catch(() => {})
  }, [bootReady, watchedFilesKey])

  async function refreshAll(list: Workspace[]) {
    const next: Record<string, TreeNode[]> = {}
    for (const w of list) {
      try {
        next[w.path] = await scanDir(w.path)
      } catch {
        // 工作区目录已不存在（例如在资源管理器中被删除）：移除其目录树，避免残留空工作区
        setTrees((prev) => {
          const n = { ...prev }
          delete n[w.path]
          return n
        })
      }
    }
    setTrees((prev) => ({ ...prev, ...next }))
  }

  // ==========================================================================
  // 工作区 / 目录树 操作
  // ==========================================================================
  async function handleAddWorkspace() {
    try {
      const dir = await open({ directory: true, title: '选择要添加的本地文件夹' })
      if (typeof dir !== 'string') return
      const ws = await addWorkspace(dir)
      setWorkspaces(ws)
      const tree = await scanDir(dir)
      setTrees((prev) => ({ ...prev, [dir]: tree }))
    } catch (e) {
      setError(errMsg(e))
    }
  }

  /** 移除工作区只影响目录树：已打开的标签原样保留 */
  async function handleRemoveWorkspace(path: string) {
    try {
      const ws = await removeWorkspace(path)
      setWorkspaces(ws)
      setTrees((prev) => {
        const next = { ...prev }
        delete next[path]
        return next
      })
      setExpanded((prev) => {
        const next = new Set<string>()
        for (const p of prev) {
          if (!isUnder(path, p)) next.add(p)
        }
        return next
      })
    } catch (e) {
      setError(errMsg(e))
    }
  }

  function toggleExpand(path: string) {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
  }

  function openMenu(e: MouseEvent, kind: NodeKind, node: { path: string; name: string }) {
    setMenu({ x: e.clientX, y: e.clientY, kind, path: node.path, name: node.name })
  }

  async function handleMenuSelect(action: string) {
    const m = menu
    setMenu(null)
    if (!m) return
    switch (action) {
      case 'new-file':
        lastSelectedDirRef.current = m.path
        setDialog({ mode: 'new-file', parentPath: m.path })
        break
      case 'new-folder':
        lastSelectedDirRef.current = m.path
        setDialog({ mode: 'new-folder', parentPath: m.path })
        break
      case 'rename':
        setDialog({ mode: 'rename', targetPath: m.path, initialName: m.name })
        break
      case 'delete':
        await handleDelete(m.path)
        break
      case 'copy-path':
        try {
          await navigator.clipboard.writeText(m.path)
          showNotice('已拷贝路径')
        } catch {
          showNotice('拷贝路径失败')
        }
        break
      case 'remove-workspace':
        await handleRemoveWorkspace(m.path)
        break
    }
  }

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

  async function handleDelete(path: string, options?: { confirmTrash?: boolean }) {
    const shouldClose = (tab: Tab) => tab.path !== null && isUnder(path, tab.path)
    const dirtyMatched = tabsRef.current.filter((tab) => shouldClose(tab) && tab.dirty)
    if (dirtyMatched.length > 0) {
      const names = dirtyMatched.slice(0, 3).map((tab) => `「${tab.title}」`).join('、')
      const more = dirtyMatched.length > 3 ? ` 等 ${dirtyMatched.length} 个` : ''
      const choice = await openPrompt(
        '删除前确认',
        `${names}${more} 有未保存的修改，删除后将连同文件一起移入回收站，未保存内容无法恢复。`,
        { confirmLabel: '删除', danger: true },
      )
      if (choice !== 'confirm') return
    } else if (options?.confirmTrash) {
      // 侧边栏 Del 快捷键：无未保存标签时也需一次回收站确认
      const choice = await openPrompt(
        '移入回收站？',
        `确定将「${fileNameOf(path)}」移入 Windows 回收站吗？可在回收站中恢复。`,
        { confirmLabel: '移入回收站', danger: true },
      )
      if (choice !== 'confirm') return
    }
    // S4：等待该路径下的在飞写盘结束，避免删除后旧写盘把文件写回复活
    await waitForPendingWritesFor(path)
    try {
      await deleteToTrash(path)
      // 必须先于刷新目录树关闭标签：否则自动保存会把已删除的文件重新写回
      await forceCloseTabs(shouldClose, { skipConfirm: true })
      await refreshAll(workspacesRef.current)
    } catch (e) {
      setError(errMsg(e))
    }
  }

  async function handleDialogConfirm(value: string) {
    const d = dialog
    setDialog(null)
    if (!d) return
    try {
      if (d.mode === 'new-file') {
        const parent = d.parentPath ?? ''
        await createFile(parent, value)
        // 新建完直接打开
        const createdPath = `${parent.replace(/[/\\]$/, '')}\\${fileNameOf(null, ensureMd(value))}`
        await refreshAll(workspacesRef.current)
        // 等目录树刷新完再定位选中
        setExpanded((prev) => {
          const next = new Set(prev)
          next.add(parent)
          return next
        })
        queueOpenFile(createdPath)
      } else if (d.mode === 'new-folder') {
        await createFolder(d.parentPath ?? '', value)
      } else if (d.mode === 'rename') {
        // S4：重命名前等待该路径下的在飞写盘结束，避免旧路径写盘复活文件
        await waitForPendingWritesFor(d.targetPath ?? '')
        const newPath = await renameEntry(d.targetPath ?? '', value)
        // 同步所有匹配标签（含文件夹内文件），不能只改当前标签
        commitTabs(retargetTabs(tabsRef.current, d.targetPath ?? '', newPath))
      }
      await refreshAll(workspacesRef.current)
    } catch (e) {
      setError(errMsg(e))
    }
  }

  /** 侧边栏 F2：复用既有重命名弹窗与确认链路 */
  function handleSidebarRename(node: { path: string; name: string }) {
    setDialog({ mode: 'rename', targetPath: node.path, initialName: node.name })
  }

  function ensureMd(name: string): string {
    return name.toLowerCase().endsWith('.md') ? name : `${name}.md`
  }

  async function handleMove(from: string, toDir: string) {
    // S4：移动前等待该路径下的在飞写盘结束，避免旧路径写盘复活文件
    await waitForPendingWritesFor(from)
    try {
      await moveEntry(from, toDir)
      const newPath = `${toDir.replace(/[/\\]$/, '')}\\${fileNameOf(from)}`
      // 同步所有匹配标签（含文件夹内文件）的路径与标题
      commitTabs(retargetTabs(tabsRef.current, from, newPath))
      await refreshAll(workspacesRef.current)
    } catch (e) {
      setError(errMsg(e))
    }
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

  async function handleAddCurrentDir() {
    const dir = currentPath ? dirOf(currentPath) : null
    if (!dir) return
    try {
      const ws = await addWorkspace(dir)
      const tree = await scanDir(dir)
      setWorkspaces(ws)
      setTrees((prev) => ({ ...prev, [dir]: tree }))
      setExpanded((prev) => new Set(prev).add(dir))
    } catch (e) {
      setError(errMsg(e))
    }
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

  /** 放弃未保存更改：正文回退到最后一次落盘（或初始读入）的版本 */
  function discardTabChanges(tabId: string) {
    const tab = getTab(tabId)
    if (!tab) return
    cancelPendingSave(tabId)
    contentRef.current.set(tabId, tab.lastSavedContent)
    updateTab(tabId, { dirty: false })
    // 若该标签随后仍是当前标签（没有切走 / 关闭），把编辑器内容一并回退。
    // force：编辑器里还显示着被放弃的正文，必须强制重新载入最后落盘版本
    window.setTimeout(() => {
      if (activeTabIdRef.current === tabId) showTabInEditor(getTab(tabId), { force: true })
    }, 0)
  }

  // ==========================================================================
  // 保存逻辑（防抖 / 写盘细节在 useSavePipeline）
  // ==========================================================================
  async function saveTabOrDraft(tabId: string): Promise<boolean> {
    const tab = getTab(tabId)
    if (!tab) return false
    if (tab.path === null) return saveAsDraft(tabId)
    if (tab.unsupportedReason !== null) {
      // 受保护标签：存在无法解析的内容，继续覆盖保存会改写或丢失相关内容，必须由用户明确确认
      const choice = await openPrompt(
        '覆盖保存？',
        `「${tab.title}」${tab.unsupportedReason}。\n存在无法解析的内容，继续覆盖保存会改写或丢失相关内容；也可以「另存为」副本，保留原文件不动。`,
        { confirmLabel: '覆盖保存', extraLabel: '另存为…', danger: true },
      )
      if (choice === 'cancel') return false
      if (choice === 'extra') return saveAsDraft(tabId)
    }
    return saveTab(tabId, { force: true })
  }

  /**
   * 另存为：弹出系统对话框，确定后写盘，该标签转为（或指向）新文件。
   * 草稿标签与写盘保护中的文件标签共用；原文件不会被改动。
   */
  async function saveAsDraft(tabId: string): Promise<boolean> {
    const tab = getTab(tabId)
    if (!tab) return false
    const md = contentRef.current.get(tabId) ?? ''
    const defaultPath =
      tab.path ??
      (lastSelectedDirRef.current ? `${lastSelectedDirRef.current}\\未命名.md` : undefined)
    const target = await save({
      title: '另存为',
      defaultPath,
      filters: [
        { name: 'Markdown', extensions: ['md'] },
        { name: '所有文件', extensions: ['*'] },
      ],
    })
    if (target === null) return false // 用户取消
    const finalPath = target.toLowerCase().endsWith('.md') ? target : `${target}.md`
    try {
      // 保存对话框自带的覆盖确认只覆盖用户键入的原名；补上 .md 后是否撞上已有文件需要自行确认。
      // 写盘保护中的标签连「另存为回原文件」也必须确认：此时写入的是被清洗过的内容，等同于覆盖保存
      const isSelf = tab.path !== null && samePath(tab.path, finalPath)
      if ((!isSelf || tab.unsupportedReason !== null) && (await pathExists(finalPath))) {
        const choice = await openPrompt(
          '覆盖已有文件？',
          `「${fileNameOf(finalPath)}」已经存在，另存为将覆盖该文件，且无法撤销。`,
          { confirmLabel: '覆盖', danger: true },
        )
        if (choice !== 'confirm') return false
      }
      // G3：目标文件已在另一个标签打开且该标签有未保存修改，覆盖会丢掉其内存修改，必须先确认
      const existing = findTabByPath(finalPath)
      if (existing && existing.id !== tabId && existing.dirty) {
        const choice = await openPrompt(
          '覆盖未保存的标签？',
          `「${existing.title}」已在另一个标签打开且包含未保存修改，另存为会覆盖这些修改。`,
          { confirmLabel: '覆盖', danger: true },
        )
        if (choice !== 'confirm') return false
      }
      await writeFile(finalPath, restoreSourceFormat(md, tab))
      lastSelectedDirRef.current = dirOf(finalPath)
      setExpanded((prev) => {
        const next = new Set(prev)
        const dir = dirOf(finalPath)
        if (dir) next.add(dir)
        return next
      })
      // 目标文件已在另一个标签打开：写入那个标签，当前标签直接关闭
      if (existing && existing.id !== tabId) {
        contentRef.current.set(existing.id, md)
        updateTab(existing.id, {
          lastSavedContent: md,
          dirty: false,
          unsupportedReason: null,
        })
        if (!getTab(tabId)) return true
        cancelPendingSave(tabId)
        contentRef.current.set(tabId, tab.lastSavedContent)
        updateTab(tabId, { dirty: false })
        removeTab(tabId)
        void activateTab(existing.id)
        await refreshAll(workspacesRef.current)
        return true
      }
      if (!getTab(tabId)) return true
      contentRef.current.set(tabId, md)
      cancelPendingSave(tabId)
      updateTab(tabId, {
        path: finalPath,
        title: fileNameOf(finalPath),
        lastSavedContent: md,
        dirty: false,
        // 写入的是当前编辑器内容，不再处于写盘保护（行尾风格沿用写盘时的设置）
        unsupportedReason: null,
      })
      await refreshAll(workspacesRef.current)
      return true
    } catch (e) {
      setError(errMsg(e))
      return false
    }
  }

  /** Ctrl+S：立即保存当前标签 */
  async function saveActive() {
    const id = activeTabIdRef.current
    if (id === null) return
    await saveTabOrDraft(id)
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

  // ==========================================================================
  // 外部文件变更
  // ==========================================================================
  /** 读取磁盘最新内容并处理：有未保存更改 → 冲突提示；否则直接重载并同步已保存快照 */
  async function resolveExternalChange(tabId: string, path: string) {
    let newMd: string
    try {
      newMd = await readFile(path)
    } catch {
      return // 文件可能已被删除 / 占用，忽略
    }
    const tab = getTab(tabId)
    if (!tab || tab.path === null || !samePath(tab.path, path)) return
    // 行尾风格不同不算内容变化（编辑器内统一为 \n，磁盘上可能是 \r\n）
    const current = contentRef.current.get(tabId)
    if (current !== undefined && normalizeLineEndings(newMd) === normalizeLineEndings(current)) {
      return // 内容已一致，无需动作
    }
    if (tab.dirty) {
      // 先停掉待执行的自动保存，避免在用户裁决前把本地内容覆盖到外部修改之上
      cancelPendingSave(tabId)
      updateTab(tabId, { externalChange: { newMd } })
      // G6：提示框已打开时，外部再次修改 → 刷新待裁决内容，而不是直接丢弃
      showExternalPrompt({ tabId, path, newMd })
    } else {
      applyExternalReload(tabId, newMd)
    }
  }

  /** 处理 fs://file-changed：按路径映射到标签；非当前标签只做标记，切回时再处理 */
  async function handleExternalFileChange(changedPath: string) {
    const tab = findTabByPath(changedPath)
    if (!tab || tab.path === null) return
    if (tab.id === activeTabIdRef.current) {
      void resolveExternalChange(tab.id, changedPath)
    } else {
      let newMd: string
      try {
        newMd = await readFile(changedPath)
      } catch {
        return
      }
      if (normalizeLineEndings(newMd) === normalizeLineEndings(tab.lastSavedContent)) return
      updateTab(tab.id, { externalChange: { newMd } })
    }
  }

  /** 处理 fs://path-removed：文件/目录被外部删除 → 关闭其下所有标签；工作区根目录被删则移除工作区 */
  async function handlePathRemoved(removedPath: string) {
    // S2：watcher 事件可能有误报（自身写盘 / 防病毒占用等），先向后端复核确实已不存在
    if (await pathExists(removedPath)) return
    // 文件被删：isUnder(文件, 标签路径) 命中该文件；目录被删：命中其下所有文件
    const closed = await forceCloseTabs((tab) => tab.path !== null && isUnder(removedPath, tab.path))
    if (!closed) return
    const ws = workspacesRef.current.find((w) => samePath(w.path, removedPath))
    if (ws) {
      await handleRemoveWorkspace(ws.path)
    }
  }

  /** 把磁盘最新内容载入标签，并同步 lastSavedContent（避免立即显示未保存） */
  function applyExternalReload(tabId: string, newMd: string) {
    const tab = getTab(tabId)
    if (!tab) return
    cancelPendingSave(tabId)
    contentRef.current.set(tabId, newMd)
    // S4：写入版本号单调递增，外部重载不归零，避免与在飞写盘版本比对错乱
    updateTab(tabId, {
      lastSavedContent: newMd,
      dirty: false,
      externalChange: null,
      // 行尾风格可能变化；写盘保护状态由随后的重载结果重新判定
      unsupportedReason: null,
      ...detectSourceFormat(newMd),
    })
    if (externalPromptRef.current?.tabId === tabId) hideExternalPrompt()
    if (activeTabIdRef.current === tabId) {
      const loaded = showTabInEditor(getTab(tabId), { force: true })
      if (loaded) showNotice(`「${tab.title}」已被外部修改，已重新加载`)
    }
  }

  /** 冲突提示里选择「保留本地更改」：丢弃外部版本，本地内容保持未保存状态 */
  function keepLocalChanges(tabId: string) {
    hideExternalPrompt()
    const tab = getTab(tabId)
    if (!tab) return
    updateTab(tabId, { externalChange: null })
    if (tab.path !== null && tab.dirty && tab.unsupportedReason === null) scheduleSave(tabId)
  }

  /** 冲突提示里选择「重新加载」：点击时再复核一次磁盘，保证载入的是最新内容 */
  async function confirmReloadExternal() {
    const state = externalPromptRef.current
    if (!state) return
    let newMd: string
    try {
      newMd = await readFile(state.path)
    } catch {
      hideExternalPrompt()
      return
    }
    applyExternalReload(state.tabId, newMd)
  }

  // ==========================================================================
  // 关闭 / 退出：无未保存内容直接退出，有则弹一次保存确认
  // ==========================================================================
  /**
   * 结算一次「关闭确认」的自动保存暂停：
   * 恢复自动保存；未放行时给仍在编辑的 dirty 文件标签重新排队（取消后不丢自动保存）。
   */
  function settleAutoSave(allowed: boolean): boolean {
    resumeAutoSave()
    restoreSuspendedPendingSave()
    if (!allowed) {
      const active = getTab(activeTabIdRef.current)
      if (active && active.dirty && active.path !== null && active.unsupportedReason === null) {
        scheduleSave(active.id)
      }
    }
    return allowed
  }

  /**
   * 关闭前的未保存汇总裁决（由 useCloseGuard 调用）：
   * 返回 true 才继续销毁窗口；取消 / 保存被中止都返回 false，窗口与内容保持原样。
   */
  async function handleCloseRequest(): Promise<boolean> {
    const unsaved = countUnsavedTabs(tabsRef.current)
    if (unsaved === 0) return true
    const hasDraft = tabsRef.current.some((tab) => tab.dirty && tab.path === null)
    // 暂停自动保存的生效区间必须覆盖「确认框显示 → 用户结算」整段：
    // 因此 suspend 在弹窗之前，resume 只放在三个分支真正结算的位置（异常时兜底恢复）。
    // 绝不能把 resume 放在「弹窗展示函数返回」处，否则确认框刚出现就恢复自动保存，等于没暂停。
    suspendAutoSave()
    const settle = settleAutoSave
    try {
      const choice = await openPrompt(
        '退出前保存更改？',
        `有 ${unsaved} 个标签包含未保存的修改。${hasDraft ? '未保存的草稿将逐个弹出「另存为」。' : ''}确认期间已暂停自动保存。`,
        { confirmLabel: '保存并退出', extraLabel: '不保存并退出', danger: true },
      )
      if (choice === 'cancel') {
        // 取消：不写盘、窗口保留、dirty 保持
        return settle(false)
      }
      if (choice === 'extra') {
        // 不保存并退出：不写盘，直接丢弃内存修改
        for (const tab of tabsRef.current.filter((t) => t.dirty)) {
          if (getTab(tab.id)) discardTabChanges(tab.id)
        }
        return settle(true)
      }
      // 保存并退出：逐个落盘，任一保存失败 / 取消则留在应用
      for (const tab of tabsRef.current.filter((t) => t.dirty)) {
        if (!getTab(tab.id)) continue
        if (!(await saveTabOrDraft(tab.id))) return settle(false)
      }
      return settle(true)
    } catch {
      // 裁决或落盘过程异常：按取消处理，恢复自动保存且不退出
      return settle(false)
    }
  }

  /** 后端关闭拦截（app:exit-requested）与前端 onCloseRequested 共用同一入口，内部去重 */
  function handleExitRequest() {
    void closeGuard.requestClose()
  }

  // 挂载时订阅 Rust 端 emit 的事件（只订阅一次，经 actionsRef 调最新实现）
  const actionsRef = useRef({ openOrFocus, handleExternalFileChange, handlePathRemoved, handleExitRequest })
  // C9：不在渲染期写 ref；渲染后由 effect 同步最新回调，供只订阅一次的事件监听读取
  useEffect(() => {
    actionsRef.current = { openOrFocus, handleExternalFileChange, handlePathRemoved, handleExitRequest }
  })

  useEffect(() => {
    let treeTimer: number | null = null
    let unlistenTree: (() => void) | null = null
    let unlistenFile: (() => void) | null = null
    let unlistenRemoved: (() => void) | null = null
    let unlistenOpen: (() => void) | null = null
    let unlistenDrop: (() => void) | null = null
    let unlistenExit: (() => void) | null = null
    let cancelled = false

    void (async () => {
      unlistenTree = await listen('fs://tree-changed', () => {
        // 250ms 防抖：外部批量操作（git checkout 等）只触发一次刷新
        if (treeTimer) window.clearTimeout(treeTimer)
        treeTimer = window.setTimeout(() => {
          void refreshAll(workspacesRef.current)
        }, 250)
      })
      if (cancelled) {
        unlistenTree?.()
        return
      }
      unlistenRemoved = await listen<string>('fs://path-removed', (e) => {
        if (!cancelled) void actionsRef.current.handlePathRemoved(e.payload)
      })
      if (cancelled) {
        unlistenRemoved?.()
        return
      }
      unlistenFile = await listen<string>('fs://file-changed', (e) => {
        if (cancelled) return
        void actionsRef.current.handleExternalFileChange(e.payload)
      })
      if (cancelled) return
      unlistenOpen = await listen<string>('open-external-file', (e) => {
        if (!cancelled) queueOpenFile(e.payload)
      })
      if (cancelled) {
        unlistenOpen?.()
        return
      }
      unlistenExit = await listen('app:exit-requested', () => {
        if (!cancelled) void actionsRef.current.handleExitRequest()
      })
      if (cancelled) {
        unlistenExit?.()
        return
      }
      unlistenDrop = await getCurrentWebview().onDragDropEvent((event) => {
        if (cancelled || event.payload.type !== 'drop') return
        const path = event.payload.paths.find(isSupportedOpenPath)
        if (path) queueOpenFile(path)
      })
    })()

    return () => {
      cancelled = true
      if (treeTimer) window.clearTimeout(treeTimer)
      unlistenTree?.()
      unlistenFile?.()
      unlistenRemoved?.()
      unlistenOpen?.()
      unlistenDrop?.()
      unlistenExit?.()
    }
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // ==========================================================================
  // 快捷键
  // ==========================================================================
  /** 快捷键处理器每次渲染刷新到 ref，监听只注册一次，无需随任意 state 重绑 */
  const shortcutActionsRef = useRef({ handleNewDraft, handleOpenFileDialog, saveActive })
  /** 弹窗 / 外部变更提示开启时短路全局快捷键（M-13）；经 ref 读取最新值，避免闭包陈旧 */
  const shortcutBlockedRef = useRef(false)
  useEffect(() => {
    shortcutActionsRef.current = { handleNewDraft, handleOpenFileDialog, saveActive }
    shortcutBlockedRef.current =
      dialog !== null ||
      prompt !== null ||
      externalPrompt !== null ||
      settingsOpen ||
      closeGuard.closePending ||
      guard !== null ||
      notice !== null
  })

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      // 长按不重复触发（G5）
      if (e.repeat) return
      if (!(e.ctrlKey || e.metaKey)) return
      const key = e.key.toLowerCase()
      if (key !== 'n' && key !== 'o' && key !== 's') return
      // 必须先阻断 WebView2 的浏览器加速键（Ctrl+O 打开文件 / Ctrl+S 保存页面）：
      // 若按弹窗状态提前 return，原生行为会漏出去
      e.preventDefault()
      // 任一模态（含外部变更提示）开启时不执行应用内动作；右键菜单不算模态，不拦截
      if (shortcutBlockedRef.current) return
      const actions = shortcutActionsRef.current
      if (key === 'n') void actions.handleNewDraft()
      else if (key === 'o') void actions.handleOpenFileDialog()
      else void actions.saveActive()
    }
    // 捕获阶段注册：先于编辑器等内部处理器拿到按键，保证弹窗期间不产生任何副作用
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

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

        {/* 极简状态条 */}
        <div className="mdp-no-print flex items-center gap-2 border-b border-slate-200 bg-white px-4 py-1.5 text-xs shrink-0">
          {activeTab ? (
            <>
              <span
                className={`inline-block h-2 w-2 shrink-0 rounded-full ${
                  dirty ? 'bg-amber-400' : 'bg-emerald-500'
                }`}
                title={dirty ? '有未保存改动' : '已保存'}
              />
              <span className="font-medium text-slate-700 truncate">{displayName}</span>
              {currentPath ? (
                <span className="text-slate-400 truncate" title={fullPath}>
                  · {fullPath}
                </span>
              ) : (
                <span className="text-slate-400">· 草稿（未落盘，Ctrl+S 另存为）</span>
              )}
            </>
          ) : (
            <span className="text-slate-400">未打开文件</span>
          )}
          <span className="ml-auto shrink-0 text-[11px] text-slate-400">
            Ctrl+O 打开 · Ctrl+S 保存 · Ctrl+N 新建
          </span>
          {currentFileOutsideWorkspace && currentPath ? (
            <button
              onClick={() => void handleAddCurrentDir()}
              className="shrink-0 rounded border border-emerald-200 px-1.5 py-0.5 text-[11px] text-emerald-700 hover:bg-emerald-50"
              title={`将 ${dirOf(currentPath)} 加入工作区`}
            >
              + 将所在目录加入工作区
            </button>
          ) : null}
          {activeTabId ? (
            <button
              onClick={() => void handleCloseTab(activeTabId)}
              className="ml-1 flex h-5 w-5 shrink-0 items-center justify-center rounded text-slate-400 hover:bg-slate-200 hover:text-slate-700"
              title="关闭当前标签"
            >
              ×
            </button>
          ) : null}
        </div>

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
              <div className="flex flex-col items-center justify-center gap-4 py-[16vh] text-slate-400">
                <svg
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.2"
                  className="h-12 w-12 text-slate-300"
                >
                  <path
                    d="M6 3h8l4 4v14H6z"
                    strokeLinejoin="round"
                  />
                  <path d="M14 3v4h4" strokeLinejoin="round" />
                  <path d="M9 12h6M9 15.5h6" strokeLinecap="round" />
                </svg>
                <p className="text-sm">尚未打开任何文件</p>
                <div className="flex gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => void handleOpenFileDialog()}
                    className="rounded border border-slate-300 bg-white px-3 py-1.5 text-slate-600 hover:bg-slate-50"
                  >
                    打开文件 <kbd className="ml-1 text-[11px] text-slate-400">Ctrl+O</kbd>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleNewDraft()}
                    className="rounded bg-emerald-500 px-3 py-1.5 font-medium text-white hover:bg-emerald-600"
                  >
                    新建草稿 <kbd className="ml-1 text-[11px] text-emerald-100">Ctrl+N</kbd>
                  </button>
                </div>
              </div>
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
      {menu ? <ContextMenu state={menu} onSelect={handleMenuSelect} /> : null}
      {dialog ? (
        <NameDialog state={dialog} onConfirm={handleDialogConfirm} onCancel={() => setDialog(null)} />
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

      {/* ===================== 未保存保护弹窗 ===================== */}
      {guard ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
          <div className="w-[360px] rounded-lg bg-white p-5 shadow-2xl">
            <h3 className="mb-2 text-sm font-semibold text-slate-800">
              {guard.title ?? '保存未保存的更改？'}
            </h3>
            <p className="mb-5 text-xs text-slate-500">
              「{guard.name}」有尚未保存的修改。{guard.note ?? ''}
            </p>
            <div className="flex justify-end gap-2">
              <button
                autoFocus
                className="rounded border border-slate-300 px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50"
                onClick={() => {
                  const cb = guard.onResolve
                  setGuard(null)
                  cb('cancel')
                }}
              >
                取消
              </button>
              <button
                className="rounded border border-slate-300 px-3 py-1.5 text-xs text-slate-700 hover:bg-slate-50"
                onClick={() => {
                  const cb = guard.onResolve
                  setGuard(null)
                  cb('discard')
                }}
              >
                不保存
              </button>
              <button
                className="rounded bg-emerald-500 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-600"
                onClick={() => {
                  const cb = guard.onResolve
                  setGuard(null)
                  cb('save')
                }}
              >
                保存
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* ===================== 通用提示 / 确认弹窗 ===================== */}
      {prompt ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
          <div className="w-[400px] rounded-lg bg-white p-5 shadow-2xl">
            <h3 className="mb-2 text-sm font-semibold text-slate-800">{prompt.title}</h3>
            <p className="mb-5 text-xs leading-5 whitespace-pre-line text-slate-500">{prompt.message}</p>
            <div className="flex justify-end gap-2">
              {prompt.cancel ? (
                <button
                  autoFocus
                  className="rounded border border-slate-300 px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50"
                  onClick={() => closePrompt('cancel')}
                >
                  取消
                </button>
              ) : null}
              {prompt.extraLabel ? (
                <button
                  className="rounded border border-slate-300 px-3 py-1.5 text-xs text-slate-700 hover:bg-slate-50"
                  onClick={() => closePrompt('extra')}
                >
                  {prompt.extraLabel}
                </button>
              ) : null}
              <button
                autoFocus={!prompt.cancel}
                className={`rounded px-3 py-1.5 text-xs font-medium text-white ${
                  prompt.danger ? 'bg-amber-500 hover:bg-amber-600' : 'bg-emerald-500 hover:bg-emerald-600'
                }`}
                onClick={() => closePrompt('confirm')}
              >
                {prompt.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* ===================== 外部变更冲突提示 ===================== */}
      {externalPrompt ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
          <div className="w-[380px] rounded-lg bg-white p-5 shadow-2xl">
            <h3 className="mb-2 text-sm font-semibold text-slate-800">文件已被外部修改</h3>
            <p className="mb-5 text-xs text-slate-500">
              「{externalPromptTab?.title ?? fileNameOf(externalPrompt.path)}」已被其它程序修改，是否重新加载？
              <br />
              {externalPromptTab?.dirty
                ? '重新加载将覆盖当前未保存的更改。'
                : '将重新载入磁盘上的最新内容。'}
            </p>
            <div className="flex justify-end gap-2">
              <button
                className="rounded border border-slate-300 px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50"
                onClick={() => keepLocalChanges(externalPrompt.tabId)}
              >
                保留本地更改
              </button>
              <button
                className="rounded bg-emerald-500 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-600"
                onClick={() => void confirmReloadExternal()}
              >
                重新加载
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* ===================== 轻提示 ===================== */}
      {notice ? (
        <div
          role="status"
          className="fixed bottom-6 left-1/2 z-40 -translate-x-1/2 rounded bg-slate-800 px-3 py-1.5 text-xs text-white shadow-lg"
        >
          {notice}
        </div>
      ) : null}

      {/* ===================== 二次强退逃生入口 ===================== */}
      {closeGuard.forceExitVisible ? (
        <StrongExitBar onForceExit={() => void closeGuard.forceExit()} />
      ) : null}
    </div>
  )
}
