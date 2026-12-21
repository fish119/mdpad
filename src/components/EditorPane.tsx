import { Suspense } from 'react'
import type { ComponentType, MutableRefObject, Ref } from 'react'
import type { Editor } from '@tiptap/core'
import type { Tab } from '../types'
import { TabBar } from './TabBar'
import { StatusBar } from './StatusBar'
import { EmptyState } from './EmptyState'
import type { TiptapEditorHandle } from './TiptapEditor'
import type { PromptChoice, PromptState } from './dialogs/types'
import { useEditorStats } from '../hooks/useEditorStats'

export type EditorComponent = ComponentType<{
  ref?: Ref<TiptapEditorHandle>
  initialContent: string
  onReady: (inst: Editor) => void
  onChange: (md: string) => void
  onLoadError: (message: string) => void
}>

export interface EditorPaneProps {
  tabs: Tab[]
  activeTabId: string | null
  activeTab: Tab | null
  dirty: boolean
  displayName: string
  currentPath: string | null
  fullPath: string
  currentFileOutsideWorkspace: boolean
  handleAddCurrentDir: () => Promise<void>
  activateTab: (id: string | null) => Promise<boolean>
  handleCloseTab: (id: string) => Promise<void>
  handleCloseOthers: (keepId: string) => Promise<void>
  handleReorderTabs: (fromId: string, toId: string) => void
  saveAsDraft: (tabId: string) => Promise<boolean>
  editorMounted: boolean
  scrollRef: MutableRefObject<HTMLDivElement | null>
  editorRef: MutableRefObject<TiptapEditorHandle | null>
  TiptapEditor: EditorComponent
  onEditorChange: (md: string) => void
  onEditorReady: (inst: Editor) => void
  openPrompt: (
    title: string,
    message: string,
    options?: Partial<PromptState>,
  ) => Promise<PromptChoice>
  handleOpenFileDialog: () => Promise<void>
  handleNewDraft: () => Promise<void>
}

export function EditorPane({
  tabs,
  activeTabId,
  activeTab,
  dirty,
  displayName,
  currentPath,
  fullPath,
  currentFileOutsideWorkspace,
  handleAddCurrentDir,
  activateTab,
  handleCloseTab,
  handleCloseOthers,
  handleReorderTabs,
  saveAsDraft,
  editorMounted,
  scrollRef,
  editorRef,
  TiptapEditor,
  onEditorChange,
  onEditorReady,
  openPrompt,
  handleOpenFileDialog,
  handleNewDraft,
}: EditorPaneProps) {
  const stats = useEditorStats({ editorRef, activeTabId, editorMounted })

  return (
    <main className="mdp-main flex min-w-0 flex-1 flex-col bg-stone-50">
      {tabs.length > 0 ? (
        <TabBar
          tabs={tabs}
          activeId={activeTabId}
          onSelect={(id) => void activateTab(id)}
          onClose={(id) => void handleCloseTab(id)}
          onReorder={handleReorderTabs}
          onCloseOthers={(id) => void handleCloseOthers(id)}
          onNewDraft={() => void handleNewDraft()}
        />
      ) : null}

      <StatusBar
        activeTab={activeTab} dirty={dirty} displayName={displayName} currentPath={currentPath} fullPath={fullPath}
        activeTabId={activeTabId} currentFileOutsideWorkspace={currentFileOutsideWorkspace}
        onAddCurrentDir={handleAddCurrentDir} onCloseTab={handleCloseTab}
        stats={stats}
      />

      {/* 写盘保护提示：仅当解析降级 / 失败时暂停自动保存并说明原因 */}
      {activeTab?.unsupportedReason ? (
        <div
          role="status"
          className="mdp-no-print flex shrink-0 items-center gap-3 border-b border-amber-200 bg-amber-50 px-4 py-1.5 text-xs text-amber-800"
        >
          <span>
            「{activeTab.title}」{activeTab.unsupportedReason}，已暂停自动保存；覆盖保存会改写或丢失相关内容。
          </span>
          <button
            className="ml-auto shrink-0 rounded border border-amber-300 px-2 py-0.5 font-medium hover:bg-amber-100"
            onClick={() => void saveAsDraft(activeTab.id)}
          >
            另存为副本…
          </button>
        </div>
      ) : null}

      {/*
        编辑区滚动容器：白纸容器靠 mx-auto 居中，靠内容自然撑高。
        有标签时渲染常驻的 TiptapEditor（切换标签不重建）；无标签时显示空态。
      */}
      <div ref={scrollRef} className="mdp-editor-scroll min-h-0 flex-1 overflow-y-auto">
        <div
          className="mdp-editor-paper mx-auto w-full bg-white min-h-[calc(100vh-74px)] shadow-sm"
          style={{ maxWidth: 'var(--editor-content-width)' }}
        >
          {editorMounted && activeTab ? (
            <Suspense
              fallback={
                <div className="px-8 py-6 text-xs text-slate-400" role="status">
                  正在加载编辑器…
                </div>
              }
            >
              <TiptapEditor
                ref={(inst) => {
                  editorRef.current = inst
                }}
                initialContent=""
                onReady={onEditorReady}
                onChange={onEditorChange}
                onLoadError={(message) => {
                  void openPrompt(
                    '内容校验提示',
                    `编辑器检测到无法完整解析的内容（${message}），部分内容可能未按原样显示；保存前请留意。`,
                    { cancel: false },
                  )
                }}
              />
            </Suspense>
          ) : (
            <EmptyState onOpenFile={handleOpenFileDialog} onNewDraft={handleNewDraft} />
          )}
        </div>
      </div>
    </main>
  )
}
