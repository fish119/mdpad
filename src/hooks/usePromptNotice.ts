import type { Dispatch, MutableRefObject, SetStateAction } from 'react'
import type { PromptChoice, PromptState } from '../components/dialogs/types'
import { writeStoredValue } from '../utils/safeStorage'

export interface PromptNoticeDeps {
  setNotice: Dispatch<SetStateAction<string | null>>
  setPrompt: Dispatch<SetStateAction<PromptState | null>>
  noticeTimerRef: MutableRefObject<number | null>
  storageAlertedRef: MutableRefObject<boolean>
  promptResolveRef: MutableRefObject<((choice: PromptChoice) => void) | null>
}

export function usePromptNotice(deps: PromptNoticeDeps) {
  const { setNotice, setPrompt, noticeTimerRef, storageAlertedRef, promptResolveRef } = deps

  /** 弹出通用确认 / 提示弹窗；同一时刻只保留一个，后弹出的会取消先前的（按 cancel 结算） */
  function openPrompt(title: string, message: string, options: Partial<PromptState> = {}) {
    promptResolveRef.current?.('cancel')
    return new Promise<PromptChoice>((resolve) => {
      promptResolveRef.current = resolve
      setPrompt({ title, message, cancel: true, confirmLabel: '确定', ...options })
    })
  }

  function closePrompt(choice: PromptChoice) {
    const cb = promptResolveRef.current
    promptResolveRef.current = null
    setPrompt(null)
    cb?.(choice)
  }

  function showNotice(text: string) {
    setNotice(text)
    if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current)
    noticeTimerRef.current = window.setTimeout(() => setNotice(null), 4000)
  }

  /** 栏宽拖拽结束后持久化一次；写入失败（配额满 / 存储被禁用）只提示，不影响继续使用 */
  function persistWidth(key: string, value: number) {
    if (writeStoredValue(key, String(value))) return
    if (storageAlertedRef.current) return
    storageAlertedRef.current = true
    showNotice('本地设置无法保存（存储不可用或空间已满），本次调整仅在当前会话生效')
  }

  return { openPrompt, closePrompt, showNotice, persistWidth }
}
