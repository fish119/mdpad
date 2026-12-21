import { useEffect, useState } from 'react'
import type { Editor } from '@tiptap/core'

export interface TocItem {
  id: string
  level: number
  text: string
}

/**
 * 直接从给定 Editor 实例的当前文档提取 H1~H4 标题。
 */
export function extractToc(editor: Editor | null | undefined): TocItem[] {
  if (!editor) return []
  const result: TocItem[] = []
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === 'heading' && node.attrs.level >= 1 && node.attrs.level <= 4) {
      const text = node.textContent.trim()
      if (!text) return
      const id = `h-${pos}-${encodeURIComponent(text.slice(0, 40))}`
      result.push({ id, level: node.attrs.level, text })
    }
  })
  return result
}

/**
 * 判断 heading 树：某个 item 后面是否跟着更深层级的兄弟（即它是否有"子节点"）。
 */
function hasChildren(items: TocItem[], index: number): boolean {
  const parentLevel = items[index].level
  for (let i = index + 1; i < items.length; i++) {
    if (items[i].level <= parentLevel) break
    return true
  }
  return false
}

interface Props {
  items: TocItem[]
  activeId: string | null
  onJump: (id: string, level: number) => void
}

export function TocPanel({ items, activeId, onJump }: Props) {
  // 哪些 heading id 处于折叠状态（折叠后隐藏它的所有子 heading）
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())

  // items 变化时（重新打开文件等），重置折叠状态
  useEffect(() => {
    setCollapsed(new Set())
  }, [items.map((i) => i.id).join('|')])

  // 判断某个 item 是否被折叠祖先隐藏：
  // 从后往前扫描，维护"当前最小 level"；遇到 level 更小的节点即祖先，检查其折叠状态。
  function isHiddenByCollapse(idx: number): boolean {
    let minLevel = items[idx].level
    for (let p = idx - 1; p >= 0; p--) {
      if (items[p].level < minLevel) {
        minLevel = items[p].level
        if (collapsed.has(items[p].id)) return true
      }
    }
    return false
  }

  function toggleCollapse(id: string) {
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  if (items.length === 0) {
    return (
      <div className="px-gutter-sm py-gutter-lg text-sm text-fg-muted select-none">
        暂无标题，正文添加 H1~H4 后会实时显示
      </div>
    )
  }

  return (
    <nav className="px-gutter-sm py-gutter-xs">
      {items.map((item, idx) => {
        if (isHiddenByCollapse(idx)) return null
        const collapsedThis = collapsed.has(item.id)
        const hasSub = hasChildren(items, idx)
        const isActive = item.id === activeId
        // level 1 → indent 0, level 2 → 16px, level 3 → 32px, level 4 → 48px
        const indent = (item.level - 1) * 16
        // 圆点样式：有子节点且已折叠 → 实心圆；否则空心圆
        const dotClass = hasSub && !collapsedThis
          ? 'text-fg-muted'            // 有后代但展开中，圆变淡
          : hasSub && collapsedThis
            ? 'text-fg'                 // 有后代且折叠，圆变深表示"可展开"
            : 'text-fg-muted'           // 叶子节点（没有后代），淡色

        return (
          <div
            key={item.id}
            className={`group flex items-center gap-gutter-sm rounded cursor-pointer px-gutter-sm py-gutter-xs text-sm leading-relaxed select-none ${
              isActive
                ? 'bg-surface-low text-fg font-medium'
                : 'text-fg-muted hover:bg-surface-low hover:text-fg'
            }`}
            style={{ paddingLeft: indent + 8 }}
          >
            {/* 折叠圆点：有子节点时可点击切换；叶子节点是静态空圆 */}
            <span
              className={`flex h-4 w-4 shrink-0 items-center justify-center ${
                hasSub ? 'cursor-pointer' : ''
              }`}
              onClick={(e) => {
                if (!hasSub) return
                e.stopPropagation()
                toggleCollapse(item.id)
              }}
              title={hasSub ? (collapsedThis ? '展开' : '折叠') : undefined}
            >
              {hasSub && collapsedThis ? (
                // 实心圆（已折叠、有后代）：点击展开
                <svg viewBox="0 0 16 16" width="9" height="9" className="text-fg">
                  <circle cx="8" cy="8" r="4" fill="currentColor" />
                </svg>
              ) : (
                // 空心圆（叶子节点 或 已展开的父节点）
                <svg viewBox="0 0 16 16" width="9" height="9" className={dotClass}>
                  <circle cx="8" cy="8" r="3.5" fill="none" stroke="currentColor" strokeWidth="1.2" />
                </svg>
              )}
            </span>
            {/* 标题文本：点击跳转 */}
            <button
              className="flex-1 truncate text-left"
              title={item.text}
              onClick={() => onJump(item.id, item.level)}
            >
              {item.text}
            </button>
          </div>
        )
      })}
    </nav>
  )
}
