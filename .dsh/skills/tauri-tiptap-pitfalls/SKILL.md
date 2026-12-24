---
name: tauri-tiptap-pitfalls
description: Use when modifying Rust backend, Tauri config, Vite/TS check scripts, or Tiptap v3 markdown/table/clipboard extensions in MDPad.
---

# MDPad 技术栈真实踩坑备忘

> 以下结论来自项目实测，版本以 `package.json` / `Cargo.toml` 为准；升级 Tauri 或 Tiptap 后需复核本文件。

1. **Windows 环境与检查工具链**：
   - 铁律禁用 `npx`（本机全局 `npm`/`npx` 曾损坏）；运行脚本用 `npm run <script>`。
   - TS 类型检查必须使用本地 `node_modules/.bin/tsc.cmd -b`（根 `tsconfig.json` 为 solution 式，`--noEmit` 无 `-b` 会空跑）。
   - 同步 `package-lock.json` 版本号勿依赖在线 `npm` 请求。
2. **Tauri v2 & WebView2**：
   - `clippy.toml` 的 `disallowed-methods` 须逐条写完整方法路径，形如 `tauri::path::PathResolver::app_data_dir`（非 `Manager::`），不可用通配符；具体条目以项目 `clippy.toml` 为准。
   - 禁止在 `tauri.conf.json` 使用 `"browserAcceleratorKeys": false` 一刀切屏蔽快捷键（会误杀原生 `Ctrl+F` 页内查找）；应改在前端捕获阶段精准拦截 `F12`/`F5`/`Ctrl+R`/`Ctrl+P`/`Ctrl+U`。
   - 开发与 Release 数据目录分离（`.dev-data/` vs `<exe_dir>/data/`），严禁触碰 `%APPDATA%` / `%LOCALAPPDATA%`。
   - **Windows 下原生文件拖放会拦截页内 HTML5 DnD**：Tauri v2 默认启用 `dragDropEnabled`（外部拖文件进窗口打开依赖它），WebView2 会接管拖拽会话——页内 `draggable` 元素一拖就显示 🚫、`dragover`/`drop` 不生效。**页内拖拽排序必须用指针事件自实现**（`mousedown` → window `mousemove` → `mouseup`，见 `TabBar.tsx`），不要改为禁用 `dragDropEnabled`（会破坏外部拖文件打开）。`FileTree.tsx` 侧边栏拖拽移动仍是 HTML5 DnD，存在同类潜在问题，待后续处理。
3. **Tiptap v3 & `@tiptap/markdown`**：
   - `Code` 扩展的 `excludes` 属 `Mark.create` 配置层，须用 `StarterKit.configure({ code: false })` + `Code.extend({ excludes: '' })`，`configure({ code: { excludes } })` 无效。
   - `Paragraph` 解析会把独占一段的 `image` token 上提为块级节点；自定义图片占位须使用独立 inline tokenizer 名（非 `image`）。
   - `enableContentCheck: true` 下向 `insertContent` 传入带 `<tbody>` 的 HTML 表格字符串会触发 `Invalid HTML content` 误报；表格插入必须直接构造 `table -> tableRow -> tableHeader/tableCell -> paragraph` JSON 节点。
