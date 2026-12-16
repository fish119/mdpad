/**
 * localStorage 安全读写。
 * WebView2 在策略禁用存储或磁盘配额写满时会直接抛异常，这里统一吞掉，
 * 读取失败 / 脏值回落默认值，写入失败只回报 false，绝不把异常抛到渲染层。
 */

/** 访问 localStorage 本身也可能抛 SecurityError（存储被禁用） */
function getStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

/**
 * 读取正整数设置项。
 * 空串、NaN、损坏的 JSON、负数与非整数一律视为脏值，返回 fallback。
 */
export function readStoredInt(key: string, fallback: number): number {
  const storage = getStorage()
  if (!storage) return fallback
  try {
    const raw = storage.getItem(key)
    if (!raw) return fallback
    const value = Number(raw)
    return Number.isInteger(value) && value > 0 ? value : fallback
  } catch {
    return fallback
  }
}

/** 写入设置项；配额满 / 存储被策略禁用时返回 false，不抛异常。 */
export function writeStoredValue(key: string, value: string): boolean {
  const storage = getStorage()
  if (!storage) return false
  try {
    storage.setItem(key, value)
    return true
  } catch {
    return false
  }
}
