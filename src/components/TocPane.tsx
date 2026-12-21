import { useState } from 'react'
import { TocPanel, type TocItem } from './TocPanel'
import { SYNTAX_HELP } from './syntaxHelp'

export interface TocPaneProps {
  rightWidth: number
  tocItems: TocItem[]
  activeHeadingId: string | null
  handleTocJump: (id: string, level: number) => void
}

const TABS = [
  { key: 'toc', label: '大纲' },
  { key: 'syntax', label: '语法' },
] as const

export function TocPane({
  rightWidth,
  tocItems,
  activeHeadingId,
  handleTocJump,
}: TocPaneProps) {
  const [view, setView] = useState<'toc' | 'syntax'>('toc')

  return (
    <aside
      className="mdp-no-print flex shrink-0 flex-col bg-surface"
      style={{ width: rightWidth }}
    >
      <div
        role="tablist"
        aria-label="右侧辅助面板"
        className="flex shrink-0 items-center gap-gutter-lg border-b border-line px-gutter-sm"
      >
        {TABS.map((tab) => (
          <button
            key={tab.key}
            type="button"
            role="tab"
            id={`tab-${tab.key}`}
            aria-selected={view === tab.key}
            aria-controls={`panel-${tab.key}`}
            tabIndex={view === tab.key ? 0 : -1}
            onClick={() => setView(tab.key)}
            className={`border-b-2 py-gutter-sm text-sm font-semibold transition-colors ${
              view === tab.key
                ? 'border-primary text-primary'
                : 'border-transparent text-fg-muted hover:text-fg'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>
      {view === 'toc' ? (
        <div
          id="panel-toc"
          role="tabpanel"
          aria-labelledby="tab-toc"
          className="toc-scroll min-h-0 flex-1 overflow-y-auto"
        >
          <TocPanel items={tocItems} activeId={activeHeadingId} onJump={handleTocJump} />
        </div>
      ) : (
        <div
          id="panel-syntax"
          role="tabpanel"
          aria-labelledby="tab-syntax"
          className="toc-scroll min-h-0 flex-1 overflow-y-auto p-gutter-sm"
        >
          <ul className="flex flex-col gap-gutter-sm">
            {SYNTAX_HELP.map((item) => (
              <li
                key={item.name}
                className="flex items-center justify-between gap-gutter-sm rounded border border-line bg-surface-lowest px-gutter-sm py-gutter-xs"
              >
                <span className="shrink-0 text-xs font-medium text-fg">{item.name}</span>
                <code
                  className="min-w-0 truncate font-mono text-xs text-primary"
                  title={item.example}
                >
                  {item.example}
                </code>
              </li>
            ))}
          </ul>
        </div>
      )}
    </aside>
  )
}
