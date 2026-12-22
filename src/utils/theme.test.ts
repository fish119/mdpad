// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ThemeMode } from '../api'
import { applyTheme, resolveTheme, subscribeSystemTheme, systemPrefersDark } from './theme'

const setThemeMock = vi.fn(async (_theme?: 'light' | 'dark' | null) => {})
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({ setTheme: setThemeMock }) }))

afterEach(() => {
  document.documentElement.classList.remove('dark')
  document.documentElement.style.colorScheme = ''
  vi.unstubAllGlobals()
})

describe('resolveTheme', () => {
  const cases: [ThemeMode, boolean, 'light' | 'dark'][] = [
    ['system', true, 'dark'],
    ['system', false, 'light'],
    ['light', true, 'light'],
    ['light', false, 'light'],
    ['dark', true, 'dark'],
    ['dark', false, 'dark'],
  ]
  it.each(cases)('%s + systemDark=%s → %s', (mode, systemDark, expected) => {
    expect(resolveTheme(mode, systemDark)).toBe(expected)
  })
})

describe('applyTheme', () => {
  it('深色写入 dark 类与 color-scheme', () => {
    applyTheme('dark')
    expect(document.documentElement.classList.contains('dark')).toBe(true)
    expect(document.documentElement.style.colorScheme).toBe('dark')
  })
  it('浅色移除 dark 类与 color-scheme', () => {
    document.documentElement.classList.add('dark')
    applyTheme('light')
    expect(document.documentElement.classList.contains('dark')).toBe(false)
    expect(document.documentElement.style.colorScheme).toBe('light')
  })
  it('跟随系统时向原生窗口传递 null 以解除锁定', () => {
    setThemeMock.mockClear()
    applyTheme('light', 'system')
    expect(setThemeMock).toHaveBeenCalledWith(null)
  })
})

describe('无 matchMedia', () => {
  it('按浅色处理且不抛错', () => {
    vi.stubGlobal('matchMedia', undefined)
    expect(() => systemPrefersDark()).not.toThrow()
    expect(systemPrefersDark()).toBe(false)
    const dispose = subscribeSystemTheme(() => {})
    expect(() => dispose()).not.toThrow()
  })
})
