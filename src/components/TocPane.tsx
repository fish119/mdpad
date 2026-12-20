import { useState } from 'react'
import { TocPanel, type TocItem } from './TocPanel'
import { SYNTAX_HELP } from './syntaxHelp'

export interface TocPaneProps {
  rightWidth: number
  tocItems: TocItem[]
  activeHeadingId: string | null
  handleTocJump: (id: string, level: number) => void
}

export function TocPane({
  rightWidth,
  tocItems,
  activeHeadingId,
  handleTocJump,
}: TocPaneProps) {
  const [view, setView] = useState<'toc' | 'syntax'>('toc')

  return (
    <aside
      className="mdp-no-print flex shrink-0 flex-col bg-white"
      style={{ width: rightWidth }}
    >
      <div className="flex items-center gap-3 border-b border-slate-200 px-3 py-2">
        {(['toc', 'syntax'] as const).map((key) => (
          <button
            key={key}
            type="button"
            onClick={() => setView(key)}
            className={`text-xs font-semibold tracking-wide uppercase ${
              view === key ? 'text-slate-700' : 'text-slate-400 hover:text-slate-600'
            }`}
          >
            {key === 'toc' ? '大纲' : '语法'}
          </button>
        ))}
      </div>
      {view === 'toc' ? (
        <div className="toc-scroll flex-1 overflow-auto">
          <TocPanel items={tocItems} activeId={activeHeadingId} onJump={handleTocJump} />
        </div>
      ) : (
        <div className="toc-scroll flex-1 overflow-auto px-3 py-2">
          <ul className="space-y-2">
            {SYNTAX_HELP.map((item) => (
              <li key={item.name}>
                <div className="text-xs font-medium text-slate-600">{item.name}</div>
                <code className="mt-0.5 block rounded bg-slate-50 px-2 py-1 font-mono text-[11px] whitespace-pre-wrap break-words text-slate-700">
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
