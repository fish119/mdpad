# todo 归档：v1.0.4（已交付，待发布）

> 版本：v1.0.4；范围与验收结论以 `docs/releases/v1.0.4.md` 为唯一来源；Tag 待用户批准最终提交后打。
> 本文件只保留「需求 → 交付」映射与实现证据；未纳入/未完成项去向见版本卡 §9、`docs/todo.md`、`docs/inbox.md`。

---

## 一、稳定性与数据安全（重车道）

- **B1 进程防假死兜底（P-1）** `59e65d6`：✅ 已交付 —— 顶层 `ErrorBoundary` + `StrongExitBar` + `useCloseGuard`（3 秒二次强退逃生）+ `windowShowFallback`；对应单测见 `src/components/ErrorBoundary.test.tsx`、`src/hooks/useCloseGuard.test.tsx`、`src/utils/windowShowFallback.test.ts`。
- **B2 文件边界与读盘保护（P-5 + P-4 Rust 半）** `67af235` + `677fb89` + `0d47255`：✅ 已交付 —— `fs.rs` `normalize_path` 保留盘符根目录末尾单斜杠；`read_file` 5MB 上限（恰 5MB 放行、超 1 字节拦截）；`rename_entry` 仅大小写重命名中转与扩展名继承；审查中-1 回滚失败附加暂存路径。Rust 单测 17 项全过（含 `fs.rs` 15 项 + `external_file.rs` 2 项）。
- **B3 草稿标签切换保活与保存确认口径（inbox#4 + `C7`）** `6d83ea8` + `96a2920` + `28860af`：✅ 已交付 —— `useTabSwitch` 收拢切换/快照；切换标签不弹保存确认，关闭标签/窗口/退出仍确认；`useSavePipeline` 修复防抖卸载泄漏、跨标签单槽与暂停 pending 恢复；草稿标签零写盘。
- **B4 前端存储静默失败防护（P-4 前端半）** `333eee1`：✅ 已交付 —— `safeStorage.ts` 异常/脏值回落与写入失败返回 `false`；栏宽拖拽 `mouseup` 单次持久化。

## 二、交互与轻量增强（轻车道）

- **B5 多标签页 M2（inbox#1）** `9fcc5ba`：✅ 已交付 —— `TabBar` 指针事件拖拽排序、中键关闭、右键仅「关闭 / 关闭其他」；`tabs.ts` `reorderTabs` 纯函数；重启顺序经既有 `open_tabs` 持久化。
- **B6 侧边栏快捷键 F2 / Del（inbox#3）** `fc2ab04`：✅ 已交付 —— `FileTree` 行聚焦与 `F2` / `Del` 行内快捷键；`App` `handleDelete(confirmTrash)` 回收站确认；编辑器内 `F2` / `Del` 不触发文件操作。
- **B7 表格操作快捷按钮（inbox#7）** `3410b23`：✅ 已交付 —— `TiptapEditor` 表格悬浮条「+行 / -行 / +列 / -列 / 复制为 Excel」；单事务可撤销；仅 1 行/列时禁用删除。
- **B8 可选池：拷贝路径 + 打印正文** `a7ac569`：✅ 已交付 —— `ContextMenu` 三类节点「拷贝路径」+ `App` `copy-path` 剪贴板与成功/失败轻提示；`index.css` `@media print` 仅输出正文，侧栏/标签栏/状态条/悬浮按钮/弹窗隐藏（`.mdp-no-print` / `.mdp-app .fixed`），保留图片文本徽章。

## 三、工程清理

- **B0 版本预置与口径改写** `16ee440` + `8305aaf`：✅ 已交付 —— `docs/PRD.md` §2 第7条保存确认口径改写；`package.json` / `package-lock.json` 显式声明 `@tiptap/extension-code@^3.35.2`。

## 四、性能基线回填（用户测量）

- **性能基线四项真机实测回填**（用户手工，2026-12-18）：✅ 已回填 —— 冷启动 200 ms（5 次均 200 ms）、空工作区内存 158 MB（mdpad 进程 Working Set）、大目录内存 235 MB（230/235/248，中位数 235 MB；1000 文件 / 10 子目录）、长文档约 200 ms / 无感（5000 行 / 约 182 KB）；exe 10,362,880 字节 / SHA256 `07FBDE50...05C2`；见 `docs/performance-baseline.md`。

## 未交付项（不记入本归档）

- B8 ③ 右栏「Markdown 语法」标签页：本版未纳入，退回 `docs/inbox.md`「待分流」；见版本卡 §9.1。
- 侧边栏拖拽移动 HTML5 DnD 边界：待用户确认是否另开轻任务改用指针事件，保留在 `docs/todo.md` §二 留池；见版本卡 §9.1。
