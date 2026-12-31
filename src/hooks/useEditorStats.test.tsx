// @vitest-environment happy-dom
import { act, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TiptapEditor, type TiptapEditorHandle } from '../components/TiptapEditor'
import { countChars, countLines, countWords } from '../utils/textStats'
import { FULL_STATS_DELAY_MS, useEditorStats, type EditorStats } from './useEditorStats'

const INITIAL_MD = '# 标题\n\nHello world 你好'

let latest: EditorStats | null = null
let editorRef: { current: TiptapEditorHandle | null }

function Probe() {
  const handleRef = useRef<TiptapEditorHandle | null>(null)
  const [activeTabId, setActiveTabId] = useState<string | null>(null)
  editorRef = handleRef
  latest = useEditorStats({ editorRef: handleRef, activeTabId, editorMounted: true })
  // 编辑器挂载后再订阅：与 EditorPane 中 activeTabId 在实例就绪后变化的时序一致
  useEffect(() => {
    setActiveTabId('tab')
  }, [])
  return (
    <TiptapEditor
      ref={handleRef}
      initialContent={INITIAL_MD}
      onReady={() => {}}
      onChange={() => {}}
      onLoadError={() => {}}
      fontSize={16}
      onFontSizeChange={() => {}}
    />
  )
}

let host: HTMLElement
let root: ReturnType<typeof createRoot>

beforeEach(() => {
  ;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  document.body.innerHTML = ''
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  latest = null
})

afterEach(async () => {
  vi.useRealTimers()
  await act(async () => {
    root.unmount()
  })
})

async function mount() {
  await act(async () => {
    root.render(<Probe />)
  })
}

const editor = () => editorRef.current!.getEditor()!
const advance = (ms: number) =>
  act(async () => {
    vi.advanceTimersByTime(ms)
  })
/** 用真实时间等待：首次统计的定时器在挂载时以真实时钟排定 */
const waitReal = (ms: number) =>
  act(async () => {
    await new Promise<void>((resolve) => setTimeout(resolve, ms))
  })

it('首次统计在停顿后计算一次；连续输入的同步路径不序列化全文，停顿后才重算', async () => {
  await mount()
  const serialize = vi.spyOn(editor(), 'getMarkdown')
  expect(latest).toBeNull()

  await waitReal(FULL_STATS_DELAY_MS / 2)
  expect(serialize).not.toHaveBeenCalled()
  expect(latest).toBeNull()
  await waitReal(FULL_STATS_DELAY_MS)
  expect(serialize).toHaveBeenCalledTimes(1)
  const text = editor().state.doc.textContent
  expect(latest).toEqual({
    words: countWords(text),
    chars: countChars(text),
    lines: countLines(INITIAL_MD),
    line: 1,
    column: 1,
    selected: 0,
  })
  vi.useFakeTimers()

  // 输入：同步路径只登记，不序列化
  act(() => {
    editor().commands.focus('end')
    editor().commands.insertContent(' 新词')
  })
  expect(serialize).toHaveBeenCalledTimes(1)

  // 继续输入会重新计时：距上一次输入不足去抖时长时不重算
  await advance(FULL_STATS_DELAY_MS - 50)
  act(() => {
    editor().commands.insertContent(' 再加')
  })
  await advance(FULL_STATS_DELAY_MS - 1)
  expect(serialize).toHaveBeenCalledTimes(1)
  await advance(1)
  expect(serialize).toHaveBeenCalledTimes(2)
  expect(latest!.words).toBe(countWords(editor().state.doc.textContent))
})

it('移动光标立即刷新行列与选中字数，不触发序列化，也不重算全篇统计', async () => {
  await mount()
  const serialize = vi.spyOn(editor(), 'getMarkdown')
  await waitReal(FULL_STATS_DELAY_MS * 2)
  expect(serialize).toHaveBeenCalledTimes(1)
  const full = latest!
  vi.useFakeTimers()

  act(() => {
    editor().commands.setTextSelection(2)
  })
  expect(latest!.line).toBe(1)
  expect(latest!.column).toBe(2)
  expect(latest!.words).toBe(full.words)
  expect(latest!.chars).toBe(full.chars)
  expect(latest!.lines).toBe(full.lines)

  act(() => {
    editor().commands.setTextSelection({ from: 1, to: 3 })
  })
  expect(latest!.selected).toBe(2)
  await advance(FULL_STATS_DELAY_MS * 2)
  expect(serialize).toHaveBeenCalledTimes(1)
})

it('程序化替换文档（不触发 update）后按新文档重新计算：空文档回到 null', async () => {
  await mount()
  await waitReal(FULL_STATS_DELAY_MS * 2)
  expect(latest).not.toBeNull()
  const serialize = vi.spyOn(editor(), 'getMarkdown')
  vi.useFakeTimers()

  await act(async () => {
    editorRef.current!.loadContent('', null)
  })
  // 替换文档的同步路径不做全文处理
  expect(serialize).not.toHaveBeenCalled()
  await advance(FULL_STATS_DELAY_MS - 1)
  expect(latest).not.toBeNull()
  await advance(1)
  expect(latest).toBeNull()

  await act(async () => {
    editorRef.current!.loadContent('# 新文档\n\n第二段', null)
  })
  await advance(FULL_STATS_DELAY_MS)
  expect(serialize).toHaveBeenCalledTimes(1)
  expect(latest!.lines).toBe(3)
  expect(latest!.words).toBe(countWords(editor().state.doc.textContent))
})
