import { useEffect, useRef, useState } from 'react'
import type { Dispatch, MutableRefObject, SetStateAction } from 'react'
import { getCurrentWindow } from '@tauri-apps/api/window'
import {
  errMsg,
  getEditorContentWidthPercent,
  getEditorFontSize,
  getEditorFontFamily,
  getOpenTabs,
  getShowHidden,
  getThemeMode,
  listWorkspaces,
  readFile,
  scanDir,
  setOpenTabs,
  setWatchedFiles,
  takePendingOpenFile,
} from '../api'
import type { ThemeMode } from '../api'
import type { Tab, TreeNode, Workspace } from '../types'
import { isSupportedOpenPath, restoreTabs, toOpenTabRecords } from '../utils/tabs'
import { applyTheme, resolveTheme, systemPrefersDark } from '../utils/theme'
import { clampEditorFontSize } from '../utils/editorZoom'

export interface BootstrapDeps {
  setWorkspaces: Dispatch<SetStateAction<Workspace[]>>
  setTrees: Dispatch<SetStateAction<Record<string, TreeNode[]>>>
  setExpanded: Dispatch<SetStateAction<Set<string>>>
  setEditorFontFamily: Dispatch<SetStateAction<string | null>>
  setContentWidthPercent: Dispatch<SetStateAction<number>>
  setEditorFontSize: Dispatch<SetStateAction<number>>
  setThemeMode: Dispatch<SetStateAction<ThemeMode>>
  setShowHidden: Dispatch<SetStateAction<boolean>>
  setError: Dispatch<SetStateAction<string | null>>
  setEditorMounted: Dispatch<SetStateAction<boolean>>
  tabs: Tab[]
  activeTabId: string | null
  tabsRef: MutableRefObject<Tab[]>
  activeTabIdRef: MutableRefObject<string | null>
  contentRef: MutableRefObject<Map<string, string>>
  commitTabs: (next: Tab[]) => void
  setActiveTabId: (id: string | null) => void
  findTabByPath: (path: string) => Tab | undefined
  getTab: (id: string | null) => Tab | undefined
  showNotice: (text: string) => void
  openOrFocus: (path: string) => Promise<void>
  noticeTimerRef: MutableRefObject<number | null>
}

export interface BootstrapApi {
  bootReady: boolean
  bootReadyRef: MutableRefObject<boolean>
  pendingOpensRef: MutableRefObject<string[]>
}

export function useBootstrap(deps: BootstrapDeps): BootstrapApi {
  const depsRef = useRef(deps)
  // 渲染后同步最新依赖（不在渲染期写 ref），事件回调读取时拿到的始终是最新实现
  useEffect(() => {
    depsRef.current = deps
  })

  /** 启动恢复是否完成：完成前不持久化标签（否则会把空列表写回配置） */
  const [bootReady, setBootReady] = useState(false)
  const bootstrappedRef = useRef(false)
  /** bootReady 的同步镜像：事件监听里的 queueOpenFile 只在挂载时绑定一次，读不到新 state */
  const bootReadyRef = useRef(false)
  /** 启动恢复完成前排队的打开请求，恢复完成后统一执行 */
  const pendingOpensRef = useRef<string[]>([])

  // ==========================================================================
  // 初始化 & 启动恢复
  // ==========================================================================
  useEffect(() => {
    const { setEditorMounted, noticeTimerRef } = depsRef.current
    // 窗口初始是 hidden 的（Rust 端 .visible(false)）；
    // show() 在 loadInitial 读完主题与字体、宽度配置后调用，避免先以错误主题显示。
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
    const {
      setWorkspaces,
      setEditorFontFamily,
      setContentWidthPercent,
      setEditorFontSize,
      setThemeMode,
      setShowHidden,
      setTrees,
      setExpanded,
      setError,
    } = depsRef.current
    const workspacesPromise = listWorkspaces().then(
      (ws) => ({ ws, error: null as unknown }),
      (error: unknown) => ({ ws: [] as Workspace[], error }),
    )
    const [themeResult, fontResult, widthResult, fontSizeResult, hiddenResult] = await Promise.allSettled([
      getThemeMode(),
      getEditorFontFamily(),
      getEditorContentWidthPercent(),
      getEditorFontSize(),
      getShowHidden(),
    ])

    // 主题、字体、宽度三项都结束后再应用到界面并 show()；任一读取失败仍然继续
    const mode: ThemeMode = themeResult.status === 'fulfilled' ? themeResult.value : 'system'
    if (themeResult.status === 'fulfilled') setThemeMode(mode)
    applyTheme(resolveTheme(mode, systemPrefersDark()))
    if (fontResult.status === 'fulfilled') setEditorFontFamily(fontResult.value)
    if (widthResult.status === 'fulfilled') setContentWidthPercent(widthResult.value ?? 70)
    // 正文字号读取失败时保持默认 16，不作为启动错误提示
    if (fontSizeResult.status === 'fulfilled') setEditorFontSize(clampEditorFontSize(fontSizeResult.value))
    if (hiddenResult.status === 'fulfilled') setShowHidden(hiddenResult.value)
    const failed = [themeResult, fontResult, widthResult].find((r) => r.status === 'rejected')
    if (failed?.status === 'rejected') setError(errMsg(failed.reason))
    try {
      void getCurrentWindow().show().catch(() => {})
    } catch {
      // 非 Tauri 环境或窗口不可用时忽略
    }

    try {
      const { ws, error } = await workspacesPromise
      if (error !== null) throw error
      setWorkspaces(ws)

      // 所有工作区目录树并行扫描 —— 不阻塞窗口 show()，也避免逐个扫描导致目录树"一片一片冒出"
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
      setExpanded(new Set())
    }
  }

  /**
   * 启动恢复：读 open_tabs + active_tab_path，逐个从磁盘读回内容。
   * - 只恢复文件标签，草稿不恢复；文件已不存在的跳过并提示
   * - 冷启动 / 单实例传入的待打开文件优先：已在列表里则只聚焦，不重复打开
   */
  async function bootstrapSession() {
    const {
      tabsRef,
      activeTabIdRef,
      contentRef,
      commitTabs,
      findTabByPath,
      setActiveTabId,
      showNotice,
      openOrFocus,
      setError,
    } = depsRef.current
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
  const persistKey = toOpenTabRecords(deps.tabs, deps.activeTabId)
    .map((r) => `${r.active ? '*' : ''}${r.path}`)
    .join('|')
  useEffect(() => {
    if (!bootReady) return
    const { getTab, activeTabIdRef, tabsRef } = depsRef.current
    const active = getTab(activeTabIdRef.current)
    void setOpenTabs(
      toOpenTabRecords(tabsRef.current, activeTabIdRef.current),
      active?.path ?? null,
    ).catch(() => {})
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [bootReady, persistKey])

  // 已打开文件的路径集合（排序去重后拼成稳定 key）：
  // 工作区内文件已由工作区监听覆盖，工作区外打开的单文件需后端额外监听，否则外部修改无任何提示
  const watchedFilesKey = [...new Set(deps.tabs.map((t) => t.path).filter((p): p is string => p !== null))]
    .sort()
    .join('\n')
  useEffect(() => {
    if (!bootReady) return
    void setWatchedFiles(watchedFilesKey === '' ? [] : watchedFilesKey.split('\n')).catch(() => {})
  }, [bootReady, watchedFilesKey])

  return { bootReady, bootReadyRef, pendingOpensRef }
}
