import { useEffect, useMemo, useRef, useState } from 'react'
import type { TreeNode } from '../types'
import {
  QUICK_OPEN_LIMIT,
  filterQuickOpenFiles,
  flattenQuickOpenFiles,
} from '../utils/quickOpenFilter'

export interface QuickOpenDialogProps {
  trees: Record<string, TreeNode[]>
  onOpen: (path: string) => void
  onClose: () => void
}

/**
 * 快捷打开弹窗：输入即过滤已加载目录树中的文件，↑↓ 循环高亮，Enter 走打开回调。
 * 只读取内存中的 trees，不触发任何读盘或后端命令。
 */
export function QuickOpenDialog({ trees, onOpen, onClose }: QuickOpenDialogProps) {
  const [query, setQuery] = useState('')
  const [highlight, setHighlight] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  const files = useMemo(() => flattenQuickOpenFiles(trees), [trees])
  const result = useMemo(() => filterQuickOpenFiles(files, query), [files, query])
  const items = result.items
  const activeIndex =
    items.length === 0 ? -1 : ((highlight % items.length) + items.length) % items.length

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  // 键盘导航时把高亮项滚动到可见区域
  useEffect(() => {
    if (activeIndex < 0) return
    listRef.current
      ?.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`)
      ?.scrollIntoView?.({ block: 'nearest' })
  }, [activeIndex])

  // Esc 在捕获阶段统一处理：无论焦点在输入框还是弹窗其它位置都能关闭，且不外泄
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== 'Escape' || e.isComposing) return
      e.preventDefault()
      e.stopPropagation()
      onClose()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])

  function choose(index: number) {
    const file = items[index]
    if (!file) return
    onClose()
    onOpen(file.path)
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-scrim pt-[12vh]"
      onMouseDown={onClose}
    >
      <div
        role="dialog"
        aria-label="快捷打开"
        className="w-[560px] max-w-[90vw] overflow-hidden rounded-lg border border-line bg-surface-lowest shadow-xl"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          // 弹窗内按键不向编辑器等外层处理器冒泡
          e.stopPropagation()
          // 输入法组合期间的按键（如确认候选词）不触发导航 / 打开
          if (e.nativeEvent.isComposing) return
          if (e.key === 'ArrowDown') {
            e.preventDefault()
            if (items.length === 0) return
            setHighlight((activeIndex + 1) % items.length)
          } else if (e.key === 'ArrowUp') {
            e.preventDefault()
            if (items.length === 0) return
            setHighlight((activeIndex - 1 + items.length) % items.length)
          } else if (e.key === 'Enter') {
            e.preventDefault()
            if (activeIndex >= 0) choose(activeIndex)
          }
        }}
      >
        <div className="border-b border-line px-4 py-3">
          <h2 className="mb-2 text-xs font-semibold tracking-wide text-fg-muted uppercase">
            快捷打开
          </h2>
          <input
            ref={inputRef}
            autoFocus
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setHighlight(0)
            }}
            placeholder="输入文件名或路径筛选…"
            aria-label="搜索文件"
            spellCheck={false}
            className="w-full rounded border border-line px-2 py-1.5 text-sm outline-none focus:border-primary"
          />
        </div>
        <div
          ref={listRef}
          role="listbox"
          aria-label="匹配的文件"
          className="max-h-80 overflow-y-auto py-1"
        >
          {items.length === 0 ? (
            <div className="px-4 py-6 text-center text-xs text-fg-muted">未找到匹配的文件</div>
          ) : (
            items.map((file, index) => (
              <div
                key={`${file.workspace}::${file.path}`}
                role="option"
                data-index={index}
                aria-selected={index === activeIndex}
                title={file.path}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setHighlight(index)}
                onClick={() => choose(index)}
                className={`flex cursor-pointer items-center justify-between gap-3 px-4 py-1.5 text-sm ${
                  index === activeIndex ? 'bg-primary-container text-on-primary-container' : 'text-fg'
                }`}
              >
                <span className="truncate">{file.relativePath}</span>
                <span className="shrink-0 text-xs text-fg-muted">{file.workspaceName}</span>
              </div>
            ))
          )}
        </div>
        {result.truncated ? (
          <div className="border-t border-line px-4 py-2 text-xs text-fg-muted">
            仅显示前 {QUICK_OPEN_LIMIT} 条，请输入更多字符
          </div>
        ) : null}
        <div className="border-t border-line bg-surface-low px-4 py-2 text-xs text-fg-muted">
          ↑↓ 选择 · Enter 打开 · Esc 关闭
        </div>
      </div>
    </div>
  )
}
