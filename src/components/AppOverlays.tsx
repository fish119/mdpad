import type { Dispatch, SetStateAction } from 'react'
import type { ContextMenuState, NameDialogState, Tab } from '../types'
import { ContextMenu } from './ContextMenu'
import { NameDialog } from './NameDialog'
import { SettingsDialog } from './SettingsDialog'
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
  editorFontFamily: string | null
  setEditorFontFamily: Dispatch<SetStateAction<string | null>>
  editorFontStack: string
  contentWidthPercent: number
  setContentWidthPercent: Dispatch<SetStateAction<number>>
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
  editorFontFamily,
  setEditorFontFamily,
  editorFontStack,
  contentWidthPercent,
  setContentWidthPercent,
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

      {/* ===================== 二次强退逃生入口 ===================== */}
      {closeGuard.forceExitVisible ? (
        <StrongExitBar onForceExit={() => void closeGuard.forceExit()} />
      ) : null}
    </>
  )
}
