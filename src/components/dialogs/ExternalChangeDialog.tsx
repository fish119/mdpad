import type { Tab } from '../../types'
import { fileNameOf } from '../../utils/tabs'
import type { ExternalPromptState } from './types'

// ===================== 外部变更冲突提示 =====================
export function ExternalChangeDialog({
  prompt,
  tab,
  onKeepLocalChanges,
  onReload,
}: {
  prompt: ExternalPromptState
  tab: Tab | null
  onKeepLocalChanges: (tabId: string) => void
  onReload: () => void
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
      <div className="w-[380px] rounded-lg bg-white p-5 shadow-2xl">
        <h3 className="mb-2 text-sm font-semibold text-slate-800">文件已被外部修改</h3>
        <p className="mb-5 text-xs text-slate-500">
          「{tab?.title ?? fileNameOf(prompt.path)}」已被其它程序修改，是否重新加载？
          <br />
          {tab?.dirty
            ? '重新加载将覆盖当前未保存的更改。'
            : '将重新载入磁盘上的最新内容。'}
        </p>
        <div className="flex justify-end gap-2">
          <button
            className="rounded border border-slate-300 px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50"
            onClick={() => onKeepLocalChanges(prompt.tabId)}
          >
            保留本地更改
          </button>
          <button
            className="rounded bg-emerald-500 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-600"
            onClick={() => void onReload()}
          >
            重新加载
          </button>
        </div>
      </div>
    </div>
  )
}
