import type { Dispatch, MouseEvent, SetStateAction } from 'react'
import type { NodeKind, TreeNode, Workspace } from '../types'
import { FileTree } from './FileTree'
import { PlusIcon, SettingsIcon } from './icons'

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
      className="mdp-no-print flex shrink-0 flex-col bg-surface"
      style={{ width: leftWidth }}
    >
      <div className="flex shrink-0 items-center justify-between px-gutter-sm pt-1 pb-gutter-xs">
        <span className="text-sm font-medium text-fg-muted">
          工作区
        </span>
        <button
          type="button"
          onClick={handleAddWorkspace}
          className="flex h-6 w-6 items-center justify-center rounded text-fg-muted transition-colors hover:bg-surface-container hover:text-fg"
          title="添加本地文件夹"
        >
          <PlusIcon className="h-3.5 w-3.5" />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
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
      </div>
      <div className="shrink-0 border-t border-line pt-gutter-sm pb-gutter-xs px-gutter-xs">
        <button
          type="button"
          onClick={() => setSettingsOpen(true)}
          className="flex w-full items-center gap-gutter-sm rounded px-gutter-sm py-1.5 text-sm font-medium text-fg-muted transition-colors hover:bg-surface-low hover:text-fg"
          title="设置"
          aria-label="设置"
        >
          <SettingsIcon className="h-4 w-4 shrink-0" />
          <span>设置</span>
        </button>
      </div>
      {error ? (
        <div className="flex shrink-0 items-start justify-between gap-gutter-sm border-t border-line bg-surface-low px-gutter-sm py-gutter-xs text-xs text-danger">
          <span>{error}</span>
          <button type="button" className="font-semibold" onClick={() => setError(null)}>
            ×
          </button>
        </div>
      ) : null}
    </aside>
  )
}
