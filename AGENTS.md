# MDPad 项目常驻约定

Windows 桌面端纯本地离线 Markdown 编辑器（Tauri v2 + React + TS + Vite + Tailwind + Tiptap v3）。

## 硬红线（零容忍）

1. **零 C 盘占用**：严禁读取/写入 `%APPDATA%`、`%LOCALAPPDATA%` 及 Tauri 系统/应用数据目录 API；运行数据统一放 exe 同级 `data/`（开发期 `.dev-data/`），WebView2 缓存固定到 `<exe_dir>/data/webview2`。
2. **100% 离线零联网**：严禁外部 CDN、Google Fonts、远程图片、遥测埋点及未授权网络请求。
3. **文件安全删除**：Rust 侧删除用户文件/目录必须走 `trash` crate 进回收站，禁止物理删除。
4. **产品边界**：当前严禁擅自添加云同步、图床上传、联网真图与粘贴存图；禁止未受权越权执行 `git commit` / `git push` / 便携构建。

## 核心门禁与工具链

- **全量门禁**：`npm run check`（依次执行 `tsc -b`、`oxlint`、`vitest run`、`cargo test`、`cargo clippy`）。
- **工具路径**：统一使用 `npm run` 或项目本地 `node_modules/.bin/`，禁止 `npx`，禁止无 `-b` 的 `tsc --noEmit`。
- **版本号对齐**：`npm run bump-version -- x.y.z`（禁止手工改六处版本号）；`npm run bump-version -- --check` 只核对。
- **便携构建**：`npm run build:portable`（仅用户明确授权时执行）；发版时加 `-- --release` 自动打 zip、算 SHA256 并写发布记录。

## 上下文与 Skill 路由

- **大文件按需读码**：超过 300 行的文件先搜索定位行号再分段读取（测试文件除外）。
- **技术踩坑**：改动 Tiptap 扩展或页内拖拽前必读 `.agents/skills/tauri-tiptap-pitfalls/SKILL.md`。
- **协作与发版**：单任务直通、多任务版本规划与施工遵循 `mdpad-go` Skill；发布遵循 `mdpad-releasing` Skill。需求池唯一入口 `docs/requirements/inbox.md`。
- **自动真机测试**：交给用户真机验收前，必须先由子代理（模型固定 `magpie` / `auto/hy4.1-flash`）用「自动电脑操作」做真机测试，主会话不得自己操作桌面；性能复测用 `mdpad-perf-test` Skill。
