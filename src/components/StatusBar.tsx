import { Fragment } from 'react'
import type { Tab } from '../types'
import { dirOf } from '../utils/tabs'
import type { EditorStats } from '../hooks/useEditorStats'
import { ChevronRightIcon, CloseIcon } from './icons'

// ===================== 极简状态条 =====================
export function StatusBar({
  activeTab,
  dirty,
  displayName,
  currentPath,
  fullPath,
  activeTabId,
  currentFileOutsideWorkspace,
  onAddCurrentDir,
  onCloseTab,
  stats,
}: {
  activeTab: Tab | null
  dirty: boolean
  displayName: string
  currentPath: string | null
  fullPath: string
  activeTabId: string | null
  currentFileOutsideWorkspace: boolean
  onAddCurrentDir: () => void
  onCloseTab: (id: string) => void
  stats: EditorStats | null
}) {
  const segments = fullPath.split(/[\\/]+/).filter(Boolean)

  return (
    <div className="mdp-no-print flex shrink-0 items-center justify-between gap-gutter-md border-b border-line bg-surface-lowest px-gutter-xl py-gutter-sm text-xs">
      <div className="flex min-w-0 flex-1 items-center gap-gutter-xs">
        {activeTab && dirty ? (
          <span className="h-gutter-sm w-gutter-sm shrink-0 rounded-full bg-primary" title="有未保存改动" />
        ) : null}
        {currentPath ? (
          <nav
            aria-label="文件路径"
            className="flex min-w-0 items-center gap-gutter-xs font-mono text-xs"
            title={fullPath}
          >
            {segments.map((seg, i) => (
              <Fragment key={`${i}-${seg}`}>
                {i > 0 ? (
                  <ChevronRightIcon className="h-gutter-md w-gutter-md shrink-0 text-fg-muted" />
                ) : null}
                <span
                  className={`truncate ${
                    i === segments.length - 1 ? 'text-fg' : 'text-fg-muted'
                  }`}
                >
                  {seg}
                </span>
              </Fragment>
            ))}
          </nav>
        ) : activeTab ? (
          <span className="truncate font-mono text-xs text-fg" title={displayName}>
            {displayName} · 未保存草稿
          </span>
        ) : (
          <span className="text-fg-muted">未打开文件</span>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-gutter-md">
        <span className="shrink-0 tabular-nums text-fg-muted">
          {stats
            ? `字数 ${stats.words} · 字符数 ${stats.chars} · 行数 ${stats.lines} · ${
                stats.selected > 0 ? `已选 ${stats.selected} 字` : `行 ${stats.line}，列 ${stats.column}`
              }`
            : null}
        </span>
        {currentFileOutsideWorkspace && currentPath ? (
          <button
            type="button"
            onClick={() => void onAddCurrentDir()}
            className="shrink-0 rounded border border-line px-gutter-xs py-gutter-xs text-xs text-primary hover:bg-surface-low"
            title={`将 ${dirOf(currentPath)} 加入工作区`}
          >
            + 将所在目录加入工作区
          </button>
        ) : null}
        {activeTabId ? (
          <button
            type="button"
            onClick={() => void onCloseTab(activeTabId)}
            className="flex h-gutter-lg w-gutter-lg shrink-0 items-center justify-center rounded text-fg-muted hover:bg-surface-low hover:text-fg"
            title="关闭当前标签"
          >
            <CloseIcon className="h-gutter-md w-gutter-md" />
          </button>
        ) : null}
      </div>
    </div>
  )
}
