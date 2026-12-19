# MDPad 项目常驻约定

你正在协助开发 Windows 桌面端纯本地 Markdown 编辑器 **马克本 (MDPad)**。任何代码修改必须严格遵守以下铁律。

## 项目开发铁律

**“大文件禁止全文读取”** **：读取超过 300 行的文件时，必须先用关键词搜索定位行号，再用行号区间局部读取相关片段；**严禁整份全文读入超过 300 行的文件**（除非当前任务明确针对其做全局结构审查；测试文件例外见 §10）。

### 1. 便携化与“零 C 盘占用”硬性约束（最高优先级）

- **绝对禁止**使用 Tauri 默认的 `app_data_dir()`、`app_local_data_dir()`、`app_config_dir()` 或任何指向 `C:\Users\...` / `%APPDATA%` / `%LOCALAPPDATA%` 的路径。
- **便携数据目录**：运行时数据（`config.json`、WebView2 缓存等）统一存放在可执行文件同级 `data/` 目录下（开发期使用项目内 `.dev-data/`，通过 `std::env::current_exe()` 计算路径）。
- **WebView2 防写 C 盘**：`tauri.conf.json` 主窗口保持 `"create": false`；Rust `setup` 钩子中手动建窗并**强制调用 `.data_directory(portable_webview_dir)`** 将 `EBWebView` 重定向到 `<exe_dir>/data/webview2`（开发期指向 `.dev-data/webview2`）。
- **分发形态**：Portable 绿色便携版，仅通过 `cargo tauri build --no-bundle` 构建独立 `.exe`。

### 2. 轻量高效与零联网（最高优先级）

- **轻量响应**：禁止在启动主线程或按键热路径执行同步全盘扫描、同步字体解析等阻塞 IO；保持冷启动流畅、编辑零卡顿。
- **完全本地零联网**：100% 离线运行，断网无任何影响。任何联网能力（含更新检查）须经用户明确批准后才可引入。
  - 严禁在 `index.html`、CSS、Rust 或前端依赖中引入 Google Fonts、外部 CDN、远程图片加载、遥测/埋点 SDK；所有依赖必须本地打包。

### 3. 技术栈与安全红线

- **底座**：Tauri v2 (Rust) + React + TypeScript + Vite + Tailwind CSS。
- **编辑器**：Tiptap v3 官方套件（`@tiptap/react`、`@tiptap/starter-kit`、`@tiptap/markdown`、`@tiptap/extension-table`、`@tiptap/extension-list`）。**禁止使用**已废弃的 `tiptap-markdown`。
- **安全删除**：删除用户文件或文件夹**必须通过 Rust `trash` crate** 移入 Windows 回收站，严禁使用 `std::fs::remove_file` / `remove_dir_all` 对用户数据做永久物理删除（含跨盘移动回退路径）。
- **踩坑备忘**：修改 Rust / Tauri / Tiptap 相关代码前，先读 `tauri-tiptap-pitfalls` skill。

### 4. 架构职责边界

- **Rust 后端**：便携目录与 `data/config.json`（含原子写盘与 `.bak` 保护）、目录树扫描、文件原子读写、安全移动与回收站删除、`notify` 变更监听、冷启动/单实例参数队列、本机字体枚举。
- **React 前端**：三栏布局与交互、`useTabs` / `useSavePipeline`、Tiptap 所见即所得与 `markdownGuard` 保护、TOC 提取、Excel 双向剪贴板（`src/utils/tableClipboard.ts`）。

### 5. 产品边界与克制原则（禁止擅自加戏）

- **当前版本严禁擅自添加**：云同步、图床上传、联网真图加载与粘贴自动存图、暗黑模式、自定义无边框标题栏、全局全文搜索、`Ctrl+P` 快搜弹窗、PDF 导出。
- 若涉及未支持语法的兜底处理，不得破坏用户明确裁决的功能边界。

### 6. 工作流与版本推进规范

- **文档基线**：以 `docs/todo.md`、当前版本卡 `docs/releases/v<版本>.md` 及 `docs/workflow.md` 为准（V1 的 `docs/PLAN.md` 已归档至 `docs/archive/v1.0.2-PLAN.md`，不再沿用其阶段步骤）。
- **分流执行**：按 `docs/workflow.md` §0 先区分【轻车道】与【重车道】——轻车道免任务卡直接实现并检查；重车道严格走任务卡五步循环与分步小提交。
- **自动编排**：版本卡明确启用“自动编排模式”时，按 `docs/workflow.md` §0.1 执行；Planner 仍不得直接修改业务代码。
- **审查与豁免权**：基线审查按需执行（相邻已审小版本可跳过，不强制每版全量重扫）；用户（产品经理）对所有审查结论拥有最终【必改 / 豁免 / 降级】裁决权。

### 7. 审批式收尾规则

- 完成开发或子步后必须暂停提示用户验收，**严禁在用户明确确认前擅自 `git commit` / `git push`**。
- 当用户回复“通过”“验收”或“提交”时，按当前任务或版本卡执行：更新对应版本卡/任务进度标记 → 先 `git status` 确认将纳入提交的文件均属本任务（有无关文件则先上报）→ 执行 `git add -A` 与规范化的 `git commit`（如 `feat:` / `fix:` / `chore:`）→ 推送 `origin`（如有）→ 提示用户新开干净会话继续下一任务。
- **自动编排模式（仅当版本卡明确启用“自动编排模式”并经用户批准时生效，适用于该版本冻结范围）**：
  - 版本卡批准即授权 Planner 在本版冻结范围内自动拆卡、派卡并执行自动编排；超出冻结范围的任务必须重新请示用户。
  - Planner 只负责派卡、门禁、审查调度与提交，不直接改业务代码；Executor 子代理写业务代码；子代理必须使用全新上下文（`subagent` spawn，不使用 `subagent_fork`）并顺序单路派工。
  - 每个可回滚子步通过 AI 门禁（`npm run check`、必要单测、白名单与 diff 核对；重车道还须通过 §6 独立增量审查）后，由 Planner 自动执行本地 `git commit`，不逐子步暂停等待用户确认或真机验收。
  - 自动 commit 只暂存任务白名单内的文件，提交前核对 `git status`，不夹带无关改动；提交信息与任务名对齐。Executor 始终禁止 commit / push / build。
  - 用户真机验收在完整 dev 版本完成后统一进行一次；AI 门禁与独立审查不视为用户真机验收。**只有用户明确回复“提交”才执行 `git push`**；只回复“通过”或“验收”不构成 push 授权。
  - 构建、tag、release 仍须用户另行明确授权。
  - 最终验收失败时，在冻结范围内补任务，再走门禁与提交；涉及范围变化或产品取舍时暂停并请示用户。

### 8. 检查、构建与发布纪律（禁止擅自打包）

统一质量门禁入口：`npm run check`（= `node scripts/check.mjs`，日志写入 `logs/check-<时间戳>.log`）。

- **日常开发检查**：每次修改后仅运行静态与单测检查，**严禁擅自执行 `cargo tauri build`**。
  - 统一推荐直接跑 `npm run check`；若单独做 TS 检查，必须使用项目本地 `node_modules/.bin/tsc.cmd -b`（**solution 式 `tsconfig.json` 下禁止只跑无 `-b` 的 `tsc --noEmit` 空跑，且全仓禁止使用 `npx`**）；不依赖在线 npm 请求。
- **便携构建**：**仅当用户明确要求**“打包”“编译 exe”或“构建便携版”时，才执行 `cargo tauri build --no-bundle`。
- **正式发布**：按 `docs/checklists/pre-release.md` 核验后，再依据 `docs/workflow.md` §7 按代码证据编写发布说明、打标签并发布。

### 9. 真机测试归属（禁止自动化 UI 测试）

- 所有真机/界面验收一律由用户手工执行。
- **严禁**使用任何自动化 UI 操作或截图比对工具（如 computer-use、browser-use 类）进行测试；GUI 行为一律列为「待用户真机验收」。
- **自动编排模式例外**：真机/界面验收统一安排在完整 dev 版本完成后由用户手工执行一次；中间子步只做 AI 门禁与独立审查，不视为用户真机验收。本条不改变上述禁止自动化 UI 测试的要求。

### 10. 上下文预算与 Token 管控（防长会话膨胀）

> 以下为硬约束。

- **read 分段上限**：任何 `read` 结果超过约 200 行（约 8KB）即按大文件处理——先用 `grep` 定位行号，再用 `offset`/`limit` 局部读取，**严禁整份读入任何超过 300 行的源码/文档/日志**（泛指所有文件）。
- **测试文件例外**：`*.test.tsx`/`*.test.ts` 仅在①运行或核对回归门禁（`npm run check`）②修改其对应源码需查用例断言时可整读；其余一律按上条 300 行分段读。
- **命令输出收敛**：`git log` 一律加 `-n <N> --oneline`，`git diff` 先 `--stat` 看规模再决定读哪些文件；目录列举、日志读取先估量体积，禁止把未过滤的全量输出整段喂给模型。
- **单会话轮次上限**：同一会话连续推进超过 10 轮仍未收尾时，暂停并先写一份交接文档（已完成/未完成/下一步），然后提示用户**新开干净会话**继续，避免历史上下文无谓累积。
- **单步输入预警**：若某一步的 inputTokens 超过约 15 万，视为上下文失控信号，立即自查是否在重复携带大体积历史或工具结果，优先压缩上下文而非继续叠加。
- **交付前核对**：完成子步后自查本轮是否触碰上述阈值；确需突破的（如全局结构审查）须在交付说明中注明原因与豁免依据。
