---
name: mdpad-perf-test
description: MDPad 自动真机性能测试：主会话加载后派出子代理，用「自动电脑操作」驱动当前版本的 mdpad.exe 实测冷启动、内存、长文档响应与 exe 体积，并按 docs/performance-baseline.md「指标总览」格式展示结果。触发词：mdpad-perf-test、性能测试、跑一下性能。
---

# MDPad 自动真机性能测试

## 执行主体

- **真机测试必须由子代理执行，主会话（planner）不得自己操作桌面。** 主会话加载本 skill 后只做三件事：准备、派发、汇总展示。
- 子代理模型固定为 `magpie` / `auto/hy4.1-flash`（provider `magpie`，model `auto/hy4.1-flash`）。若该路由被当前设置拒绝，立即停下报告，不换模型、不降级为手工测试。
- 子代理使用已安装的「自动电脑操作」能力（`cua`）操作真实窗口，并遵守其平台规则；子代理只用 Level 3～4 的操作，不申请系统输入。

## 主会话步骤

1. **确定被测产物**：默认 `src-tauri/target/release/mdpad.exe`；记录其字节数、修改时间、SHA256、FileVersion 与对应的 `git rev-parse --short HEAD`。没有产物时先问用户是否执行 `npm run build:portable`（需用户授权，不擅自构建）。
2. **准备测试数据**：用 PowerShell 循环生成到 `.dev-data/perf/`，样本内容一律由脚本产生，**严禁在上下文中输出样本正文**；生成后只打印文件数、字节数、行数一行统计。不触碰用户文档。
   - 大目录：10 个子目录 × 100 个 `.md` 文件（共 1000 个），每个约 1 KB。
   - 长文档：`long.md`，**5000 行，每行约 130 字节**（含序号、加粗、行内代码与中英文混排的完整句子；每 100 行插一个小节标题供 TOC 跳转），总量约 640 KB。此口径自 2026-12-31 起固定，取代旧的「约 182 KB」短行样本。
   - 生成脚本（直接执行，不要改写内容）：
     ```powershell
     $perf = Join-Path (Get-Location) '.dev-data\perf'; $big = Join-Path $perf 'big'
     if (Test-Path $big) { Remove-Item -Recurse -Force $big }
     $body = "# 标题`n`n" + ("这是一段用于性能测试的示例文字，包含中文与 English mixed content，重复填充到约一千字节。`n`n" * 8)
     for ($d = 1; $d -le 10; $d++) { $dir = Join-Path $big ("dir-{0:D2}" -f $d); New-Item -ItemType Directory -Force $dir | Out-Null
       for ($i = 1; $i -le 100; $i++) { Set-Content (Join-Path $dir ("note-{0:D3}.md" -f $i)) ("# 目录 $d 笔记 $i`n`n" + $body) -Encoding utf8 } }
     $lines = [System.Collections.Generic.List[string]]::new()
     for ($i = 1; $i -le 5000; $i++) { if ($i % 100 -eq 1) { $lines.Add("## 第 $i 行小节"); $lines.Add("") } else { $lines.Add("第 $i 行：这是一段用于长文档性能测试的正文，包含 **加粗**、`` `行内代码` `` 与中英文混排 content.") } }
     Set-Content (Join-Path $perf 'long.md') $lines -Encoding utf8
     "big: $((Get-ChildItem $big -Recurse -File).Count) 个文件；long.md: $((Get-Item (Join-Path $perf 'long.md')).Length) 字节 / $($lines.Count) 行"
     ```
3. **派发**：按下方「子代理任务书」用 `subagent` 工具派出，等待其返回结果。
4. **展示**：把子代理返回的数值填入下表（内存另附按进程明细），与 `docs/performance-baseline.md` 指标总览的上一版基线并列，不代填、不四舍五入掩盖异常；缺失项写「未测」。长文档响应读数注明包含辅助功能树轮询开销，不据此判定应用自身卡顿。

## 展示格式

| # | 指标 | 本次（v<版本>） | 上一版基线（v<版本>） | 变化 |
| :-: | --- | --- | --- | --- |
| 1 | 冷启动到主窗口可见 | <x> ms（5 次中位数；最慢 <y> ms；预热 1 次不计；PowerShell 启动计时、cua 辅助功能树「关闭」，不含自动化框架往返；辅助功能树可读 <r> ms 为可选参考） | <同格式> | ±z% |
| 2 | 空工作区内存 | <x> MiB（<字节数> 字节；3 次中位数；按进程明细见下表） | | |
| 3 | 大目录内存 | <x> MiB（<字节数> 字节；重启后先展开 big 至 10 个子目录、等待 10 s 的 3 次中位数；1000 文件 / 10 子目录；按进程明细见下表） | | |
| 4 | 长文档响应 | 打开到首行 <x> ms（5 次中位数；原始 <a / b / c / d / e> ms；含辅助功能树轮询开销）；输入/滚动/TOC 读数含辅助功能树轮询开销，不能据此判定卡顿 | | |
| 5 | exe 体积 | <字节数> 字节 ≈ <MiB> MiB | | |

长文档响应读数包含辅助功能树轮询开销（约 25000 个节点、约 1 MB，单次读取 0.5～11 秒），不能据此判定应用自身卡顿，也不能与旧版同类读数直接比较；建议今后改用不读取界面信息的计时方式。

内存按进程明细（空工作区、大目录各列一份；每个进程列出 PID、进程名、`--type=` 角色与 Working Set 字节，并给出合计）：

| 场景 | PID | 进程名 | `--type=` 角色 | Working Set 字节 |
| --- | ---: | --- | --- | ---: |
| 空工作区 | | | | |
| 大目录 | | | | |

表下附：测量设备与系统版本、每项重复次数、子代理报告的异常与未测原因。是否回填 `docs/performance-baseline.md` 由用户决定。口径约定（与用户手测数据保持可比）：

- **内存**：按进程列出明细：每个进程列出 PID、进程名、命令行中 `--type=` 的角色（如 `gpu-process`、`renderer`、`utility`；没有则写「主进程」或「无」）、Working Set 字节，并给出合计。子进程用 `Get-CimInstance Win32_Process -Filter "ParentProcessId=<pid>"` 逐层向下递归查找，不再只读单进程。
- **大目录内存**：稳态读数口径为「重启后先展开 `big` 至 10 个子目录，再等待 10 秒」；未展开时的读数单独记录，不作为稳态值。
- **冷启动**：PowerShell 计时，从进程启动到主窗口首次可见，不含自动化框架往返。先预热启动 1 次（不计入结果），随后有效测量 5 次；每次由「PowerShell 脚本完成启动与计时 + cua 完成关闭」组成（不再要求全部在同一个脚本内完成）：在 PowerShell 脚本里先补全 `$env:SystemDrive` 等必要的系统环境变量（否则会在当前目录生成 `%SystemDrive%\ProgramData\...` 缓存目录），确认无 mdpad 进程 → 记录启动前时间戳 → `Start-Process -FilePath <exe> -PassThru` → 每 10 ms 轮询该进程的 `MainWindowHandle`，首次非零时记录时间戳；差值为本次耗时；之后用 cua（Level 4）点击窗口辅助功能树中的「关闭」按钮关闭（实测 PowerShell `CloseMainWindow()` 返回 True 但 mdpad 不退出），并等待该进程及其 WebView2 子进程全部退出再测下一次。重复 5 次，报告中位数与最慢值；冷启动在「空工作区」状态下测量。「辅助功能树可读」的时间降为可选的参考值。
- **长文档样本**：固定为上方脚本生成的 5000 行 / 约 640 KB；旧基线 v1.0.4 的 182 KB 手测值保留作历史，不与之直接比较。
- **长文档响应**：读数包含辅助功能树轮询开销（约 25000 个节点、约 1 MB，单次读取 0.5～11 秒），不能据此判定应用自身卡顿，也不能与旧版同类读数直接比较；建议今后改用不读取界面信息的计时方式。

## 子代理任务书（原样交给子代理）

> 你在 Windows 上用 `cua`（自动电脑操作）对 MDPad 做真机性能测试。被测程序：`<exe 绝对路径>`；测试数据目录：`<.dev-data/perf 绝对路径>`（含 `big/` 大目录与 `long.md`）。要求：
> 1. 先 `skill({ name: "computer-use" })` 读取平台规则，再 `cua.getCapabilities()`，`sessionLocked` 为 true 则停止并报告。
> 2. 只用 Level 3～4 操作，不申请系统输入、不调用 `app.activate()`。Windows 上辅助功能树只能通过窗口对象读取：`app.getWindows()` 取 `windowId` 后 `app.getWindow(windowId)`，再用 `win.getAccessibilityTree` / `win.invoke` / `win.pressKey` / `win.scroll`。启动程序用 `cua.getApp("<exe 路径>")`（冷启动计时按第 3 条用 PowerShell `Start-Process`，关闭按第 3 条用 cua 点击辅助功能树「关闭」按钮）；若报 `APP_APPROVAL_UNAVAILABLE`，用 send_message 请主会话授权后重试。每次启动前用 PowerShell `Get-Process mdpad | Select Id, StartTime, Path` 确认没有残留进程，不要杀用户自己打开的实例；启动后记下自己实例的 PID，所有内存读数只针对该 PID 及其递归子进程。
> 3. **冷启动到主窗口可见**：先预热启动 1 次（不计入结果），随后有效测量 5 次。每次由「PowerShell 脚本完成启动与计时 + cua 完成关闭」组成：PowerShell 脚本先补全 `$env:SystemDrive` 等必要的系统环境变量（否则会在当前目录生成 `%SystemDrive%\ProgramData\...` 缓存目录），确认无 mdpad 进程（有残留则停止报告，不要杀用户自己打开的实例）→ 记录启动前时间戳 → `Start-Process -FilePath "<exe 路径>" -PassThru` → 每 10 ms 轮询该进程的 `MainWindowHandle`，首次非零时记录时间戳；差值为本次耗时。之后用 cua（Level 4）点击窗口辅助功能树中的「关闭」按钮关闭（实测 PowerShell `CloseMainWindow()` 返回 True 但 mdpad 不退出），并等待该进程及其 WebView2 子进程全部退出再测下一次。报告中位数与最慢值（并附 5 次原始值）；冷启动在「空工作区」状态下测量（工作区列表若不为空，先在界面上移除全部工作区）。「辅助功能树可读到编辑区」的时间只作为可选参考值，不计入冷启动。
> 4. **空工作区内存（按进程列出明细）**：启动后等待 10 秒，从 mdpad 进程开始用 `Get-CimInstance Win32_Process -Filter "ParentProcessId=<pid>"` 逐层向下递归查找全部子进程（含 `msedgewebview2.exe`）。每个进程列出 PID、进程名、命令行中 `--type=` 的角色（如 `gpu-process`、`renderer`、`utility`；没有则写「主进程」或「无」）、Working Set 字节，并给出合计。取 3 次读数（间隔 2 秒），每次按上述字段列出明细与合计，报告中位数（并保留 3 次原始读数合计）。注意工作区列表若不为空，先在界面上移除全部工作区再测。
> 5. **大目录内存**：在界面中添加工作区 `<perf>\big`，等待目录树完全展开后 10 秒，按第 4 条相同口径（每个进程列出 PID、进程名、`--type=` 角色、Working Set 字节并给出合计）取 3 次读数（间隔 2 秒）的中位数；首次添加并扫描的那次单独记录，不计入稳态；关闭后重启 3 次，稳态读数口径为「重启后先展开 `big` 至 10 个子目录，再等待 10 秒」，取这 3 次读数中位数。未展开时的读数单独记录，不作为稳态值。
> 6. **长文档响应**：打开 `<perf>\long.md`，「打开到首行」重复 5 次（每次关闭该文件标签后重新打开），记录 5 次原始值与中位数（从触发打开到编辑区出现文档首行）；各做 5 次输入（在文末键入一个字符再删除）、滚动（`scroll` 10 行 × 5 次）与 TOC 跳转，记录是否有可感知卡顿（操作到界面刷新超过 200 ms 记为卡顿）。读数包含辅助功能树轮询开销（约 25000 个节点、约 1 MB，单次读取 0.5～11 秒），不能据此判定应用自身卡顿，也不能与旧版同类读数直接比较；记录时注明该口径。
> 7. **exe 体积**：PowerShell 读取字节数并换算 MiB。
> 8. 测量结束后关闭你打开的程序窗口；不要修改 `.dev-data/perf/` 之外的任何文件，不要 commit / push / build，不要向用户提问。
> 9. 返回一个 Markdown 表格（5 行：指标、数值、重复次数、原始读数列表；内存另附按进程明细表），外加设备信息（`Get-CimInstance Win32_Processor`、`Win32_OperatingSystem` 的 Caption 与 Version、总内存）与任何异常。长文档响应读数注明包含辅助功能树轮询开销。无法完成的项目写「未测」并说明原因，不要估算或编造数值。
