import { Component, useEffect, useRef } from 'react'
import type { ErrorInfo, ReactNode } from 'react'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'

/**
 * 跨重载记录「兜底页已经点过一次重新加载」：
 * 重载后若同一异常再次出现，兜底页降级为静态提示，避免陷入无限重载循环。
 */
const RELOAD_ATTEMPT_KEY = 'mdpad.errorBoundary.reloadAttempted'

function readReloadAttempted(): boolean {
  try {
    return window.sessionStorage.getItem(RELOAD_ATTEMPT_KEY) === '1'
  } catch {
    return false
  }
}

function clearReloadAttempted() {
  try {
    window.sessionStorage.removeItem(RELOAD_ATTEMPT_KEY)
  } catch {
    // 存储不可用时只影响降级判定，不影响兜底页本身
  }
}

interface FallbackViewProps {
  summary: string
  /** 本次崩溃会话内已经点过一次「重新加载」 */
  reloadAttempted: boolean
  onReload: () => void
}

/**
 * 崩溃兜底页：此时 App 已被卸载，正常的关闭链路（Rust 关闭拦截 + useCloseGuard）都不存在，
 * Rust 侧仍会无条件 prevent_close 并 emit app:exit-requested。因此兜底页自行接管两条关闭通道，
 * 任一条都直接 destroy 窗口，避免崩溃态点右上角 X 无反应。
 */
export function FallbackView({ summary, reloadAttempted, onReload }: FallbackViewProps) {
  const destroyedRef = useRef(false)

  async function destroyOnce() {
    if (destroyedRef.current) return
    destroyedRef.current = true
    try {
      await getCurrentWindow().destroy()
    } catch {
      // 权限被拒 / 窗口已销毁：允许用户再次点击
      destroyedRef.current = false
    }
  }

  useEffect(() => {
    let unlistenClose: (() => void) | null = null
    let unlistenExit: (() => void) | null = null
    let cancelled = false
    void getCurrentWindow()
      .onCloseRequested((event) => {
        // 必须同步拦截：Rust 侧已 prevent_close，这里若放行会落回「无人批准」的死局
        event.preventDefault()
        if (!cancelled) void destroyOnce()
      })
      .then((unlisten) => {
        if (cancelled) unlisten()
        else unlistenClose = unlisten
      })
      .catch(() => {})
    void listen('app:exit-requested', () => {
      if (!cancelled) void destroyOnce()
    })
      .then((unlisten) => {
        if (cancelled) unlisten()
        else unlistenExit = unlisten
      })
      .catch(() => {})
    return () => {
      cancelled = true
      unlistenClose?.()
      unlistenExit?.()
    }
    // 只在兜底页挂载时订阅一次；destroyOnce 只依赖 ref
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <div className="flex h-screen w-screen flex-col items-center justify-center gap-4 bg-slate-50 px-8 text-center">
      <h1 className="text-base font-semibold text-slate-800">界面渲染出错</h1>
      <p className="max-w-[560px] text-xs leading-5 text-slate-500">
        界面遇到未预期的错误，已停止渲染以免继续损坏内容。已保存的文件不受影响，可先尝试重新加载界面。
      </p>
      <pre className="max-h-40 w-full max-w-[560px] overflow-auto rounded border border-slate-200 bg-white p-3 text-left text-[11px] leading-5 whitespace-pre-wrap text-red-700">
        {summary}
      </pre>
      {reloadAttempted ? (
        <p className="text-xs text-amber-700">
          重新加载后仍出现同样的错误，请关闭窗口后重新启动应用。
        </p>
      ) : null}
      <div className="flex items-center gap-2">
        {reloadAttempted ? null : (
          <button
            type="button"
            onClick={onReload}
            className="rounded bg-emerald-500 px-4 py-1.5 text-xs font-medium text-white hover:bg-emerald-600"
          >
            重新加载
          </button>
        )}
        <button
          type="button"
          onClick={() => void destroyOnce()}
          className="rounded border border-slate-300 bg-white px-4 py-1.5 text-xs text-slate-600 hover:bg-slate-100"
        >
          强制关闭应用
        </button>
      </div>
    </div>
  )
}

interface ErrorBoundaryProps {
  children: ReactNode
}

interface ErrorBoundaryState {
  error: Error | null
  /** 本次崩溃会话内已经尝试过重新加载 */
  reloadAttempted: boolean
}

/**
 * 顶层渲染兜底：捕获任意 React 渲染 / 生命周期异常，显示可读兜底页而不是白屏。
 * 只兜 UI 渲染层，不介入 Tiptap 解析失败（仍走既有的写盘保护链路）。
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null, reloadAttempted: false }

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return { error, reloadAttempted: readReloadAttempted() }
  }

  componentDidMount() {
    // 正常渲染成功：清掉上次重载留下的标记，让下一次崩溃仍可一键重载
    if (!this.state.error) clearReloadAttempted()
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // 仅本地控制台记录，不上报、不联网
    console.error('[MDPad] 渲染异常已被兜底捕获：', error, info.componentStack)
  }

  private handleReload = () => {
    if (this.state.reloadAttempted) return
    try {
      window.sessionStorage.setItem(RELOAD_ATTEMPT_KEY, '1')
    } catch {
      // 存储不可用时按「本次会话首次」处理，直接重载
    }
    try {
      window.location.reload()
    } catch {
      // 重载被拒绝（例如运行环境不允许导航）：降级为静态提示，不反复尝试
      this.setState({ reloadAttempted: true })
    }
  }

  render() {
    const { error, reloadAttempted } = this.state
    if (!error) return this.props.children
    return (
      <FallbackView
        summary={error.message || String(error)}
        reloadAttempted={reloadAttempted}
        onReload={this.handleReload}
      />
    )
  }
}
