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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-scrim">
      <div className="w-[360px] rounded-lg bg-surface-lowest p-5 shadow-2xl">
        <h3 className="mb-2 text-sm font-semibold text-fg">
          {guard.title ?? '保存未保存的更改？'}
        </h3>
        <p className="mb-5 text-xs text-fg-muted">
          「{guard.name}」有尚未保存的修改。{guard.note ?? ''}
        </p>
        <div className="flex justify-end gap-2">
          <button
            autoFocus
            className="rounded border border-line bg-surface-lowest px-3 py-1.5 text-xs text-fg hover:bg-surface-low"
            onClick={() => onResolve('cancel')}
          >
            取消
          </button>
          <button
            className="rounded border border-line bg-surface-lowest px-3 py-1.5 text-xs text-fg hover:bg-surface-low"
            onClick={() => onResolve('discard')}
          >
            不保存
          </button>
          <button
            className="rounded bg-primary px-3 py-1.5 text-xs font-medium text-on-primary hover:bg-primary/90"
            onClick={() => onResolve('save')}
          >
            保存
          </button>
        </div>
      </div>
    </div>
  )
}
