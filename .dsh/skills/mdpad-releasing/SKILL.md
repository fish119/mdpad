---
name: mdpad-releasing
description: Use when releasing a finished MDPad version - version bump, release gates, portable build, zip and SHA256, release commit, annotated tag, push after authorization, and release notes. 触发词：执行 vX 发布、打包、编译 exe、打 tag、release。
---

# MDPad 发布

前提：用户已授权版本号对齐与便携构建，版本卡状态为「已验收，待发布」。会话需「完全权限」。逐项以 `docs/checklists/pre-release.md` 为准（commit、tag、zip 的约定也在清单里），本文件只写阶段划分、暂停点和回报方式。汇报只列结果：路径、字节数、哈希、未执行项。

## 阶段一

执行清单 A、B 和 C 中的构建项：版本号对齐 → `npm run check`（以当次输出 N/N 为准）→ `cargo test` → 便携构建 → 生成 zip → 记录字节数、SHA256、FileVersion / ProductVersion。

本地有尚未 push 的提交属正常，随发布提交一起推送；但 `origin/main` 若有本地缺失的提交，停下报告。

**冒烟暂停点**：报告产物路径、哈希和清单 C 的隔离目录冒烟项，然后停下。

- 根会话：等用户回复。
- 子代理（由 `mdpad-go` 派出）：以上述报告作为最终回复结束本轮，不自行等待；之后被 `send_message` 唤醒再执行阶段二。

## 阶段二

仅当用户确认冒烟通过**并回复「提交」**后执行：版本卡状态改「已发布（tag vX）」、补全 §6 → commit → annotated tag → push main 与 tag → 核对远端。

## Release notes

一段版本摘要 + 分类要点（新增 / 改进 / 修复 / 质量）+ 已知问题（版本卡 §5 未裁决项）+ 产物名、字节数与 SHA256。简单明了。GitHub Release 由用户手动创建。

清单与实际不符（步数、文件、状态）或冒烟未通过时暂停报告，不自行变通。
