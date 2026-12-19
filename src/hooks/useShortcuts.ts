import { useEffect, useRef } from 'react'
import type { NameDialogState } from '../types'

export interface ShortcutsDeps {
  handleNewDraft: () => Promise<void>
  handleOpenFileDialog: () => Promise<void>
  saveActive: () => Promise<void>
  openQuickOpen: () => void
  dialog: NameDialogState | null
  prompt: object | null
  externalPrompt: object | null
  settingsOpen: boolean
  closePending: boolean
  guard: object | null
  notice: string | null
  quickOpen: boolean
}

export function useShortcuts(deps: ShortcutsDeps): void {
  const depsRef = useRef(deps)
  // 渲染后同步最新依赖（不在渲染期写 ref），事件回调读取时拿到的始终是最新实现
  useEffect(() => {
    depsRef.current = deps
  })

  // ==========================================================================
  // 快捷键
  // ==========================================================================
  /** 快捷键处理器每次渲染刷新到 ref，监听只注册一次，无需随任意 state 重绑 */
  const shortcutActionsRef = useRef({
    handleNewDraft: deps.handleNewDraft,
    handleOpenFileDialog: deps.handleOpenFileDialog,
    saveActive: deps.saveActive,
    openQuickOpen: deps.openQuickOpen,
  })
  /** 弹窗 / 外部变更提示开启时短路全局快捷键（M-13）；经 ref 读取最新值，避免闭包陈旧 */
  const shortcutBlockedRef = useRef(false)
  useEffect(() => {
    const {
      handleNewDraft,
      handleOpenFileDialog,
      saveActive,
      openQuickOpen,
      dialog,
      prompt,
      externalPrompt,
      settingsOpen,
      closePending,
      guard,
      notice,
      quickOpen,
    } = depsRef.current
    shortcutActionsRef.current = {
      handleNewDraft,
      handleOpenFileDialog,
      saveActive,
      openQuickOpen,
    }
    shortcutBlockedRef.current =
      dialog !== null ||
      prompt !== null ||
      externalPrompt !== null ||
      settingsOpen ||
      closePending ||
      guard !== null ||
      notice !== null ||
      quickOpen
  })

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      // 长按不重复触发（G5）
      if (e.repeat) return
      if (!(e.ctrlKey || e.metaKey)) return
      const key = e.key.toLowerCase()
      if (key !== 'n' && key !== 'o' && key !== 's') return
      // 必须先阻断 WebView2 的浏览器加速键（Ctrl+O 打开文件 / Ctrl+S 保存页面）：
      // 若按弹窗状态提前 return，原生行为会漏出去
      e.preventDefault()
      // 任一模态（含外部变更提示）开启时不执行应用内动作；右键菜单不算模态，不拦截
      if (shortcutBlockedRef.current) return
      const actions = shortcutActionsRef.current
      if (key === 'n') void actions.handleNewDraft()
      else if (key === 'o' && e.shiftKey) actions.openQuickOpen()
      else if (key === 'o') void actions.handleOpenFileDialog()
      else void actions.saveActive()
    }
    // 捕获阶段注册：先于编辑器等内部处理器拿到按键，保证弹窗期间不产生任何副作用
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])
}
