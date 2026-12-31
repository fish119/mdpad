---
name: mdpad-releasing
description: MDPad 版本发布：版本号对齐、发布门禁、便携构建与 zip/SHA256 留证、冒烟暂停、tag 与推送。触发词：mdpad-releasing、执行 vX 发布、打包、编译 exe、打 tag、release。
---

# MDPad 版本发布

前提：用户已明确授权版本号对齐与便携构建，且用户已回复「通过 / 验收」（多任务版本另需版本卡状态为「已验收，待发布」）。不符则暂停上报，不擅自变通。

## 阶段一：构建与冒烟准备

1. `npm run bump-version -- <x.y.z>`：一次对齐 package.json、package-lock.json、Cargo.toml、Cargo.lock、tauri.conf.json 与 README 下载文件名。多任务版本同时核对任务表全为 `[x]`、未执行项已回到 `inbox.md`。
2. `git fetch` 后确认远端没有本地缺失的提交（本地有未 push 提交属正常）。
3. `npm run check` → `npm run build:portable -- --release`：脚本自动打 zip、计算 SHA256 与字节数、读取 FileVersion，并把结果写入 `docs/releases/v<版本>.md` 的「发布记录」节。
4. **冒烟暂停点**：向用户回报产物路径、SHA256 与门禁结论，等待用户在隔离目录手工冒烟：
   - `exe` 可正常启动，`data/` 生成在 `exe` 同级；
   - `%APPDATA%` / `%LOCALAPPDATA%` 下无 `mdpad` 目录；
   - 含中文或空格的路径可正常打开与保存；
   - 断网环境下完全可用；FileVersion 与版本号一致。

## 阶段二：归档、打标与推送

仅当用户确认冒烟通过并回复「提交」后：

1. 发布记录补上冒烟结论，状态改为「已发布（tag v<版本>）」。
2. 只暂存版本相关文件：`git commit -m "chore(release): v<版本> 版本号对齐与发布留证"`；`git tag -a v<版本> -m "MDPad v<版本>"`；推送 `main` 与 tag，核对远端一致。
3. 输出 Release notes（版本摘要、分类要点、已知问题、产物名 / 字节数 / SHA256），提醒用户手动创建 GitHub Release 并上传根目录 zip。
