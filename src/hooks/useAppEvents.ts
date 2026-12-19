import { useEffect, useRef } from 'react'
import type { MutableRefObject } from 'react'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { listen } from '@tauri-apps/api/event'
import type { Workspace } from '../types'
import { isSupportedOpenPath } from '../utils/tabs'

export interface AppEventsDeps {
  openOrFocus: (path: string) => Promise<void>
  handleExternalFileChange: (changedPath: string) => Promise<void>
  handlePathRemoved: (removedPath: string) => Promise<void>
  handleExitRequest: () => void
  refreshAll: (list: Workspace[]) => Promise<void>
  workspacesRef: MutableRefObject<Workspace[]>
  queueOpenFile: (path: string) => void
}

export function useAppEvents(deps: AppEventsDeps): void {
  const depsRef = useRef(deps)
  // 渲染后同步最新依赖（不在渲染期写 ref），事件回调读取时拿到的始终是最新实现
  useEffect(() => {
    depsRef.current = deps
  })

  // 挂载时订阅 Rust 端 emit 的事件（只订阅一次，经 actionsRef 调最新实现）
  const actionsRef = useRef({
    openOrFocus: deps.openOrFocus,
    handleExternalFileChange: deps.handleExternalFileChange,
    handlePathRemoved: deps.handlePathRemoved,
    handleExitRequest: deps.handleExitRequest,
  })
  // C9：不在渲染期写 ref；渲染后由 effect 同步最新回调，供只订阅一次的事件监听读取
  useEffect(() => {
    actionsRef.current = {
      openOrFocus: deps.openOrFocus,
      handleExternalFileChange: deps.handleExternalFileChange,
      handlePathRemoved: deps.handlePathRemoved,
      handleExitRequest: deps.handleExitRequest,
    }
  })

  useEffect(() => {
    let treeTimer: number | null = null
    let unlistenTree: (() => void) | null = null
    let unlistenFile: (() => void) | null = null
    let unlistenRemoved: (() => void) | null = null
    let unlistenOpen: (() => void) | null = null
    let unlistenDrop: (() => void) | null = null
    let unlistenExit: (() => void) | null = null
    let cancelled = false

    void (async () => {
      unlistenTree = await listen('fs://tree-changed', () => {
        // 250ms 防抖：外部批量操作（git checkout 等）只触发一次刷新
        if (treeTimer) window.clearTimeout(treeTimer)
        treeTimer = window.setTimeout(() => {
          void depsRef.current.refreshAll(depsRef.current.workspacesRef.current)
        }, 250)
      })
      if (cancelled) {
        unlistenTree?.()
        return
      }
      unlistenRemoved = await listen<string>('fs://path-removed', (e) => {
        if (!cancelled) void actionsRef.current.handlePathRemoved(e.payload)
      })
      if (cancelled) {
        unlistenRemoved?.()
        return
      }
      unlistenFile = await listen<string>('fs://file-changed', (e) => {
        if (cancelled) return
        void actionsRef.current.handleExternalFileChange(e.payload)
      })
      if (cancelled) return
      unlistenOpen = await listen<string>('open-external-file', (e) => {
        if (!cancelled) depsRef.current.queueOpenFile(e.payload)
      })
      if (cancelled) {
        unlistenOpen?.()
        return
      }
      unlistenExit = await listen('app:exit-requested', () => {
        if (!cancelled) void actionsRef.current.handleExitRequest()
      })
      if (cancelled) {
        unlistenExit?.()
        return
      }
      unlistenDrop = await getCurrentWebview().onDragDropEvent((event) => {
        if (cancelled || event.payload.type !== 'drop') return
        const path = event.payload.paths.find(isSupportedOpenPath)
        if (path) depsRef.current.queueOpenFile(path)
      })
    })()

    return () => {
      cancelled = true
      if (treeTimer) window.clearTimeout(treeTimer)
      unlistenTree?.()
      unlistenFile?.()
      unlistenRemoved?.()
      unlistenOpen?.()
      unlistenDrop?.()
      unlistenExit?.()
    }
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [])
}
