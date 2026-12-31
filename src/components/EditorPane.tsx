import { Suspense, useState } from 'react'
import type { ComponentType, MutableRefObject, Ref } from 'react'
import type { Editor } from '@tiptap/core'
import type { Tab } from '../types'
import { TabBar } from './TabBar'
import { StatusBar } from './StatusBar'
import { EmptyState } from './EmptyState'
import { SourcePane } from './SourcePane'
import type { TiptapEditorHandle } from './TiptapEditor'
import type { PromptChoice, PromptState } from './dialogs/types'
import { useEditorStats } from '../hooks/useEditorStats'
import type { EditorChangeOrigin } from '../utils/tiptapDoc'

export type EditorComponent = ComponentType<{
  ref?: Ref<TiptapEditorHandle>
  initialContent: string
  onReady: (inst: Editor) => void
  onChange: (md: string) => void
  onLoadError: (message: string) => void
  fontSize: number
  onFontSizeChange: (size: number) => void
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
  sourceMode: boolean
  sourceReloadTick: number
  sourceText: string
  scrollRef: MutableRefObject<HTMLDivElement | null>
  editorRef: MutableRefObject<TiptapEditorHandle | null>
  TiptapEditor: EditorComponent
  /** 编辑区正文字号（px）及其调整回调（Ctrl+滚轮 / Ctrl+0） */
  editorFontSize: number
  onEditorFontSizeChange: (size: number) => void
  /** 正文变更：编辑器的上报是延迟的（origin = 'editor'），源码模式文本框直接给出全文（origin = 'source'） */
  onEditorChange: (md: string, origin: EditorChangeOrigin) => void
  onEditorReady: (inst: Editor) => void
  openPrompt: (title: string, message: string, options?: Partial<PromptState>) => Promise<PromptChoice>
  handleOpenFileDialog: () => Promise<void>
  handleNewDraft: () => Promise<void>
}

export function EditorPane({
  tabs, activeTabId, activeTab, dirty, displayName, currentPath, fullPath,
  currentFileOutsideWorkspace, handleAddCurrentDir, activateTab, handleCloseTab,
  handleCloseOthers, handleReorderTabs, saveAsDraft, editorMounted, scrollRef,
  sourceMode, sourceReloadTick, sourceText,
  editorRef, TiptapEditor, onEditorChange, onEditorReady, openPrompt,
  handleOpenFileDialog, handleNewDraft, editorFontSize, onEditorFontSizeChange,
}: EditorPaneProps) {
  /** 编辑器实例就绪计数：实例可能晚于标签激活才挂载（lazy chunk），用于触发统计重新订阅 */
  const [editorReadyTick, setEditorReadyTick] = useState(0)
  const stats = useEditorStats({ editorRef, activeTabId, editorMounted, editorReadyTick })

  const editorNode = (
    <Suspense
      fallback={
        <div className="px-section py-gutter-xl text-xs text-fg-muted" role="status">
          正在加载编辑器…
        </div>
      }
    >
      <TiptapEditor
        ref={(inst) => {
          editorRef.current = inst
        }}
        initialContent=""
        onReady={(inst) => {
          onEditorReady(inst)
          // 只认 handle 上的活实例：StrictMode 下被丢弃实例晚到的 create 不触发无意义的重订阅
          const live = editorRef.current?.getEditor() ?? null
          if (live === null || live === inst) setEditorReadyTick((n) => n + 1)
        }}
        onChange={(md) => onEditorChange(md, 'editor')}
        fontSize={editorFontSize}
        onFontSizeChange={onEditorFontSizeChange}
        onLoadError={(message) => {
          void openPrompt(
            '内容校验提示',
            `编辑器检测到无法完整解析的内容（${message}），部分内容可能未按原样显示；保存前请留意。`,
            { cancel: false },
          )
        }}
      />
    </Suspense>
  )

  return (
    <main className="mdp-main flex min-h-0 min-w-0 flex-1 flex-col">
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

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-md border border-line bg-surface-lowest">
        <StatusBar
          activeTab={activeTab} dirty={dirty} displayName={displayName} currentPath={currentPath}
          fullPath={fullPath} activeTabId={activeTabId} currentFileOutsideWorkspace={currentFileOutsideWorkspace}
          onAddCurrentDir={handleAddCurrentDir} onCloseTab={handleCloseTab} stats={stats}
        />

        {/* 写盘保护提示：仅当解析降级 / 失败时暂停自动保存并说明原因 */}
        {activeTab?.unsupportedReason ? (
          <div
            role="status"
            className="mdp-no-print flex shrink-0 items-center gap-gutter-sm border-b border-line bg-surface-low px-gutter-lg py-gutter-xs text-xs text-warning"
          >
            <span>
              「{activeTab.title}」{activeTab.unsupportedReason}，已暂停自动保存；覆盖保存会改写或丢失相关内容。
            </span>
            <button
              className="ml-auto shrink-0 rounded border border-line bg-surface-lowest px-gutter-sm py-gutter-xs font-medium text-fg hover:bg-surface-container"
              onClick={() => void saveAsDraft(activeTab.id)}
            >
              另存为副本…
            </button>
          </div>
        ) : null}

        {/*
          编辑区滚动容器：白纸容器靠 mx-auto 居中，min-h-full 撑满容器高度。
          有标签时渲染常驻的 TiptapEditor（切换标签不重建）；无标签时显示空态。
        */}
        <div
          ref={scrollRef}
          className="mdp-editor-scroll flex-1 min-h-0 overflow-y-auto"
        >
          <div
            className="mdp-editor-paper mx-auto flex min-h-full w-full flex-col bg-surface-lowest"
            style={{ maxWidth: 'var(--editor-content-width)' }}
          >
            {editorMounted && activeTab ? (
              <>
                {/* 常驻同一位置的包裹层：源码态 hidden，所见即所得态 display:contents，保证 TiptapEditor 不卸载 */}
                <div className={sourceMode ? 'hidden' : 'contents'}>{editorNode}</div>
                {sourceMode ? (
                  <SourcePane
                    tabId={activeTabId}
                    reloadTick={sourceReloadTick}
                    text={sourceText}
                    onChange={(md) => onEditorChange(md, 'source')}
                  />
                ) : null}
              </>
            ) : (
              <EmptyState onOpenFile={handleOpenFileDialog} onNewDraft={handleNewDraft} />
            )}
          </div>
        </div>
      </div>
    </main>
  )
}
