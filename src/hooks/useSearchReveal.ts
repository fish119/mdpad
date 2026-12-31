import { useRef } from 'react'
import type { MutableRefObject } from 'react'
import type { PendingSearchReveal, Tab } from '../types'
import type { TiptapEditorHandle } from '../components/TiptapEditor'
import { countMatchesBeforeLine, findNthMatchRange } from '../utils/matchLocate'

export interface SearchRevealDeps {
  editorRef: MutableRefObject<TiptapEditorHandle | null>
  activeTabIdRef: MutableRefObject<string | null>
  loadedTabIdRef: MutableRefObject<string | null>
  contentRef: MutableRefObject<Map<string, string>>
  findTabByPath: (path: string) => Tab | undefined
}

export interface SearchRevealApi {
  revealSearchHit: (
    path: string,
    line: number,
    query: string,
    openFile: (path: string) => void | Promise<void>,
  ) => void
  consumePendingReveal: () => void
}

/** 搜索命中定位：目标标签激活且已载入时立即定位，否则暂存待标签载入后由 consumePendingReveal 执行 */
export function useSearchReveal(deps: SearchRevealDeps): SearchRevealApi {
  const { editorRef, activeTabIdRef, loadedTabIdRef, contentRef, findTabByPath } = deps
  const pendingRef = useRef<PendingSearchReveal | null>(null)

  function locate(tab: Tab, line: number, query: string) {
    const ed = editorRef.current?.getEditor()
    if (!ed || ed.isDestroyed) return
    // 定位要数清目标行之前有几处匹配：正文必须包含最近一次按键
    editorRef.current?.flushMarkdown()
    const md = contentRef.current.get(tab.id) ?? tab.lastSavedContent
    const before = countMatchesBeforeLine(md, query, line)
    if (before < 0) return
    const range = findNthMatchRange(ed.state.doc, query, before + 1)
    if (!range) return
    ed.chain().focus().setTextSelection(range).run()
    const dom = ed.view.domAtPos(range.from)
    const el = dom.node instanceof HTMLElement ? dom.node : dom.node.parentElement
    if (!el) return
    el.scrollIntoView({ behavior: 'smooth', block: 'center' })
    el.style.transition = 'background 0.4s'
    el.style.background = '#fef3c7'
    window.setTimeout(() => { el.style.background = '' }, 600)
  }

  function revealSearchHit(
    path: string,
    line: number,
    query: string,
    openFile: (path: string) => void | Promise<void>,
  ) {
    const tab = findTabByPath(path)
    const ed = editorRef.current?.getEditor() ?? null
    if (
      tab &&
      activeTabIdRef.current === tab.id &&
      loadedTabIdRef.current === tab.id &&
      ed !== null &&
      !ed.isDestroyed
    ) {
      locate(tab, line, query)
      return
    }
    pendingRef.current = { path, line, query }
    void openFile(path)
  }

  function consumePendingReveal() {
    const pending = pendingRef.current
    if (!pending) return
    const tab = findTabByPath(pending.path)
    if (!tab || activeTabIdRef.current !== tab.id) {
      pendingRef.current = null
      return
    }
    if (loadedTabIdRef.current !== tab.id) return
    pendingRef.current = null
    locate(tab, pending.line, pending.query)
  }

  return { revealSearchHit, consumePendingReveal }
}
