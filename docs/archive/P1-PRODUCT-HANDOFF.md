# Product P1 交接

Product PR #65 锁定 Harness PR #19 候选 `2c5e9af718ffaf020e445ba9639c89a863d9ae8b`。Runtime 依赖仍使用 `5b2c659f3504cf290731207848fbe85bfdacf0ca`。

## P2 状态与动作

| 字段或动作 | 契约 |
| --- | --- |
| `store.settings.limitRenewals` | `boolean`，默认 `false`。`true` 时 Harness 才将 `maxRenewals` 用作单次任务的续期次数上限。 |
| `store.settings.maxRenewals` | 正安全整数，默认 `2`。无效输入回退到默认值。设置面板可更新上述字段后调用 `persistSettingsIfNeeded()` 保存并同步到 Harness。`applySettings()` 只应用当前值。 |
| `activeConversation.value.toolBudgetRenewal` | 当前或最近一次任务的最新续期结果，类型为 `null` 或 `{ approved, reason, addedToolCalls, remaining, renewalsUsed, consecutiveErrors }`。字段沿用 Harness 的 `tool_budget_renewal` 事件。新任务开始时清空。 |
| `activeConversation.value.pausedTask` | 最终任务结果为暂停时是 `{ reason: 'budget_exhausted' }` 或 `{ reason: 'consecutive_errors_paused' }`，同时 `runState === 'paused'`，`status` 为同一个原因。其余结果字段为 `null`。旧会话可缺少两个新增字段，读取时按 `null` 处理。 |
| `resumePausedTask(conversationId?)` | 默认继续当前查看的暂停会话。提供会话 ID 时必须与当前查看的会话一致。通过正常提交入口在同一会话发一条明确的继续指令，保留历史和 composer 附件。返回任务最终结果的 Promise，当前会话不匹配或任务不可提交时结果为 `undefined`。 |
| Timeline `item.result.exitCode` | `kind === 'tool'` 和独立的 `kind === 'tool_result'` 都可携带上游提供的整数，包括 `0` 和非零值。省略表示上游未提供数字。Bash 非零退出码对应 `result.success === false`，配对条目的 `state` 为 `'failed'`。 |

暂停状态和退出码随会话快照保存。当前 Runtime 锁定版本的 shell 通过 `ok` / `isError` 报告结果，真实的数值退出码取决于 Runtime 提供 `exitCode`。Product 端到端回归在 Runtime 返回边界注入 `42`，核对了 Harness 归一化历史和 Timeline 的精确值。

## CI 与长流核查

- Actions `48351466280` 中，`e2e-m3c-python-integration` 为 55 通过 / 1 失败。失败项 `B-PY1` 的调用失败，探针计数不变，通过了 `B-PY1b`。日志显示 `SystemError: error return without exception set`，缺少 `B-PY1` 要求的拒绝标记。已定位到显示断言，产生该异常的内部根因和重复绿灯仍待 Runtime 独立复检。[原始 Actions 作业](https://github.com/boccchi2993/locus-product/actions/runs/48351466280/job/148473468461)
- `openConversation()` 只改变当前查看的会话。原准备路径在异步步骤后才读取该选择，可能把刚提交的任务绑定到后来点开的会话。归档回放也曾直接写入共享 session，可能在 `newTask()` 切换后返回。提交现固定目标会话，归档回放先暂存，通过任务代际检查后再写入 session。回归覆盖提交后切换历史和旧回放迟到。
- 在打包页面用 Chromium、Miniflare 和本地 HTTPS 上游验证了 65 秒 SSE。最终文本落入一个 Timeline 条目。`Stop generating` 关闭了第二条上游连接，并保留已显示文本。原 65 秒事件没有足够的操作记录可归因。

## 官方能力下载

官方 GitHub Release 路径的匿名 `GET /fetch` 使用服务端默认 120 秒总时限和流式响应。普通 relay 请求沿用原有时限与响应契约。客户端允许 130 秒，下载中断和暂时性 HTTP 错误会显示重试入口。完整字节仍需通过 catalog SHA-256 校验及 `CapabilityImportDialog` 确认。

Cloud Vite preview 的 `/fetch` 实测 Word 包返回 HTTP `200`，共 `6627581` 字节，SHA-256 为 `e596e92555b1fbf9f578c21b40e00282102b29719face7cbaa080c0e68b952cd`。浏览器验收通过 Cloud 代理获取原始 catalog 并转给 Chromium。模拟首次下载 `504` 后点击 `Retry`，第二次下载实际经过 `/fetch` 返回 `200`，打开导入确认弹窗后取消。
