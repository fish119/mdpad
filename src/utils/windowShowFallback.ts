import { getCurrentWindow } from '@tauri-apps/api/window'

/**
 * 首帧显示的兜底延迟：
 * 正常启动时 App 在三栏首帧提交后立刻 show()，本兜底只是 no-op 复调用；
 * 首帧渲染直接抛错（例如 App 顶层 throw）时，App 的 show() 不会执行，
 * 由这里把已经渲染好的 ErrorBoundary 兜底页顶出来，避免窗口一直隐藏。
 */
export const WINDOW_SHOW_FALLBACK_MS = 1500

/** 延迟 show 一次窗口；返回取消函数（仅测试 / 提前退出时使用） */
export function scheduleWindowShowFallback(
  show: () => Promise<void> = () => getCurrentWindow().show(),
  delay = WINDOW_SHOW_FALLBACK_MS,
): () => void {
  const timer = window.setTimeout(() => {
    // 兜底本身不能再抛：show 被拒绝（窗口已关闭等）时静默忽略
    show().catch(() => {})
  }, delay)
  return () => window.clearTimeout(timer)
}
