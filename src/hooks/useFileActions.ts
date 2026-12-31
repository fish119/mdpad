import { useLayoutEffect } from 'react'
import type { Dispatch, MutableRefObject, SetStateAction } from 'react'
import { open } from '@tauri-apps/plugin-dialog'
import { errMsg, readFile } from '../api'
import type { Tab } from '../types'
import type { PromptChoice, PromptState } from '../components/dialogs/types'
import { extractToc, type TocItem } from '../components/TocPanel'
import type { TiptapEditorHandle } from '../components/TiptapEditor'
import {
  createDraftTab,
  createFileTab,
  dirOf,
  fileNameOf,
  isSupportedOpenPath,
} from '../utils/tabs'

export interface FileActionsDeps {
  // ---------------- 状态 setter ----------------
  setTocItems: Dispatch<SetStateAction<TocItem[]>>
  setActiveHeadingId: Dispatch<SetStateAction<string | null>>
  setError: Dispatch<SetStateAction<string | null>>
  // ---------------- refs ----------------
  editorRef: MutableRefObject<TiptapEditorHandle | null>
  scrollRef: MutableRefObject<HTMLDivElement | null>
  loadedTabIdRef: MutableRefObject<string | null>
  lastSelectedDirRef: MutableRefObject<string | null>
  bootReadyRef: MutableRefObject<boolean>
  pendingOpensRef: MutableRefObject<string[]>
  // ---------------- 标签状态 ----------------
  tabsRef: MutableRefObject<Tab[]>
  activeTabIdRef: MutableRefObject<string | null>
  contentRef: MutableRefObject<Map<string, string>>
  commitTabs: (next: Tab[]) => void
  getTab: (id: string | null) => Tab | undefined
  findTabByPath: (path: string) => Tab | undefined
  updateTab: (id: string, patch: Partial<Tab>) => void
  activeTabId: string | null
  // ---------------- 外部变更 / 标签切换 ----------------
  resolveExternalChange: (tabId: string, path: string) => Promise<void>
  activateTab: (id: string | null) => Promise<boolean>
  // ---------------- 源码模式 ----------------
  sourceModeRef: MutableRefObject<boolean>
  setSourceMode: Dispatch<SetStateAction<boolean>>
  setSourceReloadTick: Dispatch<SetStateAction<number>>
  // ---------------- 跨 hook 依赖 ----------------
  openPrompt: (
    title: string,
    message: string,
    options?: Partial<PromptState>,
  ) => Promise<PromptChoice>
  showNotice: (text: string) => void
  /** 标签载入编辑器后的回调（如消费搜索定位待执行项） */
  onTabShown?: () => void
  // ---------------- UI ----------------
  editorReady: boolean
}

export function useFileActions(deps: FileActionsDeps) {
  const {
    setTocItems,
    setActiveHeadingId,
    setError,
    editorRef,
    scrollRef,
    loadedTabIdRef,
    lastSelectedDirRef,
    bootReadyRef,
    pendingOpensRef,
    tabsRef,
    activeTabIdRef,
    contentRef,
    commitTabs,
    getTab,
    findTabByPath,
    updateTab,
    activeTabId,
    resolveExternalChange,
    activateTab,
    sourceModeRef,
    setSourceMode,
    setSourceReloadTick,
    openPrompt,
    showNotice,
    onTabShown,
    editorReady,
  } = deps

  /** 打开文件统一入口：冷启动 / 单实例 / Ctrl+O / 拖拽都先到这里，再走 openOrFocus */
  function queueOpenFile(path: string) {
    if (!isSupportedOpenPath(path)) return
    if (bootReadyRef.current) {
      void openOrFocus(path)
    } else {
      pendingOpensRef.current.push(path)
    }
  }

  // ==========================================================================
  // 打开 / 切换标签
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
      // 编辑器里还是上一篇文档：先把其中尚未序列化上报的编辑交还给它的标签，再决定如何显示目标标签
      editorRef.current?.flushMarkdown()
    }
    if (mustLoad && sourceModeRef.current) {
      // 源码态：不把原文载入 Tiptap（避免解析降级 / 序列化改写原文），只标记对应关系并让源码框重载
      loadedTabIdRef.current = tab.id
      setTocItems([])
      setActiveHeadingId(null)
      setSourceReloadTick((n) => n + 1)
    } else if (mustLoad) {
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

  /** Ctrl+/ 切换源码模式：进入时直接显示原文；退出时强制重载 Tiptap 并在降级时追加提示 */
  function toggleSourceMode() {
    const id = activeTabIdRef.current
    const tab = getTab(id)
    if (!tab) return
    if (!sourceModeRef.current) {
      // 源码框显示的是正文缓存：进入前先完成当前标签尚未序列化编辑的上报，缓存里才有最近一次按键
      editorRef.current?.flushMarkdown()
      // 同步写 ref，保证紧随其后的提交阶段内 showTabInEditor 能读到最新模式
      sourceModeRef.current = true
      setSourceMode(true)
      setSourceReloadTick((n) => n + 1)
      return
    }
    sourceModeRef.current = false
    setSourceMode(false)
    showTabInEditor(getTab(id), { force: true })
    const next = getTab(id)
    if (next?.unsupportedReason) {
      showNotice(
        `「${next.title}」${next.unsupportedReason}，已暂停自动保存；可按 Ctrl+/ 切回源码模式查看和修改原文`,
      )
    }
  }

  // activeTabId 变化、或编辑器实例新建后，把当前标签载入编辑器
  useLayoutEffect(() => {
    if (!editorReady) return
    showTabInEditor(getTab(activeTabIdRef.current))
    onTabShown?.()
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTabId, editorReady])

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

  return {
    queueOpenFile,
    openOrFocus,
    showTabInEditor,
    toggleSourceMode,
    handleOpenFileDialog,
    handleNewDraft,
  }
}
