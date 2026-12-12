// @vitest-environment happy-dom
import { act, StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const DIR = 'E:\\docs'
const FILES: Record<string, string> = {
  [`${DIR}\\a.md`]: '# A\n\nAAA',
  [`${DIR}\\b.md`]: '# B\n\nBBB',
  [`${DIR}\\c.md`]: '# C\n\nCCC',
  // 含本版本不支持的语法：载入后进入写盘保护
  [`${DIR}\\img.md`]: '# 封面\n\n![配图](cover.png)\n',
  // CRLF 行尾且以换行结尾：保存后风格必须保持
  [`${DIR}\\crlf.md`]: '# 回车\r\n\r\n正文\r\n',
}

/** 可变的会话恢复结果：getOpenTabs 返回它 */
let restore: {
  tabs: { path: string; title: string; active?: boolean }[]
  skipped: number
  activeTabPath: string | null
} = { tabs: [], skipped: 0, activeTabPath: null }
const written: Record<string, string> = {}
/** 可变的另存为结果与「目标是否已存在」结果 */
let saveTarget: string | null = null
let targetExists = false

vi.mock('./api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./api')>()
  return {
    ...actual,
    listWorkspaces: async () => [{ path: DIR, name: 'docs' }],
    scanDir: async () =>
      Object.keys(FILES).map((path) => ({ name: path.split('\\').pop(), path, isDir: false })),
    readFile: async (p: string) => {
      if (!(p in FILES)) throw new Error(`not found: ${p}`)
      return FILES[p]
    },
    writeFile: async (p: string, content: string) => {
      written[p] = content
    },
    takePendingOpenFile: async () => null,
    getOpenTabs: async () => restore,
    setOpenTabs: async () => {},
    pathExists: async () => targetExists,
    removeWorkspace: async () => [],
    listSystemFonts: async () => [],
    getEditorFontFamily: async () => null,
    getEditorContentWidthPercent: async () => null,
    exitApp: async () => {},
  }
})
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({ show: () => Promise.resolve() }),
}))
vi.mock('@tauri-apps/api/webview', () => ({
  getCurrentWebview: () => ({ onDragDropEvent: async () => () => {} }),
}))
vi.mock('@tauri-apps/api/event', () => ({
  listen: async () => () => {},
}))
vi.mock('@tauri-apps/plugin-dialog', () => ({
  open: async () => null,
  save: async () => saveTarget,
}))

import App from './App'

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

/** 只在本用例的容器内查询，避免读到其它用例残留的编辑器 */
function query<T extends HTMLElement = HTMLElement>(selector: string): T | null {
  return host.querySelector<T>(selector)
}

function clickRow(title: string) {
  const el = [...host.querySelectorAll('div')].find(
    (d) => d.getAttribute('title') === title,
  ) as HTMLElement | undefined
  if (!el) throw new Error(`tree row not found: ${title}`)
  el.click()
}

async function openFile(path: string) {
  await act(async () => {
    clickRow(path)
  })
  await settle()
}

const editorText = () => query('.ProseMirror')?.textContent ?? ''
const tabTitles = () =>
  [...host.querySelectorAll('[role=tab]')].map((t) => t.textContent ?? '')
const activeTitle = () => query('[role=tab][aria-selected=true]')?.textContent ?? null

beforeEach(() => {
  ;(window as unknown as { requestAnimationFrame: (cb: () => void) => number }).requestAnimationFrame =
    ((cb: () => void) => setTimeout(cb, 0)) as unknown as (cb: () => void) => number
  restore = { tabs: [], skipped: 0, activeTabPath: null }
  saveTarget = null
  targetExists = false
  for (const k of Object.keys(written)) delete written[k]
  document.body.innerHTML = ''
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  ;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
    true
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
  await act(async () => {
    clickRow(DIR)
  })
  await settle()
}

// 回归：StrictMode 下编辑器实例 ref 可能指向已销毁实例，导致切换标签后正文不变
it('依次打开多个文件，正文随当前标签变化', async () => {
  await mountApp()
  await openFile(`${DIR}\\a.md`)
  expect(editorText()).toBe('AAAA')
  // 编辑器以空白构造后再载入正文：载入不能被当成用户输入，刚打开的文件不应是未保存状态
  expect(host.querySelector('[title="有未保存改动"]')).toBeNull()
  expect(host.querySelector('[title="已保存"]')).not.toBeNull()
  await openFile(`${DIR}\\b.md`)
  expect(tabTitles()).toEqual(['a.md', 'b.md'])
  expect(activeTitle()).toContain('b.md')
  expect(editorText()).toBe('BBBB')
  await openFile(`${DIR}\\c.md`)
  expect(editorText()).toBe('CCCC')
  await openFile(`${DIR}\\a.md`)
  expect(editorText()).toBe('AAAA')
  await openFile(`${DIR}\\b.md`)
  expect(editorText()).toBe('BBBB')
})

it('点击标签切换：正文随之切换', async () => {
  await mountApp()
  await openFile(`${DIR}\\a.md`)
  await openFile(`${DIR}\\b.md`)
  const firstTab = host.querySelectorAll<HTMLElement>('[role=tab]')[0]
  await act(async () => {
    firstTab!.querySelector('button')!.click()
  })
  await settle()
  expect(activeTitle()).toContain('a.md')
  expect(editorText()).toBe('AAAA')
})

it('重启恢复多个标签并定位到上次的当前标签', async () => {
  restore = {
    tabs: [
      { path: `${DIR}\\a.md`, title: 'a.md' },
      { path: `${DIR}\\b.md`, title: 'b.md' },
    ],
    skipped: 0,
    activeTabPath: `${DIR}\\b.md`,
  }
  await mountApp()
  expect(tabTitles()).toEqual(['a.md', 'b.md'])
  expect(activeTitle()).toContain('b.md')
  expect(editorText()).toBe('BBBB')
})

it('编辑当前标签：防抖后自动保存到该标签的文件', async () => {
  await mountApp()
  await openFile(`${DIR}\\a.md`)
  await openFile(`${DIR}\\b.md`)
  const pm = query<HTMLElement>('.ProseMirror')!
  // happy-dom 没有 execCommand：直接改 DOM，由 ProseMirror 的 MutationObserver 读回并生成输入事务
  await act(async () => {
    pm.querySelector('p:last-child')!.appendChild(document.createTextNode('!'))
    await new Promise<void>((r) => setTimeout(r, 700))
  })
  await settle()
  expect(editorText()).toBe('BBBB!')
  expect(written[`${DIR}\\b.md`]).toBe('# B\n\nBBB!')
  expect(written[`${DIR}\\a.md`]).toBeUndefined()
})

// 回归：含不支持语法的文件，一次普通编辑不能把原文里的语法改写掉
it('受保护文件编辑后不触发自动写盘，并给出状态提示', async () => {
  await mountApp()
  await openFile(`${DIR}\\img.md`)
  const banner = query('[role=status]')
  expect(banner?.textContent).toContain('已暂停自动保存')
  const pm = query<HTMLElement>('.ProseMirror')!
  // 图片现在显示为纯文本占位徽章：向最后一个块追加文字，不依赖具体的段落结构
  await act(async () => {
    pm.lastElementChild!.appendChild(document.createTextNode('!'))
    await new Promise<void>((r) => setTimeout(r, 700))
  })
  await settle()
  expect(editorText()).toBe('封面[图: 配图 | cover.png]!')
  expect(written[`${DIR}\\img.md`]).toBeUndefined()
  // 切换标签触发的 flushPendingSave 同样不会写盘
  await openFile(`${DIR}\\a.md`)
  await openFile(`${DIR}\\img.md`)
  expect(written[`${DIR}\\img.md`]).toBeUndefined()
})

// 回归：受保护标签走「另存为」且目标仍是原文件时，写入的是被清洗过的内容，必须先确认覆盖
it('受保护文件另存为回原文件时需要覆盖确认', async () => {
  await mountApp()
  await openFile(`${DIR}\\img.md`)
  saveTarget = `${DIR}\\img.md`
  targetExists = true
  const saveCopy = [...host.querySelectorAll('button')].find(
    (b) => b.textContent === '另存为副本…',
  ) as HTMLElement | undefined
  expect(saveCopy).toBeDefined()
  await act(async () => {
    saveCopy!.click()
  })
  await settle()
  expect(host.textContent).toContain('覆盖已有文件？')
  expect(written[`${DIR}\\img.md`]).toBeUndefined()
  const overwrite = [...host.querySelectorAll('button')].find(
    (b) => b.textContent === '覆盖',
  ) as HTMLElement | undefined
  await act(async () => {
    overwrite!.click()
  })
  await settle()
  // 未编辑过的标签保存的是原始文本（含图片语法），不会因降级显示而丢失内容
  expect(written[`${DIR}\\img.md`]).toBe(FILES[`${DIR}\\img.md`])
})

// 回归：编辑器统一输出 \n，不能因此把 CRLF 文件整体改写成 LF、或丢掉末尾换行
it('CRLF 文件保存后行尾风格与末尾换行保持不变', async () => {
  await mountApp()
  await openFile(`${DIR}\\crlf.md`)
  const pm = query<HTMLElement>('.ProseMirror')!
  await act(async () => {
    pm.querySelector('p:last-of-type')!.appendChild(document.createTextNode('!'))
    await new Promise<void>((r) => setTimeout(r, 700))
  })
  await settle()
  expect(written[`${DIR}\\crlf.md`]).toBe('# 回车\r\n\r\n正文!\r\n')
})
