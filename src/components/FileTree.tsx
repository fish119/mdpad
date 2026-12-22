import { useRef, useState } from 'react'
import type { DragEvent, MouseEvent } from 'react'
import type { NodeKind, TreeNode, Workspace } from '../types'
import { FolderOpenIcon } from './icons'

interface TreeProps {
  workspaces: Workspace[]
  trees: Record<string, TreeNode[]>
  expanded: Set<string>
  selected: string | null
  /** 弹窗/确认框开启时为 false，禁用 F2 / Del 侧边栏快捷键 */
  shortcutsEnabled: boolean
  onToggle: (path: string) => void
  onSelect: (path: string) => void
  onMenu: (e: MouseEvent, kind: NodeKind, node: { path: string; name: string }) => void
  onMove: (from: string, toDir: string) => void
  onRename: (node: { path: string; name: string }) => void
  onDelete: (path: string) => void
}

function Chevron({ open }: { open: boolean }) {
  return (
    <svg
      viewBox="0 0 16 16"
      width="12"
      height="12"
      className={`shrink-0 text-fg-muted transition-transform ${open ? 'rotate-90' : ''}`}
    >
      <path
        d="M6 4l4 4-4 4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function FolderIcon({ root = false, open = false }: { root?: boolean; open?: boolean }) {
  if (root && open) {
    return <FolderOpenIcon className="h-3.5 w-3.5 shrink-0 text-primary" />
  }
  return (
    <svg
      viewBox="0 0 16 16"
      width="14"
      height="14"
      className={`shrink-0 ${root ? 'text-secondary' : 'text-warning'}`}
    >
      <path
        d="M1.5 3A1.5 1.5 0 0 1 3 1.5h3l2 2H13A1.5 1.5 0 0 1 14.5 5v7A1.5 1.5 0 0 1 13 13.5H3A1.5 1.5 0 0 1 1.5 12V3z"
        fill="currentColor"
      />
    </svg>
  )
}

function FileIcon() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" className="shrink-0 text-fg-muted">
      <path
        d="M4 1.5h5l3 3V13a1.5 1.5 0 0 1-1.5 1.5h-7A1.5 1.5 0 0 1 2 13V3a1.5 1.5 0 0 1 2-1.5z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.2"
      />
    </svg>
  )
}

export function FileTree({
  workspaces,
  trees,
  expanded,
  selected,
  shortcutsEnabled,
  onToggle,
  onSelect,
  onMenu,
  onMove,
  onRename,
  onDelete,
}: TreeProps) {
  const [dragging, setDragging] = useState<string | null>(null)
  const [dropTarget, setDropTarget] = useState<string | null>(null)
  const draggingRef = useRef<string | null>(null)

  function startDrag(e: DragEvent<HTMLDivElement>, path: string) {
    draggingRef.current = path
    setDragging(path)
    e.dataTransfer.setData('text/plain', path)
    e.dataTransfer.effectAllowed = 'move'
  }

  function endDrag() {
    draggingRef.current = null
    setDragging(null)
    setDropTarget(null)
  }

  function handleDrop(e: DragEvent<HTMLDivElement>, toDir: string) {
    e.preventDefault()
    const from = draggingRef.current
    setDragging(null)
    setDropTarget(null)
    if (from && from !== toDir) onMove(from, toDir)
  }

  function rowClass(isSelected: boolean, isDropTarget: boolean, isDragging: boolean) {
    let cls =
      'relative flex cursor-pointer items-center gap-gutter-sm rounded-sm pr-gutter-sm py-1 text-sm select-none outline-none transition-colors focus:ring-1 focus:ring-primary '
    if (isDropTarget) cls += 'bg-surface-low text-fg ring-1 ring-primary '
    else if (isSelected) cls += 'bg-primary-container text-on-primary-container font-medium '
    else cls += 'text-fg hover:bg-surface-low '
    if (isDragging) cls += 'opacity-40'
    return cls
  }

  function renderNode(node: TreeNode, depth: number) {
    const isExpanded = expanded.has(node.path)
    const hasChildren = node.isDir && !!node.children && node.children.length > 0
    const isSelected = selected === node.path
    const isDragging = dragging === node.path
    const isDropTarget = dropTarget === node.path

    return (
      <div key={node.path}>
        <div
          className={rowClass(isSelected, isDropTarget, isDragging)}
          style={{ paddingLeft: depth * 14 + 10 }}
          title={node.path}
          tabIndex={0}
          onClick={(e) => {
            e.currentTarget.focus()
            node.isDir ? onToggle(node.path) : onSelect(node.path)
          }}
          onKeyDown={(e) => {
            if (!shortcutsEnabled) return
            if (e.key === 'F2') {
              e.preventDefault()
              e.stopPropagation()
              onRename({ path: node.path, name: node.name })
            } else if (e.key === 'Delete') {
              e.preventDefault()
              e.stopPropagation()
              onDelete(node.path)
            }
          }}
          onContextMenu={(e) => {
            e.preventDefault()
            e.stopPropagation()
            onMenu(e, node.isDir ? 'folder' : 'file', { path: node.path, name: node.name })
          }}
          draggable
          onDragStart={(e) => startDrag(e, node.path)}
          onDragEnd={endDrag}
          onDragOver={
            node.isDir
              ? (e) => {
                  e.preventDefault()
                  e.dataTransfer.dropEffect = 'move'
                  if (dropTarget !== node.path) setDropTarget(node.path)
                }
              : undefined
          }
          onDrop={node.isDir ? (e) => handleDrop(e, node.path) : undefined}
        >
          {isSelected ? (
            <span
              aria-hidden="true"
              className="absolute top-1/2 left-1 h-4 w-[3px] -translate-y-1/2 rounded-full bg-primary"
            />
          ) : null}
          <span className="flex w-gutter-md shrink-0 items-center justify-center">
            {node.isDir && hasChildren ? <Chevron open={isExpanded} /> : null}
          </span>
          {node.isDir ? <FolderIcon /> : <FileIcon />}
          <span className="truncate">{node.name}</span>
        </div>
        {node.isDir && isExpanded && node.children
          ? node.children.map((child) => renderNode(child, depth + 1))
          : null}
      </div>
    )
  }

  return (
    <div className="px-gutter-xs py-gutter-xs">
      {workspaces.map((ws) => {
        const wsExpanded = expanded.has(ws.path)
        const isDropTarget = dropTarget === ws.path
        return (
          <div key={ws.path}>
            <div
              className={`flex cursor-pointer items-center gap-gutter-sm rounded-sm px-gutter-sm py-1 text-sm select-none transition-colors ${
                wsExpanded ? 'font-semibold ' : 'font-medium '
              }${
                isDropTarget
                  ? 'bg-surface-low text-fg ring-1 ring-primary'
                  : 'text-fg hover:bg-surface-low'
              }`}
              title={ws.path}
              onClick={() => onToggle(ws.path)}
              onContextMenu={(e) => {
                e.preventDefault()
                e.stopPropagation()
                onMenu(e, 'workspace', { path: ws.path, name: ws.name })
              }}
              onDragOver={(e) => {
                e.preventDefault()
                e.dataTransfer.dropEffect = 'move'
                if (dropTarget !== ws.path) setDropTarget(ws.path)
              }}
              onDrop={(e) => handleDrop(e, ws.path)}
            >
              <span className="flex w-gutter-md shrink-0 items-center justify-center">
                <Chevron open={wsExpanded} />
              </span>
              <FolderIcon root open={wsExpanded} />
              <span className="truncate">{ws.name}</span>
            </div>
            {wsExpanded ? (trees[ws.path] ?? []).map((node) => renderNode(node, 1)) : null}
          </div>
        )
      })}
      {workspaces.length === 0 ? (
        <p className="px-gutter-sm py-gutter-xl text-center text-xs text-fg-muted">
          尚未添加工作区，点击右上角「+」添加本地文件夹
        </p>
      ) : null}
    </div>
  )
}
