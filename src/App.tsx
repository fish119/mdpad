import { useEffect, useState } from 'react'
import type { MouseEvent } from 'react'
import { open } from '@tauri-apps/plugin-dialog'
import type { ContextMenuState, NameDialogState, NodeKind, TreeNode, Workspace } from './types'
import {
  addWorkspace,
  createFile,
  createFolder,
  deleteToTrash,
  errMsg,
  listWorkspaces,
  moveEntry,
  removeWorkspace,
  renameEntry,
  scanDir,
} from './api'
import { FileTree } from './components/FileTree'
import { ContextMenu } from './components/ContextMenu'
import { NameDialog } from './components/NameDialog'

function isUnder(parent: string, child: string): boolean {
  const p = parent.toLowerCase()
  const c = child.toLowerCase()
  return c === p || c.startsWith(`${p}\\`) || c.startsWith(`${p}/`)
}

export default function App() {
  const [workspaces, setWorkspaces] = useState<Workspace[]>([])
  const [trees, setTrees] = useState<Record<string, TreeNode[]>>({})
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [selected, setSelected] = useState<string | null>(null)
  const [menu, setMenu] = useState<ContextMenuState | null>(null)
  const [dialog, setDialog] = useState<NameDialogState | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    loadInitial()
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [])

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

  async function loadInitial() {
    try {
      const ws = await listWorkspaces()
      setWorkspaces(ws)
      const next: Record<string, TreeNode[]> = {}
      for (const w of ws) {
        next[w.path] = await scanDir(w.path)
      }
      setTrees(next)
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
      setSelected((prev) => (prev && isUnder(path, prev) ? null : prev))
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
        setDialog({ mode: 'new-file', parentPath: m.path })
        break
      case 'new-folder':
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
      setSelected((prev) => (prev && isUnder(path, prev) ? null : prev))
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
        await createFile(d.parentPath ?? '', value)
      } else if (d.mode === 'new-folder') {
        await createFolder(d.parentPath ?? '', value)
      } else if (d.mode === 'rename') {
        const newPath = await renameEntry(d.targetPath ?? '', value)
        setSelected((prev) => (prev === d.targetPath ? newPath : prev))
      }
      await refreshAll(workspaces)
    } catch (e) {
      setError(errMsg(e))
    }
  }

  async function handleMove(from: string, toDir: string) {
    try {
      await moveEntry(from, toDir)
      await refreshAll(workspaces)
      setSelected((prev) => (prev && isUnder(from, prev) ? null : prev))
    } catch (e) {
      setError(errMsg(e))
    }
  }

  const selectedName = selected ? selected.split(/[\\/]/).pop() ?? selected : null

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-white text-slate-800">
      <aside className="flex w-72 shrink-0 flex-col border-r border-slate-200 bg-slate-50">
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
          selected={selected}
          onToggle={toggleExpand}
          onSelect={setSelected}
          onMenu={openMenu}
          onMove={handleMove}
        />
        {error ? (
          <div className="flex items-start justify-between gap-2 border-t border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            <span>{error}</span>
            <button className="font-semibold" onClick={() => setError(null)}>
              ×
            </button>
          </div>
        ) : null}
      </aside>

      <main className="flex flex-1 items-center justify-center bg-stone-50 text-slate-400">
        {selectedName ? (
          <div className="text-center">
            <p className="text-sm text-slate-500">{selectedName}</p>
            <p className="mt-1 text-xs text-slate-400">编辑器将在 Step 4 接入</p>
          </div>
        ) : (
          <div className="text-center">
            <p className="text-sm">请在左侧选择一篇笔记</p>
          </div>
        )}
      </main>

      {menu ? <ContextMenu state={menu} onSelect={handleMenuSelect} /> : null}
      {dialog ? (
        <NameDialog state={dialog} onConfirm={handleDialogConfirm} onCancel={() => setDialog(null)} />
      ) : null}
    </div>
  )
}
