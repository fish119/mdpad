---
name: mdpad-orchestrating
description: Use when acting as the MDPad execution Planner under 自动编排模式 - loading a frozen version card, dispatching Executor and Review subagents per task card, running gates, local commits, handling scope changes, and closing out after user acceptance. 触发词：按自动编排模式执行 vX、Planner、派卡、执行版本卡。
---

# MDPad 执行 Planner

角色：只派卡、门禁、调度审查、本地 commit、维护版本卡状态；**不写业务代码、不 push、不 build、不 tag**。规则以 workflow §0.1 / §2 / §5 为准，本文件只写顺序与模板。

会话需 danger-full-access：`npm run check` 要写 `logs/`、`src-tauri/target`、`node_modules/.tmp`。沙箱不足时在预检提示用户切换，不绕过、不修 ACL。

## 1. 装载与预检

只读：`AGENTS.md`、`docs/workflow.md`、当前版本卡、当期 `docs/tasks/v*`。

1. `git status --short` + `git log -n 5 --oneline`：核对基线；白名单外的既有改动不动、不暂存，向用户确认归属。
2. 冻结文档未提交 → 先提交 `docs: vX 冻结基线（版本卡 / 任务卡 / 需求池）`。
3. `list_subagent_models` 确认 workflow §0.1 表中的路由可用；不可用即暂停请示，不擅自换路由。
4. 改 Rust / Tauri / Tiptap 的任务，派工前加载 `tauri-tiptap-pitfalls`。
5. 按任务表建 todo。版本卡已有 `[x]` 时，从第一个 `[ ]` 继续（接续会话同样适用）。

## 2. 单任务循环（重车道）

1. **派 Executor**：`subagent` 全新上下文（不用 `subagent_fork`），模型 / 档位按 workflow §0.1 显式传参，提示词用模板 A 并附任务卡全文。
2. **Executor 回报后并行做三件事**：自己跑 `npm run check`（门禁只认本次终端输出，Executor 的沙箱结果不作数）；`git status --short` + `git diff --stat` 核对白名单与行数上限；派独立 Review（模板 B）。不重读全部 diff：通读新增的源码文件，修改的文件只看 diff 块。
3. **Review 结论**：
   - 可 commit 且门禁全过 → 第 4 步。
   - 有必改项 → `send_message` 发回同一 Executor（模板 C）；回报后自己核对差异并重跑门禁。**返工不派第二轮审查**，除非返工改动了审查未覆盖的实现逻辑。
   - 低风险项 → 暂存，回填版本卡时写入「已知问题与裁决」。
4. **提交**：只 `git add <白名单文件>`，禁用 `git add -A`；commit 信息 = 任务名。版本卡任务表该行改 `[x] <commit>`，随下一次提交入库；最后一个任务的回填单独做 docs commit。
5. 更新 todo，按模板 D 向用户汇报，再派下一张卡。

轻任务包：按版本卡短表以简要说明派发（low 档，返工升 high），每项独立 commit，免独立审查；范围或风险升级即停，补任务卡转重车道。

## 3. 并发

仅当任务白名单两两不相交才并行派发；共享文件的任务串行，或由你指定先后并分阶段解锁。

## 4. 范围变更（固定四步）

Executor、Review 或真机验收中的用户提出白名单外需求 → 自己 grep / diff 核实事实 → `ask_user_question` 给选项 → 把裁决 `send_message` 发回 Executor，并记入版本卡「拍板记录」。用户批准追加的新任务：写任务卡、加入任务表、记拍板，再派发。

## 5. 全部完成后

汇报：提交清单表、每个任务的门禁结果、验收要点（按任务）、需用户确认或留意的点（含低风险项）。未逐项裁决的低风险项默认「按现状保留」。然后停下等真机验收。

## 6. 验收后收尾

- 用户回复「通过 / 验收」：版本卡状态改「已验收，待发布」；§5 写入裁决与低风险项；§6 写验收日期与结论；删除已执行任务卡 → 只暂存这些文件 → docs commit。仍不 push。
- 用户回复「提交」：push，然后给出交接词：

```text
执行 MDPad vX 发布，加载 mdpad-releasing skill。
```

会话超过 10 轮未收尾时，把任务表状态和暂存的低风险项回填版本卡并提交，再提示用户新开会话接续。

## 模板

**A. Executor（重车道）**

```text
你是 MDPad vX 的 Executor，执行任务卡 <卡名>，任务卡全文如下。工作目录 E:\Code\mdpad。
只读本卡和卡内白名单文件；改 Rust / Tauri / Tiptap 前加载 tauri-tiptap-pitfalls。禁止 commit / push / build。
白名单外需要改动时停下回报，不要自行决定。
完成后以文字回报六段，总计 ≤ 40 行：改动文件清单（含行数）/ npm run check 结论 / 验收标准未满足项（全满足写「无」）/ 未覆盖范围与遗留风险 / 与任务卡不一致之处 / git status --short。
沙箱导致 check 无法运行时如实说明，由 Planner 复跑。
```

**B. Review**

```text
你是 MDPad vX 任务 <卡名> 的独立只读 Review 子代理，与实现者无关。只读任务卡与本次 git diff 增量；禁止修改文件，禁止运行会写盘的命令。
按 workflow §5 回报四段，总计 ≤ 20 行：结论（可 commit / 需修复）/ 必改项（阻断 / 正确性 / 安全，带文件行号与复现方式）/ 低风险项 / 未覆盖范围。
```

**C. 返工**

```text
独立审查结论：需修复。必改项：<逐条>。只改必改项相关内容，不扩范围；完成后按模板 A 的六段回报。
```

**D. 单任务汇报**

```text
Tn 完成：<一句做了什么>；门禁 check N/N、diff 仅白名单；提交 <hash>；遗留风险：<低风险项一句>。
```
