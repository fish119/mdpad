// @vitest-environment happy-dom
import { act, useEffect } from 'react'
import type { MutableRefObject } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Editor } from '@tiptap/core'
import { Schema, type Node as PMNode } from '@tiptap/pm/model'
import type { TiptapEditorHandle } from '../components/TiptapEditor'
import { extractToc } from '../components/TocPanel'
import { useAppInteractions } from './useAppInteractions'
import type { AppInteractions, AppInteractionsDeps } from './useAppInteractions'

vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>()
  return {
    ...actual,
    readFile: vi.fn(async () => ''),
  }
})

vi.mock('@tauri-apps/plugin-dialog', () => ({
  open: vi.fn(async () => null),
}))

/** 极简 schema：只提供 extractToc 依赖的 heading / paragraph / text */
const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { content: 'text*', group: 'block', toDOM: () => ['p', 0] },
    heading: {
      content: 'text*',
      group: 'block',
      attrs: { level: { default: 1 } },
      toDOM: () => ['h1', 0],
    },
    text: { group: 'inline' },
  },
})

interface FakeEditor {
  state: { doc: PMNode }
  isDestroyed: boolean
  on: ReturnType<typeof vi.fn>
  off: ReturnType<typeof vi.fn>
  emit: (event: string) => void
  listenerCount: (event: string) => number
  view: { nodeDOM: (pos: number) => Element | null }
}

function createFakeEditor(doc: PMNode, domByPos?: Map<number, Element>): FakeEditor {
  const listeners = new Map<string, Set<() => void>>()
  const on = vi.fn((event: string, callback: () => void) => {
    const set = listeners.get(event) ?? new Set<() => void>()
    set.add(callback)
    listeners.set(event, set)
  })
  const off = vi.fn((event: string, callback: () => void) => {
    listeners.get(event)?.delete(callback)
  })
  const emit = (event: string) => {
    for (const callback of [...(listeners.get(event) ?? [])]) callback()
  }
  return {
    state: { doc },
    isDestroyed: false,
    on,
    off,
    emit,
    listenerCount: (event: string) => listeners.get(event)?.size ?? 0,
    view: { nodeDOM: (pos: number) => domByPos?.get(pos) ?? null },
  }
}

function createDeps(overrides: Partial<AppInteractionsDeps> = {}): AppInteractionsDeps {
  return {
    setEditorReady: vi.fn(),
    setNotice: vi.fn(),
    setPrompt: vi.fn(),
    setGuard: vi.fn(),
    setTocItems: vi.fn(),
    setActiveHeadingId: vi.fn(),
    setError: vi.fn(),
    setMenu: vi.fn(),
    editorRef: { current: null },
    scrollRef: { current: null },
    loadedTabIdRef: { current: null },
    guardResolveRef: { current: null },
    noticeTimerRef: { current: null },
    storageAlertedRef: { current: false },
    promptResolveRef: { current: null },
    lastSelectedDirRef: { current: null },
    externalPromptRef: { current: null },
    bootReadyRef: { current: false },
    pendingOpensRef: { current: [] },
    tabsRef: { current: [] },
    activeTabIdRef: { current: null },
    contentRef: { current: new Map() },
    editVersionRef: { current: new Map() },
    commitTabs: vi.fn(),
    setActiveTabId: vi.fn(),
    getTab: () => undefined,
    findTabByPath: () => undefined,
    updateTab: vi.fn(),
    activeTabId: null,
    scheduleSave: vi.fn(),
    cancelPendingSave: vi.fn(),
    suspendAutoSave: vi.fn(),
    resumeAutoSave: vi.fn(),
    discardTabChanges: vi.fn(),
    saveTabOrDraft: vi.fn(async () => true),
    settleAutoSave: vi.fn(() => true),
    hideExternalPrompt: vi.fn(),
    resolveExternalChange: vi.fn(async () => {}),
    activateTab: vi.fn(async () => true),
    editorReady: false,
    menu: null,
    tocItems: [],
    ...overrides,
  }
}

function Harness({
  deps,
  apiRef,
}: {
  deps: AppInteractionsDeps
  apiRef: MutableRefObject<AppInteractions | null>
}) {
  const api = useAppInteractions(deps)
  useEffect(() => {
    apiRef.current = api
  })
  return null
}

let host: HTMLElement
let root: ReturnType<typeof createRoot>
let apiRef: MutableRefObject<AppInteractions | null>

async function mount(deps: AppInteractionsDeps) {
  await act(async () => {
    root.render(<Harness deps={deps} apiRef={apiRef} />)
  })
  await act(async () => {})
}

beforeEach(() => {
  ;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  ;(window as unknown as { requestAnimationFrame: (cb: () => void) => number }).requestAnimationFrame =
    (() => 0) as unknown as (cb: () => void) => number
  document.body.innerHTML = ''
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  apiRef = { current: null }
})

afterEach(async () => {
  await act(async () => {
    root.unmount()
  })
})

describe('useAppInteractions TOC（P-7）', () => {
  it('文档含空标题时，按 heading 位置（pos）跳到正确标题而非按下标错位', async () => {
    // 空标题在 pos 0（extractToc 跳过），真实标题在 pos 2
    const doc = schema.nodes.doc.create(null, [
      schema.nodes.heading.create({ level: 1 }, null),
      schema.nodes.heading.create({ level: 1 }, schema.text('真实标题')),
    ])
    const container = document.createElement('div')
    container.className = 'mdp-editor'
    const pm = document.createElement('div')
    pm.className = 'ProseMirror'
    const emptyEl = document.createElement('h1')
    const realEl = document.createElement('h1')
    realEl.textContent = '真实标题'
    pm.append(emptyEl, realEl)
    container.append(pm)
    document.body.append(container)
    const emptyScroll = vi.fn()
    const realScroll = vi.fn()
    emptyEl.scrollIntoView = emptyScroll
    realEl.scrollIntoView = realScroll

    const editor = createFakeEditor(
      doc,
      new Map<number, Element>([
        [0, emptyEl],
        [2, realEl],
      ]),
    )
    const handle: TiptapEditorHandle = {
      getEditor: () => editor as unknown as Editor,
      loadContent: () => 'ok',
      getSelection: () => null,
    }
    const deps = createDeps({ editorRef: { current: handle } })
    await mount(deps)

    const toc = extractToc(editor as unknown as Editor)
    expect(toc.map((item) => item.text)).toEqual(['真实标题'])
    expect(toc[0].id.startsWith('h-2-')).toBe(true)

    await act(async () => {
      apiRef.current!.handleTocJump(toc[0].id, 1)
    })
    // 旧实现按下标取 DOM 全量 h1~h4 的第 0 个（空标题），会跳到 emptyEl
    expect(realScroll).toHaveBeenCalledTimes(1)
    expect(realScroll).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' })
    expect(emptyScroll).not.toHaveBeenCalled()
    expect(deps.setActiveHeadingId).toHaveBeenCalledWith(toc[0].id)
  })

  it('update 监听随实例销毁 / 重建解绑，StrictMode 双实例不累积', async () => {
    const doc = schema.nodes.doc.create(null, [
      schema.nodes.heading.create({ level: 1 }, schema.text('标题')),
    ])
    const editorA = createFakeEditor(doc)
    const editorB = createFakeEditor(doc)
    let live: FakeEditor = editorA
    const handle: TiptapEditorHandle = {
      getEditor: () => live as unknown as Editor,
      loadContent: () => 'ok',
      getSelection: () => null,
    }
    const deps = createDeps({ editorRef: { current: handle } })
    await mount(deps)

    await act(async () => {
      apiRef.current!.onEditorReady(editorA as unknown as Editor)
    })
    expect(editorA.listenerCount('update')).toBe(1)
    expect(editorA.on).toHaveBeenCalledWith('destroy', expect.any(Function))
    const firstHandler = editorA.on.mock.calls.find(([event]) => event === 'update')![1]

    // update 仍会重扫 TOC
    vi.mocked(deps.setTocItems).mockClear()
    act(() => {
      editorA.emit('update')
    })
    expect(deps.setTocItems).toHaveBeenCalledWith(extractToc(editorA as unknown as Editor))

    // 同一实例再次就绪：先解绑旧监听再挂新监听，不累积
    await act(async () => {
      apiRef.current!.onEditorReady(editorA as unknown as Editor)
    })
    expect(editorA.listenerCount('update')).toBe(1)
    expect(editorA.off).toHaveBeenCalledWith('update', firstHandler)

    // 实例重建（StrictMode 活实例切换）：旧实例解绑，新实例只挂一个
    live = editorB
    await act(async () => {
      apiRef.current!.onEditorReady(editorB as unknown as Editor)
    })
    expect(editorA.listenerCount('update')).toBe(0)
    expect(editorB.listenerCount('update')).toBe(1)

    // 旧实例销毁不影响新实例
    act(() => {
      editorA.emit('destroy')
    })
    expect(editorB.listenerCount('update')).toBe(1)

    // 被丢弃的陈旧实例（非 handle 活实例）不挂任何监听
    const stale = createFakeEditor(doc)
    await act(async () => {
      apiRef.current!.onEditorReady(stale as unknown as Editor)
    })
    expect(stale.on).not.toHaveBeenCalled()

    // 新实例销毁：update 监听解绑
    act(() => {
      editorB.emit('destroy')
    })
    expect(editorB.listenerCount('update')).toBe(0)
  })
})
