// ===================== 轻提示 =====================
export function NoticeToast({ notice }: { notice: string }) {
  return (
    <div
      role="status"
      className="fixed bottom-6 left-1/2 z-40 -translate-x-1/2 rounded bg-slate-800 px-3 py-1.5 text-xs text-white shadow-lg"
    >
      {notice}
    </div>
  )
}
