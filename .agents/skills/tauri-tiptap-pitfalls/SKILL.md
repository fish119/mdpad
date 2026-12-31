---
name: tauri-tiptap-pitfalls
description: 改动 MDPad 的 Tiptap v3 Markdown / 表格扩展或页内拖拽前必读的技术踩坑备忘；工具链、C 盘目录、clippy 禁令等已由 AGENTS.md 与原生守卫承担，不在此重复。
---

# MDPad 技术栈真实踩坑备忘

> 以下结论来自项目实测，升级 Tauri 或 Tiptap 后需复核。

1. **Windows 原生文件拖放会拦截页内 HTML5 DnD**：Tauri v2 默认启用 `dragDropEnabled`（外部拖文件打开依赖它），WebView2 会接管拖拽会话，页内 `draggable` 元素一拖就显示 🚫。**页内拖拽排序必须用指针事件自实现**（`mousedown` → window `mousemove` → `mouseup`，见 `TabBar.tsx`），不要改为禁用 `dragDropEnabled`。`FileTree.tsx` 侧边栏仍是 HTML5 DnD，待改为指针事件。
2. **`Code` 扩展的 `excludes`** 属 `Mark.create` 配置层：须用 `StarterKit.configure({ code: false })` + `Code.extend({ excludes: '' })`，`configure({ code: { excludes } })` 无效。
3. **`Paragraph` 解析会把独占一段的 `image` token 上提为块级节点**：自定义图片占位须使用独立 inline tokenizer 名（非 `image`）。
4. **`enableContentCheck: true` 下向 `insertContent` 传入带 `<tbody>` 的 HTML 表格会触发 `Invalid HTML content` 误报**：表格插入必须直接构造 `table → tableRow → tableHeader/tableCell → paragraph` JSON 节点。
