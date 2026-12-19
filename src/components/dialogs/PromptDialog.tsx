import type { PromptChoice, PromptState } from './types'

// ===================== 通用提示 / 确认弹窗 =====================
export function PromptDialog({
  prompt,
  onClose,
}: {
  prompt: PromptState
  onClose: (choice: PromptChoice) => void
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
      <div className="w-[400px] rounded-lg bg-white p-5 shadow-2xl">
        <h3 className="mb-2 text-sm font-semibold text-slate-800">{prompt.title}</h3>
        <p className="mb-5 text-xs leading-5 whitespace-pre-line text-slate-500">{prompt.message}</p>
        <div className="flex justify-end gap-2">
          {prompt.cancel ? (
            <button
              autoFocus
              className="rounded border border-slate-300 px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50"
              onClick={() => onClose('cancel')}
            >
              取消
            </button>
          ) : null}
          {prompt.extraLabel ? (
            <button
              className="rounded border border-slate-300 px-3 py-1.5 text-xs text-slate-700 hover:bg-slate-50"
              onClick={() => onClose('extra')}
            >
              {prompt.extraLabel}
            </button>
          ) : null}
          <button
            autoFocus={!prompt.cancel}
            className={`rounded px-3 py-1.5 text-xs font-medium text-white ${
              prompt.danger ? 'bg-amber-500 hover:bg-amber-600' : 'bg-emerald-500 hover:bg-emerald-600'
            }`}
            onClick={() => onClose('confirm')}
          >
            {prompt.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}
