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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-scrim">
      <div className="w-[400px] rounded-lg bg-surface-lowest p-5 shadow-2xl">
        <h3 className="mb-2 text-sm font-semibold text-fg">{prompt.title}</h3>
        <p className="mb-5 text-xs leading-5 whitespace-pre-line text-fg-muted">{prompt.message}</p>
        <div className="flex justify-end gap-2">
          {prompt.cancel ? (
            <button
              autoFocus
              className="rounded border border-line bg-surface-lowest px-3 py-1.5 text-xs text-fg hover:bg-surface-low"
              onClick={() => onClose('cancel')}
            >
              取消
            </button>
          ) : null}
          {prompt.extraLabel ? (
            <button
              className="rounded border border-line bg-surface-lowest px-3 py-1.5 text-xs text-fg hover:bg-surface-low"
              onClick={() => onClose('extra')}
            >
              {prompt.extraLabel}
            </button>
          ) : null}
          <button
            autoFocus={!prompt.cancel}
            className={`rounded px-3 py-1.5 text-xs font-medium ${
              prompt.danger
                ? 'bg-danger-solid text-on-danger hover:bg-danger-solid/90'
                : 'bg-primary text-on-primary hover:bg-primary/90'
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
