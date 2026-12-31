import { useEffect, useRef } from 'react'
import type { MutableRefObject } from 'react'
import { errMsg, writeFile } from '../api'
import type { TiptapEditorHandle } from '../components/TiptapEditor'
import type { Tab } from '../types'
import { restoreSourceFormat } from '../utils/markdownGuard'
import { isUnder, pathKey, samePath } from '../utils/tabs'

interface SavePipelineDeps {
  getTab: (id: string | null) => Tab | undefined
  updateTab: (id: string, patch: Partial<Tab>) => void
  contentRef: MutableRefObject<Map<string, string>>
  editVersionRef: MutableRefObject<Map<string, number>>
  setError: (msg: string) => void
  /**
   * 编辑器句柄：保存前先把尚未序列化的用户编辑上报，读到的正文才是最新的。
   * 旧调用方可缺省（不影响已有单测的依赖装配）。
   */
  editorRef?: MutableRefObject<TiptapEditorHandle | null>
}

export interface SaveTabOptions {
  /**
   * 用户显式保存（保存并退出 / 关闭确认选保存 / Ctrl+S）：
   * 允许在自动保存暂停期间落盘。自动保存路径一律不带 force。
   */
  force?: boolean
}

/**
 * 模块级暂停协调器：用模块级而不是实例 ref，
 * 保证任何 useSavePipeline 实例（多实例 / 陈旧闭包）在暂停期间都不会自动写盘。
 */
let autoSaveSuspended = false

/** 供诊断与单测读取：自动保存当前是否处于暂停状态 */
export function isAutoSaveSuspended(): boolean {
  return autoSaveSuspended
}

export interface SavePipelineApi {
  scheduleSave: (tabId: string) => void
  cancelPendingSave: (tabId?: string) => void
  saveTab: (tabId: string, options?: SaveTabOptions) => Promise<boolean>
  /** 等待 rootPath（含子路径）下的在飞写盘全部结束（删除 / 重命名 / 移动前调用） */
  waitForPendingWritesFor: (rootPath: string) => Promise<void>
  /** 作废 rootPath（含子路径）下的在飞写盘记录（路径已不存在时的兜底） */
  invalidatePendingWritesFor: (rootPath: string) => void
  /** 暂停自动保存：取消已排队的防抖任务，暂停期间任何实例都不再自动写盘 */
  suspendAutoSave: () => void
  /** 恢复自动保存：后续编辑重新排队；暂停期间被取消的待保存不会自动补写 */
  resumeAutoSave: () => void
  /** 恢复关闭确认取消/放弃前被暂停取消的原 pending 普通文件标签任务（草稿/降级跳过） */
  restoreSuspendedPendingSave: () => void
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
  /** 关闭确认暂停时记录被取消的 pending tabId，供取消/放弃后恢复自动保存 */
  const suspendedPendingTabRef = useRef<string | null>(null)
  /** pathKey(path) -> 写入序号：跟踪每个路径在飞写盘，供删除 / 重命名 / 移动前等待 */
  const inFlightRef = useRef(new Map<string, { seq: number; path: string }>())
  const writeSeqRef = useRef(0)

  function suspendAutoSave() {
    if (!autoSaveSuspended) {
      suspendedPendingTabRef.current = saveTimerRef.current?.tabId ?? null
    }
    autoSaveSuspended = true
    cancelPendingSave()
  }

  function resumeAutoSave() {
    autoSaveSuspended = false
  }

  function restoreSuspendedPendingSave() {
    const tabId = suspendedPendingTabRef.current
    suspendedPendingTabRef.current = null
    if (tabId === null) return
    const tab = depsRef.current.getTab(tabId)
    if (!tab || !tab.dirty || tab.path === null || tab.unsupportedReason !== null) return
    scheduleSave(tabId)
  }

  // 卸载时兜底复位模块级开关，避免暂停状态泄漏到下一次挂载
  useEffect(() => {
    return () => {
      // 卸载时必须取消尚未触发的 500ms 防抖 timer，避免组件销毁后仍写盘
      cancelPendingSave()
      suspendedPendingTabRef.current = null
      autoSaveSuspended = false
    }
  }, [])

  function cancelPendingSave(tabId?: string) {
    const pending = saveTimerRef.current
    if (!pending) return
    if (tabId !== undefined && pending.tabId !== tabId) return
    window.clearTimeout(pending.timer)
    saveTimerRef.current = null
  }

  function flushPendingSave(tabId?: string) {
    // 暂停期间不得借「切换标签 / 刷新」等路径把内容补写出去
    if (autoSaveSuspended) {
      cancelPendingSave(tabId)
      return
    }
    const pending = saveTimerRef.current
    if (!pending) return
    if (tabId !== undefined && pending.tabId !== tabId) return
    cancelPendingSave()
    const pendingTab = depsRef.current.getTab(pending.tabId)
    if (pendingTab?.dirty && pendingTab.path !== null && pendingTab.unsupportedReason === null) {
      void saveTab(pending.tabId)
    }
  }

  /**
   * 自动保存防抖（500ms）。全局只保留一个待保存任务：
   * - 草稿 / 降级标签不排队自动保存，且直接返回，不吞掉别的文件标签已排队的任务；
   * - 另一个文件标签已有待保存任务时，先把它落盘到自己的路径，再给新标签排队，
   *   避免单槽 timer 被直接覆盖导致旧文件改动丢失或串写。
   */
  function scheduleSave(tabId: string) {
    // 关闭确认期间暂停自动保存：否则用户抉择（必然 >500ms）时内容已落盘，
    // 「不保存并退出」失效、确认框变成过期提示
    if (autoSaveSuspended) return
    const target = depsRef.current.getTab(tabId)
    if (!target || target.path === null || target.unsupportedReason !== null) return
    const pending = saveTimerRef.current
    if (pending && pending.tabId !== tabId) {
      // 切到了另一个文件标签在输入：先把前一个标签落盘到它自己的路径
      flushPendingSave(pending.tabId)
    } else if (pending) {
      cancelPendingSave()
    }
    const timer = window.setTimeout(() => {
      saveTimerRef.current = null
      // 双保险：即使计时器在暂停前已创建而未被清掉，暂停期间也绝不写盘
      // （模块级开关：任何实例 / 陈旧闭包都能看到）
      if (autoSaveSuspended) return
      const pendingTab = depsRef.current.getTab(tabId)
      // 写盘保护中的标签不自动保存，保持未保存状态由用户裁决
      if (pendingTab?.dirty && pendingTab.path !== null && pendingTab.unsupportedReason === null) {
        void saveTab(tabId)
      }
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

  /**
   * 写盘。失败时保留 dirty 并提示用户；写盘期间有新输入则继续保持未保存状态。
   * 自动保存暂停期间（关闭确认框打开），只有带 force 的用户显式保存才允许落盘，
   * 任何自动路径（防抖 / 补写 / 陈旧计时器）在这里被最后一道闸门拦住。
   */
  async function saveTab(tabId: string, options?: SaveTabOptions): Promise<boolean> {
    if (autoSaveSuspended && options?.force !== true) return false
    const { getTab, updateTab, contentRef, editVersionRef, setError } = depsRef.current
    const tab = getTab(tabId)
    if (!tab || tab.path === null) return false
    // 编辑器的正文是停止输入后才序列化上报的：保存前先完成上报，避免把 250ms 内的输入漏写
    depsRef.current.editorRef?.current?.flushMarkdown()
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
    saveTab,
    waitForPendingWritesFor,
    invalidatePendingWritesFor,
    suspendAutoSave,
    resumeAutoSave,
    restoreSuspendedPendingSave,
  }
}
