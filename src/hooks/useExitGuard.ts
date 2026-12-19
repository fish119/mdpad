import { useEffect, useRef } from 'react'
import type { MutableRefObject } from 'react'
import type { Tab } from '../types'
import { countUnsavedTabs } from './useCloseGuard'

export interface ExitGuardDeps {
  openPrompt: (
    title: string,
    message: string,
    options?: { confirmLabel?: string; danger?: boolean; cancel?: boolean; extraLabel?: string },
  ) => Promise<'confirm' | 'extra' | 'cancel'>
  tabsRef: MutableRefObject<Tab[]>
  getTab: (id: string | null) => Tab | undefined
  activeTabIdRef: MutableRefObject<string | null>
  suspendAutoSave: () => void
  resumeAutoSave: () => void
  restoreSuspendedPendingSave: () => void
  scheduleSave: (tabId: string) => void
  discardTabChanges: (tabId: string) => void
  saveTabOrDraft: (tabId: string) => Promise<boolean>
  requestClose: () => Promise<void>
}

export interface ExitGuardApi {
  settleAutoSave: (allowed: boolean) => boolean
  handleCloseRequest: () => Promise<boolean>
  handleExitRequest: () => void
}

export function useExitGuard(deps: ExitGuardDeps): ExitGuardApi {
  const depsRef = useRef(deps)
  // 渲染后同步最新依赖（不在渲染期写 ref），事件回调读取时拿到的始终是最新实现
  useEffect(() => {
    depsRef.current = deps
  })

  // ==========================================================================
  // 关闭 / 退出：无未保存内容直接退出，有则弹一次保存确认
  // ==========================================================================
  /**
   * 结算一次「关闭确认」的自动保存暂停：
   * 恢复自动保存；未放行时给仍在编辑的 dirty 文件标签重新排队（取消后不丢自动保存）。
   */
  function settleAutoSave(allowed: boolean): boolean {
    const { resumeAutoSave, restoreSuspendedPendingSave, getTab, activeTabIdRef, scheduleSave } =
      depsRef.current
    resumeAutoSave()
    restoreSuspendedPendingSave()
    if (!allowed) {
      const active = getTab(activeTabIdRef.current)
      if (active && active.dirty && active.path !== null && active.unsupportedReason === null) {
        scheduleSave(active.id)
      }
    }
    return allowed
  }

  /**
   * 关闭前的未保存汇总裁决（由 useCloseGuard 调用）：
   * 返回 true 才继续销毁窗口；取消 / 保存被中止都返回 false，窗口与内容保持原样。
   */
  async function handleCloseRequest(): Promise<boolean> {
    const {
      openPrompt,
      tabsRef,
      getTab,
      suspendAutoSave,
      discardTabChanges,
      saveTabOrDraft,
    } = depsRef.current
    const unsaved = countUnsavedTabs(tabsRef.current)
    if (unsaved === 0) return true
    const hasDraft = tabsRef.current.some((tab) => tab.dirty && tab.path === null)
    // 暂停自动保存的生效区间必须覆盖「确认框显示 → 用户结算」整段：
    // 因此 suspend 在弹窗之前，resume 只放在三个分支真正结算的位置（异常时兜底恢复）。
    // 绝不能把 resume 放在「弹窗展示函数返回」处，否则确认框刚出现就恢复自动保存，等于没暂停。
    suspendAutoSave()
    const settle = settleAutoSave
    try {
      const choice = await openPrompt(
        '退出前保存更改？',
        `有 ${unsaved} 个标签包含未保存的修改。${hasDraft ? '未保存的草稿将逐个弹出「另存为」。' : ''}确认期间已暂停自动保存。`,
        { confirmLabel: '保存并退出', extraLabel: '不保存并退出', danger: true },
      )
      if (choice === 'cancel') {
        // 取消：不写盘、窗口保留、dirty 保持
        return settle(false)
      }
      if (choice === 'extra') {
        // 不保存并退出：不写盘，直接丢弃内存修改
        for (const tab of tabsRef.current.filter((t) => t.dirty)) {
          if (getTab(tab.id)) discardTabChanges(tab.id)
        }
        return settle(true)
      }
      // 保存并退出：逐个落盘，任一保存失败 / 取消则留在应用
      for (const tab of tabsRef.current.filter((t) => t.dirty)) {
        if (!getTab(tab.id)) continue
        if (!(await saveTabOrDraft(tab.id))) return settle(false)
      }
      return settle(true)
    } catch {
      // 裁决或落盘过程异常：按取消处理，恢复自动保存且不退出
      return settle(false)
    }
  }

  /** 后端关闭拦截（app:exit-requested）与前端 onCloseRequested 共用同一入口，内部去重 */
  function handleExitRequest() {
    void depsRef.current.requestClose()
  }

  return { settleAutoSave, handleCloseRequest, handleExitRequest }
}
