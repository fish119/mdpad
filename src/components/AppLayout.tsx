import { useEffect } from 'react'
import type {
  CSSProperties,
  Dispatch,
  MouseEvent,
  MutableRefObject,
  SetStateAction,
} from 'react'
import type { Editor } from '@tiptap/core'
import type {
  ContextMenuState,
  NameDialogState,
  NodeKind,
  Tab,
  TreeNode,
  Workspace,
} from '../types'
import { ResizeBar } from './ResizeBar'
import { FileTreePane } from './FileTreePane'
import { EditorPane, type EditorComponent } from './EditorPane'
import { TocPane } from './TocPane'
import { AppOverlays } from './AppOverlays'
import type { TiptapEditorHandle } from './TiptapEditor'
import type { TocItem } from './TocPanel'
import type { PromptChoice, PromptState, SaveGuardState } from './dialogs/types'
import { isUnder } from '../utils/tabs'
import { LS_LEFT, LS_RIGHT } from '../utils/layout'
import type { CloseGuardApi } from '../hooks/useCloseGuard'
import type { ExternalPromptState } from '../hooks/useExternalChanges'
import type { SearchHit, ThemeMode } from '../api'

export interface AppLayoutProps {
  // ---------------- 状态 ----------------
  workspaces: Workspace[]
  trees: Record<string, TreeNode[]>
  expanded: Set<string>
  menu: ContextMenuState | null
  dialog: NameDialogState | null
  setDialog: Dispatch<SetStateAction<NameDialogState | null>>
  error: string | null
  setError: Dispatch<SetStateAction<string | null>>
  notice: string | null
  guard: SaveGuardState
  setGuard: Dispatch<SetStateAction<SaveGuardState>>
  prompt: PromptState | null
  editorFontFamily: string | null
  setEditorFontFamily: Dispatch<SetStateAction<string | null>>
  /** 编辑区正文字号（px）及其调整回调（Ctrl+滚轮 / Ctrl+0） */
  editorFontSize: number
  onEditorFontSizeChange: (size: number) => void
  settingsOpen: boolean
  setSettingsOpen: Dispatch<SetStateAction<boolean>>
  quickOpen: boolean
  setQuickOpen: Dispatch<SetStateAction<boolean>>
  searchOpen: boolean
  setSearchOpen: Dispatch<SetStateAction<boolean>>
  /** 全局搜索限定的范围：工作区路径，null 表示全部工作区 */
  searchScopePath: string | null
  setSearchScopePath: Dispatch<SetStateAction<string | null>>
  onPickSearchHit: (hit: SearchHit, query: string) => void
  leftWidth: number
  setLeftWidth: Dispatch<SetStateAction<number>>
  rightWidth: number
  setRightWidth: Dispatch<SetStateAction<number>>
  contentWidthPercent: number
  setContentWidthPercent: Dispatch<SetStateAction<number>>
  themeMode: ThemeMode
  setThemeMode: Dispatch<SetStateAction<ThemeMode>>
  showHidden: boolean
  setShowHidden: Dispatch<SetStateAction<boolean>>
  onHiddenEntriesChanged: () => Promise<void>
  editorMounted: boolean
  sourceMode: boolean
  sourceReloadTick: number
  sourceText: string
  scrollRef: MutableRefObject<HTMLDivElement | null>
  tocItems: TocItem[]
  activeHeadingId: string | null
  tabs: Tab[]
  activeTabId: string | null
  // ---------------- 回调 ----------------
  handleAddWorkspace: () => Promise<void>
  toggleExpand: (path: string) => void
  openMenu: (e: MouseEvent, kind: NodeKind, node: { path: string; name: string }) => void
  handleMenuSelect: (action: string, m: ContextMenuState | null) => Promise<void>
  handleDelete: (path: string, options?: { confirmTrash?: boolean }) => Promise<void>
  handleDialogConfirm: (value: string, d: NameDialogState | null) => Promise<void>
  handleSidebarRename: (node: { path: string; name: string }) => void
  handleMove: (from: string, toDir: string) => Promise<void>
  handleAddCurrentDir: () => Promise<void>
  externalPrompt: ExternalPromptState | null
  keepLocalChanges: (tabId: string) => void
  confirmReloadExternal: () => Promise<void>
  activateTab: (id: string | null) => Promise<boolean>
  saveAsDraft: (tabId: string) => Promise<boolean>
  closeGuard: CloseGuardApi
  openPrompt: (
    title: string,
    message: string,
    options?: Partial<PromptState>,
  ) => Promise<PromptChoice>
  closePrompt: (choice: PromptChoice) => void
  persistWidth: (key: string, value: number) => void
  handleCloseTab: (id: string) => Promise<void>
  handleCloseOthers: (keepId: string) => Promise<void>
  handleReorderTabs: (fromId: string, toId: string) => void
  queueOpenFile: (path: string) => void
  handleOpenFileDialog: () => Promise<void>
  handleNewDraft: () => Promise<void>
  onEditorChange: (md: string) => void
  onEditorReady: (inst: Editor) => void
  handleTocJump: (id: string, level: number) => void
  TiptapEditor: EditorComponent
  editorRef: MutableRefObject<TiptapEditorHandle | null>
}

export function AppLayout({
  workspaces,
  trees,
  expanded,
  menu,
  dialog,
  setDialog,
  error,
  setError,
  notice,
  guard,
  setGuard,
  prompt,
  editorFontFamily,
  setEditorFontFamily,
  editorFontSize,
  onEditorFontSizeChange,
  settingsOpen,
  setSettingsOpen,
  quickOpen,
  setQuickOpen,
  searchOpen,
  setSearchOpen,
  searchScopePath,
  setSearchScopePath,
  onPickSearchHit,
  leftWidth,
  setLeftWidth,
  rightWidth,
  setRightWidth,
  contentWidthPercent,
  setContentWidthPercent,
  themeMode,
  setThemeMode,
  showHidden,
  setShowHidden,
  onHiddenEntriesChanged,
  editorMounted,
  sourceMode,
  sourceReloadTick,
  sourceText,
  scrollRef,
  tocItems,
  activeHeadingId,
  tabs,
  activeTabId,
  handleAddWorkspace,
  toggleExpand,
  openMenu,
  handleMenuSelect,
  handleDelete,
  handleDialogConfirm,
  handleSidebarRename,
  handleMove,
  handleAddCurrentDir,
  externalPrompt,
  keepLocalChanges,
  confirmReloadExternal,
  activateTab,
  saveAsDraft,
  closeGuard,
  openPrompt,
  closePrompt,
  persistWidth,
  handleCloseTab,
  handleCloseOthers,
  handleReorderTabs,
  queueOpenFile,
  handleOpenFileDialog,
  handleNewDraft,
  onEditorChange,
  onEditorReady,
  handleTocJump,
  TiptapEditor,
  editorRef,
}: AppLayoutProps) {
  const activeTab = tabs.find((t) => t.id === activeTabId) ?? null
  /** 当前标签的磁盘路径；null 表示草稿或空态 */
  const currentPath = activeTab?.path ?? null
  const dirty = activeTab?.dirty ?? false
  const displayName = activeTab?.title ?? ''
  const fullPath = currentPath ?? ''
  const externalPromptTab = externalPrompt
    ? (tabs.find((t) => t.id === externalPrompt.tabId) ?? null)
    : null
  const currentFileOutsideWorkspace =
    currentPath !== null && !workspaces.some((ws) => isUnder(ws.path, currentPath))
  const sidebarShortcutsEnabled =
    dialog === null &&
    prompt === null &&
    externalPrompt === null &&
    !settingsOpen &&
    !quickOpen &&
    !searchOpen &&
    !closeGuard.closePending &&
    guard === null &&
    menu === null
  const editorFontStack = editorFontFamily
    ? `"${editorFontFamily.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}", 'Segoe UI', 'Microsoft YaHei', system-ui, sans-serif`
    : `'Segoe UI', 'Microsoft YaHei', system-ui, sans-serif`
  // 记住的搜索范围对应的工作区已被移除：回退为全部工作区，避免日后重新添加同一路径时被悄悄沿用
  useEffect(() => {
    if (searchScopePath === null) return
    if (!workspaces.some((ws) => ws.path === searchScopePath)) setSearchScopePath(null)
  }, [workspaces, searchScopePath, setSearchScopePath])

  return (
    <div
      className="mdp-app flex h-screen w-screen overflow-hidden bg-surface px-gutter-sm pt-gutter-xs pb-gutter-sm text-fg"
      style={{
        '--editor-font-family': editorFontStack,
        '--editor-font-size': `${editorFontSize}px`,
        '--editor-content-width': `${contentWidthPercent}%`,
      } as CSSProperties}
    >
      {/* ===================== 左侧：目录树 ===================== */}
      <FileTreePane
        workspaces={workspaces}
        trees={trees}
        expanded={expanded}
        leftWidth={leftWidth}
        currentPath={currentPath}
        sidebarShortcutsEnabled={sidebarShortcutsEnabled}
        error={error}
        setError={setError}
        setSettingsOpen={setSettingsOpen}
        handleAddWorkspace={handleAddWorkspace}
        toggleExpand={toggleExpand}
        queueOpenFile={queueOpenFile}
        openMenu={openMenu}
        handleMove={handleMove}
        handleSidebarRename={handleSidebarRename}
        handleDelete={handleDelete}
      />

      <ResizeBar
        side="left"
        width={leftWidth}
        onChange={setLeftWidth}
        onCommit={(next) => persistWidth(LS_LEFT, next)}
      />

      {/* ===================== 中间：编辑画布 ===================== */}
      <EditorPane
        tabs={tabs}
        activeTabId={activeTabId}
        activeTab={activeTab}
        dirty={dirty}
        displayName={displayName}
        currentPath={currentPath}
        fullPath={fullPath}
        currentFileOutsideWorkspace={currentFileOutsideWorkspace}
        handleAddCurrentDir={handleAddCurrentDir}
        activateTab={activateTab}
        handleCloseTab={handleCloseTab}
        handleCloseOthers={handleCloseOthers}
        handleReorderTabs={handleReorderTabs}
        saveAsDraft={saveAsDraft}
        editorMounted={editorMounted}
        sourceMode={sourceMode}
        sourceReloadTick={sourceReloadTick}
        sourceText={sourceText}
        scrollRef={scrollRef}
        editorRef={editorRef}
        TiptapEditor={TiptapEditor}
        editorFontSize={editorFontSize}
        onEditorFontSizeChange={onEditorFontSizeChange}
        onEditorChange={onEditorChange}
        onEditorReady={onEditorReady}
        openPrompt={openPrompt}
        handleOpenFileDialog={handleOpenFileDialog}
        handleNewDraft={handleNewDraft}
      />

      <ResizeBar
        side="right"
        width={rightWidth}
        onChange={setRightWidth}
        onCommit={(next) => persistWidth(LS_RIGHT, next)}
      />

      {/* ===================== 右侧：TOC ===================== */}
      <TocPane
        rightWidth={rightWidth}
        tocItems={tocItems}
        activeHeadingId={activeHeadingId}
        handleTocJump={handleTocJump}
      />

      <AppOverlays
        menu={menu}
        dialog={dialog}
        setDialog={setDialog}
        handleMenuSelect={handleMenuSelect}
        handleDialogConfirm={handleDialogConfirm}
        settingsOpen={settingsOpen}
        setSettingsOpen={setSettingsOpen}
        editorFontFamily={editorFontFamily}
        setEditorFontFamily={setEditorFontFamily}
        editorFontStack={editorFontStack}
        contentWidthPercent={contentWidthPercent}
        setContentWidthPercent={setContentWidthPercent}
        themeMode={themeMode}
        setThemeMode={setThemeMode}
        showHidden={showHidden}
        setShowHidden={setShowHidden}
        onHiddenEntriesChanged={onHiddenEntriesChanged}
        guard={guard}
        setGuard={setGuard}
        prompt={prompt}
        closePrompt={closePrompt}
        externalPrompt={externalPrompt}
        externalPromptTab={externalPromptTab}
        keepLocalChanges={keepLocalChanges}
        confirmReloadExternal={confirmReloadExternal}
        notice={notice}
        closeGuard={closeGuard}
        quickOpen={quickOpen}
        setQuickOpen={setQuickOpen}
        searchOpen={searchOpen}
        setSearchOpen={setSearchOpen}
        searchScopePath={searchScopePath}
        setSearchScopePath={setSearchScopePath}
        workspaces={workspaces}
        onPickSearchHit={onPickSearchHit}
        trees={trees}
        queueOpenFile={queueOpenFile}
      />
    </div>
  )
}
