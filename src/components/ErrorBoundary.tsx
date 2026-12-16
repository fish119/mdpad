import { Component } from 'react'
import type { ErrorInfo, ReactNode } from 'react'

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
    const summary = error.message || String(error)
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
        ) : (
          <button
            type="button"
            onClick={this.handleReload}
            className="rounded bg-emerald-500 px-4 py-1.5 text-xs font-medium text-white hover:bg-emerald-600"
          >
            重新加载
          </button>
        )}
      </div>
    )
  }
}
