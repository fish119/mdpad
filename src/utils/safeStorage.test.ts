// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { readStoredInt, writeStoredValue } from './safeStorage'

beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
})

it('正常读写：写入后能读回整数', () => {
  expect(writeStoredValue('mdpad.leftWidth', '320')).toBe(true)
  expect(readStoredInt('mdpad.leftWidth', 256)).toBe(320)
})

it('键不存在时返回默认值', () => {
  expect(readStoredInt('mdpad.missing', 256)).toBe(256)
})

it('getItem 返回损坏 JSON / NaN / 空串 / 负数 / 非整数时回落默认值', () => {
  for (const raw of ['{"left":', 'NaN', '', '0', '-12', '256px', '3.5']) {
    localStorage.setItem('mdpad.leftWidth', raw)
    expect(readStoredInt('mdpad.leftWidth', 256)).toBe(256)
  }
})

it('getItem 抛异常（存储被策略禁用）时回落默认值', () => {
  vi.spyOn(localStorage, 'getItem').mockImplementation(() => {
    throw new DOMException('SecurityError')
  })
  expect(readStoredInt('mdpad.rightWidth', 208)).toBe(208)
})

it('setItem 抛配额错误时返回 false 且不向渲染层抛异常', () => {
  vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
    throw new DOMException('QuotaExceededError')
  })
  expect(() => writeStoredValue('mdpad.leftWidth', '320')).not.toThrow()
  expect(writeStoredValue('mdpad.leftWidth', '320')).toBe(false)
})
