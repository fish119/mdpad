import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { Workspace } from '../types'
import { errMsg, searchWorkspaceText, type SearchHit } from '../api'
import { fileNameOf, isUnder } from '../utils/tabs'

export interface SearchDialogProps {
  workspaces: Workspace[]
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
  return <div className="px-4 py-6 text-center text-xs text-slate-400">{children}</div>
}

/** 全局搜索弹窗：去抖搜索工作区文本，按文件分组展示匹配行，点击某行关闭弹窗并回调 */
export function SearchDialog({ workspaces, onPick, onClose }: SearchDialogProps) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<SearchHit[]>([])
  const [searching, setSearching] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const seqRef = useRef(0)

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
    if (q.length === 0 || workspaces.length === 0) {
      setResults([])
      setError(null)
      setSearching(false)
      return
    }
    setSearching(true)
    setError(null)
    let cancelled = false
    const timer = window.setTimeout(() => {
      searchWorkspaceText(q, workspaces.map((ws) => ws.path)).then(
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
  }, [query, workspaces])

  const trimmed = query.trim()
  const groups = useMemo(() => groupHits(results), [results])
  const total = results.length
  const canSearch = workspaces.length > 0

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/30 pt-[12vh]" onMouseDown={onClose}>
      <div
        role="dialog"
        aria-label="全局搜索"
        className="w-[640px] max-w-[90vw] overflow-hidden rounded-lg bg-white shadow-xl"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
      >
        <div className="border-b border-slate-200 px-4 py-3">
          <h2 className="mb-2 text-xs font-semibold tracking-wide text-slate-500 uppercase">全局搜索</h2>
          <input
            ref={inputRef}
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索工作区文件内容…"
            aria-label="搜索工作区内容"
            spellCheck={false}
            className="w-full rounded border border-slate-300 px-2 py-1.5 text-sm outline-none focus:border-emerald-500"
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
                <div className="flex items-baseline gap-2 bg-slate-50 px-4 py-1 text-xs">
                  <span className="shrink-0 font-semibold text-slate-600">{fileNameOf(group.path)}</span>
                  <span className="truncate text-slate-400">{relativePathOf(group.path, workspaces)}</span>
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
                    className="flex w-full items-baseline gap-2 px-4 py-1.5 text-left text-sm text-slate-700 hover:bg-emerald-50"
                  >
                    <span className="shrink-0 text-xs text-slate-400">行 {hit.line}</span>
                    <span className="truncate">{hit.preview}</span>
                  </button>
                ))}
              </div>
            ))
          )}
        </div>
        <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-4 py-2 text-xs text-slate-400">
          <span>{canSearch && trimmed.length > 0 ? `共 ${total} 条` : ''}{total >= RESULT_LIMIT ? ' 结果已达上限，请细化搜索词' : ''}</span>
          <span>Esc 关闭</span>
        </div>
      </div>
    </div>
  )
}
