import { useEffect, useRef } from 'react'
import type { MutableRefObject } from 'react'
import { errMsg, writeFile } from '../api'
import type { Tab } from '../types'
import { restoreSourceFormat } from '../utils/markdownGuard'
import { isUnder, pathKey, samePath } from '../utils/tabs'

interface SavePipelineDeps {
  getTab: (id: string | null) => Tab | undefined
  updateTab: (id: string, patch: Partial<Tab>) => void
  contentRef: MutableRefObject<Map<string, string>>
  editVersionRef: MutableRefObject<Map<string, number>>
  setError: (msg: string) => void
}

export interface SavePipelineApi {
  scheduleSave: (tabId: string) => void
  cancelPendingSave: (tabId?: string) => void
  flushPendingSave: (tabId?: string) => void
  saveTab: (tabId: string) => Promise<boolean>
  /** 等待 rootPath（含子路径）下的在飞写盘全部结束（删除 / 重命名 / 移动前调用） */
  waitForPendingWritesFor: (rootPath: string) => Promise<void>
  /** 作废 rootPath（含子路径）下的在飞写盘记录（路径已不存在时的兜底） */
  invalidatePendingWritesFor: (rootPath: string) => void
  /** 暂停自动保存：取消已排队的防抖任务，暂停期间不再安排新的自动写盘 */
  suspendAutoSave: () => void
  /** 恢复自动保存：后续编辑重新排队；暂停期间被取消的待保存不会自动补写 */
  resumeAutoSave: () => void
}

/**
 * 保存管线：500ms 防抖定时器、在飞写盘串行记录与单调递增写入版本号。
 * 单调递增版本号用于「写盘前后是否又有输入」判断，外部重载不归零。
 */
export function useSavePipeline(deps: SavePipelineDeps): SavePipelineApi {
  const depsRef = useRef(deps)
  // 渲染后同步最新依赖（不在渲染期写 ref），事件回调 / 定时器读取时拿到的始终是最新实现
  useEffect(() => {
    depsRef.current = deps
  })

  /** 唯一的待保存任务（500ms 防抖）。全局单 timer：同一时刻只有一个标签在编辑 */
  const saveTimerRef = useRef<{ tabId: string; timer: number } | null>(null)
  /** pathKey(path) -> 写入序号：跟踪每个路径在飞写盘，供删除 / 重命名 / 移动前等待 */
  const inFlightRef = useRef(new Map<string, { seq: number; path: string }>())
  const writeSeqRef = useRef(0)
  /** 自动保存是否被暂停（关闭确认期间为 true） */
  const suspendedRef = useRef(false)

  function suspendAutoSave() {
    suspendedRef.current = true
    cancelPendingSave()
  }

  function resumeAutoSave() {
    suspendedRef.current = false
  }

  function cancelPendingSave(tabId?: string) {
    const pending = saveTimerRef.current
    if (!pending) return
    if (tabId !== undefined && pending.tabId !== tabId) return
    window.clearTimeout(pending.timer)
    saveTimerRef.current = null
  }

  function flushPendingSave(tabId?: string) {
    // 暂停期间不得借「切换标签 / 刷新」等路径把内容补写出去
    if (suspendedRef.current) {
      cancelPendingSave(tabId)
      return
    }
    const pending = saveTimerRef.current
    if (!pending) return
    if (tabId !== undefined && pending.tabId !== tabId) return
    cancelPendingSave()
    const pendingTab = depsRef.current.getTab(pending.tabId)
    if (pendingTab?.dirty && pendingTab.unsupportedReason === null) void saveTab(pending.tabId)
  }

  /** 自动保存防抖（500ms）。全局只保留一个待保存任务 */
  function scheduleSave(tabId: string) {
    // 关闭确认期间暂停自动保存：否则用户抉择（必然 >500ms）时内容已落盘，
    // 「不保存并退出」失效、确认框变成过期提示
    if (suspendedRef.current) return
    const pending = saveTimerRef.current
    if (pending) {
      window.clearTimeout(pending.timer)
      // 极端情况下切到了另一个标签在输入：先把前一个标签落盘
      if (pending.tabId !== tabId) flushPendingSave(pending.tabId)
    }
    const timer = window.setTimeout(() => {
      saveTimerRef.current = null
      // 双保险：即使计时器在暂停前已创建而未被清掉，暂停期间也绝不写盘
      if (suspendedRef.current) return
      const pendingTab = depsRef.current.getTab(tabId)
      // 写盘保护中的标签不自动保存，保持未保存状态由用户裁决
      if (pendingTab?.dirty && pendingTab.unsupportedReason === null) void saveTab(tabId)
    }, 500)
    saveTimerRef.current = { tabId, timer }
  }

  function hasInFlightUnder(rootPath: string): boolean {
    for (const item of inFlightRef.current.values()) {
      if (isUnder(rootPath, item.path)) return true
    }
    return false
  }

  async function waitForPendingWritesFor(rootPath: string): Promise<void> {
    while (hasInFlightUnder(rootPath)) {
      await new Promise<void>((resolve) => window.setTimeout(resolve, 30))
    }
  }

  function invalidatePendingWritesFor(rootPath: string) {
    for (const [key, item] of inFlightRef.current) {
      if (isUnder(rootPath, item.path)) inFlightRef.current.delete(key)
    }
  }

  /** 写盘。失败时保留 dirty 并提示用户；写盘期间有新输入则继续保持未保存状态 */
  async function saveTab(tabId: string): Promise<boolean> {
    const { getTab, updateTab, contentRef, editVersionRef, setError } = depsRef.current
    const tab = getTab(tabId)
    if (!tab || tab.path === null) return false
    const path = tab.path
    const md = contentRef.current.get(tabId) ?? tab.lastSavedContent
    cancelPendingSave(tabId)
    const versionBefore = editVersionRef.current.get(tabId) ?? 0
    const seq = writeSeqRef.current + 1
    writeSeqRef.current = seq
    const key = pathKey(path)
    inFlightRef.current.set(key, { seq, path })
    try {
      // 编辑器统一输出 \n：按原文风格还原行尾与末尾换行，避免无谓地改写整个文件
      await writeFile(path, restoreSourceFormat(md, tab))
    } catch (e) {
      setError(`保存「${tab.title}」失败：${errMsg(e)}`)
      return false
    } finally {
      if (inFlightRef.current.get(key)?.seq === seq) inFlightRef.current.delete(key)
    }
    // 写盘期间标签可能已被重命名 / 关闭
    const latest = getTab(tabId)
    if (!latest || latest.path === null || !samePath(latest.path, path)) return true
    const editedDuringSave = (editVersionRef.current.get(tabId) ?? 0) !== versionBefore
    updateTab(tabId, { lastSavedContent: md, dirty: editedDuringSave })
    return true
  }

  return {
    scheduleSave,
    cancelPendingSave,
    flushPendingSave,
    saveTab,
    waitForPendingWritesFor,
    invalidatePendingWritesFor,
    suspendAutoSave,
    resumeAutoSave,
  }
}
