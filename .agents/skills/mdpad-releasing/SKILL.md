---
name: mdpad-releasing
description: MDPad 版本发布技能：版本号对齐、发布门禁、便携构建、zip 与 SHA256 留证、冒烟暂停、tag 与推送及 Release notes。触发词：mdpad-releasing、执行 vX 发布、打包、编译 exe、打 tag、release。
---

# MDPad 版本发布

前提：用户已明确授权版本号对齐与便携构建，且版本卡 `docs/releases/v<版本>.md` 状态为「已验收，待发布」。若与实际状态不符或门禁/冒烟未通过，立即暂停上报，不擅自变通。

---

## 阶段一：构建与冒烟准备

1. **交付核对**：
   - 版本卡任务表每个 `[x]` 均能对应到具体 commit；未执行项已移入 `docs/requirements/inbox.md` 或 `non-goals.md`。
   - 检查 `origin/main` 远端同步状态（本地有未 push 提交属正常，若远端有本地缺失提交则暂停报告）。
2. **版本号对齐（不依赖在线 npm）**：
   - 同步更新 `package.json`、`package-lock.json`（根 `version` 与 `packages[""].version`）、`src-tauri/Cargo.toml`、`src-tauri/Cargo.lock`（`mdpad` 条目）、`src-tauri/tauri.conf.json` 以及 `README.md` 中的下载文件名。
3. **发布门禁与便携构建**：
   - 运行 `npm run check`（全量门禁，含原生版本号一致性测试、`vitest run`、`cargo test` 与 `cargo clippy`）。
   - 执行 `npm run build:portable`（等价于 `tsc -b` + `cargo tauri build --no-bundle`）。
   - 将 `src-tauri/target/release/mdpad.exe` 单独打入仓库根目录 `MDPad-v<版本>-win64-portable.zip`（zip 不入库），记录 `exe` 与 `zip` 字节数、SHA256 及 `FileVersion / ProductVersion`。
4. **冒烟暂停点（停下等待用户手工验收）**：
   - 回报产物路径、字节数、SHA256 与门禁结果，并列出以下隔离目录手工冒烟项等待用户反馈：
     - `exe` 可正常启动；`data/` 生成在 `exe` 同级目录；
     - `%APPDATA%` / `%LOCALAPPDATA%` 下无 `mdpad` 目录；
     - 含中文或空格的路径可正常打开与保存；
     - 断网环境下完全可用；FileVersion / ProductVersion 与目标版本一致。

---

## 阶段二：归档、打标与推送

仅当用户明确确认冒烟通过并回复「提交」后执行：

1. 回填版本卡 `docs/releases/v<版本>.md`：状态改「已发布（tag v<版本>）」，在「验收与发布记录」补全验收日期、tag、`exe` / `zip` 字节数与 SHA256 及未执行项（如 GitHub Release）。
2. 提交并打标（只暂存版本相关文件）：
   - `git commit -m "chore(release): v<版本> 版本号对齐与发布留证"`
   - `git tag -a v<版本> -m "MDPad v<版本>"`
3. 推送 `main` 与 tag，核对远端分支与标签一致。
4. 输出简洁 Release notes（版本摘要 + 分类要点 + 已知问题 + 产物名/字节数/SHA256），提醒用户手动创建 GitHub Release 并上传根目录 zip。
