interface IconProps {
  className?: string
}

/** 加号图标（新建草稿按钮用），颜色继承 currentColor */
export function PlusIcon({ className }: IconProps) {
  return (
    <svg viewBox="0 0 12 12" className={className} fill="none" aria-hidden>
      <path d="M6 1.5v9M1.5 6h9" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  )
}

/** 关闭图标（关闭标签按钮用），颜色继承 currentColor */
export function CloseIcon({ className }: IconProps) {
  return (
    <svg viewBox="0 0 12 12" className={className} fill="none" aria-hidden>
      <path
        d="M2.5 2.5l7 7M9.5 2.5l-7 7"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinecap="round"
      />
    </svg>
  )
}

/** 右向箭头图标（面包屑分隔用），颜色继承 currentColor */
export function ChevronRightIcon({ className }: IconProps) {
  return (
    <svg viewBox="0 0 12 12" className={className} fill="none" aria-hidden>
      <path
        d="M4.5 2.5L8 6l-3.5 3.5"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

/** 对勾图标（设置弹窗字体选中项用），颜色继承 currentColor */
export function CheckIcon({ className }: IconProps) {
  return (
    <svg viewBox="0 0 12 12" className={className} fill="none" aria-hidden>
      <path
        d="M2.5 6.2l2.4 2.4 4.6-5.2"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

/** 搜索放大镜图标（设置弹窗字体搜索用），颜色继承 currentColor */
export function SearchIcon({ className }: IconProps) {
  return (
    <svg viewBox="0 0 16 16" className={className} fill="none" aria-hidden>
      <circle cx="7" cy="7" r="4.5" stroke="currentColor" strokeWidth="1.3" />
      <path d="M10.5 10.5L13.5 13.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  )
}

/** 展开态文件夹图标（工作区根节点展开时用），颜色继承 currentColor */
export function FolderOpenIcon({ className }: IconProps) {
  return (
    <svg viewBox="0 0 16 16" className={className} fill="none" aria-hidden>
      <path
        d="M1.5 3.5A1.5 1.5 0 0 1 3 2h2.8l1.6 1.6H13A1.5 1.5 0 0 1 14.5 5v1H5.2a1.5 1.5 0 0 0-1.4 1l-1.5 4.2A1.5 1.5 0 0 1 1.5 10V3.5Z"
        fill="currentColor"
        opacity="0.35"
      />
      <path
        d="M2.1 12.5l1.6-4.8A1 1 0 0 1 4.6 7h9.8a.6.6 0 0 1 .6.8l-1.5 4.5a1 1 0 0 1-1 .7H2.7a.6.6 0 0 1-.6-.5Z"
        fill="currentColor"
      />
    </svg>
  )
}

/** 设置齿轮图标（设置按钮用），颜色继承 currentColor */
export function SettingsIcon({ className }: IconProps) {
  return (
    <svg viewBox="0 0 16 16" className={className} fill="none" aria-hidden>
      <path
        d="M6.8 1.8h2.4l.4 1.6c.3.1.6.3.9.5l1.5-.6 1.2 2.1-1.2 1c.1.4.1.8 0 1.2l1.2 1-1.2 2.1-1.5-.6c-.3.2-.6.4-.9.5l-.4 1.6H6.8l-.4-1.6c-.3-.1-.6-.3-.9-.5l-1.5.6-1.2-2.1 1.2-1a4.4 4.4 0 0 1 0-1.2l-1.2-1 1.2-2.1 1.5.6c.3-.2.6-.4.9-.5l.4-1.6Z"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      <circle cx="8" cy="8" r="2" stroke="currentColor" strokeWidth="1.2" />
    </svg>
  )
}
