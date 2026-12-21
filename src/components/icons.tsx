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
