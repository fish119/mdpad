import { getCurrentWindow } from '@tauri-apps/api/window'
import type { ThemeMode } from '../api'

export type ResolvedTheme = 'light' | 'dark'
const DARK_QUERY = '(prefers-color-scheme: dark)'

/** 系统是否深色：无 matchMedia 时按浅色处理且不抛错 */
export function systemPrefersDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  try { return window.matchMedia(DARK_QUERY).matches } catch { return false }
}

export function resolveTheme(mode: ThemeMode, systemDark: boolean): ResolvedTheme {
  return mode === 'system' ? (systemDark ? 'dark' : 'light') : mode
}

/** 将原生窗口主题重置为跟随系统（失败静默） */
export async function resetWindowThemeToSystem(): Promise<void> {
  try {
    await getCurrentWindow().setTheme(null)
  } catch {
    /* 非 Tauri 环境或平台不支持时静默忽略 */
  }
}

/** 写入 <html> 的 dark 类与 color-scheme，并同步原生窗口主题（失败静默） */
export function applyTheme(theme: ResolvedTheme, windowTheme: ThemeMode = theme): void {
  const html = document.documentElement
  html.classList.toggle('dark', theme === 'dark')
  html.style.colorScheme = theme
  const nativeTheme = windowTheme === 'system' ? null : theme
  try { void getCurrentWindow().setTheme(nativeTheme).catch(() => {}) } catch { /* 不影响界面 */ }
}

/** 订阅系统配色变化；不支持时返回空清理函数 */
export function subscribeSystemTheme(onChange: (dark: boolean) => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {}
  const media = window.matchMedia(DARK_QUERY)
  const handler = (event: MediaQueryListEvent) => onChange(event.matches)
  if (typeof media.addEventListener === 'function') {
    media.addEventListener('change', handler)
    return () => media.removeEventListener('change', handler)
  }
  if (typeof media.addListener === 'function') {
    media.addListener(handler)
    return () => media.removeListener(handler)
  }
  return () => {}
}
