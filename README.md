<div align="center">

  <img src="https://raw.githubusercontent.com/fish119/mdpad/refs/heads/main/app-icon.svg" width="96" height="96" alt="马克本 MDPad 图标" />

  <h1>马克本 (MDPad)</h1>
  <p>纯本地、轻量高效、零 C 盘占用的 Windows 便携版 Markdown 编辑器</p>
</div>

&nbsp;

---

&nbsp;

## ✨ 核心特性

&nbsp;

- **纯本地、100% 离线运行**：无任何云端同步、遥测或外部网络请求，断网环境下全部功能零影响。
- **绿色便携、零 C 盘占用**：单文件运行，所有应用配置（`config.json`）与 WebView2 运行缓存均严格限制在程序同级 `data/` 目录内，绝不写入 `C:\Users\...\AppData`。
- **多工作区同屏管理**：左侧支持同时挂载多个本地根目录，支持新建、重命名、站内拖拽移动文件，以及安全删除至 Windows 系统回收站。
- **三栏所见即所得**：左侧工作区目录树 + 中间 Typora 式实时渲染画布 + 右侧实时大纲（TOC）跳转；支持 Sublime Text 式 `Ctrl+N` 内存草稿（仅在手动保存时落盘）。
- **Excel 表格双向复制粘贴**：自动清洗 Excel 剪贴板中的冗余样式与硬编码列宽，支持规整 Markdown 表格与 Excel 单元格之间的无缝双向互粘。
- **本机字体自由切换**：支持读取 Windows 本地已安装字体并实时预览与切换，解决默认字体中文弯引号辨识度不佳的问题。

&nbsp;

---

&nbsp;

## 🚀 使用方法（Portable 便携版）

&nbsp;

1. 前往右侧 **[Releases](../../releases)** 下载最新的 `MDPad-v1.0.0-win64-portable.zip`。
2. 解压到任意**可写目录**（推荐非 C 盘，例如 `E:\Apps\MDPad\`）。
3. 双击 `mdpad.exe` 即可直接运行（支持 Windows 10 / 11，同级目录会自动生成 `data/` 文件夹存放配置与缓存）。

&nbsp;

---

&nbsp;

## 🛠️ 技术栈

&nbsp;

- **桌面底座**：Tauri v2 (Rust) + Windows 原生 WebView2
- **前端界面**：React + TypeScript + Vite + Tailwind CSS
- **编辑内核**：Tiptap v3（`@tiptap/markdown` + `@tiptap/extension-table`）
- **文件监听与安全删除**：`notify` + `trash` crate

&nbsp;

---

&nbsp;

## 📦 本地开发与构建

&nbsp;

```bash
# 安装前端依赖
npm install

# 启动开发环境（开发期缓存隔离于 .dev-data/）
cargo tauri dev

# 构建独立便携版 .exe（不生成安装包）
cargo tauri build --no-bundle
```

&nbsp;

---

&nbsp;

## 🗺️ 后续迭代计划（V2 Backlog）

&nbsp;

- 本地图片粘贴自动存盘至同级目录
- 深色 / 浅色主题跟随系统与无边框现代标题栏
- `Ctrl+P` 全局文件名快搜与跨工作区全文检索
- 导出 PDF / HTML 及可选的新版本检查更新