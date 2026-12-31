import { useEffect, useRef } from 'react'
import type { Dispatch, MutableRefObject, SetStateAction } from 'react'
import { save } from '@tauri-apps/plugin-dialog'
import { errMsg, pathExists, writeFile } from '../api'
import type { TiptapEditorHandle } from '../components/TiptapEditor'
import type { Tab, Workspace } from '../types'
import { restoreSourceFormat } from '../utils/markdownGuard'
import { dirOf, fileNameOf, samePath } from '../utils/tabs'

export interface SaveActionsDeps {
  getTab: (id: string | null) => Tab | undefined
  findTabByPath: (path: string) => Tab | undefined
  updateTab: (id: string, patch: Partial<Tab>) => void
  activeTabIdRef: MutableRefObject<string | null>
  contentRef: MutableRefObject<Map<string, string>>
  lastSelectedDirRef: MutableRefObject<string | null>
  workspacesRef: MutableRefObject<Workspace[]>
  cancelPendingSave: (tabId?: string) => void
  saveTab: (tabId: string, options?: { force?: boolean }) => Promise<boolean>
  showTabInEditor: (tab: Tab | undefined, options?: { force?: boolean }) => boolean
  openPrompt: (
    title: string,
    message: string,
    options?: { confirmLabel?: string; danger?: boolean; cancel?: boolean; extraLabel?: string },
  ) => Promise<'confirm' | 'extra' | 'cancel'>
  setExpanded: Dispatch<SetStateAction<Set<string>>>
  removeTab: (id: string) => void
  activateTab: (id: string | null) => Promise<boolean>
  refreshAll: (list: Workspace[]) => Promise<void>
  setError: (msg: string) => void
  /** 编辑器句柄：读取或覆盖正文前先把尚未序列化的用户编辑上报；旧调用方可缺省 */
  editorRef?: MutableRefObject<TiptapEditorHandle | null>
}

export interface SaveActionsApi {
  discardTabChanges: (tabId: string) => void
  saveTabOrDraft: (tabId: string) => Promise<boolean>
  saveAsDraft: (tabId: string) => Promise<boolean>
  saveActive: () => Promise<void>
}

export function useSaveActions(deps: SaveActionsDeps): SaveActionsApi {
  const depsRef = useRef(deps)
  // 渲染后同步最新依赖（不在渲染期写 ref），事件回调读取时拿到的始终是最新实现
  useEffect(() => {
    depsRef.current = deps
  })

  /** 放弃未保存更改：正文回退到最后一次落盘（或初始读入）的版本 */
  function discardTabChanges(tabId: string) {
    const { getTab, cancelPendingSave, contentRef, updateTab, activeTabIdRef, showTabInEditor } = depsRef.current
    const tab = getTab(tabId)
    if (!tab) return
    // 先结清编辑器里尚未上报的编辑：否则稍后编辑器重新载入时会把这些已被放弃的内容再写回来
    depsRef.current.editorRef?.current?.flushMarkdown()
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
    const { getTab, openPrompt, saveTab } = depsRef.current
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
    const {
      getTab,
      findTabByPath,
      updateTab,
      contentRef,
      lastSelectedDirRef,
      workspacesRef,
      cancelPendingSave,
      openPrompt,
      setExpanded,
      removeTab,
      activateTab,
      refreshAll,
      setError,
    } = depsRef.current
    const tab = getTab(tabId)
    if (!tab) return false
    // 另存为写入的必须是包含最近一次按键的正文
    depsRef.current.editorRef?.current?.flushMarkdown()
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
    const { activeTabIdRef } = depsRef.current
    const id = activeTabIdRef.current
    if (id === null) return
    await saveTabOrDraft(id)
  }

  return { discardTabChanges, saveTabOrDraft, saveAsDraft, saveActive }
}
