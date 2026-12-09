import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import type { CSSProperties, MouseEvent } from 'react'
import { open, save } from '@tauri-apps/plugin-dialog'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { listen } from '@tauri-apps/api/event'
import type { ContextMenuState, NameDialogState, NodeKind, TreeNode, Workspace } from './types'
import {
  addWorkspace,
  createFile,
  createFolder,
  deleteToTrash,
  errMsg,
  getEditorContentWidthPercent,
  getEditorFontFamily,
  getLastOpenFile,
  listWorkspaces,
  moveEntry,
  readFile,
  removeWorkspace,
  renameEntry,
  scanDir,
  setLastOpenFile,
  takePendingOpenFile,
  writeFile,
} from './api'
import { FileTree } from './components/FileTree'
import { ContextMenu } from './components/ContextMenu'
import { NameDialog } from './components/NameDialog'
import { SettingsDialog } from './components/SettingsDialog'
import type { TiptapEditorHandle } from './components/TiptapEditor'
import { TocPanel, extractToc, type TocItem } from './components/TocPanel'
import type { Editor } from '@tiptap/core'

// 编辑器依赖最重，拆成独立 chunk；先显示三栏框架，再异步挂载编辑器。
const TiptapEditor = lazy(() =>
  import('./components/TiptapEditor').then((module) => ({ default: module.TiptapEditor })),
)

function isUnder(parent: string, child: string): boolean {
  const p = parent.toLowerCase()
  const c = child.toLowerCase()
  return c === p || c.startsWith(`${p}\\`) || c.startsWith(`${p}/`)
}

/** Windows 路径不区分大小写，统一小写比较。 */
function samePath(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase()
}

/** 从文件路径或标题里提取纯文件名（含扩展名）。 */
function fileNameOf(path: string | null, fallbackTitle?: string): string {
  if (path) return path.split(/[\\/]/).pop() ?? path
  return fallbackTitle ?? '未命名'
}

/** 取文件所在目录，用于另存为时默认定位。 */
function dirOf(path: string | null): string | null {
  if (!path) return null
  const idx = Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/'))
  return idx >= 0 ? path.slice(0, idx) : null
}

const OPEN_EXTENSIONS = /\.(md|markdown|mdown|mkd|mkdn|txt|text)$/i

function isSupportedOpenPath(path: string): boolean {
  return OPEN_EXTENSIONS.test(path)
}

type SaveGuardAction = 'save' | 'discard' | 'cancel'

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
  visible: boolean
  /** 弹窗后要执行的后续动作（切换文件 / 新建草稿 / 关闭），由调用方注入） */
  onResolve: (action: SaveGuardAction) => void
} | null

export default function App() {
  // ---------------- 工作区 & 目录树 ----------------
  const [workspaces, setWorkspaces] = useState<Workspace[]>([])
  const [trees, setTrees] = useState<Record<string, TreeNode[]>>({})
  const [expanded, setExpanded] = useState<Set<string>>(new Set())

  // ---------------- 文档状态 ----------------
  /** 当前打开文件的磁盘路径；null 表示内存草稿 */
  const [currentPath, setCurrentPath] = useState<string | null>(null)
  /** 编辑器当前 Markdown 内容 */
  const [currentMd, setCurrentMd] = useState('')
  /** 最近一次"已成功写盘"的内容快照 */
  const [lastSavedMd, setLastSavedMd] = useState('')
  /** 草稿重置序号：每次关闭/新建草稿递增，强制编辑器 remount 以清空内容 */
  const [draftSeq, setDraftSeq] = useState(0)
  /** dirty = 用户输入后尚未写盘；草稿模式下用 currentMd !== 空串 简化判断 */
  const dirty = currentPath === null ? currentMd.trim().length > 0 : currentMd !== lastSavedMd

  // ---------------- UI 状态 ----------------
  const [menu, setMenu] = useState<ContextMenuState | null>(null)
  const [dialog, setDialog] = useState<NameDialogState | null>(null)
  const [error, setError] = useState<string | null>(null)
  /** dirty 保护弹窗 */
  const [guard, setGuard] = useState<SaveGuardState>(null)
  /** 当前文件被外部程序修改时的提示弹窗 */
  const [externalPrompt, setExternalPrompt] = useState<{ path: string; newMd: string } | null>(
    null,
  )
  /** 外部重载序号：递增以强制编辑器 remount，载入磁盘最新内容 */
  const [reloadKey, setReloadKey] = useState(0)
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
  /** 编辑器是否已就绪；切换文件时先置 false，避免旧编辑器接收新请求 */
  const [editorReady, setEditorReady] = useState(false)
  /** 首屏壳渲染后再挂载编辑器，避免 Tiptap 阻塞窗口显示 */
  const [editorMounted, setEditorMounted] = useState(false)
  /** 外部文件打开请求（冷启动拉取、单实例事件、Ctrl+O 与拖拽统一排队） */
  const [openRequest, setOpenRequest] = useState<{ path: string; seq: number } | null>(null)
  const openSeqRef = useRef(0)
  const openFileRef = useRef<(path: string) => Promise<void>>(async () => {})

  function queueOpenFile(path: string) {
    if (!isSupportedOpenPath(path)) return
    openSeqRef.current += 1
    setOpenRequest({ path, seq: openSeqRef.current })
  }

  // 持久化栏宽到 localStorage（仅在用户改动时触发）
  useEffect(() => {
    localStorage.setItem(LS_LEFT, String(leftWidth))
  }, [leftWidth])
  useEffect(() => {
    localStorage.setItem(LS_RIGHT, String(rightWidth))
  }, [rightWidth])

  // ---------------- 编辑器 ref ----------------
  const editorRef = useRef<TiptapEditorHandle | null>(null)

  // 监听回调只在挂载时订阅一次，用 ref 读取最新状态，避免闭包陈旧
  const workspacesRef = useRef<Workspace[]>(workspaces)
  workspacesRef.current = workspaces
  const currentPathRef = useRef<string | null>(currentPath)
  currentPathRef.current = currentPath
  const currentMdRef = useRef(currentMd)
  currentMdRef.current = currentMd
  const lastSavedMdRef = useRef(lastSavedMd)
  lastSavedMdRef.current = lastSavedMd
  const externalPromptRef = useRef(externalPrompt)
  externalPromptRef.current = externalPrompt

  // ---------------- TOC ----------------
  // 不再维护 editor state —— 直接从 ref 拿，彻底绕开闭包/订阅时机问题
  const [tocItems, setTocItems] = useState<TocItem[]>([])
  const [activeHeadingId, setActiveHeadingId] = useState<string | null>(null)

  // editor 实例就绪时立刻扫一次 + 订阅 update
  function onEditorReady(inst: Editor) {
    setEditorReady(true)
    setTocItems(extractToc(inst))
    inst.on('update', () => {
      // 每次 update 再扫一次（兜底）
      setTocItems(extractToc(inst))
    })
    // 优先级：冷启动命令行 / 单实例热启动传参 > 上次打开的文件
    void takePendingOpenFile()
      .then((path) => {
        if (path) {
          queueOpenFile(path)
        } else {
          // 没有外部传参 → 尝试恢复上次打开的文件
          void getLastOpenFile()
            .then((last) => {
              if (last && isSupportedOpenPath(last)) queueOpenFile(last)
            })
            .catch(() => {})
        }
      })
      .catch((e) => setError(errMsg(e)))
  }

  // 每次 onChange 都扫 —— 最可靠的信号
  function rescanTocNow() {
    const ed = editorRef.current?.getEditor()
    if (ed) setTocItems(extractToc(ed))
  }

  // ---------------- 防抖保存 ----------------
  const debounceTimerRef = useRef<number | null>(null)

  // ==========================================================================
  // 初始化
  // ==========================================================================
  useEffect(() => {
    // 窗口初始是 hidden 的（Rust 端 .visible(false)），
    // 三栏框架提交后立刻 show，再异步加载编辑器 chunk。
    void getCurrentWindow().show()
    const frame = window.requestAnimationFrame(() => setEditorMounted(true))
    loadInitial()
    return () => window.cancelAnimationFrame(frame)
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

  async function refreshAll(list: Workspace[]) {
    const next: Record<string, TreeNode[]> = {}
    for (const w of list) {
      try {
        next[w.path] = await scanDir(w.path)
      } catch {
        next[w.path] = []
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
      if (currentPath && isUnder(path, currentPath)) {
        closeDocument()
      }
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

  async function handleDelete(path: string) {
    try {
      await deleteToTrash(path)
      await refreshAll(workspaces)
      if (currentPath && isUnder(path, currentPath)) {
        closeDocument()
      }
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
        await refreshAll(workspaces)
        // 等目录树刷新完再定位选中
        setExpanded((prev) => {
          const next = new Set(prev)
          next.add(parent)
          return next
        })
        await openFile(createdPath)
      } else if (d.mode === 'new-folder') {
        await createFolder(d.parentPath ?? '', value)
      } else if (d.mode === 'rename') {
        const newPath = await renameEntry(d.targetPath ?? '', value)
        if (currentPath === d.targetPath) {
          setCurrentPath(newPath)
        }
      }
      await refreshAll(workspaces)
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
      await refreshAll(workspaces)
      if (currentPath && isUnder(from, currentPath)) {
        setCurrentPath((prev) => prev?.replace(from, toDir) ?? prev)
      }
    } catch (e) {
      setError(errMsg(e))
    }
  }

  // ==========================================================================
  // 文档切换 / 打开 / 关闭
  // ==========================================================================
  async function openFile(path: string) {
    if (samePath(currentPathRef.current ?? '', path)) return
    lastSelectedDirRef.current = dirOf(path)
    if (debounceTimerRef.current) {
      window.clearTimeout(debounceTimerRef.current)
      debounceTimerRef.current = null
    }
    // 如果当前有 dirty，需要先弹保护
    if (dirty) {
      await new Promise<SaveGuardAction>((resolve) => {
        setGuard({ visible: true, onResolve: resolve })
      }).then((action) => {
        if (action === 'save') {
          // 先保存再继续打开
          void saveNow().then(() => openFileAfterGuard(path))
        } else if (action === 'discard') {
          openFileAfterGuard(path)
        }
        // cancel：不做任何事
      })
      return
    }
    openFileAfterGuard(path)
  }

  openFileRef.current = openFile

  async function openFileAfterGuard(path: string) {
    try {
      const md = await readFile(path)
      if (samePath(currentPathRef.current ?? '', path)) return
      setEditorReady(false)
      setCurrentPath(path)
      setCurrentMd(md)
      setLastSavedMd(md)
      setActiveHeadingId(null)
      // 打开成功 → 持久化到 config，下次启动自动恢复
      void setLastOpenFile(path).catch(() => {})
    } catch (e) {
      setError(errMsg(e))
    }
  }

  function closeDocument() {
    setEditorReady(false)
    setCurrentPath(null)
    setCurrentMd('')
    setLastSavedMd('')
    setActiveHeadingId(null)
    // 关闭文档 → 清除"上次打开"记录
    void setLastOpenFile(null).catch(() => {})
    // 递增序号，强制编辑器 remount 清空内容（否则 key 不变时不会重建）
    setDraftSeq((s) => s + 1)
  }

  // ==========================================================================
  // 新建草稿
  // ==========================================================================
  async function handleAddCurrentDir() {
    const dir = dirOf(currentPath)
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

  async function handleNewDraft() {
    if (dirty) {
      const action = await new Promise<SaveGuardAction>((resolve) => {
        setGuard({ visible: true, onResolve: resolve })
      })
      if (action === 'cancel') return
      if (action === 'save') {
        await saveNow()
      }
    }
    closeDocument()
  }

  // ==========================================================================
  // 保存逻辑
  // ==========================================================================
  /** 立即保存：草稿会走另存为弹窗；有 path 直接写盘。 */
  async function saveNow() {
    if (currentPath === null) {
      return saveAsNewDraft()
    }
    try {
      const path = currentPath
      const md = currentMd
      await writeFile(path, md)
      if (samePath(currentPathRef.current ?? '', path) && currentMdRef.current === md) {
        setLastSavedMd(md)
      }
    } catch (e) {
      setError(errMsg(e))
    }
  }

  /** 另存为：弹出系统对话框，确定后写盘并刷新目录树。 */
  async function saveAsNewDraft() {
    const defaultPath = lastSelectedDirRef.current
      ? `${lastSelectedDirRef.current}\\未命名.md`
      : undefined
    const target = await save({
      title: '另存为',
      defaultPath,
      filters: [
        { name: 'Markdown', extensions: ['md'] },
        { name: '所有文件', extensions: ['*'] },
      ],
    })
    if (target === null) return // 用户取消
    try {
      const finalPath = target.toLowerCase().endsWith('.md') ? target : `${target}.md`
      await writeFile(finalPath, currentMd)
      setCurrentPath(finalPath)
      setLastSavedMd(currentMd)
      await refreshAll(workspaces)
      setExpanded((prev) => {
        const next = new Set(prev)
        const dir = dirOf(finalPath)
        if (dir) next.add(dir)
        return next
      })
      lastSelectedDirRef.current = dirOf(finalPath)
    } catch (e) {
      setError(errMsg(e))
    }
  }

  // ==========================================================================
  // 外部文件变更：目录树刷新 / 当前文件安全重载
  // ==========================================================================
  /** 把磁盘最新内容载入编辑器（强制 remount），并同步已保存快照。 */
  function applyExternalReload(newMd: string) {
    setEditorReady(false)
    setCurrentMd(newMd)
    setLastSavedMd(newMd)
    setReloadKey((k) => k + 1)
  }

  /** 处理 fs://file-changed：仅当变更的是当前打开文件时才介入。 */
  async function handleExternalFileChange(changedPath: string) {
    const cur = currentPathRef.current
    if (!cur) return
    if (!samePath(cur, changedPath)) return
    // 已有提示弹窗待处理时，不再重复弹
    if (externalPromptRef.current) return
    try {
      const newMd = await readFile(changedPath)
      const curMd = currentMdRef.current
      if (newMd === curMd) return // 内容已一致，无需动作
      const dirty = curMd !== lastSavedMdRef.current
      if (dirty) {
        setExternalPrompt({ path: changedPath, newMd })
      } else {
        applyExternalReload(newMd)
      }
    } catch {
      // 文件可能已被删除/占用，忽略
    }
  }

  // 挂载时订阅 Rust 端 emit 的文件事件（只订阅一次）
  useEffect(() => {
    let treeTimer: number | null = null
    let unlistenTree: (() => void) | null = null
    let unlistenFile: (() => void) | null = null
    let unlistenOpen: (() => void) | null = null
    let unlistenDrop: (() => void) | null = null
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
      unlistenFile = await listen<string>('fs://file-changed', (e) => {
        if (cancelled) return
        void handleExternalFileChange(e.payload)
      })
      if (cancelled) return
      unlistenOpen = await listen<string>('open-external-file', (e) => {
        if (!cancelled) queueOpenFile(e.payload)
      })
      if (cancelled) {
        unlistenOpen?.()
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
      unlistenOpen?.()
      unlistenDrop?.()
    }
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 编辑器就绪后执行统一打开请求，确保切换文档不会操作已销毁的编辑器。
  useEffect(() => {
    if (!editorReady || !openRequest) return
    setOpenRequest(null)
    void openFileRef.current(openRequest.path)
  }, [editorReady, openRequest])

  // ==========================================================================
  // 防抖自动保存
  // ==========================================================================
  const scheduleDebouncedSave = useCallback(
    (md: string) => {
      // 草稿模式不自动保存
      if (currentPath === null) return
      if (debounceTimerRef.current) {
        window.clearTimeout(debounceTimerRef.current)
      }
      debounceTimerRef.current = window.setTimeout(() => {
        if (md !== lastSavedMdRef.current) {
          const path = currentPath
          void writeFile(path, md)
            .then(() => {
              if (samePath(currentPathRef.current ?? '', path) && currentMdRef.current === md) {
                setLastSavedMd(md)
              }
            })
            .catch((e) => setError(errMsg(e)))
        }
      }, 500)
    },
    [currentPath],
  )

  // 每次 currentMd 变化触发防抖
  useEffect(() => {
    scheduleDebouncedSave(currentMd)
    return () => {
      if (debounceTimerRef.current) {
        window.clearTimeout(debounceTimerRef.current)
        debounceTimerRef.current = null
      }
    }
  }, [currentMd, scheduleDebouncedSave])

  // ==========================================================================
  // 快捷键 & 关闭拦截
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
        void saveNow()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  useEffect(() => {
    function onBeforeUnload(e: BeforeUnloadEvent) {
      if (dirty) {
        e.preventDefault()
        e.returnValue = ''
      }
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [dirty])

  // ==========================================================================
  // 编辑器回调：内容变更 / 实例就绪
  // ==========================================================================
  function onEditorChange(md: string) {
    setCurrentMd(md)
    // 每次内容变更立刻重扫 TOC —— 这是最可靠的时机，不会漏掉任何用户输入
    rescanTocNow()
  }

  // ==========================================================================
  // TOC 点击跳转：在 ProseMirror 内查找对应 heading 的 DOM 并平滑滚动
  // ==========================================================================

  function handleTocJump(_id: string, level: number) {
    if (!editorRef.current) return
    const tiptapDom = document.querySelector('.mdp-editor .ProseMirror') as HTMLElement | null
    if (!tiptapDom) return
    // 用 textContent + level 匹配（Tiptap heading 节点没有固定 id）
    // 取当前 TOC 第一项里对应匹配：根据 level + 唯一标题文本
    const items = tocItems
    // 简单做法：按 level+text 全文匹配
    // 但更稳健的方式：遍历编辑器节点找到匹配的 heading，用 editor.commands.focus('head', { scrollIntoView: true })
    // 我们用 DOM 查询：
    const allHeadings = tiptapDom.querySelectorAll<HTMLHeadingElement>(
      'h1, h2, h3, h4',
    )
    const idx = items.findIndex((it) => it.level === level && it.id === _id)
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
  const displayName = fileNameOf(currentPath)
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
      <aside
        className="flex shrink-0 flex-col bg-slate-50"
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
          onToggle={toggleExpand}
          onSelect={(p) => void openFile(p)}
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
        {/* 极简状态条 */}
        <div className="flex items-center gap-2 border-b border-slate-200 bg-white px-4 py-1.5 text-xs shrink-0">
          <span
            className={`inline-block h-2 w-2 rounded-full ${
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
            <span className="text-slate-400">· 草稿（内存中，Ctrl+S 另存为落盘）</span>
          )}
          <span className="ml-auto shrink-0 text-[11px] text-slate-400">
            Ctrl+O 打开 · Ctrl+S 保存 · Ctrl+N 新建
          </span>
          {currentFileOutsideWorkspace ? (
            <button
              onClick={() => void handleAddCurrentDir()}
              className="shrink-0 rounded border border-emerald-200 px-1.5 py-0.5 text-[11px] text-emerald-700 hover:bg-emerald-50"
              title={`将 ${dirOf(currentPath)} 加入工作区`}
            >
              + 将所在目录加入工作区
            </button>
          ) : null}
          <button
            onClick={() => {
              if (dirty) {
                // 直接弹 dirty 保护
                setGuard({
                  visible: true,
                  onResolve: (action) => {
                    setGuard(null)
                    if (action === 'save') void saveNow().then(() => closeDocument())
                    else if (action === 'discard') closeDocument()
                    // cancel 什么都不做
                  },
                })
              } else {
                closeDocument()
              }
            }}
            className="ml-1 flex h-5 w-5 items-center justify-center rounded text-slate-400 hover:bg-slate-200 hover:text-slate-700"
            title="关闭当前文档"
          >
            ×
          </button>
        </div>

        {/* 
          编辑区滚动容器：不用 flex 流布局，让白纸容器靠 mx-auto 绝对居中，
          靠内容自然撑高（白纸会随 ProseMirror 内容变长而变长，背景色一路到底）
          始终渲染 TiptapEditor —— 空内容就是空草稿纸，支持 Ctrl+N / 关闭后直接开始输入
        */}
        <div className="flex-1 overflow-y-auto">
          <div
            className="mx-auto w-full bg-white min-h-[calc(100vh-38px)] shadow-sm"
            style={{ maxWidth: 'var(--editor-content-width)' }}
          >
            {editorMounted ? (
              <Suspense
                fallback={
                  <div className="px-8 py-6 text-xs text-slate-400" role="status">
                    正在加载编辑器…
                  </div>
                }
              >
                <TiptapEditor
                  key={`${currentPath ?? `draft-${draftSeq}`}#${reloadKey}`}
                  ref={(inst) => {
                    editorRef.current = inst
                  }}
                  initialContent={currentMd}
                  onReady={onEditorReady}
                  onChange={onEditorChange}
                />
              </Suspense>
            ) : null}
          </div>
        </div>
      </main>

      <ResizeBar side="right" width={rightWidth} onChange={setRightWidth} />

      {/* ===================== 右侧：TOC ===================== */}
      <aside
        className="flex shrink-0 flex-col bg-white"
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
      {guard?.visible ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
          <div className="w-[360px] rounded-lg bg-white p-5 shadow-2xl">
            <h3 className="mb-2 text-sm font-semibold text-slate-800">保存未保存的更改？</h3>
            <p className="mb-5 text-xs text-slate-500">
              「{displayName}」有尚未保存的修改。
            </p>
            <div className="flex justify-end gap-2">
              <button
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
                放弃更改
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

      {/* ===================== 外部变更提示弹窗 ===================== */}
      {externalPrompt ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
          <div className="w-[380px] rounded-lg bg-white p-5 shadow-2xl">
            <h3 className="mb-2 text-sm font-semibold text-slate-800">文件已被外部修改</h3>
            <p className="mb-5 text-xs text-slate-500">
              「{fileNameOf(externalPrompt.path)}」已被其它程序修改，是否重新加载？
              <br />
              重新加载将覆盖当前未保存的更改。
            </p>
            <div className="flex justify-end gap-2">
              <button
                className="rounded border border-slate-300 px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50"
                onClick={() => setExternalPrompt(null)}
              >
                保留本地更改
              </button>
              <button
                className="rounded bg-emerald-500 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-600"
                onClick={() => {
                  applyExternalReload(externalPrompt.newMd)
                  setExternalPrompt(null)
                }}
              >
                重新加载
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
