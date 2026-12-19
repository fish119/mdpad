import { TocPanel, type TocItem } from './TocPanel'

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
  return (
    <aside
      className="mdp-no-print flex shrink-0 flex-col bg-white"
      style={{ width: rightWidth }}
    >
      <div className="border-b border-slate-200 px-3 py-2">
        <span className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
          大纲
        </span>
      </div>
      <div className="toc-scroll flex-1 overflow-auto">
        <TocPanel items={tocItems} activeId={activeHeadingId} onJump={handleTocJump} />
      </div>
    </aside>
  )
}
