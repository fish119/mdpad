// ===================== 编辑区字号缩放（Ctrl+滚轮 / Ctrl+0） =====================
// 纯函数，便于单测。范围与默认值同 Rust 侧 normalize_editor_font_size 保持一致。

export const EDITOR_FONT_SIZE_MIN = 10
export const EDITOR_FONT_SIZE_MAX = 32
export const EDITOR_FONT_SIZE_DEFAULT = 16

/** 每滚一格改变的像素值 */
const ZOOM_STEP_PX = 1
/** 一个滚轮格对应的 deltaY：像素模式约 100，行模式（deltaMode = 1）为 3 行 */
const NOTCH_PIXELS = 100
const NOTCH_LINES = 3

/** 把字号夹取到可选范围内；非有限数值回退默认值 */
export function clampEditorFontSize(size: number): number {
  if (!Number.isFinite(size)) return EDITOR_FONT_SIZE_DEFAULT
  return Math.min(EDITOR_FONT_SIZE_MAX, Math.max(EDITOR_FONT_SIZE_MIN, Math.round(size)))
}

/** 按 steps 格调整字号（每格 1 px）；已在边界时返回值与传入值相同 */
export function zoomFontSize(current: number, steps: number): number {
  return clampEditorFontSize(current + steps * ZOOM_STEP_PX)
}

/** 是否为「恢复默认字号」按键：Ctrl+0，且不带 Shift / Alt */
export function isResetZoomKey(event: {
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
  altKey: boolean
  key: string
}): boolean {
  return (event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key === '0'
}

/**
 * 滚轮格数折算器：把一次 wheel 事件的 deltaY 折算为「格」并累加，返回本次累计出的整格数（向上滚为正）。
 * 高分辨率 / 平滑滚动设备会把一格拆成多个小 delta 事件，这里逐次累加、满一格才计一步，
 * 保证一格只缩放一步；余量保留到下一次事件，不会丢。
 */
export function createWheelZoomStepper() {
  let rest = 0
  return (deltaY: number, deltaMode: number): number => {
    if (!Number.isFinite(deltaY) || deltaY === 0) return 0
    const notch = deltaMode === 1 ? NOTCH_LINES : NOTCH_PIXELS
    // 向上滚（deltaY < 0）放大，因此取负号
    rest += -deltaY / notch
    // 消除小数累加的浮点误差（如 100/3 累加三次得到 0.999…）后再取整
    const steps = Math.trunc(rest + Math.sign(rest) * 1e-6)
    rest -= steps
    // 向下滚累计半格时会得到 -0，统一返回 0
    return steps === 0 ? 0 : steps
  }
}
