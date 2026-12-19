# 马克本 (MDPad) 发布前验收清单 — v1.0.5

> 版本：v1.0.5（由 `docs/checklists/pre-release.md` 模板复制并重置全部勾选与证据）
> 用途：便携版 / 正式版发布前逐项勾选，每项必须留下「证据位置」。
> 依据：`docs/workflow.md` §7 发布纪律（R3 门禁反向验证、R6 按代码核对）；A–E 五组门禁沿用 v1.0.0–v1.0.2 复盘结论（复盘原文未入库，结论已并入本清单与 `docs/workflow.md` §7）。
> 状态：发布卡完成（2026-12-19）——A/B/C/D/E/F 组已留证；annotated tag `v1.0.5` 已创建推送；GitHub Release 由用户手动创建（上传 zip）。

## 0. 使用说明

- 每次发布复制本模板为 `docs/checklists/pre-release-v<版本>.md`，重置全部勾选与证据后逐项填写。
- **证据为空即视为未通过**，不得凭「计划里写了」或「应该没问题」勾选。
- F 组为 v1.0.2 复盘新增，用于防止「发布说明写了未交付内容」与「门禁空跑」；自 v1.0.3 起强制执行。

## A. 代码与静态检查（现行 `npm run check` 共 7 步，见 `scripts/check.mjs`）

> 本节与 B 组结论级摘要已入库：`docs/evidence/v1.0.5-verification.md`（原始日志 `logs/` 为本地产物，未入库）。

| 勾选 | 检查项 | 证据位置 |
| :---: | --- | --- |
| ☑ | TypeScript 类型检查通过 | `logs/check-20261219-145945.log` 第 1 步 `tsc -b` PASS（版本对齐前基线 `logs/check-20261219-145717.log` 同为 7/7） |
| ☑ | 铁律红线文本扫描通过 | 同上 第 2 步 PASS |
| ☑ | Lint（oxlint）通过 | 同上 第 3 步 PASS |
| ☑ | 前端测试（vitest）通过 | 同上 第 4 步 PASS（15 文件 / 223 用例） |
| ☑ | Rust 检查（cargo check）通过 | 同上 第 5 步 PASS |
| ☑ | Rust clippy 铁律禁令通过 | 同上 第 6 步 `-D clippy::disallowed_methods` PASS |
| ☑ | 未引入外部网络资源 | 同上 第 7 步外链扫描 PASS |
| ☑ | 工作区没有混入无关变更 | `git status --short`：仅 6 个版本对齐文件（`package.json` / `package-lock.json` / `src-tauri/Cargo.toml` / `src-tauri/Cargo.lock` / `src-tauri/tauri.conf.json` / `README.md`）+ 版本卡 + 本清单 + 证据文件，无业务源码改动 |
| ☑ | 门禁每一步均非空跑（反向验证已做） | 本版未修改门禁脚本（`scripts/check.mjs` 自 `ec22b70` 未变）；沿用 `logs/reverse-verify-20261218-230859.log`（注入 3 类违规 → 4/7 FAIL；还原后 7/7 PASS） |

## B. 自动化测试

| 勾选 | 检查项 | 证据位置 |
| :---: | --- | --- |
| ☑ | 前端测试通过 | `logs/check-20261219-145945.log` 第 4 步 vitest：15 文件 / 223 用例全过 |
| ☑ | Rust 单元测试通过 | `logs/cargo-test-20261219-145800.log`（cwd: `src-tauri`，`cargo test`，lib 17 passed / 0 failed；main / doc-tests 0） |
| ☑ | 本次变更对应的回归用例已执行 | 版本卡 §8：`40a812f` 为纯搬移重构，全量 15 文件 / 223 用例（含 `App.tabs` 45 / `App.toc` 1 / `TiptapEditor` 39）均纳入本次门禁 |
| ☑ | 已知未覆盖范围已记录 | 版本卡 §9.1 / §9.2 / §9.3：R1 降级项、顺延项、发布卡未执行项均已登记 |

## C. 开发环境验收

> 本节一律由用户真机手工执行，AI 不得自动操作 UI / 浏览器 / 截图工具。**2026-12-19 用户真机验收全部通过**（`40a812f` 四子步与发布版隔离冒烟，无截图入库）。

| 勾选 | 检查项 | 证据位置 |
| :---: | --- | --- |
| ☑ | 首次启动正常 | 用户真机验收 2026-12-19：C 组全部通过（用户手工执行，无截图入库） |
| ☑ | 核心文件操作正常（新建/重命名/删除/移动） | 用户真机验收 2026-12-19：C 组全部通过（用户手工执行，无截图入库） |
| ☑ | 编辑、自动保存、手动保存正常 | 用户真机验收 2026-12-19：C 组全部通过（用户手工执行，无截图入库） |
| ☑ | 未保存内容切换确认正常 | 用户真机验收 2026-12-19：C 组全部通过（用户手工执行，无截图入库） |
| ☑ | 工作区内与工作区外文件均正常 | 用户真机验收 2026-12-19：C 组全部通过（用户手工执行，无截图入库） |
| ☑ | 拖拽、快捷键、右键入口正常 | 用户真机验收 2026-12-19：C 组全部通过（用户手工执行，无截图入库） |
| ☑ | 单实例二次启动正常 | 用户真机验收 2026-12-19：C 组全部通过（用户手工执行，无截图入库） |
| ☑ | 外部修改同步与防回环正常 | 用户真机验收 2026-12-19：C 组全部通过（用户手工执行，无截图入库） |

## D. 便携环境验收（用户隔离冒烟后回填）

> 2026-12-19 用户手动执行 `cargo tauri build --no-bundle` 并将 `mdpad.exe` 拷贝至隔离目录 `E:\test` 手工冒烟通过；复核 `E:\test\mdpad.exe` 哈希与构建产物一致（`0E61405F...360BB`），`E:\test\data` 含 `webview2` / `config.json` / `config.json.bak`，`%APPDATA%` / `%LOCALAPPDATA%` 未发现 MDPad 目录。

| 勾选 | 检查项 | 证据位置 |
| :---: | --- | --- |
| ☑ | 从隔离空目录启动 | 用户隔离冒烟 2026-12-19：`E:\test` 通过 |
| ☑ | `data/` 生成在 exe 同级 | 复核 `E:\test\data` 含 `webview2` / `config.json` / `config.json.bak` |
| ☑ | 未向 AppData 写入应用数据 | 复核 `%APPDATA%` / `%LOCALAPPDATA%` 未发现 MDPad 目录 |
| ☑ | 重启后配置保留 | 用户隔离冒烟 2026-12-19：`E:\test` 通过（`config.json` 已生成） |
| ☑ | 断网状态下核心功能正常 | 用户隔离冒烟 2026-12-19：`E:\test` 通过 |
| ☑ | 复制到含中文或空格的路径仍可运行 | 用户隔离冒烟 2026-12-19：通过 |
| ☑ | 产物版本、文件名、文档一致 | exe 10,365,952 字节 / SHA256 `0E61405F...360BB`，FileVersion/ProductVersion `1.0.5`；zip `MDPad-v1.0.5-win64-portable.zip` 3,389,771 字节 / SHA256 `E3A38E12...43319`（内含 `mdpad.exe` 单文件）；与版本卡一致 |

## E. 发布归档

| 勾选 | 检查项 | 证据位置 |
| :---: | --- | --- |
| ☑ | 版本号一致（package.json / Cargo.toml / tauri.conf.json） | 六处均为 `1.0.5`：`package.json` L4、`package-lock.json` L3/L9、`src-tauri/Cargo.toml` L3、`src-tauri/Cargo.lock` L2032、`src-tauri/tauri.conf.json` L4、`README.md` L21（zip 名）；见 `docs/evidence/v1.0.5-verification.md` |
| ☑ | 发布说明完整 | 版本卡 §8 / §9 已按代码证据回填（含 `40a812f` 交付证据与 §9.3 未执行项） |
| ☑ | 标签指向正确提交 | `v1.0.5`（annotated，tag object `6de8249`）→ `a5ac4c2`；`git ls-remote origin refs/tags/v1.0.5` 与 `git log -n 1 v1.0.5` 复核 |
| ☑ | 压缩包与校验值已生成 | exe：10,365,952 字节 / SHA256 `0E61405F1DCE5E1E106DA2CB59B791415C95B9D83DEA48F84BF253C20B3360BB`；zip：`.dev-data/MDPad-v1.0.5-win64-portable.zip` 3,389,771 字节 / SHA256 `E3A38E12498CD644FEAB1E4949ED6A1A54AFD1A3439BBFA671BD06C18E943319`（内含 `mdpad.exe` 单文件） |
| ☑ | 已知问题已记录 | 版本卡 §9.1 已知边界 / §9.2 顺延项 / §9.3 发布卡未执行项 |
| ☑ | 验收人与日期已记录 | 用户（C/D 组真机验收），2026-12-19 |

## F. 交付项与门禁真实性核对（R3 / R6，v1.0.3 起强制执行）

| 勾选 | 检查项 | 证据位置 |
| :---: | --- | --- |
| ☑ | 发布说明每条「已交付」都能指到具体文件/函数/配置项/证据摘要 | 版本卡 §8 逐条 + `docs/evidence/v1.0.5-verification.md` |
| ☑ | 按代码核对而非按计划核对（对照任务卡逐条确认是否真的落地） | 本轮只读核对：`git show --stat 40a812f`、`git log -n 6 --oneline`、`(Get-Content <file>).Count` 复算 App 277 / TiptapEditor 292 / index.css 22 / 非测试文件最大 299、六处版本号实际值；未交付项未写入「已交付」 |
| ☑ | 未执行的任务卡已移入「已知问题 / 顺延」并在变更记录说明 | 版本卡 §9.3：构建、隔离冒烟、zip、Tag、GitHub Release 未执行；inbox/todo 本轮保持原样（§9.2）；§7 变更记录已说明 |
| ☑ | 新增或修改的门禁步骤已做反向验证（故意违规 → 确认失败） | 本版未新增或修改门禁步骤（`scripts/check.mjs` 自 `ec22b70` 未变）；沿用 `logs/reverse-verify-20261218-230859.log` |
| ☑ | 存量基线审查已完成且严重及以上必修项清零（R1） | 版本卡 §3.1：相邻小版本跳过全量基线审查；R1-c / R1-d 独立增量审查均通过（低风险项已由用户裁决降级/豁免），无严重及以上未闭环项 |
| ☑ | 重构类任务的可测量指标已达成（R5，如行数上限） | 版本卡 §4：`40a812f` 后 App 277 / TiptapEditor 292 / index.css 22，src 57 个非测试文件全部 ≤300（最大 299）；R1 行数差距（App 977 vs ≤914）已获用户按 ≤10% 条款豁免 |
| ☑ | 高风险任务按设计分步提交，每步可独立回滚（R7） | `40bcd46` → `26a1b9d` → `af5a602` → `c9b7d91` → `648d03d` → `40a812f`（`git log -n 6 --oneline` 复核） |

---

- 验收人：用户（C 组开发环境验收、D 组便携隔离冒烟均于 2026-12-19 通过）
- 验收日期：2026-12-19
- 验收产物：`src-tauri/target/release/mdpad.exe` 10,365,952 字节（SHA256 `0E61405F1DCE5E1E106DA2CB59B791415C95B9D83DEA48F84BF253C20B3360BB`）；`.dev-data/MDPad-v1.0.5-win64-portable.zip` 3,389,771 字节（SHA256 `E3A38E12498CD644FEAB1E4949ED6A1A54AFD1A3439BBFA671BD06C18E943319`，内含 `mdpad.exe`）
- 发布提交：`19ef962`（发布卡门禁与留证）→ `a5ac4c2`（发布归档；`main` 已推送 `origin/main`）；annotated tag `v1.0.5`（tag object `6de8249`）→ `a5ac4c2` 已推送
- 检查证据：`logs/check-20261219-145717.log`、`logs/check-20261219-145945.log`、`logs/cargo-test-20261219-145800.log`；结论级摘要 `docs/evidence/v1.0.5-verification.md`
- 备注：版本对齐、门禁与留证已提交并推送 `origin/main`；exe/zip 已生成；Tag 已推送；GitHub Release 由用户手动创建并上传 zip。
