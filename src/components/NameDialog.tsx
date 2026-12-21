import { useEffect, useRef, useState } from 'react'
import type { NameDialogState } from '../types'

const TITLES: Record<NameDialogState['mode'], string> = {
  'new-file': '新建笔记',
  'new-folder': '新建文件夹',
  rename: '重命名',
}

export function NameDialog({
  state,
  onConfirm,
  onCancel,
}: {
  state: NameDialogState
  onConfirm: (value: string) => void
  onCancel: () => void
}) {
  const [value, setValue] = useState(state.initialName ?? '')
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [])

  function submit() {
    const v = value.trim()
    if (!v) return
    onConfirm(v)
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-scrim"
      onMouseDown={onCancel}
    >
      <div
        className="w-80 rounded-lg bg-surface-lowest p-4 shadow-xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <h2 className="mb-3 text-sm font-semibold text-fg">{TITLES[state.mode]}</h2>
        <input
          ref={inputRef}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') submit()
            if (e.key === 'Escape') onCancel()
          }}
          className="w-full rounded border border-line px-2 py-1.5 text-sm outline-none focus:border-primary"
          placeholder={state.mode === 'new-file' ? '笔记名称（可省略 .md）' : '名称'}
          spellCheck={false}
        />
        <div className="mt-4 flex justify-end gap-2">
          <button
            onClick={onCancel}
            className="rounded border border-line bg-surface-lowest px-3 py-1.5 text-sm text-fg hover:bg-surface-low"
          >
            取消
          </button>
          <button
            onClick={submit}
            className="rounded bg-primary px-3 py-1.5 text-sm text-on-primary hover:bg-primary/90"
          >
            确定
          </button>
        </div>
      </div>
    </div>
  )
}
