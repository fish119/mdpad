export interface Workspace {
  path: string
  name: string
}

export interface TreeNode {
  name: string
  path: string
  isDir: boolean
  children?: TreeNode[]
}

export type NodeKind = 'workspace' | 'folder' | 'file'

export interface ContextMenuState {
  x: number
  y: number
  kind: NodeKind
  path: string
  name: string
}

export interface NameDialogState {
  mode: 'new-file' | 'new-folder' | 'rename'
  parentPath?: string
  targetPath?: string
  initialName?: string
}
