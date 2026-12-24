---
name: mdpad-go
description: Use when running an end-to-end MDPad version in a single root session as project manager (plan, orchestrate via depth-1 subagents, release via a continuable release subagent), or resuming such a run. 触发词：mdpad-go、一窗到底、接续 vX。
---

# MDPad 一窗到底（项目经理模式）

根会话 = 项目经理，在本会话完成「规划 → 编排 → 验收 → 发布」。规则基线是 `AGENTS.md` 与 `docs/workflow.md`；本模式经 workflow §0.1 认可，与各阶段 skill 的「新开会话」安排冲突时以本文件为准，其余一律按各阶段 skill 执行。

## 子代理派工铁律（每次派工都附带）

- 只派深度 1 子代理（Executor / Review / release），不派 Planner 中间层；子代理不得再派子代理。
- 子代理不得调用 `ask_user_question`：需要拍板的事写进最终回复，交回项目经理。
- 派第一个子代理前，根会话必须是「完全权限」（`danger-full-access`），子代理权限在启动时固定。检查 `<runtime-context>` 的 `Current DSH file policy`，不符就停下，请用户用输入框旁的权限按钮或 `/permission` 切换，用户回复后再继续。

## 入口

- 开发（「开发 / 规划 vX」）：从第 1 节开始。
- 接续（「接续 vX」）：直接到第 4 节。

## 1. 规划

1. 加载 `mdpad-planning`，执行第 1~6 步。版本卡「编排模式」写「自动编排（mdpad-go 单会话）」。
2. 权限检查点（见铁律第 3 条）。

## 2. 编排

1. 加载 `mdpad-orchestrating`，由本会话亲自执行；预检照做，但不新开会话，不重复读取已读过的 workflow。
2. 派工模板 A / B / C 每次都附上本文件的两条子代理禁令。
3. 门禁按 `mdpad-orchestrating` §2 执行，另核对一点：Review 的必改项须有具体依据（文件、行号、复现方式），没有依据的退回 Review 补充。
4. 低风险项在 `mdpad-orchestrating` 列出的时点写入版本卡 §5，另加本文件第 3 节的两个换会话时点。
5. 每个任务按模板 D 简报后直接派下一个，不等用户逐任务回复。

## 3. 换会话提醒

只在「刚完成本地 commit、下一个任务尚未派发」时触发：

- 每完成 3 个重车道任务（轻任务包算 1 个）且剩余超过 2 个：先把暂存的低风险项写入版本卡 §5 并做 docs commit，再提示用户新开会话、切到「完全权限」、发送 `/mdpad-go 接续 vX`。剩余 2 个以内则建议做完再验收。
- 对话中出现上下文压缩摘要，或早期拍板细节已记不清：停止派工 → 回填版本卡（任务表与 §5）→ docs commit → 请用户新开会话接续，压缩后不继续派工。
- 用户回复「继续」时按其选择继续。

## 4. 接续

1. 权限检查点（见铁律第 3 条）。
2. 读取与基线核对按 `mdpad-orchestrating` §1 执行。有未提交的业务代码改动时停下，向用户列出文件并询问接着改还是回滚，不擅自 commit 或还原。
3. 从版本卡任务表第一个 `[ ]` 任务继续第 2 节；换会话提醒的计数从本次接续重新计算。

## 5. 验收与发布

1. 全部任务完成后按 `mdpad-orchestrating` §4 汇报，等用户真机验收。
2. 用户回复「通过 / 验收」：按 `mdpad-orchestrating` §5 第一条回填并做 docs commit。此阶段不 push，即使回复里带「提交」也留到冒烟之后。
3. 版本号对齐与便携构建须用户授权：用户回复「通过，打包」或在验收通过后明确说「打包」，才进入下一步。
4. 派名为 `release` 的深度 1 子代理，提示词为本文件的两条禁令加下面的文本：

   ```text
   加载 mdpad-releasing，执行 MDPad vX 发布的阶段一（到冒烟暂停点为止）。本地提交尚未 push 属正常，随发布提交一起推送。做完以不超过 20 行回报：exe 与 zip 的路径、字节数、SHA256，FileVersion，check 与 cargo test 结果。不要等待用户。
   ```

5. 把子代理的回报转告用户，附上清单 C 的隔离目录冒烟项，停下等待。
6. 用户回复「提交」（即冒烟通过并授权 push）后，用 `send_message` 唤醒同一个 `release` 子代理：

   ```text
   用户已确认冒烟通过并回复「提交」。执行 mdpad-releasing 的阶段二：回填版本卡 → commit → annotated tag → push main 与 tag，并回报 commit、tag、push 结果和 Release notes。
   ```

7. 把回报转交用户，提醒 GitHub Release 需手动创建并上传 zip。冒烟未通过时按 `mdpad-orchestrating` §3 处理，修复后重新验收。
