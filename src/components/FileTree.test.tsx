// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { TreeNode, Workspace } from '../types'
import { FileTree } from './FileTree'

const workspaces: Workspace[] = [{ path: 'E:\\docs', name: 'docs' }]
const trees: Record<string, TreeNode[]> = {
  'E:\\docs': [
    {
      name: 'sub',
      path: 'E:\\docs\\sub',
      isDir: true,
      children: [{ name: 'd.md', path: 'E:\\docs\\sub\\d.md', isDir: false }],
    },
  ],
}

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

function makeProps(overrides?: { shortcutsEnabled?: boolean }) {
  return {
    workspaces,
    trees,
    expanded: new Set(['E:\\docs', 'E:\\docs\\sub']),
    selected: null,
    shortcutsEnabled: overrides?.shortcutsEnabled ?? true,
    onToggle: vi.fn(),
    onSelect: vi.fn(),
    onMenu: vi.fn(),
    onMove: vi.fn(),
    onRename: vi.fn(),
    onDelete: vi.fn(),
  }
}

async function renderTree(overrides?: { shortcutsEnabled?: boolean }) {
  const props = makeProps(overrides)
  await act(async () => {
    root.render(<FileTree {...props} />)
  })
  return props
}

function rowByTitle(path: string): HTMLElement {
  const el = [...host.querySelectorAll<HTMLElement>('[title]')].find(
    (node) => node.getAttribute('title') === path,
  )
  if (!el) throw new Error(`row not found: ${path}`)
  return el
}

it('文件夹/文件行可聚焦并响应 F2 / Del', async () => {
  const props = await renderTree()
  const folder = rowByTitle('E:\\docs\\sub')
  await act(async () => {
    folder.focus()
  })
  expect(document.activeElement).toBe(folder)
  await act(async () => {
    folder.dispatchEvent(new KeyboardEvent('keydown', { key: 'F2', bubbles: true, cancelable: true }))
  })
  expect(props.onRename).toHaveBeenCalledWith({ path: 'E:\\docs\\sub', name: 'sub' })
  await act(async () => {
    folder.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true }))
  })
  expect(props.onDelete).toHaveBeenCalledWith('E:\\docs\\sub')

  const file = rowByTitle('E:\\docs\\sub\\d.md')
  await act(async () => {
    file.click()
  })
  expect(document.activeElement).toBe(file)
  expect(props.onSelect).toHaveBeenCalledWith('E:\\docs\\sub\\d.md')
  await act(async () => {
    file.dispatchEvent(new KeyboardEvent('keydown', { key: 'F2', bubbles: true, cancelable: true }))
  })
  expect(props.onRename).toHaveBeenCalledWith({ path: 'E:\\docs\\sub\\d.md', name: 'd.md' })
})

it('shortcutsEnabled=false 或焦点在工作区根行时不触发 F2 / Del', async () => {
  const props = await renderTree({ shortcutsEnabled: false })
  const folder = rowByTitle('E:\\docs\\sub')
  await act(async () => {
    folder.focus()
    folder.dispatchEvent(new KeyboardEvent('keydown', { key: 'F2', bubbles: true, cancelable: true }))
    folder.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true }))
  })
  expect(props.onRename).not.toHaveBeenCalled()
  expect(props.onDelete).not.toHaveBeenCalled()

  const enabled = makeProps()
  await act(async () => {
    root.render(<FileTree {...enabled} />)
  })
  const rootRow = rowByTitle('E:\\docs')
  await act(async () => {
    rootRow.dispatchEvent(new KeyboardEvent('keydown', { key: 'F2', bubbles: true, cancelable: true }))
    rootRow.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true }))
  })
  expect(enabled.onRename).not.toHaveBeenCalled()
  expect(enabled.onDelete).not.toHaveBeenCalled()
})
