import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ContextMenuState, NameDialogState, TreeNode, Workspace } from '../types'
import type {
  PromptChoice,
  PromptState,
  SaveGuardAction,
  SaveGuardState,
} from '../components/dialogs/types'
import type { TocItem } from '../components/TocPanel'
import { readStoredInt } from '../utils/safeStorage'
import { DEFAULT_LEFT, DEFAULT_RIGHT, LS_LEFT, LS_RIGHT } from '../utils/layout'
import type { ThemeMode } from '../api'
import { EDITOR_FONT_SIZE_DEFAULT } from '../utils/editorZoom'
import { useTheme } from './useTheme'

/**
 * App 的界面状态与 ref 收拢：状态声明本身纯搬移自 App，
 * 供其他 hooks 以同名 setter / ref 注入，避免 App 被状态样板占满。
 */
export function useAppState() {
  // ---------------- 工作区 & 目录树 ----------------
  const [workspaces, setWorkspaces] = useState<Workspace[]>([])
  const [trees, setTrees] = useState<Record<string, TreeNode[]>>({})
  const [expanded, setExpanded] = useState<Set<string>>(new Set())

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
  /** 编辑区正文字号（px）：Ctrl+滚轮调整，启动时由 Rust 配置读出，默认 16 */
  const [editorFontSize, setEditorFontSize] = useState(EDITOR_FONT_SIZE_DEFAULT)
  /** 主题偏好：启动时由 Rust 配置读出，默认跟随系统 */
  const [themeMode, setThemeMode] = useState<ThemeMode>('system')
  useTheme(themeMode)
  /** 是否显示以 . 开头的文件或文件夹；启动时由 Rust 配置读出，默认 false */
  const [showHidden, setShowHidden] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  /** 快捷打开（Ctrl+Shift+O）弹窗开关 */
  const [quickOpen, setQuickOpen] = useState(false)
  /** 全局搜索（Ctrl+Shift+F）弹窗开关 */
  const [searchOpen, setSearchOpen] = useState(false)
  /**
   * 全局搜索限定的范围：某个工作区的路径，null 表示全部工作区。
   * 弹窗关闭后保留（本次运行期间记住上次选择），不写入配置；对应工作区被移除后回退为 null。
   */
  const [searchScopePath, setSearchScopePath] = useState<string | null>(null)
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
  /** Markdown 源码模式（Ctrl+/ 切换） */
  const [sourceMode, setSourceMode] = useState(false)
  /** 提交阶段同步源码模式，供事件回调 / showTabInEditor 读取最新值 */
  const sourceModeRef = useRef(false)
  useLayoutEffect(() => {
    sourceModeRef.current = sourceMode
  }, [sourceMode])
  /** 源码框重载信号：进入源码态 / 退出后重试 / 源码态切标签时递增 */
  const [sourceReloadTick, setSourceReloadTick] = useState(0)

  // ---------------- 编辑器 / 保存相关 ref ----------------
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

  // ---------------- TOC ----------------
  const [tocItems, setTocItems] = useState<TocItem[]>([])
  const [activeHeadingId, setActiveHeadingId] = useState<string | null>(null)

  return {
    workspaces,
    setWorkspaces,
    trees,
    setTrees,
    expanded,
    setExpanded,
    menu,
    setMenu,
    dialog,
    setDialog,
    error,
    setError,
    notice,
    setNotice,
    guard,
    setGuard,
    prompt,
    setPrompt,
    editorFontFamily,
    setEditorFontFamily,
    editorFontSize,
    setEditorFontSize,
    themeMode,
    setThemeMode,
    showHidden,
    setShowHidden,
    settingsOpen,
    setSettingsOpen,
    quickOpen,
    setQuickOpen,
    searchOpen,
    setSearchOpen,
    searchScopePath,
    setSearchScopePath,
    leftWidth,
    setLeftWidth,
    rightWidth,
    setRightWidth,
    contentWidthPercent,
    setContentWidthPercent,
    lastSelectedDirRef,
    editorReady,
    setEditorReady,
    editorMounted,
    setEditorMounted,
    sourceMode,
    setSourceMode,
    sourceModeRef,
    sourceReloadTick,
    setSourceReloadTick,
    scrollRef,
    loadedTabIdRef,
    guardResolveRef,
    noticeTimerRef,
    storageAlertedRef,
    promptResolveRef,
    workspacesRef,
    tocItems,
    setTocItems,
    activeHeadingId,
    setActiveHeadingId,
  }
}

export type AppStateApi = ReturnType<typeof useAppState>
