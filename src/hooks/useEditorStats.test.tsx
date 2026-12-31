// @vitest-environment happy-dom
import { act, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TiptapEditor, type TiptapEditorHandle } from '../components/TiptapEditor'
import { countChars, countLines, countWords } from '../utils/textStats'
import { docTextForStats, loadIntoEditor } from '../utils/tiptapDoc'
import { FULL_STATS_DELAY_MS, useEditorStats, type EditorStats } from './useEditorStats'

const INITIAL_MD = '# 标题\n\nHello world 你好'

let latest: EditorStats | null = null
let editorRef: { current: TiptapEditorHandle | null }
let showDeferredEditor: (() => void) | null = null
let setDeferredActiveTab: ((id: string | null) => void) | null = null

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

/** 标签先激活、编辑器实例稍后才挂载的时序（启动恢复 / 首次打开文件） */
function DeferredProbe() {
  const handleRef = useRef<TiptapEditorHandle | null>(null)
  const [activeTabId, setActiveTabId] = useState<string | null>(null)
  const [editorVisible, setEditorVisible] = useState(false)
  const [readyTick, setReadyTick] = useState(0)
  editorRef = handleRef
  setDeferredActiveTab = setActiveTabId
  showDeferredEditor = () => setEditorVisible(true)
  latest = useEditorStats({
    editorRef: handleRef,
    activeTabId,
    editorMounted: true,
    editorReadyTick: readyTick,
  })
  useEffect(() => {
    setActiveTabId('tab')
  }, [])
  return editorVisible ? (
    <TiptapEditor
      ref={handleRef}
      initialContent={INITIAL_MD}
      onReady={() => setReadyTick((n) => n + 1)}
      onChange={() => {}}
      onLoadError={() => {}}
      fontSize={16}
      onFontSizeChange={() => {}}
    />
  ) : null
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
  showDeferredEditor = null
  setDeferredActiveTab = null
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

async function mountDeferred() {
  await act(async () => {
    root.render(<DeferredProbe />)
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
  const text = docTextForStats(editor().state.doc)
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
  expect(latest!.words).toBe(countWords(docTextForStats(editor().state.doc)))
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
  expect(latest!.words).toBe(countWords(docTextForStats(editor().state.doc)))
})

it('loadIntoEditor 同步路径不调用 getMarkdown，延迟后只计算一次全文统计', async () => {
  await mount()
  await waitReal(FULL_STATS_DELAY_MS * 2)
  expect(latest).not.toBeNull()
  expect(latest!.lines).toBe(countLines(INITIAL_MD))
  const before = latest!
  const ed = editor()
  const serialize = vi.spyOn(ed, 'getMarkdown')
  vi.useFakeTimers()

  const nextMd = '# 直接载入\n\n第一段\n\n第二段'
  await act(async () => {
    expect(loadIntoEditor(ed, nextMd, null)).toBe('ok')
  })
  // 载入的同步路径：既不序列化全文，也不计算/发布新的全文统计
  expect(serialize).not.toHaveBeenCalled()
  expect(latest).toBe(before)

  await advance(FULL_STATS_DELAY_MS - 1)
  expect(serialize).not.toHaveBeenCalled()
  expect(latest).toBe(before)
  await advance(1)
  expect(serialize).toHaveBeenCalledTimes(1)
  expect(latest!.lines).toBe(countLines(nextMd))
  expect(latest!.words).toBe(countWords(docTextForStats(ed.state.doc)))
  expect(latest!.chars).toBe(countChars(docTextForStats(ed.state.doc)))
  // 之后不再重复计算
  await advance(FULL_STATS_DELAY_MS * 3)
  expect(serialize).toHaveBeenCalledTimes(1)
})

it('编辑器句柄 loadContent 同步路径不调用 getMarkdown，延迟后只计算一次全文统计', async () => {
  await mount()
  await waitReal(FULL_STATS_DELAY_MS * 2)
  expect(latest).not.toBeNull()
  expect(latest!.lines).toBe(countLines(INITIAL_MD))
  const before = latest!
  const serialize = vi.spyOn(editor(), 'getMarkdown')
  vi.useFakeTimers()

  const nextMd = '# 切换文档\n\n第一段\n\n第二段\n\n第三段'
  await act(async () => {
    expect(editorRef.current!.loadContent(nextMd, null)).toBe('ok')
  })
  expect(serialize).not.toHaveBeenCalled()
  expect(latest).toBe(before)

  await advance(FULL_STATS_DELAY_MS - 1)
  expect(serialize).not.toHaveBeenCalled()
  expect(latest).toBe(before)
  await advance(1)
  expect(serialize).toHaveBeenCalledTimes(1)
  expect(latest!.lines).toBe(countLines(nextMd))
  expect(latest!.words).toBe(countWords(docTextForStats(editor().state.doc)))
  await advance(FULL_STATS_DELAY_MS * 3)
  expect(serialize).toHaveBeenCalledTimes(1)
})

it('降级载入复用同一份 Markdown 解析结果，不重复解析全文', async () => {
  await mount()
  await waitReal(FULL_STATS_DELAY_MS * 2)
  const ed = editor()
  const parse = vi.spyOn(ed.markdown!, 'parse').mockImplementation(() => ({
    type: 'doc',
    content: [
      { type: 'unknownNodeX' },
      { type: 'paragraph', content: [{ type: 'text', text: '正文' }] },
    ],
  }))
  vi.useFakeTimers()
  await act(async () => {
    expect(editorRef.current!.loadContent('# 降级\n\n正文\n', null)).toBe('degraded')
  })
  expect(parse).toHaveBeenCalledTimes(1)
  expect(ed.state.doc.textContent).toBe('正文')
  parse.mockRestore()
  await advance(FULL_STATS_DELAY_MS * 2)
})

it('编辑器实例晚于标签激活才挂载时，就绪后自动订阅并在延迟回调中只计算一次', async () => {
  await mountDeferred()
  expect(editorRef.current).toBeNull()
  expect(latest).toBeNull()
  // 编辑器尚未挂载：等待也不会产生统计
  await waitReal(60)
  expect(latest).toBeNull()

  await act(async () => {
    showDeferredEditor!()
  })
  // 挂载瞬间不同步计算
  expect(latest).toBeNull()
  const serialize = vi.spyOn(editor(), 'getMarkdown')

  // 等 onReady（setTimeout 0）触发重新订阅后，统计在 200ms 延迟回调中完成
  const start = Date.now()
  while (latest === null && Date.now() - start < 1500) await waitReal(10)
  expect(latest).not.toBeNull()
  expect(serialize).toHaveBeenCalledTimes(1)
  const text = docTextForStats(editor().state.doc)
  expect(latest).toEqual({
    words: countWords(text),
    chars: countChars(text),
    lines: countLines(INITIAL_MD),
    line: 1,
    column: 1,
    selected: 0,
  })
  // 同一文档版本不再重复计算
  await waitReal(FULL_STATS_DELAY_MS * 2)
  expect(serialize).toHaveBeenCalledTimes(1)

  // 没有活动标签时不显示统计
  await act(async () => {
    setDeferredActiveTab!(null)
  })
  expect(latest).toBeNull()
})

it('软换行与硬换行得到相同统计，硬换行两侧的英文词与数字分开计数', async () => {
  await mount()
  await waitReal(FULL_STATS_DELAY_MS * 2)
  const soft = [
    '第一行正文',
    '第二行正文包含 ZEBRA7731',
    '第三行正文SMOKE-C1SMOKE-C2SMOKE-ASMOKE-SRC',
    'EXTERNAL-EDIT-1',
  ].join('\n')
  const hard = soft.replace(/\n/g, '  \n')
  vi.useFakeTimers()

  await act(async () => {
    expect(editorRef.current!.loadContent(soft, null)).toBe('ok')
  })
  await advance(FULL_STATS_DELAY_MS)
  const softStats = latest!
  expect(softStats.words).toBe(20)

  await act(async () => {
    expect(editorRef.current!.loadContent(hard, null)).toBe('ok')
  })
  await advance(FULL_STATS_DELAY_MS)
  const hardStats = latest!
  expect(hardStats.words).toBe(20)
  expect(hardStats.words).toBe(softStats.words)
  expect(hardStats.chars).toBe(softStats.chars)
  expect(hardStats.lines).toBe(softStats.lines)
  expect(hardStats.lines).toBe(4)
})

it('不含硬换行的文档（含图片原子节点）统计与修复前口径一致', async () => {
  await mount()
  await waitReal(FULL_STATS_DELAY_MS * 2)
  vi.useFakeTimers()
  const md = '# 封面\n\n![配图](cover.png)\n\n正文'

  await act(async () => {
    expect(editorRef.current!.loadContent(md, null)).toBe('ok')
  })
  await advance(FULL_STATS_DELAY_MS)
  const ed = editor()
  const oldText = ed.state.doc.textContent
  expect(oldText).not.toContain('配图')
  expect(latest!.words).toBe(countWords(oldText))
  expect(latest!.chars).toBe(countChars(oldText))
  expect(latest!.lines).toBe(countLines(md))
})
