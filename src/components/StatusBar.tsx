import type { Tab } from '../types'
import { dirOf } from '../utils/tabs'
import type { EditorStats } from '../hooks/useEditorStats'

// ===================== 极简状态条 =====================
export function StatusBar({
  activeTab,
  dirty,
  displayName,
  currentPath,
  fullPath,
  activeTabId,
  currentFileOutsideWorkspace,
  onAddCurrentDir,
  onCloseTab,
  stats,
}: {
  activeTab: Tab | null
  dirty: boolean
  displayName: string
  currentPath: string | null
  fullPath: string
  activeTabId: string | null
  currentFileOutsideWorkspace: boolean
  onAddCurrentDir: () => void
  onCloseTab: (id: string) => void
  stats: EditorStats | null
}) {
  return (
    <div className="mdp-no-print flex items-center gap-2 border-b border-slate-200 bg-white px-4 py-1.5 text-xs shrink-0">
      {activeTab ? (
        <>
          <span
            className={`inline-block h-2 w-2 shrink-0 rounded-full ${
              dirty ? 'bg-amber-400' : 'bg-emerald-500'
            }`}
            title={dirty ? '有未保存改动' : '已保存'}
          />
          <span className="font-medium text-slate-700 truncate">{displayName}</span>
          {currentPath ? (
            <span className="text-slate-400 truncate" title={fullPath}>
              · {fullPath}
            </span>
          ) : (
            <span className="text-slate-400">· 草稿（未落盘，Ctrl+S 另存为）</span>
          )}
        </>
      ) : (
        <span className="text-slate-400">未打开文件</span>
      )}
      <span className="ml-auto shrink-0 text-[11px] text-slate-400">
        {stats
          ? `字数 ${stats.words} · 字符数 ${stats.chars} · 行数 ${stats.lines} · ${
              stats.selected > 0 ? `已选 ${stats.selected} 字` : `行 ${stats.line}，列 ${stats.column}`
            }`
          : null}
      </span>
      {currentFileOutsideWorkspace && currentPath ? (
        <button
          onClick={() => void onAddCurrentDir()}
          className="shrink-0 rounded border border-emerald-200 px-1.5 py-0.5 text-[11px] text-emerald-700 hover:bg-emerald-50"
          title={`将 ${dirOf(currentPath)} 加入工作区`}
        >
          + 将所在目录加入工作区
        </button>
      ) : null}
      {activeTabId ? (
        <button
          onClick={() => void onCloseTab(activeTabId)}
          className="ml-1 flex h-5 w-5 shrink-0 items-center justify-center rounded text-slate-400 hover:bg-slate-200 hover:text-slate-700"
          title="关闭当前标签"
        >
          ×
        </button>
      ) : null}
    </div>
  )
}
