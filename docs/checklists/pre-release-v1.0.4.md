# 马克本 (MDPad) 发布前验收清单 — v1.0.4

> 版本：v1.0.4（由 `docs/checklists/pre-release.md` 模板复制并重置全部勾选与证据）
> 用途：便携版 / 正式版发布前逐项勾选，每项必须留下「证据位置」。
> 依据：`docs/workflow.md` §7 发布纪律（R3 门禁反向验证、R6 按代码核对）；A–E 五组门禁沿用 v1.0.0–v1.0.2 复盘结论（复盘原文未入库，结论已并入本清单与 `docs/workflow.md` §7）。

## 0. 使用说明

- 每次发布复制本模板为 `docs/checklists/pre-release-v<版本>.md`，重置全部勾选与证据后逐项填写。
- **证据为空即视为未通过**，不得凭「计划里写了」或「应该没问题」勾选。
- F 组为 v1.0.2 复盘新增，用于防止「发布说明写了未交付内容」与「门禁空跑」；自 v1.0.3 起强制执行。

## A. 代码与静态检查（现行 `npm run check` 共 7 步，见 `scripts/check.mjs`）

> 本节与 B 组结论级摘要已入库：`docs/evidence/v1.0.4-verification.md`（原始日志 `logs/` 为本地产物，未入库）。

| 勾选 | 检查项 | 证据位置 |
| :---: | --- | --- |
| ☑ | TypeScript 类型检查通过 | `logs/check-20261218-231155.log` 第 1 步 `tsc -b` PASS（版本对齐后首轮 `logs/check-20261218-230821.log` 同为 7/7） |
| ☑ | 铁律红线文本扫描通过 | 同上 第 2 步 PASS |
| ☑ | Lint（oxlint）通过 | 同上 第 3 步 PASS |
| ☑ | 前端测试（vitest）通过 | 同上 第 4 步 PASS（15 文件 / 223 用例） |
| ☑ | Rust 检查（cargo check）通过 | 同上 第 5 步 PASS |
| ☑ | Rust clippy 铁律禁令通过 | 同上 第 6 步 `-D clippy::disallowed_methods` PASS |
| ☑ | 未引入外部网络资源 | 同上 第 7 步外链扫描 PASS |
| ☑ | 工作区没有混入无关变更 | `git status --short` / `git diff --stat`：仅 6 个版本对齐文件 + 本清单/证据/版本卡/todo/inbox/归档文档，无业务源码改动 |
| ☑ | 门禁每一步均非空跑（反向验证已做） | `logs/reverse-verify-20261218-230859.log`：注入 TS2322 / `%APPDATA%` / `std::fs::remove_file` → `npm run check` FAIL（4/7）；还原校验 `lib.rs` 哈希一致=True、临时文件已删除；随后 `logs/check-20261218-231155.log` 7/7 PASS |

## B. 自动化测试

| 勾选 | 检查项 | 证据位置 |
| :---: | --- | --- |
| ☑ | 前端测试通过 | `logs/check-20261218-231155.log` 第 4 步 vitest：15 文件 / 223 用例全过 |
| ☑ | Rust 单元测试通过 | `logs/cargo-test-20261218-230825.log`（cwd: `src-tauri`，`cargo test`，lib 17 passed / 0 failed；main / doc-tests 0） |
| ☑ | 本次变更对应的回归用例已执行 | 版本卡 §7 / §8：B1–B8 对应单测均纳入本次 15 文件 / 223 用例；Rust 17 项含 B2 `fs.rs` 边界（恰 5MB 放行、超 1 字节拦截、大小写重命名等） |
| ☑ | 已知未覆盖范围已记录 | 版本卡 §9.1：B8 ③ 语法页签未纳入、侧边栏 HTML5 DnD 边界、性能基线已回填（重复次数未记录项已注明）、D 组隔离冒烟已通过（`E:\test`）、zip / Tag 未执行 |

## C. 开发环境验收

> 本节一律由用户真机手工执行，AI 不得自动操作 UI / 浏览器 / 截图工具。**2026-12-18 用户真机验收全部通过。**

| 勾选 | 检查项 | 证据位置 |
| :---: | --- | --- |
| ☑ | 首次启动正常 | 用户真机验收 2026-12-18：C 组全部通过（用户手工执行，无截图入库） |
| ☑ | 核心文件操作正常（新建/重命名/删除/移动） | 用户真机验收 2026-12-18：C 组全部通过（用户手工执行，无截图入库） |
| ☑ | 编辑、自动保存、手动保存正常 | 用户真机验收 2026-12-18：C 组全部通过（用户手工执行，无截图入库） |
| ☑ | 未保存内容切换确认正常 | 用户真机验收 2026-12-18：C 组全部通过（用户手工执行，无截图入库） |
| ☑ | 工作区内与工作区外文件均正常 | 用户真机验收 2026-12-18：C 组全部通过（用户手工执行，无截图入库） |
| ☑ | 拖拽、快捷键、右键入口正常 | 用户真机验收 2026-12-18：C 组全部通过（用户手工执行，无截图入库） |
| ☑ | 单实例二次启动正常 | 用户真机验收 2026-12-18：C 组全部通过（用户手工执行，无截图入库） |
| ☑ | 外部修改同步与防回环正常 | 用户真机验收 2026-12-18：C 组全部通过（用户手工执行，无截图入库） |

## D. 便携环境验收（用户隔离冒烟后回填）

> 2026-12-18 用户将 `mdpad.exe` 拷贝至空目录 `E:\test` 后手工冒烟通过；复核 `E:\test\mdpad.exe` 哈希与构建产物一致，`E:\test\data` 含 `webview2` / `config.json` / `config.json.bak`，`%APPDATA%` / `%LOCALAPPDATA%` 未发现 MDPad 目录。

| 勾选 | 检查项 | 证据位置 |
| :---: | --- | --- |
| ☑ | 从隔离空目录启动 | 用户隔离冒烟 2026-12-18：`E:\test`（拷贝时为空目录）通过 |
| ☑ | `data/` 生成在 exe 同级 | 复核 `E:\test\data` 含 `webview2` / `config.json` / `config.json.bak` |
| ☑ | 未向 AppData 写入应用数据 | 复核 `%APPDATA%` / `%LOCALAPPDATA%` 未发现 MDPad 目录 |
| ☑ | 重启后配置保留 | 用户隔离冒烟 2026-12-18：`E:\test` 通过（`config.json` 已生成） |
| ☑ | 断网状态下核心功能正常 | 用户隔离冒烟 2026-12-18：`E:\test` 通过 |
| ☑ | 复制到含中文或空格的路径仍可运行 | 用户隔离冒烟 2026-12-18：通过 |
| ☑ | 产物版本、文件名、文档一致 | `mdpad.exe` 10,362,880 字节 / SHA256 `07FBDE50...05C2` 与构建产物一致；版本 `1.0.4`、README zip 名一致；便携 zip 未生成（E 组单独核对） |

## E. 发布归档

| 勾选 | 检查项 | 证据位置 |
| :---: | --- | --- |
| ☑ | 版本号一致（package.json / Cargo.toml / tauri.conf.json） | 六处均为 `1.0.4`：`package.json` L4、`src-tauri/Cargo.toml` L3、`src-tauri/tauri.conf.json` L4、`README.md` L21（zip 名）、`src-tauri/Cargo.lock` L2032、`package-lock.json` L3/L9 |
| ☑ | 发布说明完整 | 版本卡 §8 / §9 已回填；发布提交 `db0a53a`（tag `v1.0.4`） |
| ☑ | 标签指向正确提交 | `v1.0.4`（annotated，tag object `97810eb`）→ `db0a53a`；`git ls-remote origin refs/tags/v1.0.4` 与 `git log v1.0.4` 复核 |
| ☑ | 压缩包与校验值已生成 | exe：10,362,880 字节 / SHA256 `07FBDE50EFBBD106F3F61E233F503C6313EC019CB65B024EDC50C44ED31805C2`；zip：`.dev-data/MDPad-v1.0.4-win64-portable.zip` 3,387,628 字节 / SHA256 `A6F6C6FE22414C57144E904566B392BAF1F46B964D0BAAF161C5440521A43FBE`（内含 `mdpad.exe` 单文件） |
| ☑ | 已知问题已记录 | `docs/releases/v1.0.4.md` §9.1：B8 ③ 未纳入、侧边栏 HTML5 DnD 边界、性能基线已回填、D 组隔离冒烟已通过（`E:\test`）、zip / Tag 未执行、B2/B3 审查低风险项 |
| ☑ | 验收人与日期已记录 | 用户（C/D 组真机验收），2026-12-18 |

## F. 交付项与门禁真实性核对（R3 / R6，v1.0.3 起强制执行）

| 勾选 | 检查项 | 证据位置 |
| :---: | --- | --- |
| ☑ | 发布说明每条「已交付」都能指到具体文件/函数/配置项/证据摘要 | 版本卡 §8 逐条 + `docs/evidence/v1.0.4-verification.md` |
| ☑ | 按代码核对而非按计划核对（对照任务卡逐条确认是否真的落地） | 本轮只读核对 B0–B8 代码符号与提交；清单与证据摘要按实际命令输出转录；未交付项未写入「已交付」 |
| ☑ | 未执行的任务卡已移入「已知问题 / 顺延」并在变更记录说明 | 版本卡 §7 / §9.1：B8 ③ 语法页签未纳入（inbox 退回待分流）；侧边栏 HTML5 DnD 边界（todo 留池）；性能基线已回填；C/D 组验收均已通过（D 组隔离目录 `E:\test`） |
| ☑ | 新增或修改的门禁步骤已做反向验证（故意违规 → 确认失败） | 本版未修改门禁脚本；按模板复核：`logs/reverse-verify-20261218-230859.log` 注入 3 类违规 → 4/7 FAIL；还原后 `logs/check-20261218-231155.log` 7/7 PASS |
| ☑ | 存量基线审查已完成且严重及以上必修项清零（R1） | 版本卡 §3.1：按 `docs/workflow.md` §6 跳过全量基线审查；B1 / B2 / B3 已做独立增量审查，B2 低-1~低-4 用户裁决豁免，B3 中-1 必改已修复、低-1~低-3 已处理（详见 §7 / §8） |
| ☑ | 重构类任务的可测量指标已达成（R5，如行数上限） | 本版无重构类任务；`App.tsx` 遵守 E-F 持续约定（新增逻辑抽 `useTabSwitch` / `safeStorage` / `tabs.ts` 等独立模块），无行数阈值 |
| ☑ | 高风险任务按设计分步提交，每步可独立回滚（R7） | B1 `59e65d6`；B2 `67af235` → `677fb89` → `0d47255`；B3 `6d83ea8` → `96a2920` → `28860af`；其余轻卡单提交 |

---

- 验收人：用户（C 组开发环境验收、D 组便携隔离冒烟均于 2026-12-18 通过）
- 验收日期：2026-12-18
- 验收产物：`src-tauri/target/release/mdpad.exe` 10,362,880 字节（SHA256 `07FBDE50EFBBD106F3F61E233F503C6313EC019CB65B024EDC50C44ED31805C2`）；`.dev-data/MDPad-v1.0.4-win64-portable.zip` 3,387,628 字节（SHA256 `A6F6C6FE22414C57144E904566B392BAF1F46B964D0BAAF161C5440521A43FBE`，内含 `mdpad.exe`）
- 发布提交：`db0a53a`（`main` 已推送 `origin/main`；annotated tag `v1.0.4` 已推送，tag object `97810eb`）
- 检查证据：`logs/check-20261218-230821.log`、`logs/check-20261218-231155.log`、`logs/cargo-test-20261218-230825.log`、`logs/reverse-verify-20261218-230859.log`；结论级摘要 `docs/evidence/v1.0.4-verification.md`
- 备注：已提交、推送并打 `v1.0.4` Tag；GitHub Release 待用户手工创建。
