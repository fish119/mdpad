// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const tauri = vi.hoisted(() => ({ show: vi.fn(async () => {}) }))

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({ show: tauri.show }),
}))

import { WINDOW_SHOW_FALLBACK_MS, scheduleWindowShowFallback } from './windowShowFallback'

beforeEach(() => {
  vi.useFakeTimers()
  tauri.show.mockClear()
})

afterEach(() => {
  vi.useRealTimers()
})

it('默认 1.5 秒后兜底 show 一次（正常启动时 App 已先 show，这次是 no-op）', async () => {
  scheduleWindowShowFallback()
  // 延迟未到前不抢跑，避免与 App 的首帧 show() 打架
  expect(tauri.show).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(WINDOW_SHOW_FALLBACK_MS - 1)
  expect(tauri.show).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  expect(tauri.show).toHaveBeenCalledTimes(1)
  expect(WINDOW_SHOW_FALLBACK_MS).toBe(1500)
})

it('show 被拒绝时静默忽略，不产生未处理异常', async () => {
  tauri.show.mockRejectedValueOnce(new Error('window already destroyed'))
  scheduleWindowShowFallback()
  await vi.advanceTimersByTimeAsync(WINDOW_SHOW_FALLBACK_MS)
  expect(tauri.show).toHaveBeenCalledTimes(1)
  // 再推进一轮宏任务，确认 rejection 已被就地吞掉
  await vi.advanceTimersByTimeAsync(0)
})

it('支持注入 show 与延迟，取消后不再触发', async () => {
  const show = vi.fn(async () => {})
  const cancel = scheduleWindowShowFallback(show, 100)
  cancel()
  await vi.advanceTimersByTimeAsync(200)
  expect(show).not.toHaveBeenCalled()
})
