// @vitest-environment happy-dom
import { act, StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Schema, type Node as PMNode } from '@tiptap/pm/model'

const DIR = 'E:\\docs'
const RESTORED_PATH = `${DIR}\\a.md`
const RESTORED_MD = '# 恢复标题\n\n正文'

/**
 * 极简 schema：只提供 extractToc 依赖的 heading / paragraph / text。
 * 本用例要控制的是编辑器实例回调顺序，不需要真实的 Tiptap 内核。
 */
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

/** 把 `# 标题` 形式的 Markdown 转成文档，供假实例的 loadContent 使用 */
function docFromMarkdown(md: string): PMNode {
  const blocks: PMNode[] = []
  for (const block of md.split(/\n{2,}/)) {
    const text = block.trim()
    if (!text) continue
    const heading = /^(#{1,6})\s+(.*)$/.exec(text)
    if (heading) {
      const level = heading[1].length
      blocks.push(
        schema.nodes.heading.create({ level }, heading[2] ? schema.text(heading[2]) : null),
      )
    } else {
      blocks.push(schema.nodes.paragraph.create(null, schema.text(text)))
    }
  }
  return schema.nodes.doc.create(null, blocks)
}

const blankDoc = () => docFromMarkdown('')

interface FakeEditor {
  state: { doc: PMNode }
  isDestroyed: boolean
  on: (event: string, callback: () => void) => void
}

function createEditor(doc: PMNode): FakeEditor {
  return { state: { doc }, isDestroyed: false, on: () => {} }
}

/**
 * App 与假编辑器之间的桥：用例完全掌控 onReady 的触发时机与传入实例，
 * 复现「活实例先就绪 → 正文载入 → 陈旧空实例的 onReady 后到」这一真实时序。
 */
const bridge = vi.hoisted(() => ({
  onReady: null as ((editor: unknown) => void) | null,
  live: null as unknown,
  onFontSizeChange: null as ((size: number) => void) | null,
}))

/** 正文字号的启动读取结果，按用例改写 */
const fontSizeApi = vi.hoisted(() => ({ load: async (): Promise<number> => 16 }))

vi.mock('./components/TiptapEditor', async () => {
  const React = await import('react')
  return {
    TiptapEditor: React.forwardRef<unknown, { onReady: (editor: unknown) => void; onFontSizeChange: (size: number) => void }>(
      function FakeTiptapEditor(props, ref) {
        bridge.onReady = props.onReady
        bridge.onFontSizeChange = props.onFontSizeChange
        React.useImperativeHandle(ref, () => ({
          getEditor: () => bridge.live,
          // 程序化载入：把正文同步进活实例的文档，供 TOC 扫描
          loadContent: (md: string) => {
            ;(bridge.live as FakeEditor).state.doc = docFromMarkdown(md)
            return 'ok'
          },
          getSelection: () => null,
          flushMarkdown: () => false,
        }))
        return null
      },
    ),
  }
})

/** 会话恢复结果：getOpenTabs 返回它 */
let restore: {
  tabs: { path: string; title: string; active?: boolean }[]
  skipped: number
  activeTabPath: string | null
} = { tabs: [], skipped: 0, activeTabPath: null }

vi.mock('./api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./api')>()
  return {
    ...actual,
    listWorkspaces: async () => [{ path: DIR, name: 'docs' }],
    scanDir: async () => [{ name: 'a.md', path: RESTORED_PATH, isDir: false }],
    readFile: async (p: string) => {
      if (p === RESTORED_PATH) return RESTORED_MD
      throw new Error(`not found: ${p}`)
    },
    writeFile: async () => {},
    takePendingOpenFile: async () => null,
    getOpenTabs: async () => restore,
    setOpenTabs: async () => {},
    setWatchedFiles: async () => {},
    pathExists: async () => false,
    removeWorkspace: async () => [],
    listSystemFonts: async () => [],
    getEditorFontFamily: async () => null,
    getEditorContentWidthPercent: async () => null,
    getEditorFontSize: () => fontSizeApi.load(),
    setEditorFontSize: vi.fn(async (size: number) => size),
    getThemeMode: async () => 'system',
    getShowHidden: async () => false,
    exitApp: async () => {},
  }
})

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    show: () => Promise.resolve(),
    onCloseRequested: async () => () => {},
    destroy: async () => {},
  }),
}))
vi.mock('@tauri-apps/api/webview', () => ({
  getCurrentWebview: () => ({ onDragDropEvent: async () => () => {} }),
}))
vi.mock('@tauri-apps/api/event', () => ({ listen: async () => () => {} }))
vi.mock('@tauri-apps/plugin-dialog', () => ({
  open: vi.fn(async () => null),
  save: vi.fn(async () => null),
}))

import App from './App'
import { setEditorFontSize } from './api'

const tick = () => new Promise<void>((r) => setTimeout(r, 0))

/** 等待异步流程（读盘、lazy 加载编辑器 chunk）全部落地 */
async function settle() {
  for (let i = 0; i < 40; i++) {
    await act(async () => {
      await tick()
    })
  }
}

let host: HTMLElement
let root: ReturnType<typeof createRoot>

/** TOC 面板里每一项的标题文案 */
const tocTexts = () =>
  [...host.querySelectorAll('.toc-scroll button')].map((b) => b.getAttribute('title') ?? '')

beforeEach(() => {
  ;(window as unknown as { requestAnimationFrame: (cb: () => void) => number }).requestAnimationFrame =
    ((cb: () => void) => setTimeout(cb, 0)) as unknown as (cb: () => void) => number
  ;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  restore = {
    tabs: [{ path: RESTORED_PATH, title: 'a.md', active: true }],
    skipped: 0,
    activeTabPath: RESTORED_PATH,
  }
  bridge.onReady = null
  bridge.live = null
  bridge.onFontSizeChange = null
  fontSizeApi.load = async () => 16
  vi.mocked(setEditorFontSize).mockClear()
  localStorage.clear()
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

async function mountApp() {
  await act(async () => {
    root.render(
      <StrictMode>
        <App />
      </StrictMode>,
    )
  })
  await settle()
}

/**
 * 回归（v1.0.3 起存在）：dev 的 StrictMode 会创建两个编辑器实例，被丢弃实例的 create 异步晚到。
 * App 的 onEditorReady 若不校验实例身份，会用陈旧实例的空文档重扫 TOC，
 * 把恢复后刚算好的大纲覆盖成 []，且恢复载入不产生补偿事务，TOC 一直为空。
 */
it('恢复标签后收到陈旧实例的 onReady，TOC 不被空文档覆盖', async () => {
  await mountApp()
  expect(bridge.onReady).not.toBeNull()

  // 活实例先就绪：此时文档还是空的，正文由 App 随后经 loadContent 载入
  const live = createEditor(blankDoc())
  bridge.live = live
  await act(async () => {
    bridge.onReady!(live)
  })
  await settle()
  expect(tocTexts()).toEqual(['恢复标题'])

  // 陈旧实例（StrictMode 丢弃的那个）：空文档、尚未销毁，onReady 晚到
  const stale = createEditor(blankDoc())
  await act(async () => {
    bridge.onReady!(stale)
  })
  await settle()
  expect(tocTexts()).toEqual(['恢复标题'])
})

/** 应用根节点上的正文字号变量（px） */
const fontSizeVar = () =>
  (host.querySelector('.mdp-app') as HTMLElement | null)?.style.getPropertyValue('--editor-font-size') ?? ''

// v1.0.12：Ctrl+滚轮缩放的启动读取与持久化
it('启动时读取正文字号并写入编辑区 CSS 变量', async () => {
  fontSizeApi.load = async () => 20
  await mountApp()
  expect(fontSizeVar()).toBe('20px')
})

it('正文字号读取失败时按默认 16 处理，不作为启动错误提示', async () => {
  fontSizeApi.load = async () => {
    throw new Error('字号配置读取失败')
  }
  await mountApp()
  expect(fontSizeVar()).toBe('16px')
  expect(host.textContent).not.toContain('字号配置读取失败')
})

it('正文字号变化后防抖写入配置：连续调整只落盘一次，且写入最终值', async () => {
  await mountApp()
  expect(bridge.onFontSizeChange).not.toBeNull()
  vi.useFakeTimers()
  try {
    act(() => {
      for (const size of [17, 18, 19, 20]) bridge.onFontSizeChange!(size)
    })
    expect(setEditorFontSize).not.toHaveBeenCalled()
    act(() => {
      vi.advanceTimersByTime(399)
    })
    expect(setEditorFontSize).not.toHaveBeenCalled()
    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(setEditorFontSize).toHaveBeenCalledTimes(1)
    expect(setEditorFontSize).toHaveBeenCalledWith(20)
  } finally {
    vi.useRealTimers()
  }
})
