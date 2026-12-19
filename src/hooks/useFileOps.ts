import { useEffect, useRef } from 'react'
import type { Dispatch, MouseEvent, MutableRefObject, SetStateAction } from 'react'
import { open } from '@tauri-apps/plugin-dialog'
import {
  addWorkspace, createFile, createFolder, deleteToTrash, errMsg, moveEntry,
  removeWorkspace, renameEntry, revealInExplorer, scanDir,
} from '../api'
import type { ContextMenuState, NameDialogState, NodeKind, Tab, TreeNode, Workspace } from '../types'
import { dirOf, fileNameOf, isUnder, retargetTabs } from '../utils/tabs'

export interface FileOpsDeps {
  setWorkspaces: Dispatch<SetStateAction<Workspace[]>>
  setTrees: Dispatch<SetStateAction<Record<string, TreeNode[]>>>
  setExpanded: Dispatch<SetStateAction<Set<string>>>
  setMenu: Dispatch<SetStateAction<ContextMenuState | null>>
  setDialog: Dispatch<SetStateAction<NameDialogState | null>>
  setError: Dispatch<SetStateAction<string | null>>
  showNotice: (text: string) => void
  openPrompt: (
    title: string,
    message: string,
    options?: { confirmLabel?: string; danger?: boolean; cancel?: boolean; extraLabel?: string },
  ) => Promise<'confirm' | 'extra' | 'cancel'>
  lastSelectedDirRef: MutableRefObject<string | null>
  workspacesRef: MutableRefObject<Workspace[]>
  tabsRef: MutableRefObject<Tab[]>
  commitTabs: (next: Tab[]) => void
  waitForPendingWritesFor: (rootPath: string) => Promise<void>
  forceCloseTabs: (shouldClose: (tab: Tab) => boolean, options?: { skipConfirm?: boolean }) => Promise<boolean>
  queueOpenFile: (path: string) => void
  getCurrentPath: () => string | null
}

export interface FileOpsApi {
  refreshAll: (list: Workspace[]) => Promise<void>
  handleAddWorkspace: () => Promise<void>
  handleRemoveWorkspace: (path: string) => Promise<void>
  toggleExpand: (path: string) => void
  openMenu: (e: MouseEvent, kind: NodeKind, node: { path: string; name: string }) => void
  handleMenuSelect: (action: string, m: ContextMenuState | null) => Promise<void>
  handleDelete: (path: string, options?: { confirmTrash?: boolean }) => Promise<void>
  handleDialogConfirm: (value: string, d: NameDialogState | null) => Promise<void>
  handleSidebarRename: (node: { path: string; name: string }) => void
  handleMove: (from: string, toDir: string) => Promise<void>
  handleAddCurrentDir: () => Promise<void>
}

export function useFileOps(deps: FileOpsDeps): FileOpsApi {
  const depsRef = useRef(deps)
  // 渲染后同步最新依赖（不在渲染期写 ref），事件回调读取时拿到的始终是最新实现
  useEffect(() => {
    depsRef.current = deps
  })

  async function refreshAll(list: Workspace[]) {
    const { setTrees } = depsRef.current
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
    const { setWorkspaces, setTrees, setError } = depsRef.current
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
    const { setWorkspaces, setTrees, setExpanded, setError } = depsRef.current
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
    const { setExpanded } = depsRef.current
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
  }

  function openMenu(e: MouseEvent, kind: NodeKind, node: { path: string; name: string }) {
    const { setMenu } = depsRef.current
    setMenu({ x: e.clientX, y: e.clientY, kind, path: node.path, name: node.name })
  }

  async function handleMenuSelect(action: string, m: ContextMenuState | null) {
    const { setMenu, lastSelectedDirRef, setDialog, showNotice, setError } = depsRef.current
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
        await handleDelete(m.path, { confirmTrash: true })
        break
      case 'copy-path':
        try {
          await navigator.clipboard.writeText(m.path)
          showNotice('已拷贝路径')
        } catch {
          showNotice('拷贝路径失败')
        }
        break
      case 'reveal-in-explorer':
        try {
          await revealInExplorer(m.path)
        } catch (e) {
          setError(errMsg(e))
        }
        break
      case 'remove-workspace':
        await handleRemoveWorkspace(m.path)
        break
    }
  }

  async function handleDelete(path: string, options?: { confirmTrash?: boolean }) {
    const { tabsRef, openPrompt, waitForPendingWritesFor, forceCloseTabs, workspacesRef, setError } =
      depsRef.current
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
      // 侧边栏 Del 快捷键与右键菜单：无未保存标签时也需一次回收站确认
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

  async function handleDialogConfirm(value: string, d: NameDialogState | null) {
    const {
      setDialog,
      setExpanded,
      queueOpenFile,
      commitTabs,
      tabsRef,
      waitForPendingWritesFor,
      workspacesRef,
      setError,
    } = depsRef.current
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
    const { setDialog } = depsRef.current
    setDialog({ mode: 'rename', targetPath: node.path, initialName: node.name })
  }

  function ensureMd(name: string): string {
    return name.toLowerCase().endsWith('.md') ? name : `${name}.md`
  }

  async function handleMove(from: string, toDir: string) {
    const { waitForPendingWritesFor, commitTabs, tabsRef, workspacesRef, setError } = depsRef.current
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

  async function handleAddCurrentDir() {
    const { getCurrentPath, setWorkspaces, setTrees, setExpanded, setError } = depsRef.current
    const currentPath = getCurrentPath()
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

  return {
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
  }
}
