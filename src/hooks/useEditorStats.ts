import { useEffect, useState } from 'react'
import type { MutableRefObject } from 'react'
import type { Node as PMDoc } from '@tiptap/pm/model'
import type { TiptapEditorHandle } from '../components/TiptapEditor'
import { countChars, countLines, countWords } from '../utils/textStats'
import { docTextForStats, readMarkdown } from '../utils/tiptapDoc'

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
  /**
   * 编辑器实例就绪信号（每次实例创建完成递增）。
   * 编辑器是懒加载组件，可能在标签激活之后才挂载：变化时重新尝试订阅。
   */
  editorReadyTick?: number
}

/** 全篇统计（词数、字符数、行数）的去抖时长：连续输入时只在停顿后重算，不占按键的同步路径 */
export const FULL_STATS_DELAY_MS = 200

type FullStats = Pick<EditorStats, 'words' | 'chars' | 'lines'>

/**
 * 订阅编辑器的每次事务，返回实时统计；无实例或空文档时为 null。
 *
 * 光标位置与选中字数随事件立即更新。词数、字符数、行数要遍历全文（行数还需把文档序列化为 Markdown），
 * 因此按文档缓存，并在输入停顿后重算：移动光标不会触发任何全文处理，长文档连续输入也不卡顿。
 * 以文档对象判断内容是否变化：用户输入与程序化替换（切标签、外部变更后重载）都能覆盖到。
 */
export function useEditorStats({
  editorRef,
  activeTabId,
  editorMounted,
  editorReadyTick = 0,
}: Options): EditorStats | null {
  const [stats, setStats] = useState<EditorStats | null>(null)

  useEffect(() => {
    // 没有活动标签（或编辑器尚未到挂载时机）时不显示统计
    if (!editorMounted || activeTabId === null) {
      setStats(null)
      return
    }
    const editor = editorRef.current?.getEditor()
    // 缺少 Markdown 扩展时无法序列化全文（行数无从计算），不订阅也不显示统计
    if (!editor || editor.isDestroyed || typeof editor.getMarkdown !== 'function') {
      setStats(null)
      return
    }
    let disposed = false
    let fullTimer: number | null = null
    /** 全篇统计与「是否空文档」按文档对象缓存：文档未变（仅移动光标）时直接复用 */
    let cached: { doc: PMDoc; blank: boolean; full: FullStats } | null = null

    const computeFull = () => {
      const { doc } = editor.state
      if (cached && cached.doc === doc) return cached
      const text = docTextForStats(doc)
      const blank = text.trim() === ''
      const full: FullStats = blank
        ? { words: 0, chars: 0, lines: 0 }
        : { words: countWords(text), chars: countChars(text), lines: countLines(readMarkdown(editor)) }
      cached = { doc, blank, full }
      return cached
    }

    const publish = (entry: { blank: boolean; full: FullStats }) => {
      if (disposed || editor.isDestroyed) return
      if (entry.blank) {
        setStats(null)
        return
      }
      const { from, to, empty, $from } = editor.state.selection
      setStats({
        ...entry.full,
        line: $from.index(0) + 1,
        column: $from.parentOffset + 1,
        selected: empty ? 0 : editor.state.doc.textBetween(from, to).length,
      })
    }

    /** 全篇统计推迟到输入停顿后 */
    const scheduleFull = () => {
      if (fullTimer !== null) window.clearTimeout(fullTimer)
      fullTimer = window.setTimeout(() => {
        fullTimer = null
        publish(computeFull())
      }, FULL_STATS_DELAY_MS)
    }

    const onTransaction = () => {
      const entry = cached
      if (entry && entry.doc === editor.state.doc) {
        // 文档没变：复用缓存的全篇统计，只刷新光标位置与选中字数
        publish(entry)
      } else {
        // 文档变了（用户输入或程序化替换）：停顿后重算
        scheduleFull()
      }
    }

    editor.on('transaction', onTransaction)
    // 切换标签 / 首次载入：同样推迟到停顿后，不与首屏渲染争时间
    scheduleFull()

    return () => {
      disposed = true
      editor.off('transaction', onTransaction)
      if (fullTimer !== null) window.clearTimeout(fullTimer)
    }
    // editorReadyTick：编辑器实例晚于标签激活挂载时（启动恢复 / 首次打开文件），
    // 实例就绪后重新订阅；此时 editorRef 已指向活实例，与上面的提前返回互不重复
  }, [editorMounted, activeTabId, editorReadyTick, editorRef])

  return stats
}
