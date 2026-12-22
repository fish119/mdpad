import type { MouseEvent } from 'react'
import { MIN_LEFT, MIN_MIDDLE, MIN_RIGHT } from '../utils/layout'

/** 可拖拽的竖向分割条：mousedown → document mousemove/mouseup，清理彻底，支持夹逼最小值。 */
export function ResizeBar({
  side,
  width,
  onChange,
  onCommit,
}: {
  side: 'left' | 'right'
  width: number
  onChange: (next: number) => void
  /** 拖拽结束（mouseup）时回调最终宽度，用于单次持久化；拖拽过程中不触发 */
  onCommit: (next: number) => void
}) {
  function onMouseDown(e: MouseEvent) {
    e.preventDefault()
    const startX = e.clientX
    const startWidth = width
    let latest = startWidth

    function onMove(ev: globalThis.MouseEvent) {
      const total = window.innerWidth
      const delta = ev.clientX - startX
      let next = side === 'left' ? startWidth + delta : startWidth - delta
      if (side === 'left') {
        next = Math.max(MIN_LEFT, Math.min(total - MIN_RIGHT - MIN_MIDDLE, next))
      } else {
        next = Math.max(MIN_RIGHT, Math.min(total - MIN_LEFT - MIN_MIDDLE, next))
      }
      latest = next
      onChange(next)
    }
    function onUp() {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
      if (latest !== startWidth) onCommit(latest)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
  }

  return (
    <div
      onMouseDown={onMouseDown}
      className="mdp-no-print group relative w-1.5 shrink-0 cursor-col-resize bg-transparent"
      title="拖动调整宽度"
    >
      <div className="absolute inset-y-2 left-1/2 w-0.5 -translate-x-1/2 rounded-full bg-transparent transition-colors group-hover:bg-primary/60" />
    </div>
  )
}
