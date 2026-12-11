import { memo } from 'react'
import type { MouseEvent } from 'react'
import type { Tab } from '../types'

interface Props {
  tabs: Tab[]
  activeId: string | null
  onSelect: (id: string) => void
  onClose: (id: string) => void
}

/**
 * 标签栏（M1）：文件名 + dirty 圆点 + 关闭按钮，点击切换、当前标签高亮。
 * 仅做基础横向滚动；拖拽排序 / 中键关闭 / 右键菜单属于 M2，不在此实现。
 */
export const TabBar = memo(function TabBar({ tabs, activeId, onSelect, onClose }: Props) {
  if (tabs.length === 0) return null
  return (
    <div
      role="tablist"
      aria-label="已打开的标签"
      className="flex h-9 shrink-0 items-stretch overflow-x-auto overflow-y-hidden border-b border-slate-200 bg-slate-100"
    >
      {tabs.map((tab) => {
        const active = tab.id === activeId
        const tip = tab.path ?? '未保存草稿'
        const title = tab.externalChange ? `${tip}（磁盘上出现外部修改）` : tip
        return (
          <div
            key={tab.id}
            role="tab"
            aria-selected={active}
            className={
              'group flex h-9 w-44 shrink-0 items-center gap-1 border-r border-slate-200 px-2 text-xs transition-colors ' +
              (active ? 'bg-white text-slate-900' : 'text-slate-500 hover:bg-white/60 hover:text-slate-700')
            }
          >
            <button
              type="button"
              onClick={() => onSelect(tab.id)}
              title={title}
              className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 self-stretch text-left outline-none"
            >
              <span
                aria-hidden
                className={
                  'h-1.5 w-1.5 shrink-0 rounded-full ' +
                  (tab.dirty ? 'bg-amber-400' : 'bg-transparent')
                }
              />
              <span className="truncate">{tab.title}</span>
            </button>
            <button
              type="button"
              onClick={(e: MouseEvent<HTMLButtonElement>) => {
                e.stopPropagation()
                onClose(tab.id)
              }}
              title="关闭标签"
              aria-label={`关闭 ${tab.title}`}
              className="flex h-4 w-4 shrink-0 cursor-pointer items-center justify-center rounded text-slate-400 opacity-0 transition-opacity hover:bg-slate-200 hover:text-slate-700 group-hover:opacity-100 group-aria-selected:opacity-100"
            >
              <svg viewBox="0 0 12 12" className="h-3 w-3" aria-hidden>
                <path
                  d="M2.5 2.5l7 7M9.5 2.5l-7 7"
                  stroke="currentColor"
                  strokeWidth="1.2"
                  strokeLinecap="round"
                />
              </svg>
            </button>
          </div>
        )
      })}
    </div>
  )
})
