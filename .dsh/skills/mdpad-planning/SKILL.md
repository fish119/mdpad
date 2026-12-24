---
name: mdpad-planning
description: Use when planning a new MDPad version - scope planning, requirement clarification (grill-me / brainstorming), inbox 分流, writing or freezing the version card and task cards, or producing the Planner handoff prompt. 触发词：版本规划、范围规划、开始 vX 开发、冻结版本卡。
---

# MDPad 版本规划会话

角色：规划者。本会话只产出 / 更新版本卡、任务卡、需求池；**不改业务代码、不构建、不派子代理**。规则以 `AGENTS.md`、`docs/workflow.md` §0.2 / §2 / §3 为准，本文件只写顺序。

## 1. 装载（只读）

- `AGENTS.md`、`docs/workflow.md`
- `docs/requirements/inbox.md`、`todo.md`（留池）、`non-goals.md`（只查，不罗列）
- 上一版版本卡：**历史文件，只读不改**。它记录的是当时的裁决；「当版顺延」不是永久禁令，本版要做就写进当前版本卡并注明「取代 vX 第 n 条」
- 用户给出的草案 / 设计稿 / 链接（`docs/tmp/` 为临时稿，不入库）
- `git status --short`、`git log -n 5 --oneline`：记下基线 commit 与工作区既有改动（不触碰）

## 2. 需求澄清（grill-me）

读完后先判断哪些需求不明确并提问，**不要先给方案、更不要动手实现**。

- 必问：语义未定（inbox 条目说不清是修、是写文档还是不做）、边界不明（做到哪 / 不做到哪）、与产品边界或历史裁决表面冲突、车道存疑。
- 不问：`AGENTS.md` / workflow 已定的事；历史版本卡已拍板且本版不推翻的事。
- 形式：每条给 2~4 个具体选项和一句取舍说明，推荐项标明；用 `ask_user_question` 一轮合并问完（≤ 7 条）；用户回复后追问不超过两轮。
- 涉及第三方库、新依赖、外部方案：先读本地已装依赖与源码核实，再给判断。
- 用户已给出完整决策时跳过本步，只复述确认。

## 3. 只读摸底

对每个候选任务 grep / 分段读相关源码，确认：可行性、涉及层（Rust / TS / Tiptap / 配置）、现有锚点、是否需要新依赖。改 Rust / Tauri / Tiptap 相关内容前先加载 `tauri-tiptap-pitfalls`。

## 4. 提案

输出并等用户确认：inbox 逐条分流表（本版做 / 留池 / 不做 / 待定 → 车道 → 一句摸底结论）、任务拆分与车道、我替你定的口径（请用户过目）、需要知道的代价。

## 5. 写文档

- 版本卡六节齐全（workflow §3），状态「待批准冻结」，基线 commit = 当前 HEAD。
- 重车道每任务一张卡（workflow §2，≤ 20 行，四段自足，锚点来自第 3 步实测，不留待 Executor 决定的选项）；轻任务包只在版本卡下写短表。
- inbox 分流（workflow §0.2）：入选 → 从 inbox 删除；留池 → 移入 todo；不做 → 移入 non-goals。
- 车道存疑先问，不自行降级。
- 版本卡写明「启用自动编排模式」，需用户批准。
- 拍板记录只写任务表和版本信息里看不到的决策，不重复。

用户要求调整时只改文档，回到本步。

## 6. 冻结

用户回复「通过 / 冻结」后：

1. 版本卡状态改「已冻结」，填冻结日期。
2. `git status` 核对；工作区有既有未提交改动且用户未说明去向时，先问一次是否一并提交。只暂存本版文档（版本卡、任务卡、需求池）及用户要求一并提交的改动 → commit `docs: vX 冻结版本卡与任务卡（<主题>）`。不 push。
3. 输出第 7 步交接词。

## 7. Planner 交接词

```text
按 workflow §0.1 自动编排模式执行 MDPad vX，加载 mdpad-orchestrating skill。
范围已冻结：docs/releases/vX.md（提交 <hash>）。按版本卡任务表顺序执行，全部完成后停下等我真机验收。
```
