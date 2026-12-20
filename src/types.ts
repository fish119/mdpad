export interface Workspace {
  path: string
  name: string
}

export interface TreeNode {
  name: string
  path: string
  isDir: boolean
  children?: TreeNode[]
}

export type NodeKind = 'workspace' | 'folder' | 'file'

export interface ContextMenuState {
  x: number
  y: number
  kind: NodeKind
  path: string
  name: string
}

export interface NameDialogState {
  mode: 'new-file' | 'new-folder' | 'rename'
  parentPath?: string
  targetPath?: string
  initialName?: string
}

/** 标签的 ProseMirror 选区快照（绝对偏移），切回标签时尽量还原 */
export interface TabSelection {
  anchor: number
  head: number
}

/** 标签元数据（参与渲染）；正文内容放在 App 的 ref 中，避免每次输入触发重渲染 */
export interface Tab {
  id: string
  /** 文件绝对路径；未保存草稿为 null */
  path: string | null
  title: string
  /** 显式脏标记：编辑器 update 置 true，保存 / 加载置 false */
  dirty: boolean
  /** 最近一次落盘（或从磁盘读入）的内容，用于识别外部修改与「不保存」回退 */
  lastSavedContent: string
  scrollTop: number
  selection: TabSelection | null
  /** 非 null 表示磁盘上出现外部修改且待用户处理；newMd 为磁盘最新内容 */
  externalChange: { newMd: string } | null
  /**
   * 写盘保护原因：仅表示内容解析降级 / 失败。非 null 时暂停自动保存，
   * 覆盖保存前必须二次确认；原文不会被一次普通编辑静默改写。
   */
  unsupportedReason: string | null
  /** 原文行尾风格 */
  lineEnding: '\r\n' | '\n'
  /** 原文是否以换行结尾 */
  trailingNewline: boolean
}

/** 搜索结果定位待执行项：目标标签尚未激活 / 载入时暂存，标签载入后消费 */
export interface PendingSearchReveal {
  path: string
  line: number
  query: string
}
