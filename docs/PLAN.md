# 马克本 (MDPad) - 实施计划

> 当前版本：v1.0.2（进行中）
> 当前阶段：Pre — 仓库整理
> 最后更新：2026-12-10
> 历史版本：v1.0.0、v1.0.1（已完成，见 Git 标签与 `docs/archive/`）

## v1.0.2 开发计划

### 范围

- 工程基建：E1 质量门禁、E2 版本卡、E3 验收清单、E4 版本号对齐、E5 隔离冒烟、E6 规则去重、E8 性能基线、E9 流程手册（E7 取消：v1.0.1 标签已存在）
- 主功能：#1 多标签页 M1（多文档状态、标签栏、切换、未保存提示、关闭确认、重启恢复）
- 顺延 v1.0.3：#1 M2、#3、#4
- 待澄清：#2、#6

### 阶段

- [x] 阶段 0 · Pre：仓库整理（目录、文档归档、.gitignore、临时文件清理）
- [ ] 阶段 A · 冻结清单：`docs/releases/v1.0.2.md`
- [ ] 阶段 B · 工程基建：E1 → E3 → E9 → E6 → E8
- [ ] 阶段 C · #1 多标签页 M1：方案评审 → 实现 → 检查 → 真机验收 → 独立审查
- [ ] 阶段 D · 发布：E4 → E5 → 标签 → 发布说明

### 任务命名规范

- 格式：`v1.0.2-[类型] 行为描述`，类型：`pre / feat / fix / chore / docs / review`
- 一个任务对应一个可验收行为；完成后置顶或删除
- 任务名与 commit message、`docs/releases/v1.0.2.md` 条目保持一致

### 协作模式（Planner-Executor 分离）

- 规划会话只做：定范围、拆任务、写任务卡、验收判定，不直接实现开发任务。
- 每个开发任务在新会话/新任务中执行，任务名遵循上方命名规范。
- 执行会话必须收到完整任务卡：目标行为、非目标、上下文白名单、验收标准、验证方式、禁止事项、完成定义。
- 执行完成后回到规划会话做验收判定，再决定是否进入下一任务。

## V1 实施记录（已完成）

- [x] **Step 1：检查并补齐 Windows Rust 编译环境**
  - 检测 `rustc`、`cargo` 及 Visual Studio C++ Build Tools 是否就绪（用户已有 Node.js 与 Git）。若缺失，给出清晰的一键安装命令并引导用户完成。
- [x] **Step 2：初始化 Tauri v2 骨架并验证“零 C 盘占用”**
  - 初始化 Tauri v2 + React + TS + Vite + Tailwind CSS。
  - 按 `project_rules.md` 改造窗口初始化逻辑，将 WebView2 `data_directory` 与配置目录重定向到非 C 盘本地路径。
  - **验收标准**：`cargo tauri dev` 成功弹出窗口，且确认 `%LOCALAPPDATA%` 下未生成 `mdpad` 文件夹，而程序数据目录内成功生成了 `webview2` 文件夹。
- [x] **Step 3：多工作区与本地文件树（Rust + 左侧栏）**
  - Rust 实现多根目录配置持久化（`data/config.json`）、目录树读取、新建/重命名/移动文件及 `trash` 回收站删除。
  - 前端实现多工作区折叠树、右键菜单与内部拖拽移动文件。
- [x] **Step 4：Tiptap v3 所见即所得编辑器与大纲导航**
  - 集成 `@tiptap/react`、`@tiptap/starter-kit`、`@tiptap/markdown`、`@tiptap/extension-table`。
  - 打通点击文件加载、自动防抖保存、`Ctrl+S`、未保存提示以及右侧实时 TOC 大纲跳转。
- [x] **Step 5：攻克 Excel 表格双向复制粘贴（重点验收）**
  - 独立实现 `src/utils/tableClipboard.ts`，并编写 Vitest 单元测试覆盖空单元格、空格、无表头表格等规整场景。
  - 接入编辑器 `paste` / `copy` 拦截及“复制为 Excel”悬浮按钮。
  - **验收标准**：打开本地 Excel 实测双向复制粘贴，格式规整、无多列粘成一列的问题。
- [x] **Step 6：文件外部变更监听与 Portable 便携版构建**
  - Rust 增加 `notify` 监听，避免外部工具修改文件后未同步；微调界面留白、字体与表格样式。
  - 执行 `cargo tauri build --no-bundle` 输出便携版 `mdpad.exe`，拷贝到独立测试目录实测零 C 盘占用。
  - V1 Release 前追加本地系统字体设置：本机字体枚举、极简设置弹窗、实时预览与便携配置持久化，已验收。