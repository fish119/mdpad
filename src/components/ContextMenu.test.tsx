// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ContextMenuState, NodeKind } from '../types'
import { ContextMenu } from './ContextMenu'

let host: HTMLElement
let root: ReturnType<typeof createRoot>

beforeEach(() => {
  ;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
    true
  document.body.innerHTML = ''
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => {
    root.unmount()
  })
})

function state(kind: NodeKind): ContextMenuState {
  return { x: 10, y: 10, kind, path: 'E:\\docs\\note.md', name: 'note.md' }
}

async function renderMenu(kind: NodeKind) {
  const onSelect = vi.fn()
  await act(async () => {
    root.render(<ContextMenu state={state(kind)} onSelect={onSelect} />)
  })
  const labels = Array.from(host.querySelectorAll('button')).map((b) => b.textContent)
  return { onSelect, labels }
}

it.each(['workspace', 'folder', 'file'] as const)(
  'B8：%s 右键菜单包含「拷贝路径」并触发 copy-path',
  async (kind) => {
    const { onSelect, labels } = await renderMenu(kind)
    expect(labels).toContain('拷贝路径')
    const button = Array.from(host.querySelectorAll('button')).find(
      (b) => b.textContent === '拷贝路径',
    )!
    await act(async () => {
      button.click()
    })
    expect(onSelect).toHaveBeenCalledWith('copy-path')
  },
)
