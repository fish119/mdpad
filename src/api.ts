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

export function pathExists(path: string): Promise<boolean> {
  return invoke('path_exists', { path })
}

export interface SearchHit {
  path: string
  line: number
  preview: string
}

export function searchWorkspaceText(query: string, roots: string[]): Promise<SearchHit[]> {
  return invoke('search_workspace_text', { query, roots })
}

/** 在资源管理器中打开工作区内的路径：文件定位选中，目录直接打开 */
export function revealInExplorer(path: string): Promise<void> {
  return invoke('reveal_in_explorer', { path })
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

/** 编辑区正文字号（px，10～32）；未配置时后端返回默认值 16 */
export function getEditorFontSize(): Promise<number> {
  return invoke('get_editor_font_size')
}

/** 写入正文字号；后端夹取到范围内后返回实际写入值 */
export function setEditorFontSize(size: number): Promise<number> {
  return invoke('set_editor_font_size', { size })
}

export interface OpenTabRecord {
  path: string
  title: string
  active: boolean
}

export interface OpenTabsSnapshot {
  tabs: OpenTabRecord[]
  /** 配置中有记录、但文件已不存在而被跳过的标签数 */
  skipped: number
  activeTabPath: string | null
}

export function getOpenTabs(): Promise<OpenTabsSnapshot> {
  return invoke('get_open_tabs')
}

export function setOpenTabs(tabs: OpenTabRecord[], activeTabPath: string | null): Promise<void> {
  return invoke('set_open_tabs', { tabs, activeTabPath })
}

/** 同步已打开文件路径给后端：工作区外打开的文件需单独监听外部变更 */
export function setWatchedFiles(paths: string[]): Promise<void> {
  return invoke('set_watched_files', { paths })
}

/** 前端完成「未保存汇总确认」后调用，放行一次窗口关闭请求 */
export function exitApp(): Promise<void> {
  return invoke('exit_app')
}

export type ThemeMode = 'system' | 'light' | 'dark'

export function getThemeMode(): Promise<ThemeMode> {
  return invoke('get_theme_mode')
}

export function setThemeMode(mode: ThemeMode): Promise<ThemeMode> {
  return invoke('set_theme_mode', { mode })
}

export function getShowHidden(): Promise<boolean> {
  return invoke('get_show_hidden')
}

export function setShowHidden(hidden: boolean): Promise<boolean> {
  return invoke('set_show_hidden', { hidden })
}

export function errMsg(e: unknown): string {
  if (typeof e === 'string') return e
  if (e instanceof Error) return e.message
  return String(e)
}
