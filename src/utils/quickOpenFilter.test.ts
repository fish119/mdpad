import { describe, expect, it } from 'vitest'
import type { TreeNode } from '../types'
import {
  QUICK_OPEN_LIMIT,
  filterQuickOpenFiles,
  flattenQuickOpenFiles,
} from './quickOpenFilter'

function file(path: string): TreeNode {
  return { name: path.split('\\').pop()!, path, isDir: false }
}

function dir(name: string, path: string, children?: TreeNode[]): TreeNode {
  return { name, path, isDir: true, children }
}

const TREES: Record<string, TreeNode[]> = {
  'E:\\ws1': [
    dir('docs', 'E:\\ws1\\docs', [
      file('E:\\ws1\\docs\\Beta.md'),
      file('E:\\ws1\\docs\\alpha.md'),
    ]),
    file('E:\\ws1\\Root.md'),
    dir('empty', 'E:\\ws1\\empty', []),
  ],
  'E:\\ws2': [
    file('E:\\ws2\\gamma.md'),
    dir('src', 'E:\\ws2\\src', [file('E:\\ws2\\src\\Alpha.ts')]),
  ],
}

describe('flattenQuickOpenFiles', () => {
  it('排除文件夹并合并多个 workspace，按路径字母序排序', () => {
    const files = flattenQuickOpenFiles(TREES)
    expect(files.map((f) => f.relativePath)).toEqual([
      'docs/alpha.md',
      'docs/Beta.md',
      'gamma.md',
      'Root.md',
      'src/Alpha.ts',
    ])
    // 文件名不包含任何文件夹名
    const names = files.map((f) => f.name)
    expect(names).not.toContain('docs')
    expect(names).not.toContain('empty')
    expect(names).not.toContain('src')
    // 多 workspace 合并：两个工作区的文件都在，并带绝对路径与工作区信息
    expect(files.find((f) => f.relativePath === 'src/Alpha.ts')).toMatchObject({
      path: 'E:\\ws2\\src\\Alpha.ts',
      workspace: 'E:\\ws2',
      workspaceName: 'ws2',
    })
    expect(files.find((f) => f.relativePath === 'docs/alpha.md')).toMatchObject({
      path: 'E:\\ws1\\docs\\alpha.md',
      workspace: 'E:\\ws1',
      workspaceName: 'ws1',
    })
  })

  it('空目录树与无子节点的目录不产生条目', () => {
    expect(flattenQuickOpenFiles({})).toEqual([])
    expect(
      flattenQuickOpenFiles({
        'E:\\ws': [dir('only-folder', 'E:\\ws\\only-folder', [])],
      }),
    ).toEqual([])
  })
})

describe('filterQuickOpenFiles', () => {
  const files = flattenQuickOpenFiles(TREES)

  it('空查询返回全部文件且不截断', () => {
    const result = filterQuickOpenFiles(files, '')
    expect(result.items.map((f) => f.relativePath)).toEqual([
      'docs/alpha.md',
      'docs/Beta.md',
      'gamma.md',
      'Root.md',
      'src/Alpha.ts',
    ])
    expect(result.total).toBe(5)
    expect(result.truncated).toBe(false)
  })

  it('仅空白查询也视为空查询', () => {
    expect(filterQuickOpenFiles(files, '   ').total).toBe(5)
  })

  it('大小写不敏感匹配文件名', () => {
    expect(filterQuickOpenFiles(files, 'ALPHA').items.map((f) => f.relativePath)).toEqual([
      'docs/alpha.md',
      'src/Alpha.ts',
    ])
    expect(filterQuickOpenFiles(files, 'beta').items.map((f) => f.relativePath)).toEqual([
      'docs/Beta.md',
    ])
  })

  it('子串匹配相对路径（含目录段）', () => {
    expect(filterQuickOpenFiles(files, 'docs/al').items.map((f) => f.relativePath)).toEqual([
      'docs/alpha.md',
    ])
    expect(filterQuickOpenFiles(files, 'src/').items.map((f) => f.relativePath)).toEqual([
      'src/Alpha.ts',
    ])
    // Windows 习惯的反斜杠在查询里也按路径分隔符处理
    expect(filterQuickOpenFiles(files, 'docs\\beta').items.map((f) => f.relativePath)).toEqual([
      'docs/Beta.md',
    ])
  })

  it('子串匹配文件名（不要求前缀）', () => {
    expect(filterQuickOpenFiles(files, 'mm').items.map((f) => f.relativePath)).toEqual([
      'gamma.md',
    ])
    expect(filterQuickOpenFiles(files, 'oot').items.map((f) => f.relativePath)).toEqual([
      'Root.md',
    ])
  })

  it('无匹配时返回空列表', () => {
    const result = filterQuickOpenFiles(files, '不存在的文件')
    expect(result.items).toEqual([])
    expect(result.total).toBe(0)
    expect(result.truncated).toBe(false)
  })

  it('超过上限截断到 50 条并标记 truncated，仍保留匹配总数', () => {
    const many = flattenQuickOpenFiles({
      'E:\\ws': Array.from({ length: 60 }, (_, i) =>
        file(`E:\\ws\\file-${String(i).padStart(2, '0')}.md`),
      ),
    })
    const all = filterQuickOpenFiles(many, '')
    expect(all.items).toHaveLength(QUICK_OPEN_LIMIT)
    expect(all.items).toHaveLength(50)
    expect(all.total).toBe(60)
    expect(all.truncated).toBe(true)
    expect(all.items[0].relativePath).toBe('file-00.md')
    expect(all.items[49].relativePath).toBe('file-49.md')

    // 继续输入缩小范围后不再截断
    const narrowed = filterQuickOpenFiles(many, 'file-59')
    expect(narrowed.items.map((f) => f.relativePath)).toEqual(['file-59.md'])
    expect(narrowed.total).toBe(1)
    expect(narrowed.truncated).toBe(false)

    // limit 可显式传入
    const limited = filterQuickOpenFiles(many, '', 2)
    expect(limited.items).toHaveLength(2)
    expect(limited.total).toBe(60)
    expect(limited.truncated).toBe(true)
  })
})
