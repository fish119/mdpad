import type { Dispatch, SetStateAction } from 'react'
import type { ContextMenuState, NameDialogState, Tab, TreeNode, Workspace } from '../types'
import type { SearchHit, ThemeMode } from '../api'
import { ContextMenu } from './ContextMenu'
import { NameDialog } from './NameDialog'
import { SettingsDialog } from './SettingsDialog'
import { QuickOpenDialog } from './QuickOpenDialog'
import { SearchDialog } from './SearchDialog'
import { StrongExitBar } from './StrongExitBar'
import { SaveGuardDialog } from './dialogs/SaveGuardDialog'
import { PromptDialog } from './dialogs/PromptDialog'
import { ExternalChangeDialog } from './dialogs/ExternalChangeDialog'
import { NoticeToast } from './dialogs/NoticeToast'
import type { PromptChoice, PromptState, SaveGuardState } from './dialogs/types'
import type { CloseGuardApi } from '../hooks/useCloseGuard'
import type { ExternalPromptState } from '../hooks/useExternalChanges'

export interface AppOverlaysProps {
  menu: ContextMenuState | null
  dialog: NameDialogState | null
  setDialog: Dispatch<SetStateAction<NameDialogState | null>>
  handleMenuSelect: (action: string, m: ContextMenuState | null) => Promise<void>
  handleDialogConfirm: (value: string, d: NameDialogState | null) => Promise<void>
  settingsOpen: boolean
  setSettingsOpen: Dispatch<SetStateAction<boolean>>
  quickOpen: boolean
  setQuickOpen: Dispatch<SetStateAction<boolean>>
  searchOpen: boolean
  setSearchOpen: Dispatch<SetStateAction<boolean>>
  /** 全局搜索限定的范围：工作区路径，null 表示全部工作区 */
  searchScopePath: string | null
  setSearchScopePath: Dispatch<SetStateAction<string | null>>
  workspaces: Workspace[]
  onPickSearchHit: (hit: SearchHit, query: string) => void
  trees: Record<string, TreeNode[]>
  queueOpenFile: (path: string) => void
  editorFontFamily: string | null
  setEditorFontFamily: Dispatch<SetStateAction<string | null>>
  editorFontStack: string
  contentWidthPercent: number
  setContentWidthPercent: Dispatch<SetStateAction<number>>
  themeMode: ThemeMode
  setThemeMode: Dispatch<SetStateAction<ThemeMode>>
  showHidden: boolean
  setShowHidden: Dispatch<SetStateAction<boolean>>
  onHiddenEntriesChanged: () => Promise<void>
  guard: SaveGuardState
  setGuard: Dispatch<SetStateAction<SaveGuardState>>
  prompt: PromptState | null
  closePrompt: (choice: PromptChoice) => void
  externalPrompt: ExternalPromptState | null
  externalPromptTab: Tab | null
  keepLocalChanges: (tabId: string) => void
  confirmReloadExternal: () => Promise<void>
  notice: string | null
  closeGuard: CloseGuardApi
}

export function AppOverlays({
  menu,
  dialog,
  setDialog,
  handleMenuSelect,
  handleDialogConfirm,
  settingsOpen,
  setSettingsOpen,
  quickOpen,
  setQuickOpen,
  searchOpen,
  setSearchOpen,
  searchScopePath,
  setSearchScopePath,
  workspaces,
  onPickSearchHit,
  trees,
  queueOpenFile,
  editorFontFamily,
  setEditorFontFamily,
  editorFontStack,
  contentWidthPercent,
  setContentWidthPercent,
  themeMode,
  setThemeMode,
  showHidden,
  setShowHidden,
  onHiddenEntriesChanged,
  guard,
  setGuard,
  prompt,
  closePrompt,
  externalPrompt,
  externalPromptTab,
  keepLocalChanges,
  confirmReloadExternal,
  notice,
  closeGuard,
}: AppOverlaysProps) {
  return (
    <>
      {/* ===================== 右键菜单 ===================== */}
      {menu ? <ContextMenu state={menu} onSelect={(action) => handleMenuSelect(action, menu)} /> : null}
      {dialog ? (
        <NameDialog state={dialog} onConfirm={(value) => handleDialogConfirm(value, dialog)} onCancel={() => setDialog(null)} />
      ) : null}
      {settingsOpen ? (
        <SettingsDialog
          currentFamily={editorFontFamily}
          fontStack={editorFontStack}
          currentContentWidth={contentWidthPercent}
          themeMode={themeMode}
          onThemeChange={setThemeMode}
          showHidden={showHidden}
          onShowHiddenChange={setShowHidden}
          onHiddenEntriesChanged={onHiddenEntriesChanged}
          onChange={setEditorFontFamily}
          onWidthChange={setContentWidthPercent}
          onClose={() => setSettingsOpen(false)}
        />
      ) : null}

      {guard ? <SaveGuardDialog guard={guard} onResolve={(action) => {
        const cb = guard.onResolve
        setGuard(null)
        cb(action)
      }} /> : null}

      {prompt ? <PromptDialog prompt={prompt} onClose={closePrompt} /> : null}

      {externalPrompt ? (
        <ExternalChangeDialog prompt={externalPrompt} tab={externalPromptTab} onKeepLocalChanges={keepLocalChanges} onReload={confirmReloadExternal} />
      ) : null}

      {notice ? <NoticeToast notice={notice} /> : null}

      {quickOpen ? (
        <QuickOpenDialog
          trees={trees}
          onOpen={queueOpenFile}
          onClose={() => setQuickOpen(false)}
        />
      ) : null}

      {searchOpen ? (
        <SearchDialog
          workspaces={workspaces}
          scopePath={searchScopePath}
          onScopeChange={setSearchScopePath}
          onPick={onPickSearchHit}
          onClose={() => setSearchOpen(false)}
        />
      ) : null}

      {/* ===================== 二次强退逃生入口 ===================== */}
      {closeGuard.forceExitVisible ? (
        <StrongExitBar onForceExit={() => void closeGuard.forceExit()} />
      ) : null}
    </>
  )
}
