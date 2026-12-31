import { describe, expect, it } from 'vitest'
import {
  EDITOR_FONT_SIZE_DEFAULT,
  EDITOR_FONT_SIZE_MAX,
  EDITOR_FONT_SIZE_MIN,
  clampEditorFontSize,
  createWheelZoomStepper,
  isResetZoomKey,
  zoomFontSize,
} from './editorZoom'

describe('editorZoom', () => {
  it('字号夹取在 10～32，非有限数值回退 16', () => {
    expect(clampEditorFontSize(16)).toBe(16)
    expect(clampEditorFontSize(16.6)).toBe(17)
    expect(clampEditorFontSize(9)).toBe(EDITOR_FONT_SIZE_MIN)
    expect(clampEditorFontSize(33)).toBe(EDITOR_FONT_SIZE_MAX)
    expect(clampEditorFontSize(Number.NaN)).toBe(EDITOR_FONT_SIZE_DEFAULT)
    expect(clampEditorFontSize(Number.POSITIVE_INFINITY)).toBe(EDITOR_FONT_SIZE_DEFAULT)
  })

  it('每格 1 px，边界处不再变化', () => {
    expect(zoomFontSize(16, 1)).toBe(17)
    expect(zoomFontSize(16, -1)).toBe(15)
    expect(zoomFontSize(16, 3)).toBe(19)
    expect(zoomFontSize(EDITOR_FONT_SIZE_MAX, 1)).toBe(EDITOR_FONT_SIZE_MAX)
    expect(zoomFontSize(EDITOR_FONT_SIZE_MIN, -1)).toBe(EDITOR_FONT_SIZE_MIN)
  })

  it('像素模式下一格（deltaY = ±100）折算为一格，向上滚放大', () => {
    const step = createWheelZoomStepper()
    expect(step(-100, 0)).toBe(1)
    expect(step(100, 0)).toBe(-1)
    expect(step(-300, 0)).toBe(3)
  })

  it('平滑滚动的小 delta 累计满一格才计一步，余量不丢', () => {
    const step = createWheelZoomStepper()
    // 一格被拆成三个 100/3 的事件
    expect(step(-100 / 3, 0)).toBe(0)
    expect(step(-100 / 3, 0)).toBe(0)
    expect(step(-100 / 3, 0)).toBe(1)
    // 一格被拆成四个 25 的事件
    expect(step(-25, 0)).toBe(0)
    expect(step(-25, 0)).toBe(0)
    expect(step(-25, 0)).toBe(0)
    expect(step(-25, 0)).toBe(1)
    // 向下滚两格：半个事件 + 半个事件
    expect(step(50, 0)).toBe(0)
    expect(step(50, 0)).toBe(-1)
    expect(step(0, 0)).toBe(0)
    expect(step(Number.NaN, 0)).toBe(0)
  })

  it('行模式（deltaMode = 1）以 3 行为一格', () => {
    const step = createWheelZoomStepper()
    expect(step(-3, 1)).toBe(1)
    expect(step(3, 1)).toBe(-1)
  })

  it('Ctrl+0 识别：带 Shift / Alt、缺少 Ctrl 或不是 0 键时都不算', () => {
    const base = { ctrlKey: true, metaKey: false, shiftKey: false, altKey: false, key: '0' }
    expect(isResetZoomKey(base)).toBe(true)
    expect(isResetZoomKey({ ...base, ctrlKey: false, metaKey: true })).toBe(true)
    expect(isResetZoomKey({ ...base, shiftKey: true })).toBe(false)
    expect(isResetZoomKey({ ...base, altKey: true })).toBe(false)
    expect(isResetZoomKey({ ...base, ctrlKey: false })).toBe(false)
    expect(isResetZoomKey({ ...base, key: '1' })).toBe(false)
  })
})
