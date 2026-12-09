import { invoke } from '@tauri-apps/api/core'
import type { TreeNode, Workspace } from './types'

export function listWorkspaces(): Promise<Workspace[]> {
  return invoke('list_workspaces')
}

export function addWorkspace(path: string): Promise<Workspace[]> {
  return invoke('add_workspace', { path })
}

export function removeWorkspace(path: string): Promise<Workspace[]> {
  return invoke('remove_workspace', { path })
}

export function scanDir(path: string): Promise<TreeNode[]> {
  return invoke('scan_dir', { path })
}

export function createFile(parent: string, name: string): Promise<void> {
  return invoke('create_file', { parent, name })
}

export function createFolder(parent: string, name: string): Promise<void> {
  return invoke('create_folder', { parent, name })
}

export function renameEntry(path: string, newName: string): Promise<string> {
  return invoke('rename_entry', { path, newName })
}

export function moveEntry(from: string, toDir: string): Promise<void> {
  return invoke('move_entry', { from, toDir })
}

export function deleteToTrash(path: string): Promise<void> {
  return invoke('delete_to_trash', { path })
}

export function readFile(path: string): Promise<string> {
  return invoke('read_file', { path })
}

export function writeFile(path: string, content: string): Promise<void> {
  return invoke('write_file', { path, content })
}

export function takePendingOpenFile(): Promise<string | null> {
  return invoke('take_pending_open_file')
}

export function listSystemFonts(): Promise<string[]> {
  return invoke('list_system_fonts')
}

export function getEditorFontFamily(): Promise<string | null> {
  return invoke('get_editor_font_family')
}

export function setEditorFontFamily(fontFamily: string | null): Promise<string | null> {
  return invoke('set_editor_font_family', { fontFamily })
}

export function getEditorContentWidthPercent(): Promise<number | null> {
  return invoke('get_editor_content_width_percent')
}

export function setEditorContentWidthPercent(percent: number): Promise<number> {
  return invoke('set_editor_content_width_percent', { percent })
}

export function getLastOpenFile(): Promise<string | null> {
  return invoke('get_last_open_file')
}

export function setLastOpenFile(path: string | null): Promise<void> {
  return invoke('set_last_open_file', { path })
}

export function errMsg(e: unknown): string {
  if (typeof e === 'string') return e
  if (e instanceof Error) return e.message
  return String(e)
}
