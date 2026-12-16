# 马克本 (MDPad) 发布前验收清单 — v1.0.3

> 版本：v1.0.3（由 `docs/checklists/pre-release.md` 模板复制并重置全部勾选与证据）
> 用途：便携版 / 正式版发布前逐项勾选，每项必须留下「证据位置」。
> 依据：`docs/workflow.md` §7 发布纪律（R3 门禁反向验证、R6 按代码核对）；A–E 五组门禁沿用 v1.0.0–v1.0.2 复盘结论（复盘原文未入库，结论已并入本清单与 `docs/workflow.md` §7）。

## 0. 使用说明

- 每次发布复制本清单为 `docs/checklists/pre-release-v<版本>.md`，重置全部勾选与证据后逐项填写。
- **证据为空即视为未通过**，不得凭「计划里写了」或「应该没问题」勾选。
- F 组为 v1.0.2 复盘新增，用于防止「发布说明写了未交付内容」与「门禁空跑」；**自 v1.0.3 起强制执行**。

## A. 代码与静态检查

> 本节与 B 组的结论级摘要已入库：`docs/evidence/v1.0.3-verification.md`（原始日志 `logs/` 为本地产物，未入库）。

| 勾选 | 检查项 | 证据位置 |
| :---: | --- | --- |
| ☑ | TypeScript 类型检查通过 | `logs/check-20261213-121150.log`（`npm run check` 第 1 步 `tsc -b`，PASS） |
| ☑ | Lint 通过 | `logs/check-20261213-121150.log`（第 3 步 oxlint，PASS） |
| ☑ | Rust 检查通过 | `logs/check-20261213-121150.log`（第 5 步 `cargo check`、第 6 步 `cargo clippy -D clippy::disallowed_methods`，PASS） |
| ☑ | 未引入外部网络资源 | `logs/check-20261213-121150.log`（第 7 步外链扫描，PASS） |
| ☑ | 工作区没有混入无关变更 | `git status --short`：仅 7 个版本对齐文件（`package.json` / `package-lock.json` / `src-tauri/Cargo.toml` / `src-tauri/Cargo.lock` / `src-tauri/tauri.conf.json` / `README.md` / `.gitignore`），无业务源码改动 |
| ☑ | 门禁每一步均非空跑（反向验证已做） | B0 原执行记录见版本卡 §7（2026-12-12 `ec22b70`）；因 B0 当次未单独落盘，本卡按同一机制补跑一次并留证：`logs/reverse-verify-20261213-113955.log`（注入违规 → 4/7，TS2322 + 红线 1 处 + clippy disallowed），还原后 `logs/check-20261213-121150.log`（7/7） |

## B. 自动化测试

| 勾选 | 检查项 | 证据位置 |
| :---: | --- | --- |
| ☑ | 前端测试通过 | `logs/check-20261213-121150.log` 第 4 步 vitest：6 文件 / 141 用例全过 |
| ☑ | Rust 单元测试通过 | `logs/cargo-test-20261213-113903.log`（cwd: `src-tauri`，3 passed / 0 failed） |
| ☑ | 本次变更对应的回归用例已执行 | 版本卡 §7：B1 3 条 mark 互斥单测、B2 图片往返 + 自动写盘用例、B3 `markdownPaste.test.ts` 33 条 + 17 条粘贴用例、B4 4 条快捷键用例（均含于上述 141 用例） |
| ☑ | 已知未覆盖范围已记录 | 版本卡 §9（B3 已豁免低危边界、`__init__` 保守局限、`~~~`/Setext/裸 URL 未纳入特征、`@tiptap/extension-code` 传递依赖备忘） |

## C. 开发环境验收

> 本版 B1–B4 均为用户真机手工验收（AI 未操作 UI），逐项记录见版本卡 §7 变更记录。

| 勾选 | 检查项 | 证据位置 |
| :---: | --- | --- |
| ☑ | 首次启动正常 | 版本卡 §7：B2（2026-12-12 真机打开 todo.md）、B4（2026-12-13 真机复测） |
| ☑ | 核心文件操作正常（新建/重命名/删除/移动） | 本版零改动该链路（`git diff --stat` 未触及 `fs.rs` 文件操作命令）；沿用 v1.0.2 验收记录（`docs/releases/v1.0.2.md`） |
| ☑ | 编辑、自动保存、手动保存正常 | 版本卡 §7 B2：含图片文档编辑后无感自动写盘真机通过 |
| ☑ | 未保存内容切换确认正常 | 版本卡 §7 B4：弹窗期间快捷键短路真机通过（1.6/1.7 复测） |
| ☑ | 工作区内与工作区外文件均正常 | 版本卡 §7 B4+（`9c7cefe`）：工作区外打开文件外部变更提示真机复测通过 |
| ☑ | 拖拽、快捷键、右键入口正常 | 版本卡 §7 B4：#4 右键复制 Markdown 源码、P-2 快捷键真机通过；拖拽沿用 v1.0.1 `de574ec` 前既有记录（本版未改拖拽链路） |
| ☑ | 单实例二次启动正常 | 本版零改动单实例插件；沿用 v1.0.2 验收记录，并在 §D 冒烟第 8 项复测 |
| ☑ | 外部修改同步与防回环正常 | 版本卡 §7 B4+：`watcher.rs` `watched_files` 真机通过；防回环机制未改动（`fs.rs` 写入时间窗口原样） |

## D. 便携环境验收（用户隔离冒烟后回填）

| 勾选 | 检查项 | 证据位置 |
| :---: | --- | --- |
| ☑ | 从隔离空目录启动 | 用户真机隔离冒烟 2026-12-13（重建包 `1DC1E2BC…`）：解压至全新空目录冷启动正常 |
| ☑ | `data/` 生成在 exe 同级 | 同上：`data/`（含 `webview2/`、`config.json`）生成于 exe 同级 |
| ☑ | 未向 AppData 写入应用数据 | 同上：`%APPDATA%` / `%LOCALAPPDATA%` 无 MDPad 新增 |
| ☑ | 重启后配置保留 | 同上：二次启动工作区/配置保留 |
| ☑ | 断网状态下核心功能正常 | 同上：断网打开、编辑、自动保存正常 |
| ☑ | 复制到含中文或空格的路径仍可运行 | 同上：中文/空格路径另测通过 |
| ☑ | 产物版本、文件名、文档一致 | 同上：`mdpad.exe` 1.0.3 / `MDPad-v1.0.3-win64-portable.zip` / `README.md` L21 一致；另含 Ctrl+F 查找栏、快捷键全量、右键无「检查」、F12 无 DevTools、F5/缩放/打印、单实例二次启动复测通过 |

## E. 发布归档

| 勾选 | 检查项 | 证据位置 |
| :---: | --- | --- |
| ☑ | 版本号一致（package.json / Cargo.toml / tauri.conf.json） | 四处均为 1.0.3：`package.json` L4、`src-tauri/Cargo.toml` L3、`src-tauri/tauri.conf.json` L4、`README.md` L21（zip 名）；`src-tauri/Cargo.lock` L2032 由 cargo 自动同步为 1.0.3，`package-lock.json` L3/L9 同步 1.0.3 |
| ☑ | 发布说明完整 | `docs/releases/v1.0.3.md` §8 交付记录（含 B5 `2cc6817`）+ §9 已知问题 / 顺延 |
| ☑ | 标签指向正确提交 | `v1.0.3` → `2cc6817`（`git log v1.0.3` 复核） |
| ☑ | 压缩包与校验值已生成 | 重建产物（含 Ctrl+F 裁决修正）：`src-tauri/target/release/mdpad.exe` 10,404,864 字节，SHA256 `1DC1E2BCE2F662B4004FDF334D745CC2441274D3DEBCCC3A31B2DAFD1A5D4861`；`.dev-data/MDPad-v1.0.3-win64-portable.zip` 3,392,618 字节，SHA256 `A0A378CAEB9046D2BF0DA5268349E402B2699C3E778FFF1E92BE4FD6D1063CA5`（zip 内仅 `mdpad.exe` 单文件）；首轮值已作废 |
| ☑ | 已知问题已记录 | `docs/releases/v1.0.3.md` §9.1 已知边界（B3 已豁免 3 条低危 + `__init__` 保守局限 + `~~~`/Setext/裸 URL 未纳入特征 + `@tiptap/extension-code` 传递依赖）、§9.2 顺延项 |
| ☑ | 验收人与日期已记录 | 见本清单末尾：用户（真机隔离冒烟），2026-12-13；Planner 终核复核 SHA256/tag/远端一致 |

## F. 交付项与门禁真实性核对（R3 / R6，v1.0.3 起强制执行）

| 勾选 | 检查项 | 证据位置 |
| :---: | --- | --- |
| ☑ | 发布说明每条「已交付」都能指到具体文件/函数/配置项/日志 | 版本卡 §8 逐条 + 结论级摘要 `docs/evidence/v1.0.3-verification.md`：B0 → `scripts/check.mjs` + `src-tauri/clippy.toml`；B1 → `TiptapEditor.tsx` `StarterKit.configure({ code: false })` + `Code.extend({ excludes: '' })`；B2 → `src/extensions/imagePlaceholder.ts` + `markdownGuard.ts`；B3 → `src/utils/markdownPaste.ts` + `TiptapEditor.tsx` `handlePaste`；B4 → `App.tsx` 捕获阶段 keydown / 右键菜单 / `tauri.conf.json` `devtools:false`（`browserAcceleratorKeys:false` 已由 B5 用户裁决移除，不计入交付）；B4+ → `watcher.rs` `watched_files` + `set_watched_files` + `api.ts` |
| ☑ | 按代码核对而非按计划核对（对照任务卡逐条确认是否真的落地） | 逐条核对记录见版本卡 §8「代码证据」列；B5 交付项（exe/zip/SHA256）在本卡 §E 回填 |
| ☑ | 未执行的任务卡已移入「已知问题 / 顺延」并在变更记录说明 | 版本卡 §3.2 非目标池 + §9（发布定稿时回填 B3 已豁免低危边界等） |
| ☑ | 新增或修改的门禁步骤已做反向验证（故意违规 → 确认失败） | `logs/reverse-verify-20261213-113955.log`：注入 `const x: number = 'a'` → TS2322 FAIL；注入 `%APPDATA%` → 红线扫描 FAIL；注入 `std::fs::remove_file` → clippy FAIL；还原后 7/7 PASS |
| ☑ | 存量基线审查已完成且严重及以上必修项清零（R1） | 版本卡 §3.1：用户特批跳过全量基线审查（v1.0.2 已完成两轮深审并收口，依 workflow §6 相邻小版本跳过）；增量审查 B2 定点补丁闭环、B3 8 项全绿 |
| ☑ | 重构类任务的可测量指标已达成（R5，如行数上限） | 本版无重构类任务；`App.tsx` 遵守 E-F 持续约定（未新增瘦身重构），无指标阈值 |
| ☑ | 高风险任务按设计分步提交，每步可独立回滚（R7） | `git log --oneline ec22b70..de574ec`：B0 `ec22b70` → B1 `33b888a` → B2 `cf7ec64`/`c7671e4`/`b17f1e3` → B3 `59479bc`/`9fe1209` → B4 `9c7cefe`/`dd42c44`/`ef3cd5a`/`de574ec`，每卡独立可回滚 |

---

- 验收人：用户（真机隔离冒烟）
- 验收日期：2026-12-13
- 验收产物：`mdpad.exe` v1.0.3，10,404,864 字节（SHA256 `1DC1E2BCE2F662B4004FDF334D745CC2441274D3DEBCCC3A31B2DAFD1A5D4861`）；交付包 `.dev-data/MDPad-v1.0.3-win64-portable.zip` 3,392,618 字节（SHA256 `A0A378CAEB9046D2BF0DA5268349E402B2699C3E778FFF1E92BE4FD6D1063CA5`）
- 检查证据：`logs/check-20261213-121150.log`（7/7）、`logs/cargo-test-20261213-113903.log`（3 passed）、`logs/reverse-verify-20261213-113955.log`（4/7 反向验证）；结论级摘要（已入库）`docs/evidence/v1.0.3-verification.md`
