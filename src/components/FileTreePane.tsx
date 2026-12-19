import type { Dispatch, MouseEvent, SetStateAction } from 'react'
import type { NodeKind, TreeNode, Workspace } from '../types'
import { FileTree } from './FileTree'

export interface FileTreePaneProps {
  workspaces: Workspace[]
  trees: Record<string, TreeNode[]>
  expanded: Set<string>
  leftWidth: number
  currentPath: string | null
  sidebarShortcutsEnabled: boolean
  error: string | null
  setError: Dispatch<SetStateAction<string | null>>
  setSettingsOpen: Dispatch<SetStateAction<boolean>>
  handleAddWorkspace: () => Promise<void>
  toggleExpand: (path: string) => void
  queueOpenFile: (path: string) => void
  openMenu: (e: MouseEvent, kind: NodeKind, node: { path: string; name: string }) => void
  handleMove: (from: string, toDir: string) => Promise<void>
  handleSidebarRename: (node: { path: string; name: string }) => void
  handleDelete: (path: string, options?: { confirmTrash?: boolean }) => Promise<void>
}

export function FileTreePane({
  workspaces,
  trees,
  expanded,
  leftWidth,
  currentPath,
  sidebarShortcutsEnabled,
  error,
  setError,
  setSettingsOpen,
  handleAddWorkspace,
  toggleExpand,
  queueOpenFile,
  openMenu,
  handleMove,
  handleSidebarRename,
  handleDelete,
}: FileTreePaneProps) {
  return (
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
  )
}
