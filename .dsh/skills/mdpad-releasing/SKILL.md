---
name: mdpad-releasing
description: Use when releasing a finished MDPad version - version bump, release gates, portable build, zip and SHA256, release commit, annotated tag, push after authorization, and release notes. 触发词：执行 vX 发布、打包、编译 exe、打 tag、release。
---

# MDPad 发布

前提：用户明确授权发布；版本卡状态为「已验收，待发布」。提交尚未 push 时，先请用户回复「提交」并 push。只读 `AGENTS.md`、workflow §6、`docs/checklists/pre-release.md`、当前版本卡。逐项以清单为准，本文件只写约定与顺序。会话需 danger-full-access。汇报只列结果（路径、字节数、哈希、未执行项），不复述步骤。

## 约定（清单未写明的以此为准，不翻历史反推）

| 项 | 约定 |
| --- | --- |
| 版本文件 | `package.json` / `package-lock.json`（两处）/ `src-tauri/Cargo.toml` / `src-tauri/Cargo.lock`（`mdpad` 条目）/ `src-tauri/tauri.conf.json`，以及 `README.md` 的下载文件名；不依赖在线 npm |
| commit | `chore(release): vX 版本号对齐与发布留证`：版本号、README、版本卡记录同一次提交 |
| tag | annotated，名为 `vX`，指向发布留证提交 |
| zip | `MDPad-vX-win64-portable.zip`，仓库根目录，只含 `mdpad.exe`，不入库 |
| 记录 | 只写版本卡 §6：验收日期与结论、门禁结果、tag、exe / zip 字节数与 SHA256、未执行项；不建清单实例 |
| GitHub Release | 用户手动创建；你只给 tag 名与 Release notes |

## 顺序

1. `git status --short`、`git log -n 5 --oneline`：工作区须干净、HEAD 已 push；不符先问。
2. 版本号对齐 → `npm run check`（以当次输出 N/N 全过为准）→ `cargo test`（在 `src-tauri`）。本版改过门禁脚本时，确认反向验证已做。
3. `cargo tauri build --no-bundle` → 记录 exe 字节数、SHA256、FileVersion / ProductVersion → 生成 zip 并记录字节数与 SHA256。
4. **暂停**：报告产物路径与哈希，等用户完成隔离目录冒烟并回复结果。
5. 冒烟通过：版本卡状态改「已发布（tag vX）」、补 §6 → commit → annotated tag。开场提示词已授权「冒烟通过后 push」的，此时 push（含 tag）；否则等用户回复「提交」。
6. Release notes：一段版本摘要 + 分类要点（新增 / 改进 / 修复 / 质量）+ 已知问题（取自版本卡 §5 未裁决项）+ 产物名、字节数与 SHA256。简单明了。

清单与实际不符（步数、文件、状态）时暂停报告，不自行变通。
