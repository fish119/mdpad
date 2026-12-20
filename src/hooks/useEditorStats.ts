import { useEffect, useRef, useState } from 'react'
import type { MutableRefObject } from 'react'
import type { TiptapEditorHandle } from '../components/TiptapEditor'
import { countChars, countLines, countWords } from '../utils/textStats'

export interface EditorStats {
  words: number
  chars: number
  lines: number
  line: number
  column: number
  selected: number
}

interface Options {
  editorRef: MutableRefObject<TiptapEditorHandle | null>
  activeTabId: string | null
  editorMounted: boolean
}

/** 订阅编辑器 update / selectionUpdate 事件，返回实时统计；无实例或空文档时为 null。 */
export function useEditorStats({ editorRef, activeTabId, editorMounted }: Options): EditorStats | null {
  const [stats, setStats] = useState<EditorStats | null>(null)
  const linesRef = useRef(0)

  useEffect(() => {
    const editor = editorRef.current?.getEditor()
    if (!editor || editor.isDestroyed) {
      setStats(null)
      return
    }
    linesRef.current = countLines(editor.getMarkdown())

    const compute = (withLines: boolean) => {
      if (editor.isDestroyed) return
      const text = editor.state.doc.textContent
      if (text.trim() === '') {
        setStats(null)
        return
      }
      if (withLines) linesRef.current = countLines(editor.getMarkdown())
      const { from, to, empty, $from } = editor.state.selection
      setStats({
        words: countWords(text),
        chars: countChars(text),
        lines: linesRef.current,
        line: $from.index(0) + 1,
        column: $from.parentOffset + 1,
        selected: empty ? 0 : editor.state.doc.textBetween(from, to).length,
      })
    }

    const onUpdate = () => compute(true)
    const onSelectionUpdate = () => compute(false)
    editor.on('update', onUpdate)
    editor.on('selectionUpdate', onSelectionUpdate)
    compute(true)

    return () => {
      editor.off('update', onUpdate)
      editor.off('selectionUpdate', onSelectionUpdate)
    }
  }, [editorMounted, activeTabId, editorRef])

  return stats
}
