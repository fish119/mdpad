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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/30"
      onMouseDown={onCancel}
    >
      <div
        className="w-80 rounded-lg bg-white p-4 shadow-xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <h2 className="mb-3 text-sm font-semibold text-slate-800">{TITLES[state.mode]}</h2>
        <input
          ref={inputRef}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') submit()
            if (e.key === 'Escape') onCancel()
          }}
          className="w-full rounded border border-slate-300 px-2 py-1.5 text-sm outline-none focus:border-emerald-500"
          placeholder={state.mode === 'new-file' ? '笔记名称（可省略 .md）' : '名称'}
          spellCheck={false}
        />
        <div className="mt-4 flex justify-end gap-2">
          <button
            onClick={onCancel}
            className="rounded px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-100"
          >
            取消
          </button>
          <button
            onClick={submit}
            className="rounded bg-emerald-600 px-3 py-1.5 text-sm text-white hover:bg-emerald-700"
          >
            确定
          </button>
        </div>
      </div>
    </div>
  )
}
