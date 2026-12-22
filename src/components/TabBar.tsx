import { memo, useEffect, useRef, useState } from 'react'
import type { MouseEvent } from 'react'
import type { Tab } from '../types'
import { CloseIcon, PlusIcon } from './icons'

interface Props {
  tabs: Tab[]
  activeId: string | null
  onSelect: (id: string) => void
  onClose: (id: string) => void
  onReorder: (fromId: string, toId: string) => void
  onCloseOthers: (keepId: string) => void
  onNewDraft: () => void
}

interface TabMenuState {
  x: number
  y: number
  tabId: string
}

/** 指针位移超过该像素数才判定为拖拽，避免普通点击被误判 */
const DRAG_THRESHOLD_PX = 5

/**
 * 标签栏（M2）：文件名 + dirty 圆点 + 关闭按钮；支持点击切换、拖拽排序、
 * 中键关闭与右键菜单（仅「关闭 / 关闭其他」两项）。
 *
 * 拖拽排序用指针事件自实现，不走 HTML5 Drag & Drop：
 * Tauri v2 在 Windows 上默认启用原生文件拖放（dragDropEnabled，外部拖文件打开依赖它），
 * WebView2 的原生 drop 处理器会拦截页内 HTML5 拖拽（一拖动就显示 🚫、drop 不生效）。
 * 指针方案不产生系统级拖拽会话，与原生文件拖放互不干扰。
 */
export const TabBar = memo(function TabBar({
  tabs,
  activeId,
  onSelect,
  onClose,
  onReorder,
  onCloseOthers,
  onNewDraft,
}: Props) {
  const [menu, setMenu] = useState<TabMenuState | null>(null)
  const [draggingId, setDraggingId] = useState<string | null>(null)
  const [dragOverId, setDragOverId] = useState<string | null>(null)
  /** 同步拖拽状态：window 级 mousemove/mouseup 回调不依赖 React 提交时机 */
  const dragStartRef = useRef<{ id: string; startX: number; startY: number } | null>(null)
  const draggingIdRef = useRef<string | null>(null)
  const dragOverIdRef = useRef<string | null>(null)
  const cleanupDragRef = useRef<(() => void) | null>(null)
  const suppressClickRef = useRef(false)

  useEffect(() => {
    if (!menu) return
    const close = () => setMenu(null)
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('mousedown', close)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('resize', close)
    }
  }, [menu])

  // 卸载时清理可能挂着的拖拽监听
  useEffect(() => {
    return () => {
      cleanupDragRef.current?.()
      cleanupDragRef.current = null
    }
  }, [])

  function stopDrag() {
    cleanupDragRef.current?.()
    cleanupDragRef.current = null
    dragStartRef.current = null
    draggingIdRef.current = null
    dragOverIdRef.current = null
    setDraggingId(null)
    setDragOverId(null)
  }

  function handleTabMouseDown(e: MouseEvent<HTMLDivElement>, tabId: string) {
    if (e.button !== 0) return
    // 关闭按钮上的按下不启动拖拽
    if ((e.target as HTMLElement).closest('button[title="关闭标签"]')) return
    stopDrag()
    dragStartRef.current = { id: tabId, startX: e.clientX, startY: e.clientY }

    function onMove(ev: globalThis.MouseEvent) {
      const start = dragStartRef.current
      if (!start) return
      if (!draggingIdRef.current) {
        if (
          Math.abs(ev.clientX - start.startX) < DRAG_THRESHOLD_PX &&
          Math.abs(ev.clientY - start.startY) < DRAG_THRESHOLD_PX
        ) {
          return
        }
        draggingIdRef.current = start.id
        setDraggingId(start.id)
      }
      ev.preventDefault()
      const el = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('[role=tab][data-tab-id]')
      const overId = el?.getAttribute('data-tab-id') ?? null
      if (overId && overId !== start.id && dragOverIdRef.current !== overId) {
        dragOverIdRef.current = overId
        setDragOverId(overId)
      }
    }

    function onUp() {
      const fromId = draggingIdRef.current
      const toId = dragOverIdRef.current
      if (fromId) {
        // 拖拽结束后浏览器会在源元素上补发一次 click，吞掉以免误切换
        suppressClickRef.current = true
        window.setTimeout(() => {
          suppressClickRef.current = false
        }, 0)
      }
      stopDrag()
      if (fromId && toId && fromId !== toId) onReorder(fromId, toId)
    }

    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    cleanupDragRef.current = () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
  }

  if (tabs.length === 0) return null

  return (
    <>
      <div
        role="tablist"
        aria-label="已打开的标签"
        className="mdp-no-print flex h-9 shrink-0 select-none items-end gap-1 overflow-x-auto overflow-y-hidden px-1"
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
              data-tab-id={tab.id}
              onMouseDown={(e) => handleTabMouseDown(e, tab.id)}
              onMouseEnter={() => {
                // elementFromPoint 的兜底：指针进入其它标签时更新落点
                const fromId = draggingIdRef.current
                if (fromId && fromId !== tab.id && dragOverIdRef.current !== tab.id) {
                  dragOverIdRef.current = tab.id
                  setDragOverId(tab.id)
                }
              }}
              onAuxClick={(e: MouseEvent<HTMLDivElement>) => {
                if (e.button === 1) {
                  e.preventDefault()
                  onClose(tab.id)
                }
              }}
              onContextMenu={(e: MouseEvent<HTMLDivElement>) => {
                e.preventDefault()
                setMenu({ x: e.clientX, y: e.clientY, tabId: tab.id })
              }}
              className={
                'group flex min-w-[104px] max-w-[180px] shrink-0 items-center gap-1.5 rounded-t-md border-x border-t px-2.5 text-xs transition-colors ' +
                (active
                  ? 'relative z-10 -mb-px h-[33px] border-line bg-surface-lowest font-medium text-fg'
                  : 'h-8 border-transparent text-fg-muted hover:bg-surface-low hover:text-fg') +
                (draggingId === tab.id ? ' opacity-40' : '') +
                (dragOverId === tab.id ? ' outline outline-2 -outline-offset-2 outline-primary' : '')
              }
            >
              <button
                type="button"
                onClick={() => {
                  if (suppressClickRef.current) {
                    suppressClickRef.current = false
                    return
                  }
                  onSelect(tab.id)
                }}
                title={title}
                className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 self-stretch text-left outline-none"
              >
                <span
                  aria-hidden
                  className={`h-1.5 w-1.5 shrink-0 rounded-full transition-opacity ${
                    tab.dirty ? 'bg-primary opacity-100' : 'opacity-0'
                  }`}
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
                className="flex h-4 w-4 shrink-0 cursor-pointer items-center justify-center rounded-sm text-fg-muted opacity-0 transition-opacity hover:bg-surface-container hover:text-fg group-hover:opacity-100 group-aria-selected:opacity-100"
              >
                <CloseIcon className="h-3 w-3" />
              </button>
            </div>
          )
        })}
        <button
          type="button"
          aria-label="新建草稿 (Ctrl+N)"
          title="新建草稿 (Ctrl+N)"
          onClick={() => onNewDraft()}
          className="mb-0.5 flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center self-end rounded text-fg-muted transition-colors hover:bg-surface-low hover:text-fg"
        >
          <PlusIcon className="h-4 w-4" />
        </button>
      </div>
      {menu ? (
        <div
          role="menu"
          aria-label="标签操作"
          className="fixed z-50 min-w-28 rounded border border-line bg-surface-lowest py-1 text-xs text-fg shadow-lg"
          style={{ left: menu.x, top: menu.y }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            role="menuitem"
            className="flex w-full cursor-pointer items-center px-3 py-1.5 text-left hover:bg-surface-low"
            onClick={() => {
              const id = menu.tabId
              setMenu(null)
              onClose(id)
            }}
          >
            关闭
          </button>
          <button
            type="button"
            role="menuitem"
            className="flex w-full cursor-pointer items-center px-3 py-1.5 text-left hover:bg-surface-low"
            onClick={() => {
              const id = menu.tabId
              setMenu(null)
              onCloseOthers(id)
            }}
          >
            关闭其他
          </button>
        </div>
      ) : null}
    </>
  )
})
