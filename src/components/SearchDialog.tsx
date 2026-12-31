import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { Workspace } from '../types'
import { errMsg, searchWorkspaceText, type SearchHit } from '../api'
import { fileNameOf, isUnder } from '../utils/tabs'

export interface SearchDialogProps {
  workspaces: Workspace[]
  /**
   * 搜索范围：限定到该工作区；null 或该工作区已不存在时搜索全部工作区。
   * 受控属性：由上层持有，弹窗关闭重开后沿用上次选择。
   */
  scopePath: string | null
  onScopeChange: (path: string | null) => void
  onPick: (hit: SearchHit, query: string) => void
  onClose: () => void
}

const DEBOUNCE_MS = 250
const RESULT_LIMIT = 200

interface HitGroup { path: string; hits: SearchHit[] }

/** 按后端返回顺序分文件分组 */
function groupHits(hits: SearchHit[]): HitGroup[] {
  const byPath = new Map<string, HitGroup>()
  const groups: HitGroup[] = []
  for (const hit of hits) {
    let group = byPath.get(hit.path)
    if (!group) {
      group = { path: hit.path, hits: [] }
      byPath.set(hit.path, group)
      groups.push(group)
    }
    group.hits.push(hit)
  }
  return groups
}

/** 相对所属工作区根的路径；不在任何工作区内时回退为原路径 */
function relativePathOf(path: string, workspaces: Workspace[]): string {
  const root = workspaces.find((ws) => isUnder(ws.path, path))
  if (!root) return path
  return path.slice(root.path.length).replace(/^[\\/]+/, '') || fileNameOf(path)
}

function Hint({ children }: { children: ReactNode }) {
  return <div className="px-4 py-6 text-center text-xs text-fg-muted">{children}</div>
}

/** 全局搜索弹窗：去抖搜索所选范围内的文本，按文件分组展示匹配行，点击某行关闭弹窗并回调 */
export function SearchDialog({ workspaces, scopePath, onScopeChange, onPick, onClose }: SearchDialogProps) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<SearchHit[]>([])
  const [searching, setSearching] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const seqRef = useRef(0)
  /** 限定的范围只在对应工作区仍存在时生效，否则回退为全部工作区 */
  const scopedPath = useMemo(
    () => (workspaces.some((ws) => ws.path === scopePath) ? scopePath : null),
    [workspaces, scopePath],
  )
  const roots = useMemo(
    () => (scopedPath === null ? workspaces.map((ws) => ws.path) : [scopedPath]),
    [workspaces, scopedPath],
  )
  /** 下拉项显示工作区名称；名称重复时附带路径以便区分 */
  const scopeOptions = useMemo(() => {
    const nameCount = new Map<string, number>()
    for (const ws of workspaces) nameCount.set(ws.name, (nameCount.get(ws.name) ?? 0) + 1)
    return workspaces.map((ws) => ({
      path: ws.path,
      label: (nameCount.get(ws.name) ?? 0) > 1 ? `${ws.name}（${ws.path}）` : ws.name,
    }))
  }, [workspaces])

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  // Esc 在捕获阶段统一处理：焦点在弹窗任何位置都能关闭且不外泄（同 QuickOpenDialog）
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== 'Escape' || e.isComposing) return
      e.preventDefault()
      e.stopPropagation()
      onClose()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])

  // 去抖 250ms 调用后端搜索；seq 与 cancelled 保证过期响应被丢弃
  useEffect(() => {
    const q = query.trim()
    const seq = ++seqRef.current
    if (q.length === 0 || roots.length === 0) {
      setResults([])
      setError(null)
      setSearching(false)
      return
    }
    setSearching(true)
    setError(null)
    let cancelled = false
    const timer = window.setTimeout(() => {
      searchWorkspaceText(q, roots).then(
        (hits) => {
          if (cancelled || seqRef.current !== seq) return
          setResults(hits)
          setSearching(false)
        },
        (e: unknown) => {
          if (cancelled || seqRef.current !== seq) return
          setResults([])
          setError(errMsg(e))
          setSearching(false)
        },
      )
    }, DEBOUNCE_MS)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [query, roots])

  const trimmed = query.trim()
  const groups = useMemo(() => groupHits(results), [results])
  const total = results.length
  const canSearch = workspaces.length > 0

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-scrim pt-[12vh]" onMouseDown={onClose}>
      <div
        role="dialog"
        aria-label="全局搜索"
        className="w-[640px] max-w-[90vw] overflow-hidden rounded-lg border border-line bg-surface-lowest shadow-xl"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
      >
        <div className="border-b border-line px-4 py-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <h2 className="text-xs font-semibold tracking-wide text-fg-muted uppercase">全局搜索</h2>
            <select
              aria-label="搜索范围"
              title="搜索范围"
              value={scopedPath ?? ''}
              disabled={workspaces.length === 0}
              onChange={(e) => onScopeChange(e.target.value || null)}
              className="shrink-0 rounded border border-line bg-surface-lowest px-1.5 py-0.5 text-xs text-fg outline-none focus:border-primary disabled:opacity-50"
            >
              <option value="">全部工作区</option>
              {scopeOptions.map((item) => (
                <option key={item.path} value={item.path} title={item.path}>
                  {item.label}
                </option>
              ))}
            </select>
          </div>
          <input
            ref={inputRef}
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索工作区文件内容…"
            aria-label="搜索工作区内容"
            spellCheck={false}
            className="w-full rounded border border-line px-2 py-1.5 text-sm outline-none focus:border-primary"
          />
        </div>
        <div role="listbox" aria-label="搜索结果" className="max-h-80 overflow-y-auto py-1">
          {!canSearch ? (
            <Hint>暂无工作区，请先添加工作区后再搜索</Hint>
          ) : searching ? (
            <Hint>搜索中…</Hint>
          ) : error !== null ? (
            <Hint>{error}</Hint>
          ) : trimmed.length === 0 ? (
            <Hint>输入关键词搜索工作区内的文件内容</Hint>
          ) : total === 0 ? (
            <Hint>无匹配结果</Hint>
          ) : (
            groups.map((group) => (
              <div key={group.path}>
                <div className="flex items-baseline gap-2 bg-surface-low px-4 py-1 text-xs">
                  <span className="shrink-0 font-semibold text-fg">{fileNameOf(group.path)}</span>
                  <span className="truncate text-fg-muted">{relativePathOf(group.path, workspaces)}</span>
                </div>
                {group.hits.map((hit) => (
                  <button
                    key={`${hit.path}:${hit.line}`}
                    type="button"
                    role="option"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      onClose()
                      onPick(hit, trimmed)
                    }}
                    className="flex w-full items-baseline gap-2 px-4 py-1.5 text-left text-sm text-fg hover:bg-surface-low"
                  >
                    <span className="shrink-0 text-xs text-fg-muted">行 {hit.line}</span>
                    <span className="truncate">{hit.preview}</span>
                  </button>
                ))}
              </div>
            ))
          )}
        </div>
        <div className="flex items-center justify-between border-t border-line bg-surface-low px-4 py-2 text-xs text-fg-muted">
          <span>{canSearch && trimmed.length > 0 ? `共 ${total} 条` : ''}{total >= RESULT_LIMIT ? ' 结果已达上限，请细化搜索词' : ''}</span>
          <span>Esc 关闭</span>
        </div>
      </div>
    </div>
  )
}
