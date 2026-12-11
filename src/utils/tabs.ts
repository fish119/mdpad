import type { OpenTabRecord } from '../api'
import type { Tab } from '../types'
import { detectSourceFormat, detectUnsupportedMarkdown } from './markdownGuard'

// ---------------------------------------------------------------------------
// 路径工具：Windows 路径不区分大小写，分隔符归一化后再比较；显示始终用原始字符串
// ---------------------------------------------------------------------------

/** 比较键：统一为反斜杠并小写（仅用于比较，不用于显示） */
export function pathKey(path: string): string {
  return path.replace(/\//g, '\\').toLowerCase()
}

/** 路径是否指向同一位置（大小写不敏感、分隔符归一化） */
export function samePath(a: string, b: string): boolean {
  return pathKey(a) === pathKey(b)
}

/** child 是否位于 parent 之内或与 parent 相同 */
export function isUnder(parent: string, child: string): boolean {
  const p = pathKey(parent)
  const c = pathKey(child)
  return c === p || c.startsWith(p.endsWith('\\') ? p : `${p}\\`)
}

/** 从文件路径或标题里提取纯文件名（含扩展名）。 */
export function fileNameOf(path: string | null, fallbackTitle?: string): string {
  if (path) return path.split(/[\\/]/).pop() ?? path
  return fallbackTitle ?? '未命名'
}

/** 取文件所在目录，用于另存为时默认定位。 */
export function dirOf(path: string | null): string | null {
  if (!path) return null
  const idx = Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/'))
  return idx >= 0 ? path.slice(0, idx) : null
}

const OPEN_EXTENSIONS = /\.(md|markdown|mdown|mkd|mkdn|txt|text)$/i

export function isSupportedOpenPath(path: string): boolean {
  return OPEN_EXTENSIONS.test(path)
}

// ---------------------------------------------------------------------------
// 标签纯逻辑：全部返回新数组，不修改入参
// ---------------------------------------------------------------------------

let tabSeq = 0

/** 生成标签 id（同一毫秒内也唯一） */
export function nextTabId(): string {
  tabSeq += 1
  return `tab-${Date.now().toString(36)}-${tabSeq.toString(36)}`
}

export function createFileTab(path: string, title: string, content: string): Tab {
  return {
    id: nextTabId(),
    path,
    title,
    dirty: false,
    lastSavedContent: content,
    scrollTop: 0,
    selection: null,
    externalChange: null,
    unsupportedReason: detectUnsupportedMarkdown(content),
    ...detectSourceFormat(content),
  }
}

/** 新建草稿标签：path 为 null，不落盘；草稿允许同时存在多个 */
export function createDraftTab(): Tab {
  return {
    id: nextTabId(),
    path: null,
    title: '未命名',
    dirty: false,
    lastSavedContent: '',
    scrollTop: 0,
    selection: null,
    externalChange: null,
    unsupportedReason: null,
    lineEnding: '\n',
    trailingNewline: false,
  }
}

/** 按路径查找标签下标（草稿不参与），找不到返回 -1 */
export function findTabIndexByPath(tabs: Tab[], path: string): number {
  return tabs.findIndex((tab) => tab.path !== null && samePath(tab.path, path))
}

/**
 * 打开或聚焦：路径已打开则只聚焦（返回原数组），未打开则追加到末尾。
 * opened=false 表示命中已有标签，调用方不得重复读取 / 重复追加。
 */
export function openOrFocusTab(
  tabs: Tab[],
  path: string,
  title: string,
  content: string,
): { tabs: Tab[]; tab: Tab; opened: boolean } {
  const index = findTabIndexByPath(tabs, path)
  if (index >= 0) {
    return { tabs, tab: tabs[index] as Tab, opened: false }
  }
  const tab = createFileTab(path, title, content)
  return { tabs: [...tabs, tab], tab, opened: true }
}

/** 关闭单个标签：关闭的是当前标签时优先激活右邻，无右邻取左邻，全部关闭返回 null */
export function closeTab(
  tabs: Tab[],
  id: string,
  activeId: string | null,
): { tabs: Tab[]; activeId: string | null } {
  const index = tabs.findIndex((tab) => tab.id === id)
  if (index < 0) return { tabs, activeId }
  const next = tabs.filter((tab) => tab.id !== id)
  return {
    tabs: next,
    activeId: activeId === id ? neighborActiveId(next, index) : activeId,
  }
}

/** 关闭所有命中 predicate 的标签；当前标签被关闭时按「右邻优先」重新取激活标签 */
export function closeTabsMatching(
  tabs: Tab[],
  activeId: string | null,
  predicate: (tab: Tab) => boolean,
): { tabs: Tab[]; activeId: string | null } {
  const next = tabs.filter((tab) => !predicate(tab))
  if (next.length === tabs.length) return { tabs, activeId }
  if (activeId === null || next.some((tab) => tab.id === activeId)) {
    return { tabs: next, activeId }
  }
  const activeIndex = tabs.findIndex((tab) => tab.id === activeId)
  const removedBefore = tabs.filter((tab, i) => i < activeIndex && predicate(tab)).length
  return { tabs: next, activeId: neighborActiveId(next, activeIndex - removedBefore) }
}

function neighborActiveId(after: Tab[], index: number): string | null {
  // 右邻 = 原下标在新数组中的元素；没有右邻则取左邻
  return after[index]?.id ?? after[index - 1]?.id ?? null
}

/** 文件 / 目录重命名或移动后，同步更新所有落在旧路径（含其子路径）上的标签 */
export function retargetTabs(tabs: Tab[], from: string, to: string): Tab[] {
  if (from === to) return tabs
  return tabs.map((tab) => {
    if (tab.path === null || !isUnder(from, tab.path)) return tab
    if (samePath(tab.path, from)) return { ...tab, path: to, title: fileNameOf(to) }
    return { ...tab, path: to + tab.path.slice(from.length) }
  })
}

// ---------------------------------------------------------------------------
// 重启恢复
// ---------------------------------------------------------------------------

export interface RestoredSession {
  tabs: Tab[]
  activeId: string | null
  /** 文件已不存在（或无法读取）而被跳过的标签数 */
  skipped: number
  /** 配置记录的当前标签被跳过（已失效），调用方可据此提示 */
  activeSkipped: boolean
}

/**
 * 由持久化记录还原标签：过滤不存在 / 读不出的文件，不恢复草稿。
 * readFile 的失败（文件被删、权限不足等）一律降级为跳过，不抛错。
 */
export async function restoreTabs(
  records: OpenTabRecord[],
  activeTabPath: string | null,
  readFile: (path: string) => Promise<string>,
): Promise<RestoredSession> {
  const seen: string[] = []
  const unique = records.filter((record) => {
    const key = pathKey(record.path)
    if (!record.path || seen.includes(key)) return false
    seen.push(key)
    return true
  })
  const contents = await Promise.all(
    unique.map(async (record) => {
      try {
        if (!isSupportedOpenPath(record.path)) throw new Error('unsupported')
        return await readFile(record.path)
      } catch {
        return null
      }
    }),
  )
  const tabs: Tab[] = []
  let skipped = 0
  unique.forEach((record, index) => {
    const content = contents[index]
    if (content === null) {
      skipped += 1
      return
    }
    tabs.push(
      createFileTab(
        record.path,
        record.title || fileNameOf(record.path),
        content,
      ),
    )
  })

  let activeId: string | null = null
  if (activeTabPath) {
    const index = findTabIndexByPath(tabs, activeTabPath)
    if (index >= 0) {
      activeId = tabs[index].id
    }
  }
  if (activeId === null) {
    const marked = unique.findIndex((record) => record.active)
    const index = marked >= 0 ? findTabIndexByPath(tabs, unique[marked].path) : -1
    activeId = index >= 0 ? tabs[index].id : (tabs[0]?.id ?? null)
  }

  return {
    tabs,
    activeId,
    skipped,
    activeSkipped: activeTabPath !== null && findTabIndexByPath(tabs, activeTabPath) < 0,
  }
}

/** 持久化用的标签记录：只含文件标签（草稿不持久化） */
export function toOpenTabRecords(tabs: Tab[], activeId: string | null): OpenTabRecord[] {
  return tabs
    .filter((tab) => tab.path !== null)
    .map((tab) => ({
      path: tab.path as string,
      title: tab.title,
      active: tab.id === activeId,
    }))
}
