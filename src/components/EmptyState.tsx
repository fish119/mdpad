export function EmptyState({
  onOpenFile,
  onNewDraft,
}: {
  onOpenFile: () => void
  onNewDraft: () => void
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-4 py-[16vh] text-slate-400">
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.2"
        className="h-12 w-12 text-slate-300"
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
          className="rounded border border-slate-300 bg-white px-3 py-1.5 text-slate-600 hover:bg-slate-50"
        >
          打开文件 <kbd className="ml-1 text-[11px] text-slate-400">Ctrl+O</kbd>
        </button>
        <button
          type="button"
          onClick={() => void onNewDraft()}
          className="rounded bg-emerald-500 px-3 py-1.5 font-medium text-white hover:bg-emerald-600"
        >
          新建草稿 <kbd className="ml-1 text-[11px] text-emerald-100">Ctrl+N</kbd>
        </button>
      </div>
    </div>
  )
}
