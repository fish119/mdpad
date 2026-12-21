export function EmptyState({
  onOpenFile,
  onNewDraft,
}: {
  onOpenFile: () => void
  onNewDraft: () => void
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-4 py-[16vh] text-fg-muted">
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.2"
        className="h-12 w-12 text-fg-muted"
      >
        <path
          d="M6 3h8l4 4v14H6z"
          strokeLinejoin="round"
        />
        <path d="M14 3v4h4" strokeLinejoin="round" />
        <path d="M9 12h6M9 15.5h6" strokeLinecap="round" />
      </svg>
      <p className="text-sm">尚未打开任何文件</p>
      <div className="flex gap-2 text-xs">
        <button
          type="button"
          onClick={() => void onOpenFile()}
          className="rounded border border-line bg-surface-lowest px-3 py-1.5 text-fg hover:bg-surface-low"
        >
          打开文件 <kbd className="ml-1 text-[11px] text-fg-muted">Ctrl+O</kbd>
        </button>
        <button
          type="button"
          onClick={() => void onNewDraft()}
          className="rounded bg-primary px-3 py-1.5 font-medium text-on-primary hover:bg-primary/90"
        >
          新建草稿 <kbd className="ml-1 text-[11px] text-on-primary/80">Ctrl+N</kbd>
        </button>
      </div>
    </div>
  )
}
