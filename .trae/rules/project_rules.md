# 马克本 (MDPad) 项目开发铁律

你正在协助开发 Windows 桌面端纯本地 Markdown 编辑器 **马克本 (MDPad)**。任何代码修改必须严格遵守以下铁律：

## 1. 便携化与“零 C 盘占用”硬性约束（最高优先级）

- **绝对禁止**使用 Tauri 默认的 `app_data_dir()`、`app_local_data_dir()`、`app_config_dir()` 或任何指向 `C:\Users\...` / `%APPDATA%` / `%LOCALAPPDATA%` 的路径。
- **便携数据目录**：所有运行时数据（`config.json`、WebView2 缓存等）必须统一存放在当前可执行文件同级的 `data/` 目录下（开发模式下可使用项目内的 `.dev-data/`，通过 `std::env::current_exe()` 获取路径并兼容）。
- **WebView2 防写 C 盘配置**：
  - 在 `tauri.conf.json` 中对主窗口设置 `"create": false`（禁止 Tauri 自动建窗导致回退到 AppData）。
  - 在 Rust `setup` 钩子中通过 `WebviewWindowBuilder::from_config` 或 `WebviewWindowBuilder::new` 手动建窗，并**强制调用 `.data_directory(portable_webview_dir)`** 将 `EBWebView` 目录重定向到 `<exe_dir>/data/webview2`。
- **打包方式**：默认按 Portable 绿色便携版运行，使用 `cargo tauri build --no-bundle` 构建独立 `.exe`，暂不生成安装包。

## 2. 极致轻量与零联网（同样是最高优先级）

- 运行效率：不能低于 Sublime Text。
- 资源占用：不能高于 Sublime Text。
- **完全本地零联网**：除未来可能扩展的自动更新外，必须 100% 离线运行，严禁任何外网请求，断网下功能零影响。
  - 逐项自查 `index.html`、全局 CSS、图标库与 `tauri.conf.json`：**禁止** Google Fonts、外部 CDN、远程脚本/样式、遥测/埋点请求（analytics、sentry 等）。
  - 所有字体、图标、样式、依赖一律本地打包；新增前端依赖前需确认其为纯本地运行时依赖，不得引入需要联网的 SDK / 资源。

## 3. 技术栈锁定

- **框架**：Tauri v2 (Rust 后端) + React + TypeScript + Vite + Tailwind CSS。
- **编辑器内核**：Tiptap v3 官方套件（`@tiptap/react`、`@tiptap/starter-kit`、`@tiptap/markdown`、`@tiptap/extension-table`）。**禁止使用**已停止推荐的第三方旧包 `tiptap-markdown`。
- **安全删除**：删除用户文件或文件夹时，Rust 后端**必须使用 `trash` crate** 移入 Windows 回收站，严禁直接使用 `std::fs::remove_file` / `remove_dir_all` 永久物理删除。

## 4. 架构职责边界

- **Rust 后端负责**：便携数据目录计算、多工作区配置读写（`data/config.json`）、本地 `.md` 目录树扫描、文件读写、回收站删除、文件移动/重命名、文件变更监听（`notify`）。
- **React 前端负责**：界面渲染、Tiptap 所见即所得编辑、防抖自动保存（500ms）、大纲（TOC）提取与跳转、Excel 表格剪贴板双向转换（`src/utils/tableClipboard.ts`）。

## 5. V1 克制原则（禁止擅自加戏）

- **V1 严禁添加**：云同步、图床/图片自动转存、暗黑模式/自定义无边框标题栏、全局全文搜索、`Ctrl+P` 弹窗、PDF 导出。上述功能全部留待 V2。

## 6. 工作流规范

- 每次开始新任务前先读取 `docs/PLAN.md` 确认当前步骤。
- **每个版本的 Pre 阶段必须先完成存量代码基线审查**（上一版本全部代码，非仅 diff），产出审查报告；严重及以上必修项清零后，方可开始新功能开发。禁止只审增量 diff 而跳过存量代码。
- 严格按 `docs/PLAN.md` 中的阶段/步骤逐步推进，每完成一步即停下提示用户验收，不要一次性跨步生成大量未验证代码。
- 遵循 `docs/workflow.md` 的五步循环与任务卡规范。

## 7. 里程碑“审批式”自动收尾规则

- 每完成一个 Step 的开发后，必须先暂停并提示用户测试验收，**严禁在用户未验收前擅自 git commit**。
- 当用户回复“通过”、“验收”或“收尾”时，你必须自动连续执行以下动作（只需等待用户点击终端运行审批）：
  1. 更新 `docs/PLAN.md`，将当前 Step 标记为 `[x]`。
  2. 执行 `git add -A` 与 `git commit -m "chore: complete Step X (<简述>)"`。
  3. 若当前仓库已配置 `origin` 远程仓库，顺便执行 `git push`。
  4. 完成后提示用户：“已完成存档，建议新开一个干净会话继续下一步”。

## 8. 检查、构建与发布三场景（禁止擅自打包）

统一质量门禁入口：`npm run check`（= `node scripts/check.mjs`），一条命令依次执行 TypeScript 类型检查、oxlint、vitest、`cargo check`（cwd: `src-tauri`）与外链扫描，完整输出写入 `logs/check-<时间戳>.log`，任一步失败即非零退出。

- **场景一 · 日常开发检查**：每次修改后只跑快速静态检查，严禁擅自打包。
  - 前端改动：本地 `node_modules/.bin/tsc.cmd --noEmit`（**禁止 `npx`**，避免全局 npm 缓存损坏）；若涉及生产打包验证再跑 `npm run build`。
  - Rust 改动：`cargo check`（cwd: `src-tauri`）。
  - 统一替代：直接 `npm run check`。
- **场景二 · 便携构建**：**仅当用户明确要求**“打包”“编译 exe”或“构建便携版”时，才执行 `cargo tauri build --no-bundle`（或 `npm run build:portable`）。
- **场景三 · 正式发布**：便携构建完成后，按 `docs/checklists/pre-release.md` 逐项验收并留下证据，再执行版本号对齐、打标签与发布归档（见 `docs/workflow.md`）。

> 工具路径一律使用项目本地 `node_modules/.bin` 下的二进制，禁止使用 `npx` 触发本地命令行工具。

## 9. 真机测试归属（禁止自动化 UI 测试）

- 所有真机/界面验收一律由用户手工执行。
- **严禁**调用 computer-use、browser-use、`browser_use` 子代理、`browser_waiting_for_user_interaction` 或任何自动化 UI 操作、截图比对工具进行测试。
- Agent/Executor 只负责静态检查、单元测试、构建检查；GUI 行为一律列为「待用户真机验收」。
- 所有任务卡的「验证方式」必须写明本条，不得要求 Agent 自动操作界面。
