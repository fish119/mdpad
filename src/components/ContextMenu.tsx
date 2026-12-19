import type { ContextMenuState, NodeKind } from '../types'

interface Item {
  label: string
  action: string
  danger?: boolean
}

function itemsFor(kind: NodeKind): Item[] {
  switch (kind) {
    case 'workspace':
      return [
        { label: '新建笔记', action: 'new-file' },
        { label: '新建文件夹', action: 'new-folder' },
        { label: '拷贝路径', action: 'copy-path' },
        { label: '在资源管理器中打开', action: 'reveal-in-explorer' },
        { label: '移除工作区', action: 'remove-workspace', danger: true },
      ]
    case 'folder':
      return [
        { label: '新建笔记', action: 'new-file' },
        { label: '新建文件夹', action: 'new-folder' },
        { label: '重命名', action: 'rename' },
        { label: '拷贝路径', action: 'copy-path' },
        { label: '在资源管理器中打开', action: 'reveal-in-explorer' },
        { label: '删除至回收站', action: 'delete', danger: true },
      ]
    case 'file':
      return [
        { label: '重命名', action: 'rename' },
        { label: '拷贝路径', action: 'copy-path' },
        { label: '在资源管理器中打开', action: 'reveal-in-explorer' },
        { label: '删除至回收站', action: 'delete', danger: true },
      ]
  }
}

export function ContextMenu({
  state,
  onSelect,
}: {
  state: ContextMenuState
  onSelect: (action: string) => void
}) {
  return (
    <div
      className="fixed z-50 min-w-40 rounded-md border border-slate-200 bg-white py-1 shadow-lg"
      style={{ left: state.x, top: state.y }}
      onMouseDown={(e) => e.stopPropagation()}
    >
      {itemsFor(state.kind).map((item) => (
        <button
          key={item.action}
          onClick={() => onSelect(item.action)}
          className={`block w-full px-3 py-1.5 text-left text-sm hover:bg-slate-100 ${
            item.danger ? 'text-red-600' : 'text-slate-700'
          }`}
        >
          {item.label}
        </button>
      ))}
    </div>
  )
}
