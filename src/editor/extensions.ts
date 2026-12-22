import StarterKit from '@tiptap/starter-kit'
import { Code } from '@tiptap/extension-code'
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight'
import { Markdown } from '@tiptap/markdown'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { TableKit } from '@tiptap/extension-table'
import { ImagePlaceholder } from '../extensions/imagePlaceholder'
import { TableInputRule } from '../extensions/tableInputRule'
import { lowlight } from './highlightLanguages'
import { createCodeBlockView } from './codeBlockView'

/**
 * 扩展配置严格对齐 Tiptap v3 官方 Markdown Demo 的组合方式：
 * StarterKit 负责所有基础 node / mark / inputRule / keyboardShortcut，
 * Markdown 仅负责 parseMarkdown / renderMarkdown 能力（不覆盖输入规则），
 * TableKit 一次性注入 Table + TableRow + TableCell + TableHeader，
 * TaskList / TaskItem 来自官方 extension-list，提供 `- [ ]` 任务列表的解析与渲染。
 *
 * 行内 code mark 单独接管：StarterKit 内置的 Code 把 `excludes` 写死在扩展配置里（默认 '_'，即与所有 mark 互斥），
 * 只能通过 `Code.extend` 覆盖，`StarterKit.configure({ code: { excludes: '' } })` 改不动它（excludes 不在 options 里）。
 * 不解除互斥时，Markdown 里「粗体内嵌行内代码」（如 **A `b` C**）解析出的双 mark 文本会在 schema.text() 处
 * 抛 Invalid collection of marks，导致整段乃至所在 blockquote / listItem 被丢弃。
 */
export const extensions = [
  StarterKit.configure({
    heading: { levels: [1, 2, 3, 4] },
    // 关闭内置 codeBlock，由下面的 CodeBlockLowlight 接管（节点名仍为 codeBlock）
    codeBlock: false,
    // 关掉内置 code mark，由下面的 Code.extend 替换（同名 mark 不能重复注册）
    code: false,
  }),
  // 代码块语法高亮：仅注入本地 lowlight，语言类名前缀沿用原值
  CodeBlockLowlight.configure({
    lowlight,
    languageClassPrefix: 'language-',
    // 代码块内 Tab / Shift+Tab 以 4 空格缩进 / 反缩进；非代码块不拦截
    enableTabIndentation: true,
    tabSize: 4,
  }).extend({
    // 代码块悬停工具栏（语言切换 + 一键复制）：原生 DOM NodeView
    addNodeView() {
      return createCodeBlockView
    },
  }),
  Code.extend({ excludes: '' }),
  Markdown,
  // 图片占位：自研极简节点，只显示纯文本徽章，不加载真实图片
  ImagePlaceholder,
  TableKit.configure({
    table: { resizable: true },
  }),
  TaskList,
  TaskItem.configure({ nested: true }),
  // 手敲 `| a | b |` 即时转表格（仅新段落触发，不碰粘贴与已有表格）
  TableInputRule,
]
