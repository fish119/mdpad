# MDPad 项目常驻约定

你正在协助开发 Windows 桌面端纯本地 Markdown 编辑器 **马克本 (MDPad)**。任何代码修改必须严格遵守以下铁律。

## 铁律

**大文件禁止全文读取**：超过 300 行的文件先 grep 定位行号再分段读（测试文件例外）。

### 1. 便携化与零 C 盘占用（最高优先级）

- 禁止 `app_data_dir()` / `app_local_data_dir()` / `app_config_dir()` 及任何 `%APPDATA%` / `%LOCALAPPDATA%` 路径。
- 运行时数据统一放 exe 同级 `data/`（开发期 `.dev-data/`，用 `std::env::current_exe()` 计算）。
- WebView2 缓存强制 `.data_directory()` 到 `<exe_dir>/data/webview2`；`tauri.conf.json` 主窗口 `"create": false`，Rust `setup` 手动建窗。
- 分发仅 `cargo tauri build --no-bundle` 便携 exe。

### 2. 轻量高效与零联网（最高优先级）

- 禁止启动主线程 / 按键热路径做同步全盘扫描、同步字体解析等阻塞 IO。
- 100% 离线，断网零影响；联网能力（含更新检查）须用户批准。
- 严禁 Google Fonts、外部 CDN、远程图片、遥测 / 埋点；依赖全部本地打包。

### 3. 技术栈与安全红线

- Tauri v2 (Rust) + React + TS + Vite + Tailwind；Tiptap v3 官方套件，禁止已废弃的 `tiptap-markdown`。
- 删除用户文件 / 文件夹必须走 Rust `trash` crate 进回收站，禁止 `fs::remove_file` / `remove_dir_all`。
- 改 Rust / Tauri / Tiptap 前先读 `tauri-tiptap-pitfalls` skill。

### 4. 架构职责边界

- Rust 后端：便携目录与 config 原子写盘、目录树、文件原子读写、回收站删除、notify 监听、单实例队列、字体枚举。
- React 前端：三栏布局、useTabs / useSavePipeline、Tiptap 与 markdownGuard、TOC、表格剪贴板。

### 5. 产品边界

- 当前版本严禁擅自添加：云同步、图床上传、联网真图与粘贴存图。
- 未支持语法的兜底处理不得破坏用户裁决的功能边界。

### 6. 工作流与文档基线

- 文档基线：`docs/workflow.md`、`docs/requirements/`（inbox / todo / non-goals）、当前版本卡 `docs/releases/v<版本>.md`。
- **只留决策，不留过程**：拍板、裁决、验收结论写进版本卡；实现过程、审查核对、门禁输出由 Git 历史与 `logs/` 承担。不建审查报告、证据摘要、交接文档、复盘、设计稿、发布清单实例等过程文档。
- 不做 / 顺延唯一来源：`docs/requirements/non-goals.md`；todo、版本卡不得罗列此类清单。
- 按 `docs/workflow.md` §0 分流轻 / 重车道；自动编排模式细则见 workflow §0.1。
- 用户对所有审查结论有最终【必改 / 豁免 / 降级】裁决权。

### 7. 审批式收尾

- 完成开发或子步后暂停等用户验收；严禁未经确认 `git commit` / `git push`。
- 用户回复“通过 / 验收 / 提交”：更新版本卡 / 任务标记 → `git status` 核对 → `git add -A` + 规范化 commit → push（如有）→ 提示新会话。自动编排模式下 Planner 的任务提交例外：只暂存任务卡白名单文件（workflow §0.1）。
- 只有用户明确“提交”才 push；构建、tag、release 另行明确授权。

### 8. 检查、构建与发布纪律

- 质量门禁：`npm run check`（= `node scripts/check.mjs`，日志 `logs/`）。
- TS 检查用本地 `node_modules/.bin/tsc.cmd -b`；禁止 npx、禁止无 -b 的 `tsc --noEmit`。
- 便携构建仅用户明确要求“打包 / 编译 exe”才执行；发布按 `docs/checklists/pre-release.md` + workflow §6。

### 9. 真机测试与 Token 管控

- 真机 / 界面验收一律用户手工；严禁自动化 UI 操作 / 截图比对。
- read 超约 200 行按大文件处理（grep 定位后分段读）；git log 加 `-n --oneline`，git diff 先 `--stat`。
- 同一会话推进超 10 轮未收尾，先把进度回填版本卡任务表再新开会话。
