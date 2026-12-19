export type SaveGuardAction = 'save' | 'discard' | 'cancel'

/** 通用弹窗的按钮结果：extra 为「另存为」这类第三选项 */
export type PromptChoice = 'confirm' | 'extra' | 'cancel'

export interface PromptState {
  title: string
  message: string
  /** 是否显示「取消」；为 false 时是只有一个按钮的提示 */
  cancel: boolean
  confirmLabel: string
  extraLabel?: string
  /** 确认按钮为破坏性操作时使用警示色 */
  danger?: boolean
}

export type SaveGuardState = {
  /** 需要裁决的标签名 */
  name: string
  /** 弹窗标题；关闭标签与切换标签的语义不同，按场景传入 */
  title?: string
  /** 补充说明（例如「确认期间已暂停自动保存。」） */
  note?: string
  onResolve: (action: SaveGuardAction) => void
} | null

/** 当前标签被外部修改、且与未保存内容冲突时的提示 */
export interface ExternalPromptState {
  tabId: string
  path: string
  newMd: string
}
