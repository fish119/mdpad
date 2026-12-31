// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Schema, type Node as PMNode } from '@tiptap/pm/model'
import type { Tab } from '../types'
import type { TiptapEditorHandle } from '../components/TiptapEditor'
import { useSearchReveal, type SearchRevealApi, type SearchRevealDeps } from './useSearchReveal'
const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { content: 'inline*', group: 'block' },
    text: { group: 'inline' },
  },
  marks: {},
})
function docOf(...texts: string[]) {
  return schema.node('doc', null, texts.map((text) => schema.node('paragraph', null, [schema.text(text)])))
}
function makeTab(path: string, md: string, id = 'tab-1'): Tab {
  return { id, path, title: 'a.md', dirty: false, lastSavedContent: md, scrollTop: 0, selection: null,
    externalChange: null, unsupportedReason: null, lineEnding: '\n', trailingNewline: false }
}
function makeEditor(doc: PMNode) {
  const selected: unknown[] = []
  const element = document.createElement('p')
  const textNode = document.createTextNode('x')
  element.appendChild(textNode)
  const scrollSpy = vi.fn()
  element.scrollIntoView = scrollSpy
  const chain = {
    focus: () => chain,
    setTextSelection: (range: unknown) => { selected.push(range); return chain },
    run: vi.fn(() => true),
  }
  const editor = { isDestroyed: false, state: { doc }, chain: () => chain, view: { domAtPos: () => ({ node: textNode, offset: 0 }) } }
  const handle = {
    getEditor: () => editor,
    loadContent: () => 'ok',
    getSelection: () => null,
    flushMarkdown: () => false,
  }
  return { handle: handle as unknown as TiptapEditorHandle, selected, scrollSpy, element }
}
function Probe({ deps, apiRef }: { deps: SearchRevealDeps; apiRef: { current: SearchRevealApi | null } }) {
  apiRef.current = useSearchReveal(deps)
  return null
}
let host: HTMLElement
let root: ReturnType<typeof createRoot>
async function mount(deps: SearchRevealDeps) {
  const apiRef: { current: SearchRevealApi | null } = { current: null }
  await act(async () => { root.render(<Probe deps={deps} apiRef={apiRef} />) })
  return apiRef
}
beforeEach(() => {
  ;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  document.body.innerHTML = ''
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host)
})
afterEach(async () => {
  await act(async () => { root.unmount() })
})
describe('useSearchReveal', () => {
  it('目标标签已激活且已载入时立即定位第 k 处匹配并滚动到中部', async () => {
    const md = 'aaa\naaa\nBBB\naaa'
    const tab = makeTab('C:\\ws\\a.md', md)
    const editor = makeEditor(docOf('aaa', 'aaa', 'BBB', 'aaa'))
    const deps: SearchRevealDeps = {
      editorRef: { current: editor.handle }, activeTabIdRef: { current: tab.id }, loadedTabIdRef: { current: tab.id },
      contentRef: { current: new Map([[tab.id, md]]) },
      findTabByPath: (path) => (path === 'C:\\ws\\a.md' ? tab : undefined),
    }
    const apiRef = await mount(deps)
    const openFile = vi.fn()
    act(() => { apiRef.current!.revealSearchHit('C:\\ws\\a.md', 4, 'AAA', openFile) })
    // 前 3 行 2 处 aaa → k=3；文档第 4 段文本起始 pos 16 → {16, 19}
    expect(editor.selected).toEqual([{ from: 16, to: 19 }])
    expect(editor.scrollSpy).toHaveBeenCalledWith({ behavior: 'smooth', block: 'center' })
    expect(editor.element.style.background).not.toBe('')
    expect(openFile).not.toHaveBeenCalled()
  })
  it('未激活 / 未载入时记待定位并打开；载入后 consume 执行定位并清空待定位项', async () => {
    const md = 'aaa\naaa'
    const tab = makeTab('C:\\ws\\a.md', md)
    const other = makeTab('C:\\ws\\b.md', 'aaa', 'tab-2')
    const editor = makeEditor(docOf('aaa', 'aaa'))
    const activeTabIdRef = { current: other.id as string | null }
    const loadedTabIdRef = { current: other.id as string | null }
    const contentRef = { current: new Map([[tab.id, md]]) }
    const tabs = [tab, other]
    const deps: SearchRevealDeps = {
      editorRef: { current: editor.handle }, activeTabIdRef, loadedTabIdRef, contentRef,
      findTabByPath: (path) => tabs.find((t) => t.path === path),
    }
    const apiRef = await mount(deps)
    const openFile = vi.fn()
    // 1) 目标未激活 / 未载入：记待定位并调用 openFile，编辑器尚未定位
    act(() => { apiRef.current!.revealSearchHit('C:\\ws\\a.md', 2, 'aaa', openFile) })
    expect(openFile).toHaveBeenCalledWith('C:\\ws\\a.md')
    expect(editor.selected).toEqual([])
    // 2) 目标标签成为当前载入标签
    activeTabIdRef.current = tab.id
    loadedTabIdRef.current = tab.id
    // 3) consume 执行定位：md 第 2 行之前（第 1 行）有 1 处 aaa → k=2；
    //    doc 第 2 段文本起始 pos 6 → {6, 9}
    act(() => { apiRef.current!.consumePendingReveal() })
    expect(editor.selected).toEqual([{ from: 6, to: 9 }])
    // 待定位项已清空：再次 consume 不重复定位
    act(() => { apiRef.current!.consumePendingReveal() })
    expect(editor.selected).toHaveLength(1)
    // 激活标签路径不符时丢弃：把激活标签指回 other，重新记下待定位项后 consume
    activeTabIdRef.current = other.id
    loadedTabIdRef.current = other.id
    act(() => { apiRef.current!.revealSearchHit('C:\\ws\\a.md', 2, 'aaa', openFile) })
    expect(editor.selected).toHaveLength(1)
    act(() => { apiRef.current!.consumePendingReveal() })
    // 丢弃后即使目标标签成为当前载入标签也不再定位
    activeTabIdRef.current = tab.id
    loadedTabIdRef.current = tab.id
    act(() => { apiRef.current!.consumePendingReveal() })
    expect(editor.selected).toHaveLength(1)
  })
  it('文档内无匹配时只打开不选中', async () => {
    const md = 'zzz\nzzz'
    const tab = makeTab('C:\\ws\\a.md', md)
    const editor = makeEditor(docOf('hello'))
    const deps: SearchRevealDeps = {
      editorRef: { current: editor.handle }, activeTabIdRef: { current: tab.id }, loadedTabIdRef: { current: tab.id },
      contentRef: { current: new Map([[tab.id, md]]) },
      findTabByPath: () => tab,
    }
    const apiRef = await mount(deps)
    const openFile = vi.fn()
    act(() => { apiRef.current!.revealSearchHit('C:\\ws\\a.md', 1, 'zzz', openFile) })
    expect(editor.selected).toEqual([])
    expect(editor.scrollSpy).not.toHaveBeenCalled()
  })
  it('定位前先 flushMarkdown：按包含最后一次按键的正文计算匹配序号', async () => {
    // 旧缓存里目标行之前只有 1 处匹配；flush 后最新正文有 2 处
    const stale = 'aaa\nBBB\naaa'
    const latest = 'aaa\naaa\naaa'
    const tab = makeTab('C:\\ws\\a.md', latest)
    const editor = makeEditor(docOf('aaa', 'aaa', 'aaa'))
    const contentRef = { current: new Map([[tab.id, stale]]) }
    const flushMarkdown = vi.fn(() => {
      contentRef.current.set(tab.id, latest)
      return true
    })
    editor.handle.flushMarkdown = flushMarkdown
    const deps: SearchRevealDeps = {
      editorRef: { current: editor.handle },
      activeTabIdRef: { current: tab.id },
      loadedTabIdRef: { current: tab.id },
      contentRef,
      findTabByPath: () => tab,
    }
    const apiRef = await mount(deps)
    act(() => {
      apiRef.current!.revealSearchHit('C:\\ws\\a.md', 3, 'aaa', vi.fn())
    })
    expect(flushMarkdown).toHaveBeenCalledTimes(1)
    // 用旧缓存会得到 k=2（第 2 段 {6,9}）；flush 后应为 k=3（第 3 段 {11,14}）
    expect(editor.selected).toEqual([{ from: 11, to: 14 }])
  })
})
