import { useEffect, useRef } from 'react'
import type { KeyboardEvent } from 'react'

export interface SourcePaneProps {
  tabId: string | null
  reloadTick: number
  text: string
  onChange: (md: string) => void
}

/**
 * Markdown 源码模式编辑区：非受控 textarea，显示 / 编辑标签的原始 Markdown。
 * 仅在切换标签或显式重载（reloadTick）时把最新正文写回 textarea，输入过程不回写。
 */
export function SourcePane({ tabId, reloadTick, text, onChange }: SourcePaneProps) {
  const areaRef = useRef<HTMLTextAreaElement | null>(null)
  const textRef = useRef(text)

  useEffect(() => {
    textRef.current = text
  })

  useEffect(() => {
    const area = areaRef.current
    if (!area) return
    area.value = textRef.current
  }, [tabId, reloadTick])

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key !== 'Tab') return
    e.preventDefault()
    const area = e.currentTarget
    // 优先用 execCommand 插入：保留浏览器原生撤销栈（Ctrl+Z 可撤销）
    let inserted = false
    if (typeof document.execCommand === 'function') {
      try {
        inserted = document.execCommand('insertText', false, '\t')
      } catch {
        inserted = false
      }
    }
    if (inserted) return
    // 兜底：直接改写选区并手动上抛最新内容
    area.setRangeText('\t', area.selectionStart, area.selectionEnd, 'end')
    onChange(area.value)
  }

  return (
    <textarea
      ref={areaRef}
      aria-label="Markdown 源码"
      className="min-h-full w-full flex-1 resize-none border-0 bg-transparent px-section py-gutter-xl font-mono text-sm leading-6 text-fg outline-none"
      spellCheck={false}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={handleKeyDown}
    />
  )
}
