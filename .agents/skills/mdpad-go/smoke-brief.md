# 自动真机测试子代理任务书模板

全部任务完成且门禁通过后、交给用户真机验收前，主会话派出子代理（模型固定 `magpie` / `auto/hy4.1-flash`）执行功能验收。复制下方模板填写：

```
用 cua（自动电脑操作）对 <被测 exe 绝对路径>（版本 <x.y.z>）做真机功能验收。
先 skill({ name: "computer-use" }) 读取平台规则，再 cua.getCapabilities()，sessionLocked 为 true 则停止并报告。
只用 Level 3～4 操作，不申请系统输入，不调用 app.activate()。
Windows 上辅助功能树只能通过窗口对象读取：app.getWindows() 取 windowId → app.getWindow(windowId)（需 await）→ win.getAccessibilityTree / win.invoke / win.pressKey / win.scroll。
用 cua.getApp("<exe 路径>") 启动；若报 APP_APPROVAL_UNAVAILABLE，用 send_message 请主会话授权后重试。
启动前用 PowerShell 确认无残留 mdpad 进程，不要动用户自己打开的实例；测完关闭自己打开的窗口。
验收要点：
1. <可判定的操作与预期结果>
2. <…>
不得修改 .dev-data/ 之外的文件，不得 commit / push / build，不得向用户提问。
返回：每条要点的通过 / 失败 / 未测及依据（读到的界面文本或截图）、异常与复现步骤。
```

被测产物默认 `src-tauri/target/release/mdpad.exe`；没有产物时主会话先问用户是否授权 `npm run build:portable`。此处为功能验收，不是性能测试（`mdpad-perf-test` 仅在用户点名时执行）。
