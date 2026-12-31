// @vitest-environment happy-dom
import { act, StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const DIR = 'E:\\docs'
const FILES: Record<string, string> = {
  [`${DIR}\\a.md`]: '# A\n\nAAA',
  [`${DIR}\\b.md`]: '# B\n\nBBB',
  [`${DIR}\\c.md`]: '# C\n\nCCC',
  // 含图片：解析为纯文本占位徽章，恢复无感自动保存
  [`${DIR}\\img.md`]: '# 封面\n\n![配图](cover.png)\n',
  // 解析降级样本：由用例内 mock 的未知节点驱动 degraded 分支
  [`${DIR}\\degraded.md`]: '# 降级\n\n正文\n',
  // CRLF 行尾且以换行结尾：保存后风格必须保持
  [`${DIR}\\crlf.md`]: '# 回车\r\n\r\n正文\r\n',
  // 硬换行（行尾两空格 + 换行）：词数统计不得把换行两侧英文拼成一个词
  [`${DIR}\\hard.md`]:
    '第一行正文  \n第二行正文包含 ZEBRA7731  \n第三行正文SMOKE-C1SMOKE-C2SMOKE-ASMOKE-SRC  \nEXTERNAL-EDIT-1',
}

/** 可变的会话恢复结果：getOpenTabs 返回它 */
let restore: {
  tabs: { path: string; title: string; active?: boolean }[]
  skipped: number
  activeTabPath: string | null
} = { tabs: [], skipped: 0, activeTabPath: null }
const written: Record<string, string> = {}
/** 捕获 App 订阅的 Tauri 事件回调，便于在用例里模拟退出等事件 */
const listeners: Record<string, (event: { payload: unknown }) => void> = {}
/** 可变的另存为结果与「目标是否已存在」结果 */
let saveTarget: string | null = null
let targetExists = false
/** 写盘失败开关 + 写盘发生时 destroy 已被调用的次数（用于断言「先落盘再销毁」） */
const fsState = vi.hoisted(() => ({ failWrite: false, destroyCallsAtWrite: -1, writeCalls: 0 }))
const openTabsCalls = vi.hoisted(
  () =>
    [] as {
      tabs: { path: string; title: string; active: boolean }[]
      activeTabPath: string | null
    }[],
)
const deleteCalls = vi.hoisted(() => [] as string[])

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
      if (fsState.failWrite) throw new Error('disk full')
      fsState.destroyCallsAtWrite = windowApi.destroy.mock.calls.length
      fsState.writeCalls += 1
      written[p] = content
    },
    takePendingOpenFile: async () => null,
    getOpenTabs: async () => restore,
    setOpenTabs: async (
      tabs: { path: string; title: string; active: boolean }[],
      activeTabPath: string | null,
    ) => {
      openTabsCalls.push({ tabs, activeTabPath })
    },
    deleteToTrash: async (path: string) => {
      deleteCalls.push(path)
    },
    setWatchedFiles: vi.fn(async () => {}),
    pathExists: async () => targetExists,
    removeWorkspace: async () => [],
    listSystemFonts: async () => [],
    getEditorFontFamily: async () => null,
    getEditorContentWidthPercent: async () => null,
    getEditorFontSize: async () => 16,
    getThemeMode: async () => 'system',
    getShowHidden: async () => false,
    exitApp: async () => {},
  }
})
/** 窗口 API：捕获 onCloseRequested 回调，便于用例模拟用户点击关闭按钮 */
const windowApi = vi.hoisted(() => ({
  closeHandlers: [] as ((event: { preventDefault: () => void }) => void)[],
  destroy: vi.fn(async () => {}),
}))
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    show: () => Promise.resolve(),
    onCloseRequested: async (handler: (event: { preventDefault: () => void }) => void) => {
      windowApi.closeHandlers.push(handler)
      return () => {}
    },
    destroy: windowApi.destroy,
  }),
}))
vi.mock('@tauri-apps/api/webview', () => ({
  getCurrentWebview: () => ({ onDragDropEvent: async () => () => {} }),
}))
vi.mock('@tauri-apps/api/event', () => ({
  listen: async (name: string, cb: (event: { payload: unknown }) => void) => {
    listeners[name] = cb
    return () => {}
  },
}))
vi.mock('@tauri-apps/plugin-dialog', () => ({
  open: vi.fn(async () => null),
  save: vi.fn(async () => saveTarget),
}))

import App from './App'
import { MarkdownManager } from '@tiptap/markdown'
import type { Editor } from '@tiptap/core'
import { open } from '@tauri-apps/plugin-dialog'
import { setWatchedFiles } from './api'
import { createFileTab } from './utils/tabs'

const tick = () => new Promise<void>((r) => setTimeout(r, 0))

/** 等待异步流程（读盘、lazy 加载编辑器 chunk）全部落地 */
async function settle() {
  for (let i = 0; i < 40; i++) {
    await act(async () => {
      await tick()
    })
  }
}

/** 等待文本出现（真实计时）：用于验证无需交互即在 3 秒内出现统计 */
async function waitForText(needle: string, timeoutMs = 3000): Promise<boolean> {
  const start = Date.now()
  while (!(host.textContent ?? '').includes(needle)) {
    if (Date.now() - start >= timeoutMs) return false
    await act(async () => {
      await new Promise<void>((r) => setTimeout(r, 20))
    })
  }
  return true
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
const tabListSelector = '[role=tablist][aria-label="已打开的标签"]'
const tabSelector = `${tabListSelector} [role=tab]`
const tabTitles = () =>
  [...host.querySelectorAll(tabSelector)].map((t) => t.textContent ?? '')
const activeTitle = () => query(`${tabSelector}[aria-selected=true]`)?.textContent ?? null

beforeEach(() => {
  ;(window as unknown as { requestAnimationFrame: (cb: () => void) => number }).requestAnimationFrame =
    ((cb: () => void) => setTimeout(cb, 0)) as unknown as (cb: () => void) => number
  restore = { tabs: [], skipped: 0, activeTabPath: null }
  saveTarget = null
  targetExists = false
  for (const k of Object.keys(written)) delete written[k]
  windowApi.closeHandlers.length = 0
  windowApi.destroy.mockClear()
  fsState.failWrite = false
  fsState.destroyCallsAtWrite = -1
  fsState.writeCalls = 0
  openTabsCalls.length = 0
  deleteCalls.length = 0
  localStorage.clear()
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
  vi.useRealTimers()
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
  const firstTab = host.querySelectorAll<HTMLElement>(tabSelector)[0]
  await act(async () => {
    firstTab!.querySelector('button')!.click()
  })
  await settle()
  expect(activeTitle()).toContain('a.md')
  expect(editorText()).toBe('AAAA')
})

// B3：切换标签 / 打开文件 / 新建草稿均不再弹保存确认（PRD §2 第7条）
it('文件标签有未保存修改时点击另一标签不弹保存确认', async () => {
  await mountApp()
  await openFile(`${DIR}\\a.md`)
  await openFile(`${DIR}\\b.md`)
  await act(async () => {
    host.querySelectorAll<HTMLElement>(tabSelector)[0]!.querySelector('button')!.click()
  })
  await settle()
  expect(activeTitle()).toContain('a.md')
  vi.useFakeTimers()
  try {
    await makeDirtyWithFakeTimers()
    expect(host.querySelector('[title="有未保存改动"]')).not.toBeNull()
    await act(async () => {
      host.querySelectorAll<HTMLElement>(tabSelector)[1]!.querySelector('button')!.click()
    })
    await advanceFake(0)
    expect(host.textContent).not.toContain('保存未保存的更改？')
    expect(activeTitle()).toContain('b.md')
    expect(editorText()).toBe('BBBB')
  } finally {
    vi.useRealTimers()
  }
})

it('文件标签有未保存修改时打开另一文件不弹保存确认', async () => {
  await mountApp()
  await openFile(`${DIR}\\a.md`)
  vi.useFakeTimers()
  try {
    await makeDirtyWithFakeTimers()
    expect(host.querySelector('[title="有未保存改动"]')).not.toBeNull()
    await act(async () => {
      clickRow(`${DIR}\\b.md`)
    })
    await advanceFake(0)
    await advanceFake(0)
    expect(host.textContent).not.toContain('保存未保存的更改？')
    expect(tabTitles()).toEqual(['a.md', 'b.md'])
    expect(activeTitle()).toContain('b.md')
    expect(editorText()).toBe('BBBB')
  } finally {
    vi.useRealTimers()
  }
})

it('文件标签有未保存修改时 Ctrl+N 新建草稿不弹保存确认', async () => {
  await mountApp()
  await openFile(`${DIR}\\a.md`)
  vi.useFakeTimers()
  try {
    await makeDirtyWithFakeTimers()
    expect(host.querySelector('[title="有未保存改动"]')).not.toBeNull()
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', ctrlKey: true }))
    })
    await advanceFake(0)
    expect(host.textContent).not.toContain('保存未保存的更改？')
    expect(tabTitles()).toHaveLength(2)
    expect(activeTitle()).toContain('未命名')
  } finally {
    vi.useRealTimers()
  }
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

it('启动恢复活动标签：无需交互即显示字数 / 字符数 / 行数', async () => {
  restore = {
    tabs: [{ path: `${DIR}\\a.md`, title: 'a.md' }],
    skipped: 0,
    activeTabPath: `${DIR}\\a.md`,
  }
  await act(async () => {
    root.render(
      <StrictMode>
        <App />
      </StrictMode>,
    )
  })
  await settle()
  expect(activeTitle()).toContain('a.md')
  expect(editorText()).toBe('AAAA')
  // 不做任何点击 / 按键 / 标签切换，等待延迟统计出现
  expect(await waitForText('字数 1 · 字符数 4 · 行数 3')).toBe(true)
})

it('启动无标签，从文件树打开首个文件：无需额外交互即显示字数 / 字符数 / 行数', async () => {
  await mountApp()
  expect(tabTitles()).toEqual([])
  await openFile(`${DIR}\\a.md`)
  expect(editorText()).toBe('AAAA')
  // 打开动作之后不做任何点击 / 按键 / 切换，等待统计出现
  expect(await waitForText('字数 1 · 字符数 4 · 行数 3')).toBe(true)
})

it('硬换行文件：打开、切走再切回、末尾输入再删除、重启恢复四处字数一致', async () => {
  const HARD = `${DIR}\\hard.md`
  const EXPECTED = '字数 20 · 字符数 73 · 行数 4'
  await mountApp()
  await openFile(`${DIR}\\a.md`)
  await openFile(HARD)
  expect(editorText()).toContain('第一行正文')
  expect(await waitForText(EXPECTED)).toBe(true)

  // 切走再切回：从 contentRef 重新载入同一份硬换行 Markdown
  await clickTab(0)
  await clickTab(1)
  expect(await waitForText(EXPECTED)).toBe(true)

  // 末尾输入一个字符再删除
  const ed = liveEditor()
  await act(async () => {
    ed.commands.focus('end')
    ed.commands.insertContent('X')
  })
  await act(async () => {
    ed.commands.deleteRange({ from: ed.state.selection.from - 1, to: ed.state.selection.from })
  })
  await act(async () => {
    await new Promise<void>((r) => setTimeout(r, 400))
  })
  expect(host.textContent).toContain(EXPECTED)

  // 关闭程序再启动：以恢复上次标签的方式重新挂载
  await act(async () => {
    root.unmount()
  })
  document.body.innerHTML = ''
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  restore = {
    tabs: [{ path: HARD, title: 'hard.md' }],
    skipped: 0,
    activeTabPath: HARD,
  }
  await act(async () => {
    root.render(
      <StrictMode>
        <App />
      </StrictMode>,
    )
  })
  await settle()
  expect(activeTitle()).toContain('hard.md')
  expect(await waitForText(EXPECTED)).toBe(true)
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

// 回归：预检测锁已下线，图片 / YAML Front Matter / 脚注 / 引用式链接都不再预判为写盘保护
it('图片、YAML Front Matter 与脚注文档创建标签后 unsupportedReason 为 null', () => {
  const contents = [
    '# 封面\n\n![配图](cover.png)\n',
    '---\ntitle: 示例\n---\n\n正文\n',
    '正文[^1]\n\n[^1]: 脚注内容\n',
    '[文档][doc]\n\n[doc]: ./doc.md\n',
  ]
  for (const content of contents) {
    expect(createFileTab('sample.md', 'sample.md', content).unsupportedReason).toBeNull()
  }
})

// 回归：含图片的文档恢复无感自动保存，图片语法无损写回
it('含图片文档编辑后自动写盘，图片语法无损', async () => {
  await mountApp()
  await openFile(`${DIR}\\img.md`)
  // 不再弹「不支持语法」提示，也不会暂停自动保存
  expect(query('[role=status]')).toBeNull()
  expect(editorText()).toBe('封面[图: 配图 | cover.png]')
  const pm = query<HTMLElement>('.ProseMirror')!
  // 图片显示为纯文本占位徽章：向最后一个块追加文字，不依赖具体的段落结构
  await act(async () => {
    pm.lastElementChild!.appendChild(document.createTextNode('!'))
    await new Promise<void>((r) => setTimeout(r, 700))
  })
  await settle()
  expect(editorText()).toBe('封面[图: 配图 | cover.png]!')
  expect(written[`${DIR}\\img.md`]).toBe('# 封面\n\n![配图](cover.png)!\n')
})

// 回归：真实解析降级（degraded）的标签仍受写盘保护，另存为回原文件必须先确认覆盖
it('解析降级的文件另存为回原文件时需要覆盖确认', async () => {
  // 用未知节点驱动严格校验失败、宽松载入成功，得到真实的 degraded 结果
  const originalParse = MarkdownManager.prototype.parse
  const parse = vi
    .spyOn(MarkdownManager.prototype, 'parse')
    .mockImplementation(function (this: MarkdownManager, md: string) {
      if (typeof md === 'string' && md.includes('降级')) {
        return {
          type: 'doc',
          content: [
            { type: 'unknownNodeX' },
            { type: 'paragraph', content: [{ type: 'text', text: '正文' }] },
          ],
        }
      }
      return originalParse.call(this, md)
    })
  try {
    await mountApp()
    await openFile(`${DIR}\\degraded.md`)
    expect(query('[role=status]')?.textContent).toContain('已暂停自动保存')
    saveTarget = `${DIR}\\degraded.md`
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
    expect(written[`${DIR}\\degraded.md`]).toBeUndefined()
    const overwrite = [...host.querySelectorAll('button')].find(
      (b) => b.textContent === '覆盖',
    ) as HTMLElement | undefined
    await act(async () => {
      overwrite!.click()
    })
    await settle()
    // 未编辑过的标签保存的是原始文本（含无法解析的原文），不会因降级显示而丢失内容
    expect(written[`${DIR}\\degraded.md`]).toBe(FILES[`${DIR}\\degraded.md`])
  } finally {
    parse.mockRestore()
  }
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

/** 快速制造未保存修改：30ms 内不会触发 500ms 防抖自动保存 */
async function makeDirty() {
  const pm = query<HTMLElement>('.ProseMirror')!
  await act(async () => {
    pm.querySelector('p:last-child')!.appendChild(document.createTextNode('!'))
    await new Promise<void>((r) => setTimeout(r, 30))
  })
}

/** 依次按下 Ctrl+N/O/S，用于验证弹窗期间的全局快捷键守卫 */
async function pressGlobalShortcuts() {
  await act(async () => {
    for (const key of ['n', 'o', 's']) {
      window.dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey: true }))
    }
  })
  await settle()
}

// 回归：退出确认弹窗期间全局快捷键不产生任何副作用（P-2 / M-13）
it('退出确认弹窗打开时 Ctrl+N/O/S 均不执行', async () => {
  await mountApp()
  await openFile(`${DIR}\\a.md`)
  await makeDirty()
  await act(async () => {
    listeners['app:exit-requested']?.({ payload: null })
  })
  await settle()
  expect(host.textContent).toContain('退出前保存更改？')
  vi.mocked(open).mockClear()
  await pressGlobalShortcuts()
  // 不新建标签、不打开系统文件框、不弹出未保存确认
  expect(tabTitles()).toEqual(['a.md'])
  expect(vi.mocked(open)).not.toHaveBeenCalled()
  expect(host.textContent).not.toContain('保存未保存的更改？')
  expect(host.textContent).toContain('退出前保存更改？')
})

// 回归：关闭未保存标签的确认弹窗同样短路全局快捷键
it('未保存确认弹窗打开时 Ctrl+N/O/S 均不执行', async () => {
  await mountApp()
  await openFile(`${DIR}\\a.md`)
  await makeDirty()
  const closeBtn = host.querySelector<HTMLElement>(`${tabSelector} button[title="关闭标签"]`)!
  await act(async () => {
    closeBtn.click()
  })
  await settle()
  expect(host.textContent).toContain('关闭未保存的标签？')
  vi.mocked(open).mockClear()
  await pressGlobalShortcuts()
  expect(tabTitles()).toEqual(['a.md'])
  expect(vi.mocked(open)).not.toHaveBeenCalled()
  expect(host.textContent).toContain('关闭未保存的标签？')
})

// B1-9：标签关闭确认期间暂停自动保存（与窗口关闭同一套语义）
it('标签关闭确认期间暂停自动保存：>500ms 不落盘，取消后 dirty 保持且可再次确认', async () => {
  await mountApp()
  await openFile(`${DIR}\\a.md`)
  vi.useFakeTimers()
  try {
    await makeDirtyWithFakeTimers()
    const closeTab = () =>
      query<HTMLElement>(`${tabSelector} button[title="关闭标签"]`)!
    await act(async () => {
      closeTab().click()
    })
    await advanceFake(0)
    expect(host.textContent).toContain('关闭未保存的标签？')
    // 探针：确认暂停已生效（不是只写在参数里）
    expect(host.textContent).toContain('确认期间已暂停自动保存')
    // 用户停留在确认框上（超过 500ms 防抖）：期间不得产生任何写盘
    await advanceFake(700)
    expect(written[`${DIR}\\a.md`]).toBeUndefined()
    expect(host.textContent).toContain('关闭未保存的标签？')
    await act(async () => {
      findButton('取消')!.click()
    })
    await advanceFake(0)
    // 取消：标签保留、不写盘、dirty 保持
    expect(tabTitles()).toEqual(['a.md'])
    expect(written[`${DIR}\\a.md`]).toBeUndefined()
    expect(host.querySelector('[title="有未保存改动"]')).not.toBeNull()
    // 取消后再次关闭仍要重新弹确认
    await act(async () => {
      closeTab().click()
    })
    await advanceFake(0)
    expect(host.textContent).toContain('关闭未保存的标签？')
    expect(written[`${DIR}\\a.md`]).toBeUndefined()
  } finally {
    vi.useRealTimers()
  }
})

it('标签关闭确认选「不保存」：零写盘直接关闭标签', async () => {
  await mountApp()
  await openFile(`${DIR}\\a.md`)
  await makeDirty()
  await act(async () => {
    query<HTMLElement>(`${tabSelector} button[title="关闭标签"]`)!.click()
  })
  await settle()
  const discard = [...host.querySelectorAll('button')].find((b) => b.textContent === '不保存')!
  await act(async () => {
    discard.click()
  })
  await settle()
  expect(written[`${DIR}\\a.md`]).toBeUndefined()
  expect(tabTitles()).toEqual([])
})

it('标签关闭确认选「保存」：先落盘再关闭标签', async () => {
  await mountApp()
  await openFile(`${DIR}\\a.md`)
  await makeDirty()
  await act(async () => {
    query<HTMLElement>(`${tabSelector} button[title="关闭标签"]`)!.click()
  })
  await settle()
  const save = [...host.querySelectorAll('button')].find((b) => b.textContent === '保存')!
  await act(async () => {
    save.click()
  })
  await settle()
  expect(written[`${DIR}\\a.md`]).toBe('# A\n\nAAA!')
  expect(tabTitles()).toEqual([])
})

// 回归：外部变更自动重载提示期间全局快捷键不产生副作用
it('外部变更提示期间 Ctrl+N/O/S 均不执行', async () => {
  await mountApp()
  await openFile(`${DIR}\\a.md`)
  FILES[`${DIR}\\a.md`] = '# A\n\nAAA2'
  try {
    await act(async () => {
      listeners['fs://file-changed']?.({ payload: `${DIR}\\a.md` })
    })
    await settle()
    expect(host.textContent).toContain('已被外部修改，已重新加载')
    vi.mocked(open).mockClear()
    await pressGlobalShortcuts()
    expect(tabTitles()).toEqual(['a.md'])
    expect(vi.mocked(open)).not.toHaveBeenCalled()
  } finally {
    FILES[`${DIR}\\a.md`] = '# A\n\nAAA'
  }
})

// 回归：工作区外打开的文件同样被登记监听，外部修改后自动重载并提示
it('工作区外文件外部变更自动重载并提示', async () => {
  const outside = 'E:\\outside\\x.md'
  FILES[outside] = '# X\n\nXXX'
  try {
    await mountApp()
    await act(async () => {
      listeners['open-external-file']?.({ payload: outside })
    })
    await settle()
    expect(tabTitles()).toEqual(['x.md'])
    expect(editorText()).toBe('XXXX')
    // 已打开的工作区外文件必须交给后端单独监听
    expect(vi.mocked(setWatchedFiles).mock.calls.at(-1)?.[0] ?? []).toContain(outside)
    FILES[outside] = '# X\n\nXXX2'
    await act(async () => {
      listeners['fs://file-changed']?.({ payload: outside })
    })
    await settle()
    expect(host.textContent).toContain('已被外部修改，已重新加载')
    expect(editorText()).toBe('XXXX2')
  } finally {
    delete FILES[outside]
  }
})

/** 触发一次窗口关闭请求（Tauri onCloseRequested 回调） */
async function requestWindowClose() {
  const event = { preventDefault: vi.fn() }
  const handler = windowApi.closeHandlers.at(-1)
  expect(handler).toBeDefined()
  await act(async () => {
    handler!(event)
  })
  await settle()
  return event
}

// B1：无未保存内容时关闭窗口不弹确认，同步拦截后直接销毁窗口（交互 ≤ 1 次点击）
it('无未保存内容时关闭窗口：同步拦截后直接退出，不弹确认', async () => {
  await mountApp()
  await openFile(`${DIR}\\a.md`)
  const event = await requestWindowClose()
  expect(event.preventDefault).toHaveBeenCalledTimes(1)
  expect(windowApi.destroy).toHaveBeenCalledTimes(1)
  expect(host.textContent).not.toContain('退出前保存更改？')
})

// B1：有未保存内容时关闭窗口弹一次确认；取消后窗口仍在、内容不变
it('有未保存内容时关闭窗口：弹一次确认，取消后内容不变', async () => {
  await mountApp()
  await openFile(`${DIR}\\a.md`)
  await makeDirty()
  const event = await requestWindowClose()
  expect(event.preventDefault).toHaveBeenCalledTimes(1)
  expect(host.textContent).toContain('退出前保存更改？')
  expect(windowApi.destroy).not.toHaveBeenCalled()
  const cancel = [...host.querySelectorAll('button')].find((b) => b.textContent === '取消')
  expect(cancel).toBeDefined()
  await act(async () => {
    cancel!.click()
  })
  await settle()
  // 取消后不退出、正文与标签原样保留
  expect(windowApi.destroy).not.toHaveBeenCalled()
  expect(tabTitles()).toEqual(['a.md'])
  expect(editorText()).toBe('AAAA!')
})

// B1-6：关闭确认 pending 期间必须暂停自动保存。
// 用户抉择必然 >500ms 防抖，若不暂停，内容会先落盘，「不保存并退出」失效且确认框变成过期提示。
it('关闭确认期间暂停自动保存：>500ms 不落盘，取消后 dirty 保持且可再次确认', async () => {
  await mountApp()
  await openFile(`${DIR}\\a.md`)
  vi.useFakeTimers()
  try {
    await makeDirtyWithFakeTimers()
    const handler = windowApi.closeHandlers.at(-1)!
    const event = { preventDefault: vi.fn() }
    await act(async () => {
      handler(event)
    })
    await advanceFake(0)
    expect(event.preventDefault).toHaveBeenCalledTimes(1)
    expect(host.textContent).toContain('退出前保存更改？')
    // 窗口关闭路径的探针同样可见（与标签关闭是两个独立入口）
    expect(host.textContent).toContain('确认期间已暂停自动保存')
    // 用户停留在确认框上（超过 500ms 防抖）：期间不得产生任何写盘
    await advanceFake(700)
    expect(written[`${DIR}\\a.md`]).toBeUndefined()
    expect(host.textContent).toContain('退出前保存更改？')
    const cancel = findButton('取消')
    expect(cancel).toBeDefined()
    await act(async () => {
      cancel!.click()
    })
    await advanceFake(0)
    // 取消：不写盘、窗口保留、dirty 保持
    expect(windowApi.destroy).not.toHaveBeenCalled()
    expect(written[`${DIR}\\a.md`]).toBeUndefined()
    expect(host.querySelector('[title="有未保存改动"]')).not.toBeNull()
    expect(editorText()).toBe('AAAA!')
    // 取消后再次关闭仍要重新弹确认（内容仍是未保存状态）
    const event2 = { preventDefault: vi.fn() }
    await act(async () => {
      handler(event2)
    })
    await advanceFake(0)
    expect(event2.preventDefault).toHaveBeenCalledTimes(1)
    expect(host.textContent).toContain('退出前保存更改？')
    expect(windowApi.destroy).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
  }
})

// B1-7：用真实关闭事件 + fake timers 证明暂停生效区间覆盖整个确认框生命周期
async function advanceFake(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

function findButton(label: string) {
  return [...host.querySelectorAll('button')].find((b) => b.textContent === label)
}

/** fake timers 下制造未保存修改：让 ProseMirror 的 DOMObserver 落地 */
async function makeDirtyWithFakeTimers() {
  const pm = query<HTMLElement>('.ProseMirror')!
  await act(async () => {
    pm.querySelector('p:last-child')!.appendChild(document.createTextNode('!'))
    await vi.advanceTimersByTimeAsync(30)
  })
}

it('真实关闭事件：确认框停留 >1000ms 零写盘；取消与不保存分支各自结算', async () => {
  await mountApp()
  await openFile(`${DIR}\\a.md`)
  vi.useFakeTimers()
  try {
    await makeDirtyWithFakeTimers()
    expect(host.querySelector('[title="有未保存改动"]')).not.toBeNull()
    // 真实关闭事件（Tauri onCloseRequested 回调），不是直接调 requestClose
    const handler = windowApi.closeHandlers.at(-1)!
    const event = { preventDefault: vi.fn() }
    await act(async () => {
      handler(event)
    })
    await advanceFake(0)
    expect(event.preventDefault).toHaveBeenCalledTimes(1)
    expect(host.textContent).toContain('退出前保存更改？')
    // 确认框未结算：推进 1200ms 也不得产生任何写盘
    await advanceFake(1200)
    expect(written[`${DIR}\\a.md`]).toBeUndefined()
    // 分支一：取消 → 零写盘、窗口保留、dirty 保持
    await act(async () => {
      findButton('取消')!.click()
    })
    await advanceFake(0)
    expect(windowApi.destroy).not.toHaveBeenCalled()
    expect(written[`${DIR}\\a.md`]).toBeUndefined()
    expect(host.querySelector('[title="有未保存改动"]')).not.toBeNull()
    // 分支二：改由后端 app:exit-requested 入口触发，暂停逻辑同样生效
    await act(async () => {
      listeners['app:exit-requested']?.({ payload: null })
    })
    await advanceFake(0)
    expect(host.textContent).toContain('退出前保存更改？')
    await advanceFake(1200)
    expect(written[`${DIR}\\a.md`]).toBeUndefined()
    await act(async () => {
      findButton('不保存并退出')!.click()
    })
    await advanceFake(0)
    expect(written[`${DIR}\\a.md`]).toBeUndefined()
    expect(windowApi.destroy).toHaveBeenCalledTimes(1)
  } finally {
    vi.useRealTimers()
  }
})

it('真实关闭事件：保存并退出分支在确认框停留后先落盘再销毁', async () => {
  await mountApp()
  await openFile(`${DIR}\\a.md`)
  vi.useFakeTimers()
  try {
    await makeDirtyWithFakeTimers()
    const handler = windowApi.closeHandlers.at(-1)!
    await act(async () => {
      handler({ preventDefault: vi.fn() })
    })
    await advanceFake(0)
    expect(host.textContent).toContain('退出前保存更改？')
    await advanceFake(1200)
    expect(written[`${DIR}\\a.md`]).toBeUndefined()
    await act(async () => {
      findButton('保存并退出')!.click()
    })
    await advanceFake(0)
    expect(written[`${DIR}\\a.md`]).toBe('# A\n\nAAA!')
    expect(fsState.destroyCallsAtWrite).toBe(0)
    expect(windowApi.destroy).toHaveBeenCalledTimes(1)
  } finally {
    vi.useRealTimers()
  }
})

// B1：确认「不保存并退出」不写盘，直接销毁窗口
it('确认不保存并退出：不写盘直接销毁窗口', async () => {
  await mountApp()
  await openFile(`${DIR}\\a.md`)
  await makeDirty()
  await requestWindowClose()
  const discard = [...host.querySelectorAll('button')].find((b) => b.textContent === '不保存并退出')
  expect(discard).toBeDefined()
  await act(async () => {
    discard!.click()
  })
  await settle()
  expect(written[`${DIR}\\a.md`]).toBeUndefined()
  expect(windowApi.destroy).toHaveBeenCalledTimes(1)
})

// B1：确认「保存并退出」先完成落盘，成功后才销毁窗口
it('确认保存并退出：先落盘再销毁窗口', async () => {
  await mountApp()
  await openFile(`${DIR}\\a.md`)
  await makeDirty()
  await requestWindowClose()
  const saveExit = [...host.querySelectorAll('button')].find((b) => b.textContent === '保存并退出')
  expect(saveExit).toBeDefined()
  await act(async () => {
    saveExit!.click()
  })
  await settle()
  expect(written[`${DIR}\\a.md`]).toBe('# A\n\nAAA!')
  // 写盘发生时 destroy 还未被调用：顺序必须是先落盘后销毁
  expect(fsState.destroyCallsAtWrite).toBe(0)
  expect(windowApi.destroy).toHaveBeenCalledTimes(1)
})

// B1：保存失败不得关闭窗口，内容与 dirty 保留
it('保存并退出失败：不销毁窗口', async () => {
  fsState.failWrite = true
  await mountApp()
  await openFile(`${DIR}\\a.md`)
  await makeDirty()
  await requestWindowClose()
  const saveExit = [...host.querySelectorAll('button')].find((b) => b.textContent === '保存并退出')
  expect(saveExit).toBeDefined()
  await act(async () => {
    saveExit!.click()
  })
  await settle()
  expect(windowApi.destroy).not.toHaveBeenCalled()
  expect(host.querySelector('[title="有未保存改动"]')).not.toBeNull()
})

/** 左侧栏分割条（第一个「拖动调整宽度」） */
function leftResizeBar() {
  return host.querySelector<HTMLElement>('[title="拖动调整宽度"]')!
}

// B4：栏宽拖拽过程中零写入，mouseup 后恰好写一次
it('拖拽侧边栏宽度：拖拽期间 localStorage 写入 0 次，mouseup 后 1 次', async () => {
  const setItem = vi.spyOn(localStorage, 'setItem')
  try {
    await mountApp()
    setItem.mockClear()
    const bar = leftResizeBar()
    await act(async () => {
      bar.dispatchEvent(new MouseEvent('mousedown', { clientX: 500, bubbles: true }))
      for (const clientX of [520, 540, 560]) {
        window.dispatchEvent(new MouseEvent('mousemove', { clientX }))
      }
    })
    expect(setItem).not.toHaveBeenCalled()
    await act(async () => {
      window.dispatchEvent(new MouseEvent('mouseup', { clientX: 560 }))
    })
    expect(setItem).toHaveBeenCalledTimes(1)
    const expected = Math.max(256, Math.min(window.innerWidth - 208 - 240, 256 + 60))
    expect(localStorage.getItem('mdpad.leftWidth')).toBe(String(expected))
  } finally {
    setItem.mockRestore()
  }
})

// B4：写入抛配额错误时应用照常运行，只提示一次且不中断拖拽
it('localStorage 写入抛配额错误：应用照常运行并给出一次提示', async () => {
  const setItem = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
    throw new DOMException('QuotaExceededError')
  })
  try {
    await mountApp()
    const bar = leftResizeBar()
    await act(async () => {
      bar.dispatchEvent(new MouseEvent('mousedown', { clientX: 500, bubbles: true }))
      window.dispatchEvent(new MouseEvent('mousemove', { clientX: 540 }))
      window.dispatchEvent(new MouseEvent('mouseup', { clientX: 540 }))
    })
    expect(setItem).toHaveBeenCalledTimes(1)
    expect(host.querySelector('[role=status]')?.textContent).toContain('本地设置无法保存')
    // 界面仍可用：再次拖拽不崩溃、不重复提示
    await act(async () => {
      bar.dispatchEvent(new MouseEvent('mousedown', { clientX: 500, bubbles: true }))
      window.dispatchEvent(new MouseEvent('mousemove', { clientX: 560 }))
      window.dispatchEvent(new MouseEvent('mouseup', { clientX: 560 }))
    })
    expect(setItem).toHaveBeenCalledTimes(2)
    expect(host.querySelectorAll('[role=status]')).toHaveLength(1)
    // 界面仍可用：拖拽失败后仍能正常打开文件并显示正文
    await openFile(`${DIR}\\a.md`)
    expect(editorText()).toBe('AAAA')
  } finally {
    setItem.mockRestore()
  }
})

// B4：损坏的存储数据不阻塞启动，栏宽回落默认值
it('localStorage 数据损坏：启动不受影响并回落默认栏宽', async () => {
  localStorage.setItem('mdpad.leftWidth', '{"left":')
  localStorage.setItem('mdpad.rightWidth', 'NaN')
  await mountApp()
  const asides = host.querySelectorAll<HTMLElement>('aside')
  expect(asides[0]!.style.width).toBe('256px')
  expect(asides[1]!.style.width).toBe('208px')
  expect(host.textContent).toContain('尚未打开任何文件')
})

// B3-2：Tiptap 在编辑器 DOM 上挂了 editor 引用，测试经它读取 Markdown / 选区，不新增依赖
function liveEditor(): Editor {
  const pm = query<HTMLElement>('.ProseMirror')
  const ed = (pm as (HTMLElement & { editor?: Editor }) | null)?.editor
  if (!ed) throw new Error('live editor not found')
  return ed
}

async function appendText(text: string) {
  const pm = query<HTMLElement>('.ProseMirror')!
  await act(async () => {
    const target = pm.querySelector('p:last-child') ?? pm.lastElementChild!
    target.appendChild(document.createTextNode(text))
    await new Promise<void>((r) => setTimeout(r, 30))
  })
}

async function appendTextFake(text: string) {
  const pm = query<HTMLElement>('.ProseMirror')!
  await act(async () => {
    const target = pm.querySelector('p:last-child') ?? pm.lastElementChild!
    target.appendChild(document.createTextNode(text))
    await vi.advanceTimersByTimeAsync(30)
  })
}

async function clickTab(index: number) {
  await act(async () => {
    host.querySelectorAll<HTMLElement>(tabSelector)[index]!.querySelector('button')!.click()
  })
  // 切换本身同步载入内容，只需等 rAF 兜底的滚动恢复落地
  await act(async () => {
    await tick()
    await tick()
  })
}

async function clickTabFake(index: number) {
  await act(async () => {
    host.querySelectorAll<HTMLElement>(tabSelector)[index]!.querySelector('button')!.click()
  })
  await advanceFake(0)
  await advanceFake(0)
}

// B3-2：文件标签与草稿标签往返切换 5 次，正文 / dirty / tab 状态保留；草稿零写盘
it('文件标签与草稿标签往返切换 5 次：Markdown 正文、dirty 与 tab 状态保留', async () => {
  await mountApp()
  await openFile(`${DIR}\\a.md`)
  vi.useFakeTimers()
  try {
    await makeDirtyWithFakeTimers()
    expect(liveEditor().getMarkdown()).toBe('# A\n\nAAA!')
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', ctrlKey: true }))
    })
    await advanceFake(0)
    await advanceFake(0)
    expect(activeTitle()).toContain('未命名')
    await appendTextFake('草稿正文')
    expect(liveEditor().getMarkdown()).toBe('草稿正文')
    expect(host.querySelector('[title="有未保存改动"]')).not.toBeNull()

    for (let i = 0; i < 5; i++) {
      await clickTabFake(0)
      expect(activeTitle()).toContain('a.md')
      expect(liveEditor().getMarkdown()).toBe('# A\n\nAAA!')
      expect(host.querySelector('[title="有未保存改动"]')).not.toBeNull()
      await clickTabFake(1)
      expect(activeTitle()).toContain('未命名')
      expect(liveEditor().getMarkdown()).toBe('草稿正文')
      expect(host.querySelector('[title="有未保存改动"]')).not.toBeNull()
    }
    expect(tabTitles()).toEqual(['a.md', '未命名'])
    // 切换瞬间尚未写盘（旧文件防抖任务保留、草稿不排队）
    expect(fsState.writeCalls).toBe(0)
    expect(Object.keys(written)).toHaveLength(0)

    // 停在草稿上推进计时器：旧文件待保存任务不因切到草稿被吞掉，只写旧文件路径
    await advanceFake(600)
    expect(written[`${DIR}\\a.md`]).toBe('# A\n\nAAA!')
    expect(fsState.writeCalls).toBe(1)
    expect(Object.keys(written)).toEqual([`${DIR}\\a.md`])
    await clickTabFake(0)
    expect(host.querySelector('[title="有未保存改动"]')).toBeNull()
    await clickTabFake(1)
    expect(host.querySelector('[title="有未保存改动"]')).not.toBeNull()
  } finally {
    vi.useRealTimers()
  }
})

// B3-2：两个草稿标签分别输入不同正文，往返切换 5 次各自内容与 dirty 保留，全程零写盘
it('两个草稿标签往返切换 5 次：各自正文与 dirty 保留且全程零写盘', async () => {
  await mountApp()
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', ctrlKey: true }))
  })
  await settle()
  expect(query('.ProseMirror')).not.toBeNull()
  await appendText('草稿一')
  expect(liveEditor().getMarkdown()).toBe('草稿一')
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', ctrlKey: true }))
  })
  await settle()
  await appendText('草稿二')
  expect(liveEditor().getMarkdown()).toBe('草稿二')

  for (let i = 0; i < 5; i++) {
    await clickTab(0)
    expect(liveEditor().getMarkdown()).toBe('草稿一')
    expect(host.querySelector('[title="有未保存改动"]')).not.toBeNull()
    await clickTab(1)
    expect(liveEditor().getMarkdown()).toBe('草稿二')
    expect(host.querySelector('[title="有未保存改动"]')).not.toBeNull()
  }
  expect(tabTitles()).toEqual(['未命名', '未命名'])
  expect(fsState.writeCalls).toBe(0)
  expect(Object.keys(written)).toHaveLength(0)
})

// B3-2：选区（anchor/head）与滚动位置在切走再切回后完整恢复
it('标签切换恢复选区（anchor/head）与滚动位置', async () => {
  await mountApp()
  await openFile(`${DIR}\\a.md`)
  await openFile(`${DIR}\\b.md`)
  const scrollEl = query<HTMLElement>('main .overflow-y-auto')!
  expect(scrollEl).not.toBeNull()
  // 当前 b.md：设置选区与滚动位置
  await act(async () => {
    liveEditor().commands.setTextSelection({ from: 4, to: 6 })
    scrollEl.scrollTop = 60
  })
  expect(liveEditor().state.selection.anchor).toBe(4)
  expect(liveEditor().state.selection.head).toBe(6)

  // 切到 a.md 并设置另一组选区与滚动位置
  await clickTab(0)
  await act(async () => {
    liveEditor().commands.setTextSelection({ from: 1, to: 2 })
    scrollEl.scrollTop = 180
  })

  // 切回 b.md：恢复 b 的选区与滚动位置
  await clickTab(1)
  expect(liveEditor().state.selection.anchor).toBe(4)
  expect(liveEditor().state.selection.head).toBe(6)
  expect(scrollEl.scrollTop).toBe(60)

  // 再切回 a.md：恢复 a 的选区与滚动位置
  await clickTab(0)
  expect(liveEditor().state.selection.anchor).toBe(1)
  expect(liveEditor().state.selection.head).toBe(2)
  expect(scrollEl.scrollTop).toBe(180)
})

// B3-2：普通文件 500ms 防抖内切走并在另一标签立即打字，旧文件写旧路径、新标签写新路径，不串写
it('普通文件标签防抖内切走并在另一标签打字：旧文件写旧内容，新标签写新内容，不串写', async () => {
  await mountApp()
  await openFile(`${DIR}\\a.md`)
  await openFile(`${DIR}\\b.md`)
  await clickTab(0)
  vi.useFakeTimers()
  try {
    await makeDirtyWithFakeTimers()
    expect(liveEditor().getMarkdown()).toBe('# A\n\nAAA!')
    // 500ms 防抖内切到 b：切换本身不立即写盘，旧文件仍保持未保存
    await clickTabFake(1)
    expect(activeTitle()).toContain('b.md')
    expect(fsState.writeCalls).toBe(0)
    expect(written[`${DIR}\\a.md`]).toBeUndefined()

    // 在 b 立即打字：旧文件待保存任务必须先落到旧路径，再给 b 排队
    await appendTextFake('?')
    expect(liveEditor().getMarkdown()).toBe('# B\n\nBBB?')
    await advanceFake(600)
    expect(written[`${DIR}\\a.md`]).toBe('# A\n\nAAA!')
    expect(written[`${DIR}\\b.md`]).toBe('# B\n\nBBB?')
    expect(fsState.writeCalls).toBe(2)
    expect(written[`${DIR}\\a.md`]).not.toContain('?')
    expect(written[`${DIR}\\b.md`]).not.toContain('AAA')

    // 旧文件保存完成后 dirty 正确清除，新标签内容保持
    await clickTabFake(0)
    expect(liveEditor().getMarkdown()).toBe('# A\n\nAAA!')
    expect(host.querySelector('[title="有未保存改动"]')).toBeNull()
    await clickTabFake(1)
    expect(liveEditor().getMarkdown()).toBe('# B\n\nBBB?')
    expect(host.querySelector('[title="有未保存改动"]')).toBeNull()
  } finally {
    vi.useRealTimers()
  }
})

// B3-2：草稿与降级标签切换不产生写盘，内存正文与 dirty 保留
it('草稿与降级标签切换不产生写盘且内存正文保留', async () => {
  const originalParse = MarkdownManager.prototype.parse
  const parse = vi
    .spyOn(MarkdownManager.prototype, 'parse')
    .mockImplementation(function (this: MarkdownManager, md: string) {
      if (typeof md === 'string' && md.includes('降级')) {
        return {
          type: 'doc',
          content: [
            { type: 'unknownNodeX' },
            { type: 'paragraph', content: [{ type: 'text', text: '正文' }] },
          ],
        }
      }
      return originalParse.call(this, md)
    })
  try {
    await mountApp()
    // 先建草稿并输入正文（降级提示的轻提示会短路全局快捷键，故先建草稿）
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', ctrlKey: true }))
    })
    await settle()
    await appendText('草稿')
    expect(liveEditor().getMarkdown()).toBe('草稿')

    await openFile(`${DIR}\\degraded.md`)
    expect(query('[role=status]')?.textContent).toContain('已暂停自动保存')
    await appendText('!')
    expect(liveEditor().getMarkdown()).toBe('正文!')

    for (let i = 0; i < 5; i++) {
      await clickTab(0)
      expect(liveEditor().getMarkdown()).toBe('草稿')
      expect(host.querySelector('[title="有未保存改动"]')).not.toBeNull()
      await clickTab(1)
      expect(liveEditor().getMarkdown()).toBe('正文!')
      expect(query('[role=status]')?.textContent).toContain('已暂停自动保存')
      expect(host.querySelector('[title="有未保存改动"]')).not.toBeNull()
    }
    expect(fsState.writeCalls).toBe(0)
    expect(Object.keys(written)).toHaveLength(0)
  } finally {
    parse.mockRestore()
  }
})

// B3 审查中-1：关闭确认 suspend 取消的后台文件 pending 任务，取消确认后必须恢复自动落盘
it('后台文件标签防抖任务遇窗口关闭确认取消后仍自动落盘', async () => {
  await mountApp()
  await openFile(`${DIR}\\a.md`)
  vi.useFakeTimers()
  try {
    await makeDirtyWithFakeTimers()
    expect(liveEditor().getMarkdown()).toBe('# A\n\nAAA!')
    // 切到新建草稿：A 的 500ms 防抖任务仍保留在后台
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', ctrlKey: true }))
    })
    await advanceFake(0)
    await appendTextFake('草稿正文')
    expect(activeTitle()).toContain('未命名')
    expect(fsState.writeCalls).toBe(0)

    // 关闭窗口确认会 suspend 并取消 A 的 pending 任务；取消后应恢复 A 的自动保存
    const handler = windowApi.closeHandlers.at(-1)!
    await act(async () => {
      handler({ preventDefault: vi.fn() })
    })
    await advanceFake(0)
    expect(host.textContent).toContain('退出前保存更改？')
    await act(async () => {
      findButton('取消')!.click()
    })
    await advanceFake(0)
    expect(windowApi.destroy).not.toHaveBeenCalled()

    await advanceFake(600)
    expect(written[`${DIR}\\a.md`]).toBe('# A\n\nAAA!')
    expect(fsState.writeCalls).toBe(1)
  } finally {
    vi.useRealTimers()
  }
})

// B3 审查中-1：关闭草稿标签并放弃时，后台文件 pending 任务同样应恢复自动落盘
it('后台文件标签防抖任务遇关闭草稿标签放弃后仍自动落盘', async () => {
  await mountApp()
  await openFile(`${DIR}\\a.md`)
  vi.useFakeTimers()
  try {
    await makeDirtyWithFakeTimers()
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', ctrlKey: true }))
    })
    await advanceFake(0)
    await appendTextFake('草稿正文')
    const draftClose = host.querySelectorAll<HTMLElement>(tabSelector)[1]!
      .querySelector<HTMLElement>('button[title="关闭标签"]')!
    await act(async () => {
      draftClose.click()
    })
    await advanceFake(0)
    expect(host.textContent).toContain('关闭未保存的标签？')
    await act(async () => {
      findButton('不保存')!.click()
    })
    await advanceFake(0)
    expect(tabTitles()).toEqual(['a.md'])

    await advanceFake(600)
    expect(written[`${DIR}\\a.md`]).toBe('# A\n\nAAA!')
    expect(fsState.writeCalls).toBe(1)
  } finally {
    vi.useRealTimers()
  }
})

// B5：指针拖拽排序（Tauri WebView2 原生文件拖放会拦截 HTML5 DnD，故用 mouse 事件实现）
it('B5：拖拽标签重排并持久化新顺序', async () => {
  await mountApp()
  await openFile(`${DIR}\\a.md`)
  await openFile(`${DIR}\\b.md`)
  await openFile(`${DIR}\\c.md`)
  openTabsCalls.length = 0
  const rows = [...host.querySelectorAll<HTMLElement>(tabSelector)]
  // happy-dom 布局为零尺寸：用 elementFromPoint 桩模拟指针落在 c.md 行上
  const originalFromPoint = document.elementFromPoint.bind(document)
  document.elementFromPoint = () => rows[2]
  await act(async () => {
    rows[0].dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, clientX: 10, clientY: 10 }),
    )
    window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 400, clientY: 12 }))
    window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 400, clientY: 12 }))
  })
  document.elementFromPoint = originalFromPoint
  await settle()
  expect(tabTitles()).toEqual(['b.md', 'c.md', 'a.md'])
  expect(activeTitle()).toContain('c.md')
  const last = openTabsCalls.at(-1)!
  expect(last.tabs.map((t) => t.path)).toEqual([
    `${DIR}\\b.md`,
    `${DIR}\\c.md`,
    `${DIR}\\a.md`,
  ])
})

// B5：小于阈值的按下-抬起是普通点击，不触发重排也不吞掉切换
it('B5：未超阈值的按下抬起仍是普通点击切换', async () => {
  await mountApp()
  await openFile(`${DIR}\\a.md`)
  await openFile(`${DIR}\\b.md`)
  const rowA = host.querySelectorAll<HTMLElement>(tabSelector)[0]!
  await act(async () => {
    rowA.dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, clientX: 10, clientY: 10 }),
    )
    window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 12, clientY: 11 }))
    window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 12, clientY: 11 }))
    rowA.querySelector('button')!.click()
  })
  await settle()
  expect(activeTitle()).toContain('a.md')
  expect(tabTitles()).toEqual(['a.md', 'b.md'])
})

// B5：中键关闭标签；脏标签仍走关闭确认
it('B5：中键关闭标签且脏标签保留关闭确认', async () => {
  await mountApp()
  await openFile(`${DIR}\\a.md`)
  await openFile(`${DIR}\\b.md`)
  const rowA = host.querySelectorAll<HTMLElement>(tabSelector)[0]!
  await act(async () => {
    rowA.dispatchEvent(new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 }))
  })
  await settle()
  expect(tabTitles()).toEqual(['b.md'])

  await makeDirty()
  const rowB = host.querySelector<HTMLElement>(tabSelector)!
  await act(async () => {
    rowB.dispatchEvent(new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 }))
  })
  await settle()
  expect(host.textContent).toContain('关闭未保存的标签？')
  await act(async () => {
    findButton('取消')!.click()
  })
  await settle()
  expect(tabTitles()).toEqual(['b.md'])
})

// B5：右键菜单仅「关闭 / 关闭其他」两项且均生效，空标签不渲染标签栏
it('B5：右键菜单仅两项且关闭/关闭其他生效', async () => {
  await mountApp()
  await openFile(`${DIR}\\a.md`)
  await openFile(`${DIR}\\b.md`)
  await openFile(`${DIR}\\c.md`)
  const rows = [...host.querySelectorAll<HTMLElement>(tabSelector)]
  await act(async () => {
    rows[1].dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 80, clientY: 40 }),
    )
  })
  expect(query('[role=menu]')).not.toBeNull()
  expect([...host.querySelectorAll('[role=menuitem]')].map((el) => el.textContent)).toEqual([
    '关闭',
    '关闭其他',
  ])
  await act(async () => {
    host.querySelectorAll<HTMLElement>('[role=menuitem]')[1]!.click()
  })
  await settle()
  expect(tabTitles()).toEqual(['b.md'])
  expect(activeTitle()).toContain('b.md')

  const rowB = host.querySelector<HTMLElement>(tabSelector)!
  await act(async () => {
    rowB.dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 80, clientY: 40 }),
    )
  })
  await act(async () => {
    host.querySelectorAll<HTMLElement>('[role=menuitem]')[0]!.click()
  })
  await settle()
  expect(tabTitles()).toEqual([])
  expect(query(tabListSelector)).toBeNull()
})

// B5：关闭其他遇到脏标签仍弹确认，取消不关闭，确认后关闭其他
it('B5：关闭其他遇到脏标签弹确认，取消保留、确认后关闭', async () => {
  await mountApp()
  await openFile(`${DIR}\\a.md`)
  await openFile(`${DIR}\\b.md`)
  vi.useFakeTimers()
  try {
    await makeDirtyWithFakeTimers()
    const rowA = () => host.querySelectorAll<HTMLElement>(tabSelector)[0]!
    const openMenu = async () => {
      await act(async () => {
        rowA().dispatchEvent(
          new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 60, clientY: 30 }),
        )
      })
      await act(async () => {
        host.querySelectorAll<HTMLElement>('[role=menuitem]')[1]!.click()
      })
      await advanceFake(0)
    }
    await openMenu()
    expect(host.textContent).toContain('关闭未保存的标签？')
    expect(tabTitles()).toEqual(['a.md', 'b.md'])
    await act(async () => {
      findButton('取消')!.click()
    })
    await advanceFake(0)
    expect(tabTitles()).toEqual(['a.md', 'b.md'])

    await openMenu()
    await act(async () => {
      findButton('关闭并放弃')!.click()
    })
    await advanceFake(0)
    expect(tabTitles()).toEqual(['a.md'])
  } finally {
    vi.useRealTimers()
  }
})

function treeRow(path: string): HTMLElement {
  const el = [...host.querySelectorAll<HTMLElement>('div[title]')].find(
    (d) => d.getAttribute('title') === path,
  )
  if (!el) throw new Error(`tree row not found: ${path}`)
  return el
}

// B6：侧边栏文件行可聚焦，F2 打开重命名弹窗并预填当前名称
it('B6：侧边栏文件行聚焦后 F2 打开重命名弹窗', async () => {
  await mountApp()
  const row = treeRow(`${DIR}\\a.md`)
  await act(async () => {
    row.focus()
  })
  expect(document.activeElement).toBe(row)
  await act(async () => {
    row.dispatchEvent(new KeyboardEvent('keydown', { key: 'F2', bubbles: true, cancelable: true }))
  })
  expect(host.textContent).toContain('重命名')
  const input = host.querySelector<HTMLInputElement>('input')!
  expect(input.value).toBe('a.md')
  await act(async () => {
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  })
  expect(host.textContent).not.toContain('重命名')
})

// B6：Del 在无脏标签时弹回收站确认，取消不删除、确认后走 delete_to_trash
it('B6：侧边栏 Del 弹回收站确认，取消不删、确认后移入回收站', async () => {
  await mountApp()
  const row = treeRow(`${DIR}\\a.md`)
  await act(async () => {
    row.focus()
  })
  await act(async () => {
    row.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true }))
  })
  await settle()
  expect(host.textContent).toContain('移入回收站？')
  expect(deleteCalls).toEqual([])
  await act(async () => {
    findButton('取消')!.click()
  })
  await settle()
  expect(deleteCalls).toEqual([])

  await act(async () => {
    row.focus()
  })
  await act(async () => {
    row.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true }))
  })
  await settle()
  expect(host.textContent).toContain('移入回收站？')
  await act(async () => {
    findButton('移入回收站')!.click()
  })
  await settle()
  expect(deleteCalls).toEqual([`${DIR}\\a.md`])
})

// B6：有脏标签时 Del 沿用既有未保存删除确认，不重复弹回收站确认
it('B6：脏标签按 Del 走既有未保存删除确认，不重复弹窗', async () => {
  await mountApp()
  await openFile(`${DIR}\\a.md`)
  vi.useFakeTimers()
  try {
    await makeDirtyWithFakeTimers()
    const row = treeRow(`${DIR}\\a.md`)
    await act(async () => {
      row.focus()
    })
    await act(async () => {
      row.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true }))
    })
    await advanceFake(0)
    expect(host.textContent).toContain('删除前确认')
    expect(host.textContent).not.toContain('移入回收站？')
    await act(async () => {
      findButton('删除')!.click()
    })
    await advanceFake(0)
    await advanceFake(0)
    expect(deleteCalls).toEqual([`${DIR}\\a.md`])
  } finally {
    vi.useRealTimers()
  }
})

// B6：焦点在编辑器时 F2 / Del 不触发任何文件操作
it('B6：焦点在编辑器时 F2/Del 不触发文件操作', async () => {
  await mountApp()
  await openFile(`${DIR}\\a.md`)
  const pm = query<HTMLElement>('.ProseMirror')!
  await act(async () => {
    pm.focus()
    pm.dispatchEvent(new KeyboardEvent('keydown', { key: 'F2', bubbles: true, cancelable: true }))
    pm.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true }))
  })
  await settle()
  expect(host.textContent).not.toContain('重命名')
  expect(host.textContent).not.toContain('移入回收站？')
  expect(host.textContent).not.toContain('删除前确认')
  expect(deleteCalls).toEqual([])
})

// T2：Ctrl+O 原行为不变（系统文件对话框），Ctrl+Shift+O 只开快捷打开弹窗
it('T2：Ctrl+O 仍调用系统文件对话框，Ctrl+Shift+O 只开快捷打开弹窗', async () => {
  await mountApp()
  vi.mocked(open).mockClear()

  const ctrlO = new KeyboardEvent('keydown', { key: 'o', ctrlKey: true, cancelable: true })
  await act(async () => {
    window.dispatchEvent(ctrlO)
  })
  await settle()
  expect(ctrlO.defaultPrevented).toBe(true)
  expect(vi.mocked(open)).toHaveBeenCalledTimes(1)
  expect(host.querySelector('[role=dialog][aria-label="快捷打开"]')).toBeNull()

  const quick = new KeyboardEvent('keydown', {
    key: 'o',
    ctrlKey: true,
    shiftKey: true,
    cancelable: true,
  })
  await act(async () => {
    window.dispatchEvent(quick)
  })
  await settle()
  expect(quick.defaultPrevented).toBe(true)
  expect(vi.mocked(open)).toHaveBeenCalledTimes(1)
  const dialog = host.querySelector<HTMLElement>('[role=dialog][aria-label="快捷打开"]')
  expect(dialog).not.toBeNull()
  const options = [...host.querySelectorAll('[role=option]')].map((el) => el.textContent ?? '')
  // 列表来自已加载目录树（scanDir mock），按路径字母序首条为 a.md
  expect(options.length).toBeGreaterThan(0)
  expect(options[0]).toContain('a.md')
  // 输入框自动聚焦
  expect(document.activeElement).toBe(dialog!.querySelector('input'))
})

// T2：快捷打开弹窗计入模态阻断源；Enter 走现有 queueOpenFile 打开选中文件
it('T2：快捷打开弹窗开启时全局快捷键被阻断，Enter 打开选中文件', async () => {
  await mountApp()
  vi.mocked(open).mockClear()

  await act(async () => {
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'o', ctrlKey: true, shiftKey: true, cancelable: true }),
    )
  })
  await settle()
  expect(host.querySelector('[role=dialog][aria-label="快捷打开"]')).not.toBeNull()

  // 弹窗自身计入阻断源：Ctrl+N/O/S 均不生效
  await pressGlobalShortcuts()
  expect(tabTitles()).toEqual([])
  expect(vi.mocked(open)).not.toHaveBeenCalled()
  expect(host.querySelector('[role=dialog][aria-label="快捷打开"]')).not.toBeNull()

  // Enter 走 queueOpenFile 打开当前高亮的首个文件 a.md
  const input = host.querySelector<HTMLInputElement>(
    '[role=dialog][aria-label="快捷打开"] input',
  )!
  await act(async () => {
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
  })
  await settle()
  expect(host.querySelector('[role=dialog][aria-label="快捷打开"]')).toBeNull()
  expect(tabTitles()).toEqual(['a.md'])
  expect(editorText()).toBe('AAAA')
})

// v1.0.10：Ctrl+/ 切换 Markdown 源码模式，源码框原文直接写盘，不经过 Tiptap 重新序列化
it('Ctrl+/ 切换源码模式：源码框显示原文、Tab 插入制表符、自动保存原文、再切回所见即所得', async () => {
  await mountApp()
  await openFile(`${DIR}\\a.md`)
  let editorHost = query('.mdp-editor-host')
  for (let i = 0; i < 100 && !editorHost; i++) {
    await act(async () => {
      await tick()
    })
    editorHost = query('.mdp-editor-host')
  }
  expect(editorHost).not.toBeNull()
  const toggle = () =>
    act(async () => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: '/', ctrlKey: true, cancelable: true }),
      )
    })

  await toggle()
  const area = query<HTMLTextAreaElement>('textarea[aria-label="Markdown 源码"]')
  expect(area).not.toBeNull()
  expect(area!.value).toBe('# A\n\nAAA')
  // 源码态下 Tiptap 编辑器仍挂载，只是被 hidden 包裹
  expect(host.querySelector('.mdp-editor-paper > div.hidden')).not.toBeNull()
  expect(query('.mdp-editor-host')).toBe(editorHost)

  vi.useFakeTimers()
  try {
    // 源码框内 Tab 插入制表符（happy-dom 无 execCommand，走 setRangeText 兜底）
    const tabEvent = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
    await act(async () => {
      area!.setSelectionRange(5, 5)
      area!.dispatchEvent(tabEvent)
    })
    expect(tabEvent.defaultPrevented).toBe(true)
    expect(area!.value).toBe('# A\n\n\tAAA')

    // 在源码框继续输入原文：通过原生 setter 绕过 React value tracker 触发 onChange
    const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
    await act(async () => {
      setValue.call(area, '# A\n\n\tAAA 原样*文本*')
      area!.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await advanceFake(600)
    await advanceFake(0)
    expect(written[`${DIR}\\a.md`]).toBe('# A\n\n\tAAA 原样*文本*')

    // 再按 Ctrl+/ 切回所见即所得并重新载入
    await toggle()
    await advanceFake(0)
    expect(query('textarea[aria-label="Markdown 源码"]')).toBeNull()
    expect(host.querySelector('.mdp-editor-paper > div.hidden')).toBeNull()
    expect(query('.mdp-editor-host')).toBe(editorHost)
    expect(editorText()).toContain('原样')
  } finally {
    vi.useRealTimers()
  }
})

/** 假时钟下派发一次全局快捷键并结算同步 / 微任务 */
async function pressCtrlKeyFake(key: string) {
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey: true, cancelable: true }))
  })
  await advanceFake(0)
}

// v1.0.12 T5：正文 250ms 延迟上报后，读取正文的路径必须先用 flushMarkdown 结清最后一次按键
it('手动保存：输入后 250ms 内 Ctrl+S，写盘包含最后一次按键', async () => {
  await mountApp()
  await openFile(`${DIR}\\a.md`)
  vi.useFakeTimers()
  try {
    await makeDirtyWithFakeTimers()
    expect(liveEditor().getMarkdown()).toBe('# A\n\nAAA!')
    // 仅推进 30ms（< 250ms 延迟上报）：立即手动保存
    await pressCtrlKeyFake('s')
    await advanceFake(0)
    expect(written[`${DIR}\\a.md`]).toBe('# A\n\nAAA!')
    expect(host.querySelector('[title="有未保存改动"]')).toBeNull()
  } finally {
    vi.useRealTimers()
  }
})

it('另存为：输入后 250ms 内 Ctrl+S 触发另存，写入包含最后一次按键的正文', async () => {
  await mountApp()
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', ctrlKey: true }))
  })
  await settle()
  vi.useFakeTimers()
  try {
    await appendTextFake('草稿正文')
    expect(liveEditor().getMarkdown()).toBe('草稿正文')
    saveTarget = `${DIR}\\saved.md`
    await pressCtrlKeyFake('s')
    await advanceFake(0)
    await advanceFake(0)
    expect(written[`${DIR}\\saved.md`]).toBe('草稿正文')
  } finally {
    vi.useRealTimers()
  }
})

it('A 标签输入后 250ms 内切到 B 再切回 A：A 含最后一次按键，B 不受影响', async () => {
  await mountApp()
  await openFile(`${DIR}\\a.md`)
  await openFile(`${DIR}\\b.md`)
  await clickTab(0)
  vi.useFakeTimers()
  try {
    await makeDirtyWithFakeTimers()
    expect(liveEditor().getMarkdown()).toBe('# A\n\nAAA!')
    // 未到 250ms 就切走
    await clickTabFake(1)
    expect(activeTitle()).toContain('b.md')
    expect(liveEditor().getMarkdown()).toBe('# B\n\nBBB')
    await clickTabFake(0)
    expect(activeTitle()).toContain('a.md')
    expect(liveEditor().getMarkdown()).toBe('# A\n\nAAA!')
    await clickTabFake(1)
    expect(liveEditor().getMarkdown()).toBe('# B\n\nBBB')
    // 推进到自动保存：A 写入含最后一次按键的正文，B 未被改动不写盘
    await advanceFake(600)
    expect(written[`${DIR}\\a.md`]).toBe('# A\n\nAAA!')
    expect(written[`${DIR}\\b.md`]).toBeUndefined()
  } finally {
    vi.useRealTimers()
  }
})

it('关闭标签前保存：输入后 250ms 内确认保存，落盘包含最后一次按键', async () => {
  await mountApp()
  await openFile(`${DIR}\\a.md`)
  vi.useFakeTimers()
  try {
    await makeDirtyWithFakeTimers()
    const closeBtn = query<HTMLElement>(`${tabSelector} button[title="关闭标签"]`)!
    await act(async () => {
      closeBtn.click()
    })
    await advanceFake(0)
    expect(host.textContent).toContain('关闭未保存的标签？')
    await act(async () => {
      findButton('保存')!.click()
    })
    await advanceFake(0)
    await advanceFake(0)
    expect(written[`${DIR}\\a.md`]).toBe('# A\n\nAAA!')
    expect(tabTitles()).toEqual([])
  } finally {
    vi.useRealTimers()
  }
})

it('退出前保存：输入后 250ms 内确认保存并退出，落盘包含最后一次按键', async () => {
  await mountApp()
  await openFile(`${DIR}\\a.md`)
  vi.useFakeTimers()
  try {
    await makeDirtyWithFakeTimers()
    const handler = windowApi.closeHandlers.at(-1)!
    await act(async () => {
      handler({ preventDefault: vi.fn() })
    })
    await advanceFake(0)
    expect(host.textContent).toContain('退出前保存更改？')
    await act(async () => {
      findButton('保存并退出')!.click()
    })
    await advanceFake(0)
    await advanceFake(0)
    expect(written[`${DIR}\\a.md`]).toBe('# A\n\nAAA!')
    expect(windowApi.destroy).toHaveBeenCalledTimes(1)
  } finally {
    vi.useRealTimers()
  }
})

it('切换到源码模式：输入后 250ms 内 Ctrl+/，源码框包含最后一次按键', async () => {
  await mountApp()
  await openFile(`${DIR}\\a.md`)
  vi.useFakeTimers()
  try {
    await makeDirtyWithFakeTimers()
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: '/', ctrlKey: true, cancelable: true }),
      )
    })
    await advanceFake(0)
    const area = query<HTMLTextAreaElement>('textarea[aria-label="Markdown 源码"]')
    expect(area).not.toBeNull()
    expect(area!.value).toBe('# A\n\nAAA!')
  } finally {
    vi.useRealTimers()
  }
})

it('外部变更比对：输入后 250ms 内收到同内容外部变更，不误判为冲突', async () => {
  await mountApp()
  await openFile(`${DIR}\\a.md`)
  vi.useFakeTimers()
  try {
    await makeDirtyWithFakeTimers()
    // 磁盘上的新内容与本地最后一次按键完全一致
    FILES[`${DIR}\\a.md`] = '# A\n\nAAA!'
    await act(async () => {
      listeners['fs://file-changed']?.({ payload: `${DIR}\\a.md` })
    })
    await advanceFake(0)
    await advanceFake(0)
    expect(host.textContent).not.toContain('文件已被外部修改')
    expect(host.textContent).not.toContain('已被外部修改，已重新加载')
    expect(liveEditor().getMarkdown()).toBe('# A\n\nAAA!')
    // 本地仍保持未保存状态，未被外部重载覆盖
    expect(host.querySelector('[title="有未保存改动"]')).not.toBeNull()
  } finally {
    FILES[`${DIR}\\a.md`] = '# A\n\nAAA'
    vi.useRealTimers()
  }
})

it('放弃修改后重新载入：被放弃的编辑不会在随后写回正文缓存', async () => {
  await mountApp()
  await openFile(`${DIR}\\a.md`)
  vi.useFakeTimers()
  try {
    await makeDirtyWithFakeTimers()
    expect(liveEditor().getMarkdown()).toBe('# A\n\nAAA!')
    const handler = windowApi.closeHandlers.at(-1)!
    await act(async () => {
      handler({ preventDefault: vi.fn() })
    })
    await advanceFake(0)
    expect(host.textContent).toContain('退出前保存更改？')
    await act(async () => {
      findButton('不保存并退出')!.click()
    })
    await advanceFake(0)
    await advanceFake(0)
    expect(windowApi.destroy).toHaveBeenCalledTimes(1)
    expect(written[`${DIR}\\a.md`]).toBeUndefined()
    // 编辑器重新载入最后落盘版本，不残留被放弃的 '!'
    expect(liveEditor().getMarkdown()).toBe('# A\n\nAAA')
    // 越过 250ms 延迟上报窗口：被放弃的编辑不得再写回正文缓存
    await advanceFake(300)
    expect(written[`${DIR}\\a.md`]).toBeUndefined()
    // 再手动保存：写入的必须是最后落盘版本，而不是被放弃的编辑
    await pressCtrlKeyFake('s')
    await advanceFake(0)
    expect(written[`${DIR}\\a.md`]).toBe('# A\n\nAAA')
  } finally {
    vi.useRealTimers()
  }
})
