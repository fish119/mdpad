# 马克本 (MDPad) 发布前验收清单 — v1.0.6

> 版本：v1.0.6（由 `docs/checklists/pre-release.md` 模板复制并重置全部勾选与证据）
> 用途：便携版 / 正式版发布前逐项勾选，每项必须留下「证据位置」。
> 依据：`docs/workflow.md` §6 发版纪律；`docs/releases/v1.0.6.md`（唯一冻结范围与验收结论来源）。
> 状态：发布卡收尾完成（2026-12-19）——A/B/C/D/E/F 组已留证；zip 已生成不上传；GitHub Release 由用户手动创建。

## 0. 使用说明

- 每次发布复制本模板为 `docs/checklists/pre-release-v<版本>.md`，重置全部勾选与证据后逐项填写。
- **证据为空即视为未通过**，不得凭「计划里写了」或「应该没问题」勾选。
- F 组为 v1.0.2 复盘新增，用于防止「发布说明写了未交付内容」与「门禁空跑」；自 v1.0.3 起强制执行。

## A. 代码与静态检查（现行 `npm run check` 共 7 步，见 `scripts/check.mjs`）

> 本节与 B 组结论级摘要已入库：`docs/evidence/v1.0.6-verification.md`（原始日志 `logs/` 为本地产物，未入库）。

| 勾选 | 检查项 | 证据位置 |
| :---: | --- | --- |
| ☑ | TypeScript 类型检查通过 | `logs/check-20261219-221559.log` 第 1 步 `tsc -b` PASS |
| ☑ | 铁律红线文本扫描通过 | 同上 第 2 步 PASS（扫描 9 个文件） |
| ☑ | Lint（oxlint）通过 | 同上 第 3 步 PASS（0 errors / 10 warnings） |
| ☑ | 前端测试（vitest）通过 | 同上 第 4 步 PASS（21 文件 / 260 用例） |
| ☑ | Rust 检查（cargo check）通过 | 同上 第 5 步 PASS |
| ☑ | Rust clippy 铁律禁令通过 | 同上 第 6 步 `-D clippy::disallowed_methods` PASS |
| ☑ | 未引入外部网络资源 | 同上 第 7 步外链扫描 PASS（扫描 83 个文件） |
| ☐ | 工作区没有混入无关变更 | 步骤 2 核对：`git status --short` 仅 5 个版本对齐文件 + 两处需求文档（`docs/requirements/inbox.md`、`non-goals.md`，用户已确认属本次发布一并提交）+ 本清单 + 证据文件，无业务源码改动；**最终状态待步骤 5 commit 前复核** |
| ☑ | 门禁每一步均非空跑（反向验证已做） | 本版未修改门禁脚本（`scripts/check.mjs` 自 `ec22b70` 未变）；沿用 `logs/reverse-verify-20261218-230859.log`（注入 3 类违规 → 4/7 FAIL；还原后 7/7 PASS） |

## B. 自动化测试

| 勾选 | 检查项 | 证据位置 |
| :---: | --- | --- |
| ☑ | 前端测试通过 | `logs/check-20261219-221559.log` 第 4 步 vitest：21 文件 / 260 用例全过 |
| ☑ | Rust 单元测试通过 | `logs/cargo-test-20261219-221738.log`（cwd: `src-tauri`，`cargo test`，lib 25 passed / 0 failed；main / doc-tests 0） |
| ☑ | 本次变更对应的回归用例已执行 | 版本卡 §7：T1 `052ca3c`、T2 `97166be`（新增 20 用例）、T3 `bcab7f0`（新增 14 用例）均已纳入本次门禁 21 文件 / 260 用例；T3 另有修复前反向验证 6 失败→修复后全过记录（版本卡 §7） |
| ☑ | 已知未覆盖范围已记录 | 版本卡 §8 已知问题（用户已裁决：T1-L1 豁免、T1-L2~L5 维持现状、T2-L1/L2/L3 降级为已知限制 WontFix、T3 两项保留为已知边界/升级回归备注）；不做 / 顺延唯一来源 `docs/requirements/non-goals.md` |

## C. 开发环境验收

> 本节一律由用户真机手工执行，AI 不得自动操作 UI / 浏览器 / 截图工具。**2026-12-19 用户真机验收通过**（版本卡 §9，无截图入库）。

| 勾选 | 检查项 | 证据位置 |
| :---: | --- | --- |
| ☑ | 首次启动正常 | 用户真机验收 2026-12-19：C 组全部通过（版本卡 §9；用户手工执行，无截图入库） |
| ☑ | 核心文件操作正常（新建/重命名/删除/移动） | 用户真机验收 2026-12-19：C 组全部通过（版本卡 §9） |
| ☑ | 编辑、自动保存、手动保存正常 | 用户真机验收 2026-12-19：C 组全部通过（版本卡 §9） |
| ☑ | 未保存内容切换确认正常 | 用户真机验收 2026-12-19：C 组全部通过（版本卡 §9） |
| ☑ | 工作区内与工作区外文件均正常 | 用户真机验收 2026-12-19：C 组全部通过（版本卡 §9） |
| ☑ | 拖拽、快捷键、右键入口正常 | 用户真机验收 2026-12-19：C 组全部通过（版本卡 §9；验收范围含三种右键 reveal、Ctrl+Shift+O、Ctrl+O 回归、右键删除确认、TOC 空标题跳转、快捷键模态阻断） |
| ☑ | 单实例二次启动正常 | 用户真机验收 2026-12-19：C 组全部通过（版本卡 §9） |
| ☑ | 外部修改同步与防回环正常 | 用户真机验收 2026-12-19：C 组全部通过（版本卡 §9） |

## D. 便携环境验收（用户隔离冒烟后回填）

> 2026-12-19 用户手工在隔离目录 `E:\test` 冒烟通过（22:21 回报）；复核 `E:\test\mdpad.exe` SHA256 与构建产物一致（`A44A13FB...20FCE`），`E:\test\data` 含 `webview2` / `config.json` / `config.json.bak`，`%APPDATA%` / `%LOCALAPPDATA%` 未发现 mdpad 相关目录。

| 勾选 | 检查项 | 证据位置 |
| :---: | --- | --- |
| ☑ | 从隔离空目录启动 | 用户隔离冒烟 2026-12-19：`E:\test` 通过（用户手工执行，无截图入库） |
| ☑ | `data/` 生成在 exe 同级 | 复核 `E:\test\data` 含 `webview2` / `config.json` / `config.json.bak` |
| ☑ | 未向 AppData 写入应用数据 | 复核 `%APPDATA%` / `%LOCALAPPDATA%` 未发现 mdpad 相关目录（命中 0） |
| ☑ | 重启后配置保留 | 用户隔离冒烟 2026-12-19：`E:\test` 通过（`config.json` / `config.json.bak` 已生成） |
| ☑ | 断网状态下核心功能正常 | 用户隔离冒烟 2026-12-19：`E:\test` 通过 |
| ☑ | 复制到含中文或空格的路径仍可运行 | 用户隔离冒烟 2026-12-19：通过 |
| ☑ | 产物版本、文件名、文档一致 | `E:\test\mdpad.exe` SHA256 与构建产物一致（`A44A13FBEED144904384EB65E19762B35AD66FA7B61025AE8F8792AC51620FCE`，10,418,176 字节），FileVersion/ProductVersion `1.0.6`；与 `docs/releases/v1.0.6.md` 一致 |

## E. 发布归档

| 勾选 | 检查项 | 证据位置 |
| :---: | --- | --- |
| ☑ | 版本号一致（package.json / Cargo.toml / tauri.conf.json） | 五处均为 `1.0.6`：`package.json` L4、`package-lock.json` L3/L9、`src-tauri/Cargo.toml` L3、`src-tauri/Cargo.lock` L2031–L2032（`mdpad`）、`src-tauri/tauri.conf.json` L4；见 `docs/evidence/v1.0.6-verification.md` §二 |
| ☑ | 发布说明完整 | 版本卡 §7 交付记录 / §8 已知问题 / §9 真机验收记录已按代码证据回填（见证据摘要 §三） |
| ☑ | 标签指向正确提交 | annotated tag `v1.0.6`（tag object `e37aba5`）→ `07d9917`（版本对齐与留证提交）；`git for-each-ref refs/tags/v1.0.6` 与 `git ls-remote origin refs/tags/v1.0.6`（`e37aba576072...`）一致，已推送 |
| ☑ | 压缩包与校验值已生成 | exe：`src-tauri/target/release/mdpad.exe` 10,418,176 字节 / SHA256 `A44A13FBEED144904384EB65E19762B35AD66FA7B61025AE8F8792AC51620FCE`（FileVersion/ProductVersion `1.0.6`）；zip：`.dev-data/MDPad-v1.0.6-win64-portable.zip` 3,401,003 字节 / SHA256 `2C3EE515BD9DB7E521572ECFCBEADB65C4138688E5A0887F45E0E0A4D34F5696`（内含 `mdpad.exe` 单文件，内层哈希与构建产物一致）；生成后不上传，由用户手动创建 GitHub Release |
| ☑ | 已知问题已记录 | 版本卡 §8：T1-L1~L5、T2-L1~L3、T3 两项遗留均记录并已获用户裁决 |
| ☑ | 验收人与日期已记录 | 用户（C 组开发环境验收 + D 组隔离冒烟），2026-12-19 |

## F. 交付项与门禁真实性核对（v1.0.3 起强制执行）

| 勾选 | 检查项 | 证据位置 |
| :---: | --- | --- |
| ☑ | 发布说明每条「已交付」都能指到具体文件/函数/配置项/证据摘要 | 版本卡 §7 逐条 + `docs/evidence/v1.0.6-verification.md` §三 |
| ☑ | 按代码核对而非按计划核对（对照任务卡逐条确认是否真的落地） | 本轮只读核对（证据摘要 §三）：T1 `reveal.rs` 234 行 / `reveal_in_explorer` L98 / ContextMenu L16/L25/L32 / useFileOps L155；T2 `QuickOpenDialog.tsx` 149 行 / `quickOpenFilter.ts` 110 行 / `filterQuickOpenFiles` L90 / AppOverlays L106；T3 FileTreePane L70 `confirmTrash: true` / useAppInteractions L173–L181+L193 / useAppEvents 单 `depsRef` L19+L22 / useShortcuts L34+L41 `useLayoutEffect`；`git show --stat 052ca3c 97166be bcab7f0` 复核提交范围 |
| ☑ | 未执行的任务卡去向明确并说明原因 | 版本卡 §7：本版冻结范围 T1/T2/T3 全部已交付；无未执行任务卡；不做 / 顺延见 `docs/requirements/non-goals.md` |
| ☑ | 新增或修改的门禁步骤已做反向验证（故意违规 → 确认失败） | 本版未新增或修改门禁步骤（`scripts/check.mjs` 自 `ec22b70` 未变）；沿用 `logs/reverse-verify-20261218-230859.log` |
| ☑ | 存量基线审查已完成且严重及以上必修项清零（R1） | 版本卡 §3.1：相邻小版本跳过全量基线审查；T1/T2 独立增量审查无阻断项（低风险项已由用户裁决），T3 轻车道免独立 Review；报告 `docs/code-review-reports/v1.0.6-T1-review.md`、`v1.0.6-T2-review.md` |
| ☑ | 重构类任务的可测量指标已达成（如行数上限） | 本版非重构版本，版本卡未设行数阈值；各新增文件行数见证据摘要 §三 |
| ☑ | 高风险任务按设计分步提交，每步可独立回滚 | `052ca3c` → `97166be` → `bcab7f0`（`git log -n 6 --oneline` 复核），每步独立 commit 可回滚 |

---

- 验收人：用户（C 组开发环境验收 2026-12-19 通过；D 组隔离冒烟 `E:\test` 2026-12-19 通过）
- 验收日期：2026-12-19
- 验收产物：`src-tauri/target/release/mdpad.exe` 10,418,176 字节（SHA256 `A44A13FBEED144904384EB65E19762B35AD66FA7B61025AE8F8792AC51620FCE`，FileVersion/ProductVersion `1.0.6`）；隔离副本 `E:\test\mdpad.exe` 哈希一致；`.dev-data/MDPad-v1.0.6-win64-portable.zip` 3,401,003 字节（SHA256 `2C3EE515BD9DB7E521572ECFCBEADB65C4138688E5A0887F45E0E0A4D34F5696`，内含 `mdpad.exe`）；zip 不上传，GitHub Release 由用户手动创建
- 检查证据：`logs/check-20261219-221559.log`、`logs/cargo-test-20261219-221738.log`；结论级摘要 `docs/evidence/v1.0.6-verification.md`
- 备注：步骤 4 隔离冒烟已通过；步骤 5 本地 commit `07d9917` + annotated tag `v1.0.6`（tag object `e37aba5`）已完成并 push；步骤 6 zip 已生成（不上传），GitHub Release 由用户手动创建；`docs/requirements/inbox.md`、`docs/requirements/non-goals.md` 两处改动经用户确认属本次发布一并提交。
