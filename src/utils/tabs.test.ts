import { describe, expect, it } from 'vitest'
import type { Tab } from '../types'
import {
  closeTab,
  closeTabsMatching,
  createDraftTab,
  createFileTab,
  isUnder,
  openOrFocusTab,
  restoreTabs,
  retargetTabs,
  samePath,
  toOpenTabRecords,
} from './tabs'

/** id 默认等于 path；title 默认 a.md */
function fileTab(id: string, path: string = id, title: string = 'a.md'): Tab {
  return { ...createFileTab(path, title, 'content'), id }
}

/** 删除场景：sub 下两个文件 + 外部一个文件 */
function deleteTabs(): Tab[] {
  return [
    fileTab('a', 'E:\\docs\\sub\\a.md', 'a.md'),
    fileTab('b', 'E:\\docs\\sub\\b.md', 'b.md'),
    fileTab('c', 'E:\\docs\\c.md', 'c.md'),
  ]
}

describe('samePath', () => {
  it('Windows 下大小写不敏感', () => {
    expect(samePath('E:\\Docs\\A.md', 'e:\\docs\\a.md')).toBe(true)
  })

  it('分隔符归一化', () => {
    expect(samePath('E:/Docs/a.md', 'E:\\Docs\\a.md')).toBe(true)
  })

  it('不同文件不相等', () => {
    expect(samePath('E:\\Docs\\a.md', 'E:\\Docs\\b.md')).toBe(false)
    expect(samePath('E:\\Docs\\a.md', 'E:\\Docs\\a.md.bak')).toBe(false)
  })

  it('显示用的原始大小写不被改动', () => {
    const tabs = openOrFocusTab([], 'E:\\Docs\\A.MD', 'A.MD', 'x').tabs
    expect(tabs[0]?.path).toBe('E:\\Docs\\A.MD')
  })
})

describe('isUnder', () => {
  it('自身或子路径算在内', () => {
    expect(isUnder('E:\\docs', 'E:\\docs\\a\\b.md')).toBe(true)
    expect(isUnder('E:\\docs', 'e:/DOCS/a.md')).toBe(true)
    expect(isUnder('E:\\docs', 'E:\\docs')).toBe(true)
  })

  it('前缀相同的不同目录不算', () => {
    expect(isUnder('E:\\docs', 'E:\\docs2\\a.md')).toBe(false)
  })
})

describe('openOrFocusTab', () => {
  it('未打开的文件追加为新标签', () => {
    const result = openOrFocusTab([], 'E:\\a.md', 'a.md', 'hello')
    expect(result.opened).toBe(true)
    expect(result.tabs).toHaveLength(1)
    expect(result.tab.path).toBe('E:\\a.md')
    expect(result.tab.lastSavedContent).toBe('hello')
    expect(result.tab.dirty).toBe(false)
  })

  it('已打开的文件（忽略大小写与分隔符）只聚焦，不重复追加', () => {
    const first = openOrFocusTab([], 'E:\\a.md', 'a.md', 'hello').tabs
    const again = openOrFocusTab(first, 'e:/A.MD', 'A.MD', 'changed')
    expect(again.opened).toBe(false)
    expect(again.tabs).toBe(first)
    expect(again.tabs).toHaveLength(1)
    expect(again.tab.lastSavedContent).toBe('hello')
  })

  it('草稿允许同时存在多个', () => {
    const first = openOrFocusTab([], 'E:\\a.md', 'a.md', 'hello').tabs
    const withDraft = [...first, createDraftTab(), createDraftTab()]
    expect(withDraft).toHaveLength(3)
    expect(withDraft.filter((t) => t.path === null)).toHaveLength(2)
  })
})

describe('closeTab', () => {
  const tabs = [fileTab('a'), fileTab('b'), fileTab('c')]

  it('关闭当前标签时激活右邻', () => {
    const result = closeTab(tabs, 'a', 'a')
    expect(result.tabs.map((t) => t.id)).toEqual(['b', 'c'])
    expect(result.activeId).toBe('b')
  })

  it('没有右邻时激活左邻', () => {
    const result = closeTab(tabs, 'c', 'c')
    expect(result.activeId).toBe('b')
  })

  it('关闭后台标签不影响当前标签', () => {
    const result = closeTab(tabs, 'b', 'c')
    expect(result.activeId).toBe('c')
  })

  it('关闭最后一个标签返回空态', () => {
    const result = closeTab([fileTab('a')], 'a', 'a')
    expect(result.tabs).toEqual([])
    expect(result.activeId).toBeNull()
  })

  it('关闭不存在的标签无副作用', () => {
    expect(closeTab(tabs, 'zzz', 'a')).toEqual({ tabs, activeId: 'a' })
  })
})

describe('rename / move 路径匹配', () => {
  it('重命名当前标签与其后台标签都要更新', () => {
    const tabs = [fileTab('E:\\docs\\a.md'), fileTab('E:\\docs\\b.md')]
    const result = retargetTabs(tabs, 'E:\\docs\\a.md', 'E:\\docs\\renamed.md')
    expect(result[0]?.path).toBe('E:\\docs\\renamed.md')
    expect(result[0]?.title).toBe('renamed.md')
    expect(result[1]).toBe(tabs[1])
  })

  it('仅改变大小写的重命名同样更新显示路径与标题', () => {
    const result = retargetTabs([fileTab('E:\\docs\\readme.md')], 'E:\\docs\\readme.md', 'E:\\docs\\README.md')
    expect(result[0]?.path).toBe('E:\\docs\\README.md')
    expect(result[0]?.title).toBe('README.md')
  })

  it('重命名文件夹会更新其下所有标签，其它标签不变', () => {
    const tabs = [fileTab('E:\\docs\\sub\\a.md'), fileTab('E:\\docs\\sub\\b.md'), fileTab('E:\\other\\a.md')]
    const result = retargetTabs(tabs, 'E:\\docs\\sub', 'E:\\docs\\notes')
    expect(result.map((t) => t.path)).toEqual(['E:\\docs\\notes\\a.md', 'E:\\docs\\notes\\b.md', 'E:\\other\\a.md'])
  })

  it('移动文件后标签指向新位置', () => {
    const result = retargetTabs([fileTab('E:\\a.md')], 'E:\\a.md', 'E:\\archive\\a.md')
    expect(result[0]?.path).toBe('E:\\archive\\a.md')
  })
})

describe('delete 路径匹配', () => {
  it('删除文件：关闭该文件对应的标签，不波及同目录其它标签', () => {
    const result = closeTabsMatching(deleteTabs(), 'a', (t) => t.path !== null && isUnder('E:\\docs\\sub\\a.md', t.path))
    expect(result.tabs.map((t) => t.path)).toEqual(['E:\\docs\\sub\\b.md', 'E:\\docs\\c.md'])
    expect(result.activeId).toBe('b')
  })

  it('删除目录：关闭其下所有标签', () => {
    const result = closeTabsMatching(deleteTabs(), 'a', (t) => t.path !== null && isUnder('E:\\docs\\sub', t.path))
    expect(result.tabs.map((t) => t.path)).toEqual(['E:\\docs\\c.md'])
    expect(result.activeId).toBe('c')
  })

  it('没有命中时不改变当前标签', () => {
    const tabs = deleteTabs()
    const result = closeTabsMatching(tabs, 'c', (t) => t.path !== null && isUnder('E:\\nowhere', t.path))
    expect(result.tabs).toBe(tabs)
    expect(result.activeId).toBe('c')
  })
})

describe('restoreTabs', () => {
  const readOk = async () => 'restored'

  it('恢复存在的文件并按 activeTabPath 聚焦', async () => {
    const result = await restoreTabs(
      [
        { path: 'E:\\a.md', title: 'a.md', active: false },
        { path: 'E:\\b.md', title: 'b.md', active: true },
      ],
      'e:/B.md',
      readOk,
    )
    expect(result.tabs.map((t) => t.path)).toEqual(['E:\\a.md', 'E:\\b.md'])
    expect(result.tabs.every((t) => !t.dirty)).toBe(true)
    expect(result.activeId).toBe(result.tabs[1]?.id)
    expect(result.skipped).toBe(0)
  })

  it('文件已不存在时跳过并计数', async () => {
    const result = await restoreTabs(
      [
        { path: 'E:\\a.md', title: 'a.md', active: false },
        { path: 'E:\\gone.md', title: 'gone.md', active: false },
      ],
      null,
      async (path) => {
        if (path.includes('gone')) throw new Error('not found')
        return 'ok'
      },
    )
    expect(result.tabs.map((t) => t.path)).toEqual(['E:\\a.md'])
    expect(result.skipped).toBe(1)
    expect(result.activeId).toBe(result.tabs[0]?.id)
  })

  it('activeTabPath 指向的文件被跳过时回退到首个标签', async () => {
    const result = await restoreTabs(
      [
        { path: 'E:\\a.md', title: 'a.md', active: false },
        { path: 'E:\\gone.md', title: 'gone.md', active: false },
      ],
      'E:\\gone.md',
      async (path) => {
        if (path.includes('gone')) throw new Error('not found')
        return 'ok'
      },
    )
    expect(result.activeId).toBe(result.tabs[0]?.id)
  })

  it('全部失效时得到空会话', async () => {
    const result = await restoreTabs([{ path: 'E:\\gone.md', title: 'gone.md', active: true }], null, async () => {
      throw new Error('not found')
    })
    expect(result.tabs).toEqual([])
    expect(result.activeId).toBeNull()
    expect(result.skipped).toBe(1)
  })

  it('重复路径只恢复一次', async () => {
    const result = await restoreTabs(
      [
        { path: 'E:\\a.md', title: 'a.md', active: false },
        { path: 'e:/A.md', title: 'A.md', active: false },
      ],
      null,
      readOk,
    )
    expect(result.tabs).toHaveLength(1)
  })
})

describe('toOpenTabRecords', () => {
  it('只持久化文件标签，并标记当前标签', () => {
    const records = toOpenTabRecords([fileTab('a', 'E:\\a.md'), createDraftTab(), fileTab('b', 'E:\\b.md', 'b.md')], 'b')
    expect(records).toEqual([
      { path: 'E:\\a.md', title: 'a.md', active: false },
      { path: 'E:\\b.md', title: 'b.md', active: true },
    ])
  })
})
