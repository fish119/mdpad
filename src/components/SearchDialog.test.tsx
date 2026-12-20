// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Workspace } from '../types'
import type { SearchHit } from '../api'
vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>()
  return { ...actual, searchWorkspaceText: vi.fn() }
})
import { searchWorkspaceText } from '../api'
import { SearchDialog } from './SearchDialog'
const search = vi.mocked(searchWorkspaceText)
const ws: Workspace[] = [{ path: 'C:\\ws', name: 'ws' }]
let host: HTMLElement
let root: ReturnType<typeof createRoot>
let onPick: ReturnType<typeof vi.fn<(hit: SearchHit, query: string) => void>>
let onClose: ReturnType<typeof vi.fn<() => void>>
async function render(workspaces: Workspace[] = ws) {
  await act(async () => { root.render(<SearchDialog workspaces={workspaces} onPick={onPick} onClose={onClose} />) })
}
function typeQuery(value: string) {
  const input = host.querySelector('input')!
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  act(() => { setter.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })) })
}
const tick = (ms: number) => act(async () => { vi.advanceTimersByTime(ms) })
function deferred<T>() {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}
beforeEach(() => {
  ;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  vi.useFakeTimers()
  document.body.innerHTML = ''
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host)
  search.mockReset(); onPick = vi.fn(); onClose = vi.fn()
})
afterEach(async () => {
  await act(async () => { root.unmount() })
  vi.useRealTimers()
})
describe('SearchDialog', () => {
  it('无工作区提示、自动聚焦且 Esc 关闭', async () => {
    await render([])
    expect(host.textContent).toContain('无工作区')
    expect(document.activeElement).toBe(host.querySelector('input'))
    typeQuery('abc')
    await tick(300)
    expect(search).not.toHaveBeenCalled()
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })) })
    expect(onClose).toHaveBeenCalledTimes(1)
  })
  it('去抖 250ms、去空后调用；过期响应丢弃；搜索中 / 无匹配 / 出错信息依次呈现', async () => {
    await render()
    const first = deferred<SearchHit[]>()
    const second = deferred<SearchHit[]>()
    search.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    typeQuery('  ab  ')
    expect(host.textContent).toContain('搜索中')
    await tick(249)
    expect(search).not.toHaveBeenCalled()
    await tick(1)
    expect(search).toHaveBeenCalledWith('ab', ['C:\\ws'])
    typeQuery('abc')
    await tick(250)
    expect(search).toHaveBeenLastCalledWith('abc', ['C:\\ws'])
    const hit: SearchHit = { path: 'C:\\ws\\a.md', line: 3, preview: 'new hit' }
    await act(async () => { second.resolve([hit]) })
    expect(host.textContent).toContain('new hit')
    await act(async () => { first.resolve([{ path: 'C:\\ws\\old.md', line: 1, preview: 'stale hit' }]) })
    expect(host.textContent).not.toContain('stale hit')
    search.mockResolvedValueOnce([])
    typeQuery('zzz')
    await tick(250)
    expect(host.textContent).toContain('无匹配结果')
    search.mockRejectedValueOnce('读盘失败')
    typeQuery('err')
    await tick(250)
    expect(host.textContent).toContain('读盘失败')
    search.mockClear()
    typeQuery('   ')
    await tick(300)
    expect(search).not.toHaveBeenCalled()
  })
  it('按返回顺序分文件分组、显示总数与上限提示，点击回调 hit 与查询词', async () => {
    await render()
    const hits: SearchHit[] = [
      { path: 'C:\\ws\\sub\\b.md', line: 2, preview: 'b-one' },
      { path: 'C:\\ws\\sub\\b.md', line: 9, preview: 'b-two' },
      { path: 'C:\\ws\\a.md', line: 1, preview: 'a-one' },
    ]
    search.mockResolvedValueOnce(hits)
    typeQuery('needle')
    await tick(250)
    const text = host.textContent ?? ''
    expect(text).toContain('sub\\b.md')
    expect(text).toContain('a.md')
    expect(text).toContain('行 2')
    expect(text).toContain('b-one')
    expect(text).toContain('共 3 条')
    expect(text.indexOf('sub\\b.md')).toBeLessThan(text.indexOf('a.md'))
    const buttons = Array.from(host.querySelectorAll('button'))
    expect(buttons).toHaveLength(3)
    act(() => { buttons[0].dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(onPick).toHaveBeenCalledWith(hits[0], 'needle')
    const many: SearchHit[] = Array.from({ length: 200 }, (_, i) => ({ path: 'C:\\ws\\big.md', line: i + 1, preview: `p${i}` }))
    search.mockResolvedValueOnce(many)
    typeQuery('big')
    await tick(250)
    expect(host.textContent).toContain('共 200 条')
    expect(host.textContent).toContain('结果已达上限，请细化搜索词')
  })
})
