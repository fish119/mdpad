import { useEffect } from 'react'
import type { ThemeMode } from '../api'
import {
  applyTheme,
  resetWindowThemeToSystem,
  resolveTheme,
  subscribeSystemTheme,
  systemPrefersDark,
} from '../utils/theme'

/**
 * 将主题偏好落到界面与原生窗口：
 * - system 时解除窗口主题锁定（setTheme(null)）后再按 matchMedia('(prefers-color-scheme: dark)') 判定并订阅变化
 * - light / dark 直接生效且不订阅系统变化
 */
export function useTheme(mode: ThemeMode): void {
  useEffect(() => {
    if (mode !== 'system') {
      applyTheme(mode, mode)
      return
    }
    let cancelled = false
    const apply = (systemDark: boolean) => applyTheme(resolveTheme('system', systemDark), 'system')
    apply(systemPrefersDark())
    const unsubscribe = subscribeSystemTheme(apply)
    // 从深色/浅色切回跟随系统时，须先解除原生窗口主题覆盖，WebView2 的 prefers-color-scheme 才会恢复系统真实值
    void resetWindowThemeToSystem().then(() => {
      if (!cancelled) apply(systemPrefersDark())
    })
    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [mode])
}
