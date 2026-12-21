interface Props {
  onForceExit: () => void
}

/**
 * 二次强退逃生条：确认关闭后 3 秒仍未退出时出现。
 * 仅在渲染线程还活着、只是进程没退干净时可见。
 */
export function StrongExitBar({ onForceExit }: Props) {
  return (
    <div
      role="alert"
      className="fixed bottom-6 left-1/2 z-50 flex -translate-x-1/2 items-center gap-3 rounded bg-warning px-4 py-2 text-xs text-on-primary shadow-lg"
    >
      <span>窗口未能正常退出，进程可能已卡住。</span>
      <button
        type="button"
        onClick={onForceExit}
        className="rounded border border-line bg-surface-lowest px-2 py-0.5 font-semibold text-warning hover:bg-surface-low"
      >
        强制退出
      </button>
    </div>
  )
}
