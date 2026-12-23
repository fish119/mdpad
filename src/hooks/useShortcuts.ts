import { useEffect, useLayoutEffect, useRef } from 'react'
import type { NameDialogState } from '../types'

export interface ShortcutsDeps {
  handleNewDraft: () => Promise<void>
  handleOpenFileDialog: () => Promise<void>
  saveActive: () => Promise<void>
  openQuickOpen: () => void
  openSearch: () => void
  toggleSourceMode: () => void
  dialog: NameDialogState | null
  prompt: object | null
  externalPrompt: object | null
  settingsOpen: boolean
  closePending: boolean
  guard: object | null
  notice: string | null
  quickOpen: boolean
  searchOpen: boolean
}

export function useShortcuts(deps: ShortcutsDeps): void {
  // ==========================================================================
  // 快捷键
  // ==========================================================================
  /** 快捷键动作在提交阶段刷新到 ref，监听只注册一次，无需随任意 state 重绑 */
  const actionsRef = useRef({
    handleNewDraft: deps.handleNewDraft,
    handleOpenFileDialog: deps.handleOpenFileDialog,
    saveActive: deps.saveActive,
    openQuickOpen: deps.openQuickOpen,
    openSearch: deps.openSearch,
    toggleSourceMode: deps.toggleSourceMode,
  })
  /** 弹窗 / 外部变更提示开启时短路全局快捷键（M-13）；经 ref 读取最新值，避免闭包陈旧 */
  const blockedRef = useRef(isBlocked(deps))
  // 不在渲染期写 ref：改在 layout effect（提交阶段、浏览器派发下一事件前）同步最新动作与阻断状态。
  // 相比 passive effect，消除了「模态在本次提交开启、effect 尚未运行而同帧按键漏过」的理论窗口。
  useLayoutEffect(() => {
    actionsRef.current = {
      handleNewDraft: deps.handleNewDraft,
      handleOpenFileDialog: deps.handleOpenFileDialog,
      saveActive: deps.saveActive,
      openQuickOpen: deps.openQuickOpen,
      openSearch: deps.openSearch,
      toggleSourceMode: deps.toggleSourceMode,
    }
    blockedRef.current = isBlocked(deps)
  })

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      // 长按不重复触发（G5）
      if (e.repeat) return
      if (!(e.ctrlKey || e.metaKey)) return
      const key = e.key.toLowerCase()
      if (key !== 'n' && key !== 'o' && key !== 's' && key !== 'f' && key !== '/') return
      // Ctrl+F 不带 Shift 不拦截；Ctrl+Shift+F 同样必须先阻断 WebView2 默认行为再判断模态
      if (key === 'f') {
        if (!e.shiftKey) return
        e.preventDefault()
        if (blockedRef.current) return
        actionsRef.current.openSearch()
        return
      }
      // 必须先阻断 WebView2 的浏览器加速键（Ctrl+O 打开文件 / Ctrl+S 保存页面）：
      // 若按弹窗状态提前 return，原生行为会漏出去
      e.preventDefault()
      // 任一模态（含外部变更提示）开启时不执行应用内动作；右键菜单不算模态，不拦截
      if (blockedRef.current) return
      const actions = actionsRef.current
      if (key === '/') actions.toggleSourceMode()
      else if (key === 'n') void actions.handleNewDraft()
      else if (key === 'o' && e.shiftKey) actions.openQuickOpen()
      else if (key === 'o') void actions.handleOpenFileDialog()
      else void actions.saveActive()
    }
    // 捕获阶段注册：先于编辑器等内部处理器拿到按键，保证弹窗期间不产生任何副作用
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])
}

/** 任一模态（含外部变更提示、快开 / 搜索弹窗）开启时阻断全局快捷键；右键菜单不算模态 */
function isBlocked(deps: ShortcutsDeps): boolean {
  return (
    deps.dialog !== null ||
    deps.prompt !== null ||
    deps.externalPrompt !== null ||
    deps.settingsOpen ||
    deps.closePending ||
    deps.guard !== null ||
    deps.notice !== null ||
    deps.quickOpen ||
    deps.searchOpen
  )
}
