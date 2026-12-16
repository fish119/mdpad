# todo 归档：v1.0.3（已发布）

> 版本：v1.0.3，tag `v1.0.3` → `2cc6817`（2026-12-13 发布）。
> 冻结范围与验收结论以 `docs/releases/v1.0.3.md` 为唯一来源；本文件只保留「需求 → 交付」映射，便于追溯需求来源与实现证据。
> 由旧 `docs/todo.md` 迁出，遵循「搬运 + 压缩指针」原则，不删除原始信息。

---

## 一、工程债与流程对齐（B0 `ec22b70`）

来源：v1.0.2 复盘 R1–R7、发布核对 §9.4 及 `docs/workflow.md` 修订。

- **E-A 审查规则对齐**：✅ 已落地 —— 用户手动更新 `project_rules.md`，v1.0.3 依 workflow §6 跳过全量基线审查。
- **E-B + E-C 质量门禁加固** `[重车道]`：✅ 已落地（B0 `ec22b70`）—— `tsc -b` 替代空跑；`src-tauri/clippy.toml` 6 项铁律禁令（`-D clippy::disallowed_methods`）；红线文本扫描；三类门禁均通过代表性反向违规验证。
- **E-D 增量审查轻量化**：✅ 已落地 —— B2/B3 各做独立增量审查并由用户裁决闭环；B0/B1 经用户特批豁免。
- **E-E 任务卡与发布清单规范**：✅ 已落地 —— `docs/workflow.md` 与 `docs/checklists/pre-release-v1.0.3.md`。
- **E-F `App.tsx` 架构演进原则**（持续约定）：**不单开高风险纯瘦身大重构**；新增功能时新逻辑抽独立 Hook/模块（markdownPaste / imagePlaceholder / markdownSelection 均为独立模块）。

## 二、编辑器核心体验与语法修复

- **P-0-0 智能粘贴原始 Markdown** `[重车道]`：✅ 已交付（B3 `59479bc` + `9fe1209`，含 M-10）—— `src/utils/markdownPaste.ts` 保守白名单检测；codeBlock 内原样纯文本含 Tab 不转表格；Excel 互粘优先级不变；`Ctrl+Shift+V` 纯文本出口。已知保守局限见版本卡 §9.1。
- **P-0-1 图片语法安全占位保真** `[重车道]`：✅ 已交付（B2 `cf7ec64`）—— `src/extensions/imagePlaceholder.ts` inline+atom 徽章，零 `<img>` 零联网零读盘；alt/src/title 无损往返（含尖括号/括号/百分号编码地址）。
- **P-0-2 精简保护锁策略** `[轻车道→并入 B2 重车道]`：✅ 已交付（B2 `c7671e4`）—— `detectUnsupportedMarkdown` 预检测整体下线，仅保留 degraded/failed 兜底写盘保护，恢复无感自动保存。
- **P-0-3 修复粗体嵌套行内代码** `[重车道]`：✅ 已交付（B1 `33b888a`）—— 首选方案 `StarterKit.configure({ code: false })` + `Code.extend({ excludes: '' })`；保底未启用；`docs/workflow.md` L3/L86 真机验证通过。

## 三、稳定性与交互修补

- **P-2 全局快捷键模态守卫** `[轻车道]`：✅ 已交付（B4 `dd42c44`）—— 捕获阶段单次注册、先 preventDefault 再按模态 ref 短路、`e.repeat` 忽略。
- **#4 复制 Markdown 源码** `[轻车道]`：✅ 已交付（B4 `ef3cd5a`）—— 编辑区右键 4 项菜单，复制走 Markdown 序列化（含 CellSelection）。
- **#5 外部独立文件监听** `[重车道]`：✅ 已交付（B4 `9c7cefe`，用户裁决提前带入）—— `set_watched_files` 对工作区外已打开文件按 `NonRecursive` 单独监听。
- **#8 隐藏调试菜单** `[轻车道]`：✅ 已交付（B4 `de574ec`，B5 裁决修正）—— `devtools:false` + `main.tsx` contextmenu 兜底；`browserAcceleratorKeys:false` 已移除（连带杀死 Ctrl+F，用户裁决保留浏览器默认加速键：Ctrl+F 查找 / F5 / Ctrl+P / Ctrl+±）。
- **Ctrl+F 查找**：✅ 已解决（B5 裁决移除 `browserAcceleratorKeys:false`，WebView2 原生查找栏恢复，无需自研）。

## 更早版本（v1.0.2 及以前）

- **v1.0.2**（`7ee7abc`）：#1 多标签页 M1、E1–E9 工程基建、Phase 1 Part A/B 数据安全与竞态修复（见 `docs/releases/v1.0.2.md` 与 `docs/archive/v1.0.2-development-retrospective.md`）。
- **v1.0.0 / v1.0.1**：本地字体选择、三栏拖拽、正文宽度百分比、独立文件直开与启动秒开优化（见 Git 标签与 `docs/archive/v1.0.0-v1.0.1-development-retrospective.md`）。
