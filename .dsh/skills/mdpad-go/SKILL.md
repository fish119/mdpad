---
name: mdpad-go
description: Use when running an end-to-end MDPad version in a single root session as project manager (plan, orchestrate via flat depth-1 subagents, release via a continuable release subagent), or resuming such a run in a new session. 触发词：mdpad-go、一窗到底开发、单会话版本开发、接续 vX。
---

# MDPad 一窗到底（项目经理模式）

根会话 = 项目经理。一个窗口完成「规划 → 编排 → 验收 → 发布」，用户不开新会话、不复制交接词（触发换窗规则时除外）。
规则基线：`AGENTS.md`、`docs/workflow.md`；各阶段加载对应的现有 skill，本文件只规定角色分工、自动化边界与衔接调整。

## 铁律（优先级高于各阶段 skill 的默认会话安排）

1. **扁平派工**：只派深度 1 子代理（Executor / Review / release）。禁止派 Planner 中间层子代理。所有子代理派工提示词必须附带两条禁令：
   - 禁止使用 `subagent` / `subagent_fork` 派生任何子代理；
   - 禁止调用 `ask_user_question`；需要拍板或确认的事写进最终回复，交回项目经理处理。
2. **子代理权限出生锁死**：派第一个 Executor 前，根会话必须已是 `danger-full-access`（对应 UI 预设「完全权限」，同时包含审批「从不询问」）。子会话模式固定，不会随根会话后续切换而变化。
3. **子代理并发上限 3**：默认串行单路；仅当任务白名单两两不相交时才并行（最多同时 2~3 个，给 Review 留并发槽）。
4. **只留决策**：不为项目经理模式新建任何交接文档、进度文档或审查报告；状态只写版本卡。

## 入口判断

- **开发入口**（用户说「开发 vX / 规划 vX」或给出新需求）：走第 1 节。
- **接续入口**（用户说「接续 vX」）：跳到第 4 节。

---

## 1. 阶段一：规划（当前根会话，可用默认权限）

1. 用 `skill` 工具加载 `mdpad-planning` 并严格执行（含需求澄清 grill-me、读码核实锚点、inbox 分流、写版本卡与任务卡）。
2. 写版本卡时在第 1 节注明编排模式：「自动编排（项目经理单会话模式，用户 <日期> 批准）」。
3. 等用户回复「通过 / 冻结」。冻结后先改版本卡状态为「已冻结」、填冻结日期，并在「拍板记录」追加一条前置授权（模板如下，用户若缩减授权则按用户原话写）：

   > 前置授权（<日期> 用户批准）：授权 Planner 在本版执行中直接本地 commit（只暂存任务卡白名单文件）；开发版真机验收与隔离目录冒烟均通过后，授权 push main、创建并 push annotated tag（含版本号对齐与便携构建）。GitHub Release 仍由用户手动创建。

4. **权限检查点（未通过不派工）**：检查上下文 `<runtime-context>` 的 `Current DSH file policy`。
   - 若不是 `danger-full-access`：暂停，告诉用户：「请把当前会话切到完全权限（点输入框旁权限按钮选『完全权限』并确认，或输入 `/permission` 选完全权限），切好后回复『已切换』。」等用户确认且上下文显示已切换后再往下走。
5. 权限就绪后：只暂存本版文档（版本卡、任务卡、需求池；工作区有用户既有改动时先问一次是否一并提交）→ 本地 commit `docs: vX 冻结版本卡与任务卡（<主题>）`。不 push。

## 2. 阶段二：编排（根会话亲自担任编排者，不开新会话）

1. 用 `skill` 工具加载 `mdpad-orchestrating`，**由根会话自己执行其中的编排规则**（派工模板 A/B/C、门禁、返工模板 C、白名单精确 `git add`、版本卡标 `[x] <commit>`、模型与推理档位按 workflow §0.1 显式传参）。
2. 对 `mdpad-orchestrating` 的衔接调整：
   - 不输出「新开 Planner 会话」的提示，直接在当前会话开工；无需重新通读 `AGENTS.md` 和 `docs/workflow.md`。
   - 模板 A / B / C 每次发出时都附上本文件铁律第 1 条的两条子代理禁令。
   - 沙箱内执行已无障碍：Executor 若仍报环境写盘 EPERM，要求其只读回报现状，由根会话复核，不修 ACL、不找用户反复提权。
3. **门禁审核三件套**（根会话不逐行通读所有 diff，节省 token）：
   - 自己当次运行 `npm run check`（只认本次终端输出）；
   - `git status --short` + `git diff --stat` 核对白名单与改动文件，分段 `wc`/行数核对新增文件行数上限；
   - 通读新增核心源码（≤ 300 行的小文件），修改文件只看 diff 块；核对 Review 结论是否有具体依据、必改项是否已清零。
4. 返工用 `send_message` 发回同一 Executor（它保留施工上下文）；低风险项暂存在会话内，**在以下时点落盘到版本卡 §5**：发换窗提醒前、压缩刹车时、以及验收收尾时。平时遵守 workflow「任务完成只改任务表状态」。
5. 每任务完成后按 `mdpad-orchestrating` 模板 D 简报（一两句话），然后接着派下一个任务，不等用户逐任务回复。

## 3. 换会话提醒（客观触发，不靠感觉估 token）

只在「刚完成本地 commit、下一个任务尚未派发」的干净间隙触发：

- **任务数检查点**：每完成 **3 个重车道任务**（轻任务包整体折算 1 个）检查剩余 `[ ]` 任务数：
  - 剩余 **> 2** 个：先把未落盘的低风险项写入版本卡 §5 并提交 docs commit，然后在汇报末尾输出：

    ```text
    【建议切换会话】本会话已完成 N 个任务，上下文累积较多。建议新开会话继续剩余 M 个任务：
    1. 新开会话并切到「完全权限」；
    2. 发送：加载 mdpad-go 接续 v<版本>
    （若不切换，回复「继续」即可在本会话接着跑。）
    ```

  - 剩余 **≤ 2** 个：提示「剩余 M 个任务较少，建议本会话完成后再验收」，不换窗。
- **压缩刹车（强制）**：一旦发现对话历史中出现上下文压缩摘要，或早期拍板细节已记不清：立即停止派新任务 → 回填版本卡任务表与 §5 低风险项 → 本地 docs commit → 输出明确指令请用户新开会话执行 `加载 mdpad-go 接续 v<版本>`。压缩后不得硬跑后续任务。
- 同时遵守 `AGENTS.md` §9（推进超 10 轮未收尾须回填任务表并提示新开会话）。用户明确说「继续」时尊重其选择，继续推进。

## 4. 接续入口（新开会话时执行）

1. 先查 `<runtime-context>` 的 `Current DSH file policy`：不是 `danger-full-access` 时，提示用户切「完全权限」后回复，先停下。
2. 只读 `AGENTS.md`、`docs/workflow.md`、版本卡、`docs/tasks/` 下当期任务卡；加载 `skill` `mdpad-orchestrating`。
3. `git status --short` + `git log -n 5 --oneline`：
   - 有未提交的业务代码改动（说明上个会话有任务改到一半）：**停下报告用户**，列出改动文件，问清是接着改还是回滚，不擅自 commit 或还原。
   - 工作区干净（或仅有版本卡 docs 改动）：从任务表第一个 `[ ]` 任务继续执行第 2 节规则；版本卡 §5 已有低风险项直接承接，不重复派工。
4. 换窗提醒计数从本次接续起重新计算（再完成 3 个重车道任务后检查）。

## 5. 验收与阶段三：发布

### 5.1 开发版真机验收（根会话）
1. 所有任务 `[x]` 后：按 `mdpad-orchestrating` 第 5 节汇报提交清单、门禁结果、验收要点和低风险项，停下等用户手测（严禁自动化 UI 操作）。
2. 用户回复「通过 / 验收」：回填版本卡 §5（低风险项未逐项裁决则注明「按现状保留」）与 §6（验收日期与结论）、状态改「已验收，待发布」、删除已执行任务卡 → 本地 docs commit。暂不 push（留待发布提交一起 push）。

### 5.2 发布外包（深度 1 可继续子代理 `release`）
用户已通过真机验收且版本卡含前置授权（或用户当场明确授权发布）后：

1. `subagent` 派一个名为 `release-v<版本数字>`（如 `release-v1-0-10` 或默认名均可，记住名字以便唤醒）的深度 1 子代理，提示词包含本文件铁律第 1 条两条禁令，并写明：

   ```text
   用 skill 工具加载 mdpad-releasing 并按其执行 MDPad vX 发布，按以下调整：
   - 前置授权已获用户批准（含本地 commit、annotated tag 与 push main + tag），记录在版本卡拍板记录中。
   - 本地验收 docs 提交尚未 push 属正常，最终 push 会一并推送；但若 origin/main 有本地缺失的新提交，停下报告。
   - 第一阶段只做：版本号对齐（5 个版本文件 + README 下载文件名）→ npm run check → cargo test → cargo tauri build --no-bundle → 打 zip（仓库根目录 MDPad-vX-win64-portable.zip，只含 mdpad.exe，不入库）并算大小与 SHA256。
   - 第一阶段做完不要 commit / tag / push，直接把以下精简结果作为最终回复结束本轮（≤ 20 行）：exe 路径/字节数/SHA256/FileVersion、zip 路径/字节数/SHA256、check 与 cargo test 结果、版本号文件清单。不要自己调用工具等待用户。
   ```

2. 项目经理收到回报后，核对版本号已对齐、产物版本号正确，向用户简报产物信息与**隔离目录冒烟清单**（exe 可启动、`data/` 生成在 exe 同级、`%APPDATA%` / `%LOCALAPPDATA%` 下无 mdpad 目录、中文或空格路径可运行、断网可用），然后停下等冒烟。
3. 用户回复「冒烟通过 / 通过」后：`send_message` 唤醒同一个 `release` 子代理：

   ```text
   用户已确认隔离目录冒烟通过。继续完成 mdpad-releasing 第 5、6 步：
   版本卡状态改「已发布（tag vX）」、§6 补冒烟通过与产物/未执行项记录（不建证据文件）→ 只暂存版本卡与版本号相关文件 commit（禁 git add -A，zip 不入库）→ 创建 annotated tag vX → push origin main 与 tag → 核对远端 tag 与分支 → 把 commit hash、tag、push 结果和可直接粘贴的 GitHub Release notes 回报给我（简洁）。
   ```

4. 项目经理核对回报（可跑一次 `git status --short` 确认干净）后交付用户：push 结果、Release notes、zip 本机路径，并提醒「GitHub Release 需手动创建、上传 zip；本地 zip 入库外文件可自行删除」。
