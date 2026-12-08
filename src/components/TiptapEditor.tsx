import { useImperativeHandle, forwardRef } from 'react'
import { EditorContent, useEditor } from '@tiptap/react'
import type { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { Markdown } from '@tiptap/markdown'
import { TableKit } from '@tiptap/extension-table'

export interface TiptapEditorHandle {
  /** 取 editor 实例，供父组件做 TOC 订阅等 */
  getEditor: () => Editor | null
}

interface Props {
  initialContent: string
  /** 编辑器实例就绪时回调（每次新建/切换 editor 都会触发） */
  onReady: (editor: Editor) => void
  /** 内容变更时回调，传入当前 Markdown 字符串 */
  onChange: (md: string) => void
}

/**
 * 扩展配置严格对齐 Tiptap v3 官方 Markdown Demo 的组合方式：
 * StarterKit 负责所有基础 node / mark / inputRule / keyboardShortcut，
 * Markdown 仅负责 parseMarkdown / renderMarkdown 能力（不覆盖输入规则），
 * TableKit 一次性注入 Table + TableRow + TableCell + TableHeader。
 */
const extensions = [
  StarterKit.configure({
    heading: { levels: [1, 2, 3, 4] },
    codeBlock: { languageClassPrefix: 'language-' },
  }),
  Markdown,
  TableKit.configure({
    table: { resizable: true },
  }),
]

export const TiptapEditor = forwardRef<TiptapEditorHandle, Props>(function TiptapEditor(
  { initialContent, onReady, onChange },
  ref,
) {
  const isEmpty = initialContent.trim() === ''
  const editor = useEditor({
    extensions,
    // 空内容用一个空段落兜底，否则 Markdown 解析空串会得到无段落的空 doc，导致无法点击/输入
    content: isEmpty ? '<p></p>' : initialContent,
    contentType: isEmpty ? 'html' : 'markdown',
    onCreate: ({ editor }) => {
      onReady(editor)
      onChange(editor.getMarkdown())
    },
    onUpdate: ({ editor }) => {
      onChange(editor.getMarkdown())
    },
  })

  useImperativeHandle(ref, () => ({
    getEditor() {
      return editor ?? null
    },
  }))

  if (!editor) return null

  return (
    <EditorContent
      editor={editor}
      className="mdp-editor w-full"
      spellCheck={false}
    />
  )
})
