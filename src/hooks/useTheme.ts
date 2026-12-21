import { useEffect } from 'react'
import type { ThemeMode } from '../api'
import {
  applyTheme,
  resolveTheme,
  subscribeSystemTheme,
  systemPrefersDark,
} from '../utils/theme'

/**
 * 将主题偏好落到界面与原生窗口：
 * - system 时按 matchMedia('(prefers-color-scheme: dark)') 判定并订阅变化
 * - light / dark 直接生效且不订阅系统变化
 */
export function useTheme(mode: ThemeMode): void {
  useEffect(() => {
    if (mode !== 'system') {
      applyTheme(mode)
      return
    }
    const apply = (systemDark: boolean) => applyTheme(resolveTheme('system', systemDark))
    apply(systemPrefersDark())
    return subscribeSystemTheme(apply)
  }, [mode])
}
