import type { TreeNode } from '../types'

/** 快捷打开列表最多展示的条数 */
export const QUICK_OPEN_LIMIT = 50

export interface QuickOpenFile {
  /** 文件绝对路径，用于交给打开管线 */
  path: string
  /** 文件名（不含目录） */
  name: string
  /** 相对所属工作区根的路径，统一用 / 分隔 */
  relativePath: string
  /** 所属工作区根路径 */
  workspace: string
  /** 工作区显示名（根路径最后一段） */
  workspaceName: string
}

export interface QuickOpenResult {
  /** 截断后的展示结果 */
  items: QuickOpenFile[]
  /** 匹配总数（截断前） */
  total: number
  /** 匹配数是否超过上限 */
  truncated: boolean
}

function workspaceNameOf(workspace: string): string {
  const parts = workspace.split(/[\\/]/).filter((part) => part.length > 0)
  return parts.length > 0 ? parts[parts.length - 1] : workspace
}

function joinRelative(prefix: string, name: string): string {
  return prefix ? `${prefix}/${name}` : name
}

function collectFiles(
  nodes: TreeNode[],
  prefix: string,
  workspace: string,
  workspaceName: string,
  out: QuickOpenFile[],
): void {
  for (const node of nodes) {
    if (node.isDir) {
      if (node.children && node.children.length > 0) {
        collectFiles(node.children, joinRelative(prefix, node.name), workspace, workspaceName, out)
      }
      continue
    }
    out.push({
      path: node.path,
      name: node.name,
      relativePath: joinRelative(prefix, node.name),
      workspace,
      workspaceName,
    })
  }
}

function compareFiles(a: QuickOpenFile, b: QuickOpenFile): number {
  const ar = a.relativePath.toLowerCase()
  const br = b.relativePath.toLowerCase()
  if (ar !== br) return ar < br ? -1 : 1
  const ap = a.path.toLowerCase()
  const bp = b.path.toLowerCase()
  if (ap !== bp) return ap < bp ? -1 : 1
  if (a.path !== b.path) return a.path < b.path ? -1 : 1
  return 0
}

/**
 * 汇总所有已加载工作区目录树中的文件（不含文件夹），
 * 生成相对路径并按路径字母序排序。仅遍历内存中的 trees，不触发任何读盘。
 */
export function flattenQuickOpenFiles(trees: Record<string, TreeNode[]>): QuickOpenFile[] {
  const out: QuickOpenFile[] = []
  for (const [workspace, nodes] of Object.entries(trees)) {
    if (!nodes || nodes.length === 0) continue
    collectFiles(nodes, '', workspace, workspaceNameOf(workspace), out)
  }
  out.sort(compareFiles)
  return out
}

/**
 * 大小写不敏感子串过滤：匹配相对路径或文件名。
 * 单遍 O(n) 扫描；超过上限后只计数不再收集，用于提示「显示前 N 条」。
 */
export function filterQuickOpenFiles(
  files: QuickOpenFile[],
  query: string,
  limit: number = QUICK_OPEN_LIMIT,
): QuickOpenResult {
  const normalized = query.trim().replace(/\\/g, '/').toLowerCase()
  const items: QuickOpenFile[] = []
  let total = 0
  for (const file of files) {
    if (
      normalized.length > 0 &&
      !file.relativePath.toLowerCase().includes(normalized) &&
      !file.name.toLowerCase().includes(normalized)
    ) {
      continue
    }
    total += 1
    if (items.length < limit) items.push(file)
  }
  return { items, total, truncated: total > limit }
}
