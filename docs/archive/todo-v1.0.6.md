# todo 归档：v1.0.6（已交付，待真机验收与发布）

> 版本：v1.0.6；范围与验收结论以 `docs/releases/v1.0.6.md` 为唯一来源；push / 构建 / Tag / Release 待用户另行授权。
> 本文件只保留「需求 → 交付」映射与实现证据；未入选项原样保留于 `docs/requirements/inbox.md`，留池项见 `docs/requirements/todo.md`，确定不做见 `docs/requirements/non-goals.md`。

---

## 一、效率增强（重车道）

- **T1 工作区右键「在资源管理器中打开」（inbox 入选）** `052ca3c`：✅ 已交付 —— Rust `reveal_in_explorer`（`src-tauri/src/reveal.rs` 234 行，canonicalize + workspace 越界校验 + verbatim 路径转换，8 单测）；ContextMenu 三种 kind 菜单项（拷贝路径后、危险项前）；失败走 setError。独立审查 R1（`\\?\` verbatim 直传 explorer）修复并复核消除；报告 `docs/code-review-reports/v1.0.6-T1-review.md`。门禁：check 7/7、cargo test 25/25、vitest 226/226。
- **T2 快捷打开文件 Ctrl+Shift+O（inbox 入选）** `97166be`：✅ 已交付 —— `QuickOpenDialog.tsx`（149 行）+ `quickOpenFilter.ts` 纯函数（110 行，内存 trees 过滤、字母序、50 截断）；useShortcuts 最小分流，Ctrl+O 逐字节不变；弹窗计入模态阻断；零新增读盘/invoke。独立审查无阻断；报告 `docs/code-review-reports/v1.0.6-T2-review.md`。门禁：check 7/7、vitest 246/246（新增 20 用例）。

## 二、留池修复收口（轻车道合并包）

- **T3 轻任务包** `bcab7f0`：✅ 已交付 ——
  - P-6（M-7）：右键删除传 `confirmTrash`，与 Del 键一致弹回收站确认；脏标签沿用现有警告不叠加。
  - P-7（M-8 + M-9）：TOC 跳转按 heading pos 精确定位（id 解析 + 类型 + 标题前缀校验），空标题不再跳错；update 监听 off/destroy 解绑，StrictMode 不累积。
  - v1.0.5 §9.1-a：useAppEvents actionsRef/depsRef 双轨合一，行为等价。
  - v1.0.5 §9.1-b：useShortcuts blockedRef 改 useLayoutEffect 提交阶段同步，消除模态同帧漏键窗口，不渲染期写 ref。
  - 门禁：check 7/7、vitest 260/260（新增 14 用例；修复前反向验证 6 失败 → 修复后全过）。轻车道免独立 Review，Planner 门禁 + TOC id 耦合抽查通过。

## 未交付项（不记入本归档）

- inbox 未入选 4 条（单链+章节链接、语法提示标签页、源码查看/编辑、全局全文搜索）原样保留，做的时候再澄清语义。
- 留池项（DnD 指针事件、P-3/P-8/P-9/P-10 及顺延行）本版不动，见 `docs/requirements/todo.md` 与 `docs/requirements/non-goals.md`。