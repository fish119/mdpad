import { useEffect, useRef, useState } from 'react'
import { getCurrentWindow } from '@tauri-apps/api/window'

/** 确认退出后等待进程真正消失的宽限时间；超时即露出二次强退入口 */
export const FORCE_EXIT_DELAY_MS = 3000

/** 关闭判定：需要弹确认的未保存标签数（0 表示无需确认，直接退出） */
export function countUnsavedTabs(tabs: readonly { dirty: boolean }[]): number {
  let count = 0
  for (const tab of tabs) {
    if (tab.dirty) count += 1
  }
  return count
}

export interface CloseGuardOptions {
  /** 关闭前裁决：返回 true 才继续退出；false 表示用户取消（窗口与内容保持原样） */
  resolveClose: () => Promise<boolean>
  /** 销毁窗口；默认走 Tauri 当前窗口，测试可注入 */
  destroyWindow?: () => Promise<void>
}

export interface CloseGuardApi {
  /** 处理一次关闭请求（窗口关闭事件与后端退出事件共用，内部去重） */
  requestClose: () => Promise<void>
  /** 「强制退出」入口是否可见 */
  forceExitVisible: boolean
  /** 关闭裁决 / 保存落盘进行中：全局快捷键等应短路 */
  closePending: boolean
  /** 立即销毁窗口 */
  forceExit: () => Promise<void>
}

/**
 * 关闭拦截与二次强退逃生：
 * - 关闭请求一律同步 preventDefault，再异步弹一次保存确认（有未保存内容时）；
 * - 取消则窗口保持打开、不改任何标签状态；
 * - 确认后启动 3 秒宽限计时，若进程仍未退出则露出「强制退出」入口。
 */
export function useCloseGuard(options: CloseGuardOptions): CloseGuardApi {
  const optionsRef = useRef(options)
  useEffect(() => {
    optionsRef.current = options
  })

  const unlistenRef = useRef<(() => void) | null>(null)
  const timerRef = useRef<number | null>(null)
  const busyRef = useRef(false)
  const [closePending, setClosePending] = useState(false)
  const [forceExitVisible, setForceExitVisible] = useState(false)

  function clearForceTimer() {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }

  function startForceTimer() {
    clearForceTimer()
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null
      setForceExitVisible(true)
    }, FORCE_EXIT_DELAY_MS)
  }

  function stopListening() {
    unlistenRef.current?.()
    unlistenRef.current = null
  }

  async function destroyWindow() {
    const custom = optionsRef.current.destroyWindow
    if (custom) {
      await custom()
      return
    }
    await getCurrentWindow().destroy()
  }

  async function requestClose() {
    // 同一时刻只处理一次关闭请求：关闭事件与后端退出事件可能同时到达。
    // busy 必须在本轮裁决结束（含取消 / 异常）后立即复位，否则下一次关闭会被静默吞掉。
    if (busyRef.current) return
    busyRef.current = true
    setClosePending(true)
    try {
      let allowed = false
      try {
        allowed = await optionsRef.current.resolveClose()
      } catch {
        // 裁决过程异常按「取消关闭」处理，绝不在未确认时退出
        allowed = false
      }
      if (!allowed) return
      // 已确认退出：先起 3 秒宽限计时，再销毁窗口；若进程卡住则露出强退入口
      startForceTimer()
      stopListening()
      try {
        await destroyWindow()
      } catch {
        // 销毁失败（进程假死等）：保留「强制退出」入口，由用户二次逃生
      }
    } finally {
      // 取消 / 裁决异常 / 销毁失败都同步复位，保证「取消后再次关闭」仍能重新弹确认
      busyRef.current = false
      setClosePending(false)
    }
  }

  async function forceExit() {
    clearForceTimer()
    setForceExitVisible(false)
    stopListening()
    try {
      await destroyWindow()
    } catch {
      // 强退也失败时窗口已无更多手段，保留现状即可
    }
  }

  useEffect(() => {
    let cancelled = false
    void getCurrentWindow()
      .onCloseRequested((event) => {
        // 必须在任何 await 之前同步拦截，否则窗口会先关闭、确认弹窗失去宿主
        event.preventDefault()
        if (cancelled) return
        void requestClose()
      })
      .then((unlisten) => {
        if (cancelled) unlisten()
        else unlistenRef.current = unlisten
      })
      .catch(() => {})
    return () => {
      cancelled = true
      stopListening()
      clearForceTimer()
    }
    // 只订阅一次；回调经 ref 读取最新实现
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return { requestClose, forceExitVisible, closePending, forceExit }
}
