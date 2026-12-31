import { useEffect, useRef, useState } from 'react'
import type { MutableRefObject } from 'react'
import { pathExists, readFile } from '../api'
import type { TiptapEditorHandle } from '../components/TiptapEditor'
import type { Tab, Workspace } from '../types'
import { detectSourceFormat, normalizeLineEndings } from '../utils/markdownGuard'
import { isUnder, samePath } from '../utils/tabs'

/** 当前标签被外部修改、且与未保存内容冲突时的提示 */
export interface ExternalPromptState {
  tabId: string
  path: string
  newMd: string
}

export interface ExternalChangesDeps {
  getTab: (id: string | null) => Tab | undefined
  findTabByPath: (path: string) => Tab | undefined
  activeTabIdRef: MutableRefObject<string | null>
  contentRef: MutableRefObject<Map<string, string>>
  updateTab: (id: string, patch: Partial<Tab>) => void
  cancelPendingSave: (tabId?: string) => void
  scheduleSave: (tabId: string) => void
  showNotice: (text: string) => void
  forceCloseTabs: (
    shouldClose: (tab: Tab) => boolean,
    options?: { skipConfirm?: boolean },
  ) => Promise<boolean>
  workspacesRef: MutableRefObject<Workspace[]>
  handleRemoveWorkspace: (path: string) => Promise<void>
  showTabInEditor: (tab: Tab | undefined, options?: { force?: boolean }) => boolean
  /** 编辑器句柄：与磁盘内容比对前先把尚未序列化的用户编辑上报；旧调用方可缺省 */
  editorRef?: MutableRefObject<TiptapEditorHandle | null>
}

export interface ExternalChangesApi {
  externalPrompt: ExternalPromptState | null
  externalPromptRef: MutableRefObject<ExternalPromptState | null>
  hideExternalPrompt: () => void
  resolveExternalChange: (tabId: string, path: string) => Promise<void>
  handleExternalFileChange: (changedPath: string) => Promise<void>
  handlePathRemoved: (removedPath: string) => Promise<void>
  keepLocalChanges: (tabId: string) => void
  confirmReloadExternal: () => Promise<void>
}

export function useExternalChanges(deps: ExternalChangesDeps): ExternalChangesApi {
  const depsRef = useRef(deps)
  // 渲染后同步最新依赖（不在渲染期写 ref），事件回调读取时拿到的始终是最新实现
  useEffect(() => {
    depsRef.current = deps
  })

  const [externalPrompt, setExternalPrompt] = useState<ExternalPromptState | null>(null)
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

  // ==========================================================================
  // 外部文件变更
  // ==========================================================================
  /** 读取磁盘最新内容并处理：有未保存更改 → 冲突提示；否则直接重载并同步已保存快照 */
  async function resolveExternalChange(tabId: string, path: string) {
    const { getTab, contentRef, cancelPendingSave, updateTab } = depsRef.current
    let newMd: string
    try {
      newMd = await readFile(path)
    } catch {
      return // 文件可能已被删除 / 占用，忽略
    }
    const tab = getTab(tabId)
    if (!tab || tab.path === null || !samePath(tab.path, path)) return
    // 与磁盘内容比对前先拿到包含最近一次按键的正文，否则会把「磁盘与本地一致」误判为外部修改
    depsRef.current.editorRef?.current?.flushMarkdown()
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
    const { findTabByPath, activeTabIdRef, updateTab } = depsRef.current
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
    const { forceCloseTabs, workspacesRef, handleRemoveWorkspace } = depsRef.current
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
    const { getTab, cancelPendingSave, contentRef, updateTab, activeTabIdRef, showTabInEditor, showNotice } =
      depsRef.current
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
    const { getTab, updateTab, scheduleSave } = depsRef.current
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

  return {
    externalPrompt,
    externalPromptRef,
    hideExternalPrompt,
    resolveExternalChange,
    handleExternalFileChange,
    handlePathRemoved,
    keepLocalChanges,
    confirmReloadExternal,
  }
}
