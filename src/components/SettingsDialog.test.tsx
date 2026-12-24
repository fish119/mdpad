// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ThemeMode } from '../api'
vi.mock('../api', () => ({
  errMsg: (e: unknown) => (typeof e === 'string' ? e : e instanceof Error ? e.message : String(e)),
  listSystemFonts: vi.fn(async () => []),
  setEditorContentWidthPercent: vi.fn(async (v: number) => v),
  setEditorFontFamily: vi.fn(async () => null),
  setThemeMode: vi.fn(async (mode: ThemeMode) => mode),
  setShowHidden: vi.fn(async (hidden: boolean) => hidden),
}))
import { setShowHidden, setThemeMode } from '../api'
import { SettingsDialog } from './SettingsDialog'
const persistTheme = vi.mocked(setThemeMode)
const persistHidden = vi.mocked(setShowHidden)
let host: HTMLElement
let root: ReturnType<typeof createRoot>
let onThemeChange: ReturnType<typeof vi.fn<(mode: ThemeMode) => void>>
let onShowHiddenChange: ReturnType<typeof vi.fn<(next: boolean) => void>>
let onHiddenEntriesChanged: ReturnType<typeof vi.fn<() => Promise<void>>>
let onClose: ReturnType<typeof vi.fn<() => void>>
async function render(themeMode: ThemeMode = 'system', showHidden = false) {
  await act(async () => {
    root.render(
      <SettingsDialog
        currentFamily={null}
        fontStack="'Segoe UI', sans-serif"
        currentContentWidth={70}
        themeMode={themeMode}
        onThemeChange={onThemeChange}
        showHidden={showHidden}
        onShowHiddenChange={onShowHiddenChange}
        onHiddenEntriesChanged={onHiddenEntriesChanged}
        onChange={vi.fn()}
        onWidthChange={vi.fn()}
        onClose={onClose}
      />,
    )
  })
}
function themeButton(label: string) {
  const button = Array.from(host.querySelectorAll<HTMLButtonElement>('[role="radio"]')).find(
    (el) => el.textContent === label,
  )
  if (!button) throw new Error(`未找到主题选项：${label}`)
  return button
}
function clickTheme(label: string) {
  return act(async () => {
    themeButton(label).dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
}
beforeEach(() => {
  ;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  document.body.innerHTML = ''
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  persistTheme.mockReset()
  persistTheme.mockImplementation(async (mode: ThemeMode) => mode)
  persistHidden.mockReset()
  persistHidden.mockImplementation(async (hidden: boolean) => hidden)
  onThemeChange = vi.fn()
  onShowHiddenChange = vi.fn()
  onHiddenEntriesChanged = vi.fn(async () => {})
  onClose = vi.fn()
})
afterEach(async () => {
  await act(async () => {
    root.unmount()
  })
})
describe('SettingsDialog 主题切换', () => {
  it('三个主题选项分别以正确参数调用 setThemeMode', async () => {
    await render('system')
    expect(host.querySelector('[role="radiogroup"]')).not.toBeNull()
    await clickTheme('浅色')
    expect(persistTheme).toHaveBeenLastCalledWith('light')
    await clickTheme('深色')
    expect(persistTheme).toHaveBeenLastCalledWith('dark')
    await clickTheme('跟随系统')
    expect(persistTheme).toHaveBeenLastCalledWith('system')
    expect(persistTheme.mock.calls.map(([mode]) => mode)).toEqual(['light', 'dark', 'system'])
  })
  it('写入失败时回退原主题并显示错误文字', async () => {
    persistTheme.mockRejectedValueOnce(new Error('写入失败'))
    await render('light')
    await clickTheme('深色')
    expect(onThemeChange).toHaveBeenNthCalledWith(1, 'dark')
    expect(onThemeChange).toHaveBeenNthCalledWith(2, 'light')
    expect(host.textContent).toContain('写入失败')
  })
})

describe('SettingsDialog 显示隐藏文件', () => {
  function hiddenCheckbox() {
    const input = host.querySelector<HTMLInputElement>('input[type="checkbox"]')
    if (!input) throw new Error('未找到显示隐藏文件复选框')
    return input
  }
  function clickHidden() {
    return act(async () => {
      const input = hiddenCheckbox()
      input.click()
    })
  }

  it('勾选时先更新状态，调用 setShowHidden 后调用 onHiddenEntriesChanged', async () => {
    await render('system', false)
    expect(hiddenCheckbox().checked).toBe(false)
    await clickHidden()
    expect(persistHidden).toHaveBeenCalledWith(true)
    expect(onShowHiddenChange).toHaveBeenCalledWith(true)
    expect(onHiddenEntriesChanged).toHaveBeenCalledTimes(1)
    expect(persistHidden.mock.invocationCallOrder[0]).toBeLessThan(onHiddenEntriesChanged.mock.invocationCallOrder[0])
  })

  it('写盘失败时回滚原值并显示错误文案', async () => {
    persistHidden.mockRejectedValueOnce(new Error('隐藏配置写入失败'))
    await render('system', false)
    await clickHidden()
    expect(persistHidden).toHaveBeenCalledWith(true)
    expect(onShowHiddenChange).toHaveBeenNthCalledWith(1, true)
    expect(onShowHiddenChange).toHaveBeenNthCalledWith(2, false)
    expect(onHiddenEntriesChanged).not.toHaveBeenCalled()
    expect(host.textContent).toContain('隐藏配置写入失败')
  })
})
