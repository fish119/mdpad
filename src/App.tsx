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
  exitApp,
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
  takePendingOpenFile,
  writeFile,
} from './api'
import { FileTree } from './components/FileTree'
import { ContextMenu } from './components/ContextMenu'
import { NameDialog } from './components/NameDialog'
import { SettingsDialog } from './components/SettingsDialog'
import { TabBar } from './components/TabBar'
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
  restoreTabs,
  retargetTabs,
  samePath,
  toOpenTabRecords,
} from './utils/tabs'
import { detectSourceFormat, detectUnsupportedMarkdown, normalizeLineEndings, restoreSourceFormat } from './utils/markdownGuard'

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

function readLS(key: string, fallback: number): number {
  try {
    const raw = localStorage.getItem(key)
    if (raw) {
      const n = parseInt(raw, 10)
      if (!Number.isNaN(n) && n > 0) return n
    }
  } catch {}
  return fallback
}

/** 可拖拽的竖向分割条：mousedown → document mousemove/mouseup，清理彻底，支持夹逼最小值。 */
function ResizeBar({
  side,
  width,
  onChange,
}: {
  side: 'left' | 'right'
  width: number
  onChange: (next: number) => void
}) {
  function onMouseDown(e: React.MouseEvent) {
    e.preventDefault()
    const startX = e.clientX
    const startWidth = width

    function onMove(ev: globalThis.MouseEvent) {
      const total = window.innerWidth
      const delta = ev.clientX - startX
      let next = side === 'left' ? startWidth + delta : startWidth - delta
      if (side === 'left') {
        next = Math.max(MIN_LEFT, Math.min(total - MIN_RIGHT - MIN_MIDDLE, next))
      } else {
        next = Math.max(MIN_RIGHT, Math.min(total - MIN_LEFT - MIN_MIDDLE, next))
      }
      onChange(next)
    }
    function onUp() {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
  }

  return (
    <div
      onMouseDown={onMouseDown}
      className="group relative w-1 shrink-0 cursor-col-resize bg-transparent"
      title="拖动调整宽度"
    >
      <div className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-slate-200 transition-colors group-hover:bg-sky-400" />
    </div>
  )
}

type SaveGuardState = {
  /** 需要裁决的标签名 */
  name: string
  onResolve: (action: SaveGuardAction) => void
} | null

type ExitGuardAction = 'save' | 'discard' | 'cancel'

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

  // ---------------- 标签状态 ----------------
  /** 标签列表（参与渲染的元数据；正文内容放 contentRef，避免逐键重渲染整个组件） */
  const [tabs, setTabsState] = useState<Tab[]>([])
  const [activeTabId, setActiveTabIdState] = useState<string | null>(null)
  /** tabs / activeTabId 的同步镜像：事件回调与异步流程里读最新值，避免闭包陈旧 */
  const tabsRef = useRef<Tab[]>([])
  const activeTabIdRef = useRef<string | null>(null)
  /** tabId -> 当前 Markdown。每次输入都会变，所以只放 ref，不进 state */
  const contentRef = useRef(new Map<string, string>())
  /** tabId -> 编辑次数。保存写盘前后比对，判断写盘期间是否有新输入（不靠 Markdown 字符串比较） */
  const editVersionRef = useRef(new Map<string, number>())
  const activeTab = tabs.find((t) => t.id === activeTabId) ?? null
  /** 当前标签的磁盘路径；null 表示草稿或空态 */
  const currentPath = activeTab?.path ?? null
  const dirty = activeTab?.dirty ?? false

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

  // ---------------- UI 状态 ----------------
  const [menu, setMenu] = useState<ContextMenuState | null>(null)
  const [dialog, setDialog] = useState<NameDialogState | null>(null)
  const [error, setError] = useState<string | null>(null)
  /** 轻提示（例如文件被外部修改后已自动重载），几秒后自动消失 */
  const [notice, setNotice] = useState<string | null>(null)
  /** dirty 保护弹窗 */
  const [guard, setGuard] = useState<SaveGuardState>(null)
  /** 退出时的未保存汇总弹窗：数值为待裁决的 dirty 标签数 */
  const [exitGuardCount, setExitGuardCount] = useState<number | null>(null)
  const [externalPrompt, setExternalPrompt] = useState<ExternalPromptState | null>(null)
  /** 通用弹窗：写盘保护确认 / 另存为覆盖确认 / 文件解析失败提示 */
  const [prompt, setPrompt] = useState<PromptState | null>(null)
  /** 编辑器正文字体；null 表示使用系统默认字体 */
  const [editorFontFamily, setEditorFontFamily] = useState<string | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  /** 左栏宽度（px），localStorage 持久化 */
  const [leftWidth, setLeftWidth] = useState(() => readLS(LS_LEFT, DEFAULT_LEFT))
  /** 右栏宽度（px），localStorage 持久化 */
  const [rightWidth, setRightWidth] = useState(() => readLS(LS_RIGHT, DEFAULT_RIGHT))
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

  // 持久化栏宽到 localStorage（仅在用户改动时触发）
  useEffect(() => {
    localStorage.setItem(LS_LEFT, String(leftWidth))
  }, [leftWidth])
  useEffect(() => {
    localStorage.setItem(LS_RIGHT, String(rightWidth))
  }, [rightWidth])

  // ---------------- 编辑器 / 保存相关 ref ----------------
  const editorRef = useRef<TiptapEditorHandle | null>(null)
  /** 编辑画布的滚动容器：切标签时记忆 / 恢复每个标签的滚动位置 */
  const scrollRef = useRef<HTMLDivElement | null>(null)
  /** 编辑器当前已载入的 { tabId, md }：避免同一份内容重复 setContent */
  const loadedRef = useRef<{ tabId: string; md: string } | null>(null)
  /** 唯一的待保存任务（500ms 防抖）。全局单 timer：当前实现下不会同时有两个标签在编辑 */
  const saveTimerRef = useRef<{ tabId: string; timer: number } | null>(null)
  const guardResolveRef = useRef<((action: SaveGuardAction) => void) | null>(null)
  const exitGuardResolveRef = useRef<((action: ExitGuardAction) => void) | null>(null)
  const exitBusyRef = useRef(false)
  const noticeTimerRef = useRef<number | null>(null)
  const promptResolveRef = useRef<((choice: PromptChoice) => void) | null>(null)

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
  workspacesRef.current = workspaces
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

  // ---------------- TOC ----------------
  const [tocItems, setTocItems] = useState<TocItem[]>([])
  const [activeHeadingId, setActiveHeadingId] = useState<string | null>(null)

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
          for (const tab of restored.tabs) {
            contentRef.current.set(tab.id, tab.lastSavedContent)
          }
          commitTabs([...tabsRef.current, ...restored.tabs])
          setActiveTabId(restored.activeId)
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
      case 'remove-workspace':
        await handleRemoveWorkspace(m.path)
        break
    }
  }

  /** 不经确认直接关闭所有满足条件的标签（用于文件 / 文件夹被删除） */
  function forceCloseTabs(shouldClose: (tab: Tab) => boolean) {
    cancelPendingSave()
    const matched = tabsRef.current.filter(shouldClose)
    if (matched.length === 0) return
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
  }

  function enterEmptyState() {
    setEditorReady(false)
    loadedRef.current = null
    setTocItems([])
    setActiveHeadingId(null)
  }

  async function handleDelete(path: string) {
    try {
      await deleteToTrash(path)
      // 必须先于刷新目录树关闭标签：否则自动保存会把已删除的文件重新写回
      forceCloseTabs((tab) => tab.path !== null && isUnder(path, tab.path))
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
        await openOrFocus(createdPath)
      } else if (d.mode === 'new-folder') {
        await createFolder(d.parentPath ?? '', value)
      } else if (d.mode === 'rename') {
        const newPath = await renameEntry(d.targetPath ?? '', value)
        // 同步所有匹配标签（含文件夹内文件），不能只改当前标签
        commitTabs(retargetTabs(tabsRef.current, d.targetPath ?? '', newPath))
      }
      await refreshAll(workspacesRef.current)
    } catch (e) {
      setError(errMsg(e))
    }
  }

  function ensureMd(name: string): string {
    return name.toLowerCase().endsWith('.md') ? name : `${name}.md`
  }

  async function handleMove(from: string, toDir: string) {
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
    if (!(await guardDirtyTab(activeTabIdRef.current))) return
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

  /** 切换标签：先快照当前标签的选区与滚动位置，再切换。返回是否真的切换了 */
  async function activateTab(id: string | null): Promise<boolean> {
    if (id === activeTabIdRef.current) return true
    if (!(await guardDirtyTab(activeTabIdRef.current))) return false
    if (id !== null && !getTab(id)) return false
    snapshotActiveTab()
    flushPendingSave()
    setActiveTabId(id)
    setActiveHeadingId(null)
    return true
  }

  /** 快照当前标签的选区 / 滚动位置（正文已由 onEditorChange 实时写入 contentRef） */
  function snapshotActiveTab() {
    const id = activeTabIdRef.current
    const tab = getTab(id)
    const handle = editorRef.current
    if (!tab || !handle) return
    // 编辑器里若不是该标签的内容（尚未载入），不要用错误的选区覆盖快照
    if (loadedRef.current?.tabId !== id) return
    updateTab(id, {
      selection: handle.getSelection(),
      scrollTop: scrollRef.current?.scrollTop ?? tab.scrollTop,
    })
  }

  /** 把标签内容载入常驻编辑器（同一份内容不重复载入），并恢复光标 / 滚动位置。返回是否载入成功 */
  function showTabInEditor(tab: Tab | undefined): boolean {
    const handle = editorRef.current
    if (!tab || !handle) {
      if (!tab) setTocItems([])
      return false
    }
    const md = contentRef.current.get(tab.id) ?? tab.lastSavedContent
    const loaded = loadedRef.current
    const alreadyLoaded = loaded !== null && loaded.tabId === tab.id && loaded.md === md
    if (!alreadyLoaded) {
      const result = handle.loadContent(md, tab.selection)
      if (result === 'failed') {
        // 载入失败：编辑器已清空，与当前标签保持对应（不会把别的标签正文写进本标签）；
        // 同时进入写盘保护，避免把空白内容自动保存回原文件
        loadedRef.current = { tabId: tab.id, md: '' }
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
      loadedRef.current = { tabId: tab.id, md }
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
    if (!(await guardDirtyTab(id))) return
    if (!getTab(id)) return
    removeTab(id)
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
    if (!(await guardDirtyTab(activeTabIdRef.current))) return
    const tab = createDraftTab()
    contentRef.current.set(tab.id, '')
    commitTabs([...tabsRef.current, tab])
    setActiveTabId(tab.id)
    setActiveHeadingId(null)
  }

  // ==========================================================================
  // 未保存确认（切换 / 关闭 / 打开 / 新建共用）
  // ==========================================================================
  /** 返回 true 表示可以继续目标动作，false 表示用户取消 */
  function guardDirtyTab(tabId: string | null): Promise<boolean> {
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
      setGuard({ name: tab.title, onResolve: resolveGuard })
    })
  }

  /** 放弃未保存更改：正文回退到最后一次落盘（或初始读入）的版本 */
  function discardTabChanges(tabId: string) {
    const tab = getTab(tabId)
    if (!tab) return
    cancelPendingSave(tabId)
    contentRef.current.set(tabId, tab.lastSavedContent)
    updateTab(tabId, { dirty: false })
    // 若该标签随后仍是当前标签（没有切走 / 关闭），把编辑器内容一并回退
    window.setTimeout(() => {
      if (activeTabIdRef.current === tabId) showTabInEditor(getTab(tabId))
    }, 0)
  }

  // ==========================================================================
  // 保存逻辑
  // ==========================================================================
  /** 自动保存防抖（500ms）。全局只保留一个待保存任务 */
  function scheduleSave(tabId: string) {
    const pending = saveTimerRef.current
    if (pending) {
      window.clearTimeout(pending.timer)
      // 极端情况下切到了另一个标签在输入：先把前一个标签落盘
      if (pending.tabId !== tabId) flushPendingSave(pending.tabId)
    }
    const timer = window.setTimeout(() => {
      saveTimerRef.current = null
      const pendingTab = getTab(tabId)
      // 写盘保护中的标签不自动保存，保持未保存状态由用户裁决
      if (pendingTab?.dirty && pendingTab.unsupportedReason === null) void saveTab(tabId)
    }, 500)
    saveTimerRef.current = { tabId, timer }
  }

  function cancelPendingSave(tabId?: string) {
    const pending = saveTimerRef.current
    if (!pending) return
    if (tabId !== undefined && pending.tabId !== tabId) return
    window.clearTimeout(pending.timer)
    saveTimerRef.current = null
  }

  /** 立即落盘待保存任务（切走标签 / 关闭前调用）；写盘保护中的标签跳过并保留未保存状态 */
  function flushPendingSave(tabId?: string) {
    const pending = saveTimerRef.current
    if (!pending) return
    if (tabId !== undefined && pending.tabId !== tabId) return
    cancelPendingSave()
    const pendingTab = getTab(pending.tabId)
    if (pendingTab?.dirty && pendingTab.unsupportedReason === null) void saveTab(pending.tabId)
  }

  async function saveTabOrDraft(tabId: string): Promise<boolean> {
    const tab = getTab(tabId)
    if (!tab) return false
    if (tab.path === null) return saveAsDraft(tabId)
    if (tab.unsupportedReason !== null) {
      // 受保护标签：覆盖保存会改写 / 丢失本版本不支持的语法，必须由用户明确确认
      const choice = await openPrompt(
        '覆盖保存？',
        `「${tab.title}」${tab.unsupportedReason}。\n继续覆盖保存会改写或丢失这部分内容；也可以「另存为」副本，保留原文件不动。`,
        { confirmLabel: '覆盖保存', extraLabel: '另存为…', danger: true },
      )
      if (choice === 'cancel') return false
      if (choice === 'extra') return saveAsDraft(tabId)
    }
    return saveTab(tabId)
  }

  /** 写盘。失败时保留 dirty 并提示用户；写盘期间有新输入则继续保持未保存状态 */
  async function saveTab(tabId: string): Promise<boolean> {
    const tab = getTab(tabId)
    if (!tab || tab.path === null) return false
    const path = tab.path
    const md = contentRef.current.get(tabId) ?? tab.lastSavedContent
    cancelPendingSave(tabId)
    const versionBefore = editVersionRef.current.get(tabId) ?? 0
    try {
      // 编辑器统一输出 \n：按原文风格还原行尾与末尾换行，避免无谓地改写整个文件
      await writeFile(path, restoreSourceFormat(md, tab))
    } catch (e) {
      setError(`保存「${tab.title}」失败：${errMsg(e)}`)
      return false
    }
    // 写盘期间标签可能已被重命名 / 关闭
    const latest = getTab(tabId)
    if (!latest || latest.path === null || !samePath(latest.path, path)) return true
    const editedDuringSave = (editVersionRef.current.get(tabId) ?? 0) !== versionBefore
    updateTab(tabId, { lastSavedContent: md, dirty: editedDuringSave })
    return true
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
      await writeFile(finalPath, restoreSourceFormat(md, tab))
      lastSelectedDirRef.current = dirOf(finalPath)
      setExpanded((prev) => {
        const next = new Set(prev)
        const dir = dirOf(finalPath)
        if (dir) next.add(dir)
        return next
      })
      // 目标文件已在另一个标签打开：写入那个标签，当前标签直接关闭
      const existing = findTabByPath(finalPath)
      if (existing && existing.id !== tabId) {
        contentRef.current.set(existing.id, md)
        updateTab(existing.id, {
          lastSavedContent: md,
          dirty: false,
          unsupportedReason: detectUnsupportedMarkdown(md),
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
        // 新文件按实际写入的内容重新判定，通常不再处于写盘保护（行尾风格沿用写盘时的设置）
        unsupportedReason: detectUnsupportedMarkdown(restoreSourceFormat(md, tab)),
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
    setEditorReady(true)
    setTocItems(extractToc(inst))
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
    if (externalPromptRef.current?.tabId === tabId) return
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
    // 文件被删：isUnder(文件, 标签路径) 命中该文件；目录被删：命中其下所有文件
    forceCloseTabs((tab) => tab.path !== null && isUnder(removedPath, tab.path))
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
    editVersionRef.current.set(tabId, 0)
    updateTab(tabId, {
      lastSavedContent: newMd,
      dirty: false,
      externalChange: null,
      // 外部版本可能带来 / 去掉不支持的语法，行尾风格也可能变化
      unsupportedReason: detectUnsupportedMarkdown(newMd),
      ...detectSourceFormat(newMd),
    })
    if (externalPromptRef.current?.tabId === tabId) hideExternalPrompt()
    if (activeTabIdRef.current === tabId) {
      const loaded = showTabInEditor(getTab(tabId))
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

  // ==========================================================================
  // 退出：汇总所有标签的未保存状态
  // ==========================================================================
  async function handleExitRequest() {
    if (exitBusyRef.current) return
    const dirtyTabs = tabsRef.current.filter((t) => t.dirty)
    if (dirtyTabs.length === 0) {
      await exitApp().catch((e) => setError(errMsg(e)))
      return
    }
    exitBusyRef.current = true
    const action = await new Promise<ExitGuardAction>((resolve) => {
      exitGuardResolveRef.current = resolve
      setExitGuardCount(dirtyTabs.length)
    })
    exitGuardResolveRef.current = null
    setExitGuardCount(null)
    if (action === 'cancel') {
      exitBusyRef.current = false
      return
    }
    let aborted = false
    for (const tab of dirtyTabs) {
      if (!getTab(tab.id)) continue
      if (action === 'save') {
        // 草稿逐个走另存为；任一保存失败或取消则留在应用
        const ok = await saveTabOrDraft(tab.id)
        if (!ok) {
          aborted = true
          break
        }
      } else {
        discardTabChanges(tab.id)
      }
    }
    if (!aborted) {
      await exitApp().catch((e) => {
        setError(errMsg(e))
        aborted = true
      })
    }
    exitBusyRef.current = false
  }

  // 挂载时订阅 Rust 端 emit 的事件（只订阅一次，经 actionsRef 调最新实现）
  const actionsRef = useRef({ openOrFocus, handleExternalFileChange, handlePathRemoved, handleExitRequest })
  actionsRef.current = { openOrFocus, handleExternalFileChange, handlePathRemoved, handleExitRequest }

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
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      // Ctrl/Cmd + N：新建草稿
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n') {
        e.preventDefault()
        void handleNewDraft()
        return
      }
      // Ctrl/Cmd + O：系统打开文件框
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o') {
        e.preventDefault()
        void handleOpenFileDialog()
        return
      }
      // Ctrl/Cmd + S：立即保存
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        void saveActive()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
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
  const currentFileOutsideWorkspace =
    currentPath !== null && !workspaces.some((ws) => isUnder(ws.path, currentPath))
  const editorFontStack = editorFontFamily
    ? `"${editorFontFamily.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}", 'Segoe UI', 'Microsoft YaHei', system-ui, sans-serif`
    : `'Segoe UI', 'Microsoft YaHei', system-ui, sans-serif`

  return (
    <div
      className="flex h-screen w-screen overflow-hidden bg-white text-slate-800"
      style={{
        '--editor-font-family': editorFontStack,
        '--editor-content-width': `${contentWidthPercent}%`,
      } as CSSProperties}
    >
      {/* ===================== 左侧：目录树 ===================== */}
      <aside className="flex shrink-0 flex-col bg-slate-50" style={{ width: leftWidth }}>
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
          onToggle={toggleExpand}
          onSelect={(p) => void openOrFocus(p)}
          onMenu={openMenu}
          onMove={handleMove}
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

      <ResizeBar side="left" width={leftWidth} onChange={setLeftWidth} />

      {/* ===================== 中间：编辑画布 ===================== */}
      <main className="flex min-w-0 flex-1 flex-col bg-stone-50">
        {tabs.length > 0 ? (
          <TabBar
            tabs={tabs}
            activeId={activeTabId}
            onSelect={(id) => void activateTab(id)}
            onClose={(id) => void handleCloseTab(id)}
          />
        ) : null}

        {/* 极简状态条 */}
        <div className="flex items-center gap-2 border-b border-slate-200 bg-white px-4 py-1.5 text-xs shrink-0">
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

        {/* 写盘保护提示：含本版本不支持的语法 / 解析失败的文件，暂停自动保存并说明原因 */}
        {activeTab?.unsupportedReason ? (
          <div
            role="status"
            className="flex shrink-0 items-center gap-3 border-b border-amber-200 bg-amber-50 px-4 py-1.5 text-xs text-amber-800"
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
        <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto">
          <div
            className="mx-auto w-full bg-white min-h-[calc(100vh-74px)] shadow-sm"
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

      <ResizeBar side="right" width={rightWidth} onChange={setRightWidth} />

      {/* ===================== 右侧：TOC ===================== */}
      <aside className="flex shrink-0 flex-col bg-white" style={{ width: rightWidth }}>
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
            <h3 className="mb-2 text-sm font-semibold text-slate-800">保存未保存的更改？</h3>
            <p className="mb-5 text-xs text-slate-500">
              「{guard.name}」有尚未保存的修改。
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

      {/* ===================== 退出前的未保存汇总弹窗 ===================== */}
      {exitGuardCount !== null ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
          <div className="w-[380px] rounded-lg bg-white p-5 shadow-2xl">
            <h3 className="mb-2 text-sm font-semibold text-slate-800">退出前保存更改？</h3>
            <p className="mb-5 text-xs text-slate-500">
              有 {exitGuardCount} 个标签包含未保存的修改。
              {tabs.some((t) => t.dirty && t.path === null) ? '未保存的草稿将逐个弹出「另存为」。' : ''}
            </p>
            <div className="flex justify-end gap-2">
              <button
                autoFocus
                className="rounded border border-slate-300 px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50"
                onClick={() => {
                  const cb = exitGuardResolveRef.current
                  setExitGuardCount(null)
                  cb?.('cancel')
                }}
              >
                取消
              </button>
              <button
                className="rounded border border-slate-300 px-3 py-1.5 text-xs text-slate-700 hover:bg-slate-50"
                onClick={() => {
                  const cb = exitGuardResolveRef.current
                  setExitGuardCount(null)
                  cb?.('discard')
                }}
              >
                全部不保存
              </button>
              <button
                className="rounded bg-emerald-500 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-600"
                onClick={() => {
                  const cb = exitGuardResolveRef.current
                  setExitGuardCount(null)
                  cb?.('save')
                }}
              >
                保存全部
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
              「{tabs.find((t) => t.id === externalPrompt.tabId)?.title ?? fileNameOf(externalPrompt.path)}」已被其它程序修改，是否重新加载？
              <br />
              重新加载将覆盖当前未保存的更改。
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
                onClick={() => applyExternalReload(externalPrompt.tabId, externalPrompt.newMd)}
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
    </div>
  )
}
