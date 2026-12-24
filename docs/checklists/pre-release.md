# 发布前检查清单（模板，不落实例）

> 用途：发布时逐项执行，结果只写入版本卡「验收与发布记录」；本清单不复制、不保留版本实例。
> 依据：`docs/workflow.md` §6。每项未执行即视为未通过，不得凭「计划里写了」勾选。

## A. 版本与门禁

- ☐ 版本号一致：`package.json` / `package-lock.json`（两处）/ `src-tauri/Cargo.toml` / `src-tauri/Cargo.lock`（`mdpad` 条目）/ `src-tauri/tauri.conf.json`，以及 `README.md` 的下载文件名；不依赖在线 npm
- ☐ `npm run check` 全部步骤通过（以当次终端输出 N/N 为准，日志 `logs/`）
- ☐ `cargo test`（`src-tauri`）通过
- ☐ 本版若新增或修改了门禁脚本，已做反向验证（故意违规 → 确认失败）
- ☐ `git status --short` 无无关改动混入

## B. 交付核对

- ☐ 版本卡任务表每个 `[x]` 都能指到对应 commit 中的具体文件
- ☐ 未执行任务已分流到 `todo.md` / `non-goals.md`
- ☐ 审查低风险项与用户裁决已记入版本卡「已知问题」

## C. 构建与验收（用户手工）

- ☐ 便携构建 `cargo tauri build --no-bundle`（仅用户下令后执行）
- ☐ 开发环境真机验收通过
- ☐ 隔离目录冒烟：exe 可启动；`data/` 生成在 exe 同级；`%APPDATA%` / `%LOCALAPPDATA%` 下无 mdpad 目录；含中文或空格的路径可运行；断网可用
- ☐ 产物 FileVersion / ProductVersion 与版本号一致

## D. 归档

- ☐ commit `chore(release): v<版本> 版本号对齐与发布留证`（版本号、README、版本卡记录同一次提交；只暂存相关文件）
- ☐ annotated tag `v<版本>` 指向该提交
- ☐ 用户确认冒烟通过并回复「提交」后 push main 与 tag；此前未 push 的本地提交一并推送
- ☐ 版本卡「验收与发布记录」已填：验收日期与结论、tag、exe / zip 大小与 SHA256、未执行项（如 GitHub Release）
- ☐ 产物 `MDPad-v<版本>-win64-portable.zip` 放在仓库根目录，只含 `mdpad.exe`，不入库；GitHub Release 由用户手动创建
