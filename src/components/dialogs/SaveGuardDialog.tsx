import type { SaveGuardAction, SaveGuardState } from './types'

// ===================== 未保存保护弹窗 =====================
export function SaveGuardDialog({
  guard,
  onResolve,
}: {
  guard: NonNullable<SaveGuardState>
  onResolve: (action: SaveGuardAction) => void
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
      <div className="w-[360px] rounded-lg bg-white p-5 shadow-2xl">
        <h3 className="mb-2 text-sm font-semibold text-slate-800">
          {guard.title ?? '保存未保存的更改？'}
        </h3>
        <p className="mb-5 text-xs text-slate-500">
          「{guard.name}」有尚未保存的修改。{guard.note ?? ''}
        </p>
        <div className="flex justify-end gap-2">
          <button
            autoFocus
            className="rounded border border-slate-300 px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50"
            onClick={() => onResolve('cancel')}
          >
            取消
          </button>
          <button
            className="rounded border border-slate-300 px-3 py-1.5 text-xs text-slate-700 hover:bg-slate-50"
            onClick={() => onResolve('discard')}
          >
            不保存
          </button>
          <button
            className="rounded bg-emerald-500 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-600"
            onClick={() => onResolve('save')}
          >
            保存
          </button>
        </div>
      </div>
    </div>
  )
}
