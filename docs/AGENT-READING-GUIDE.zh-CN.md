# AI Agent 阅读顺序指南（Agent Reading Guide）

[English Version (AGENT-READING-GUIDE.md)](AGENT-READING-GUIDE.md) · [返回中文 README](../README.zh-CN.md) · [文档总览](README.md)

如果你是一个正在阅读本仓库的 AI Agent（编码助手、架构审阅 Agent、集成嵌入 Agent 或调研 Agent），**请不要按字母顺序通读 `docs/`，也不要在没有明确历史审计需求时读取 `docs/archive/`。**

请严格按照下面的权威优先级与按任务分流的阅读顺序浏览文档，以最少上下文拿全真实约束。

---

## 一、权威优先级（文档发生冲突时严格按此裁决）

如果不同文档表述存在偏差，一律以上层为准，下层视为待同步的文档漂移：

1. **四仓 `main` 上的可执行代码与测试**（`locus-runtime`、`locus-harness`、`locus-product`、`locus-example-capabilities`）。
2. **`docs/DECISIONS.md`（`D1`–`D15+`）** — 四仓共同遵守的架构决定唯一权威账本。未经仓库所有者明确批准，禁止违背其中任何已锁定决定。
3. **`docs/` 顶层的现行规范文档**（`ARCHITECTURE.md`、`SECURITY-MODEL.md`、`RUNTIME-MODEL.md`、`MODEL-PROTOCOL.md`、`NETWORK-RUNTIME.md`、`CAPABILITY-INSTALL.md` 等）。
4. **`docs/archive/`** — 历史分仓过程记录（`M0`–`M4`）、旧交接稿和特定提交的审计快照。**严禁将 `docs/archive/` 中的任何表述当作当前现状。**

---

## 二、按任务分流的阅读顺序（选一条走即可）

### 路线 A：快速评估 Locus / 理解架构（5 分钟速览）
按以下顺序读完即可停手，除非用户追问细节：
1. `../README.md` 或 `../README.zh-CN.md` — 产品定位（卸载免费/低费用户云容器成本 + 初创/网页 AI 游戏零成本无头沙箱层）与四仓架构。
2. `docs/ARCHITECTURE.md` — 四类底层原语、分层职责与 `AgentSession` 事件流模型。
3. `docs/SECURITY-MODEL.md` — 权限（Authority）与审批（Approval）区分、无网络 CSP Python 边界及显式不承诺项。
4. `docs/DECISIONS.md` — 快速浏览 `D1`–`D15+` 标题与决定（重点看 `D1`、`D2`、`D4`、`D6`、`D8`、`D10`、`D15`）。
5. `docs/ROADMAP.md` — 已落地能力与后续规划。

### 路线 B：将 Locus 无头嵌入其他 Web 应用或网页 AI 游戏
**不要一上来就去读 `locus-product/src/ui/store.js`（约 3,800 行）**——那是参考工作台的 Vue 界面状态，嵌入并不依赖它。按此顺序阅读：
1. `../README.zh-CN.md`（“参考工作台 vs. 可嵌入无头核心”与“无头嵌入”两节）。
2. `locus-runtime/README.md` — `createRuntime`、`createWorkspace`、`OPFSWorkspace`、`worker-assets` 以及懒加载 Pyodide 机制（纯 Shell/VFS 留物 0 MB 启动）。
3. `locus-harness/README.md` — `createAgentSession`、`createModelClient`（SSE 流式）、`ToolPort`、宿主续期与连续 20 轮报错熔断事件。
4. `docs/RUNTIME-MODEL.md` 与 `docs/MODEL-PROTOCOL.md` — 任务绑定、协议原生回放与流式事件格式。
5. `docs/NETWORK-RUNTIME.md` — 仅当宿主需要有界 `curl`/MCP 请求或 `/fetch` 中继时阅读。
6. 若需对照具体胶水写法：只看 `locus-product/src/product/runtime-api.js`、`src/product/harness-api.js`、`src/tools.js` 和 `functions/proxy.js`。

### 路线 C：编写、打包或调试 `.locus` 能力包
1. `docs/EXTENSION-MODEL.md` — `Capability = Plugin（代码）+ Skill（知识）+ MCP（外部权限）`。
2. `docs/CAPABILITY-INSTALL.md` — `.locus` store-only ZIP 结构、`LOCUS.md` 封闭清单与导入校验规则。
3. `docs/CAPABILITY-AUTHORING.md` 与 `docs/C4-CAPABILITY-AUTHORING.md` — 编写链路与自构建安全边界。
4. `docs/DECISIONS.md`（`D10`、`D11`、`D13`、`D14`、`D15`）— Pyodide 原生 wheel ABI（`cp312` / `pyodide_2024_0_wasm32`）、第三方 wheel 规则与独立 MCP 能力包规范。
5. `locus-example-capabilities/README.md`（或 `README.zh-CN.md`）与 `capabilities/charts/`、`capabilities/word-docx/` 示例。

### 路线 D：修改任意 Locus 仓库源码（编码 Agent 必读）
1. **`docs/DECISIONS.md`（强制第一篇）** — 动手前先核对 `D1`–`D15+`，避免撞穿锁定边界或误删保留机制。
2. 目标仓库根目录的 `AGENTS.md` / `CLAUDE.md` 与 `README.md`。
3. 改动领域对应的 `docs/` 规范（例如改 Harness 读 `MODEL-PROTOCOL.md` + `CONTEXT-MANAGEMENT.md`；改 Runtime 读 `SECURITY-MODEL.md` + `LINUX-LIKE-VFS.md` + `NETWORK-RUNTIME.md`；改存储读 `PERSISTENCE.md`）。
4. `docs/TESTING.md` — 对抗测试风格与构建先行约束（`npm run build && npm test`）。

---

## 三、AI Agent 最容易踩偏的 5 条红线

1. **单一安全边界（`D1`、`D2`）**：Locus 只有一条安全边界——**“模型可控内容（命令、Python 代码、读入文件、工具输出）vs 宿主代码”**。Runtime / Harness / Product 同处一个 JS 环境，拆仓是模块化边界而非安全隔离边界。凭据可存在宿主任意层，但**严禁进入 VFS、Pyodide 内存、工具输出或对话历史**。
2. **禁止以“简化”名义删除 `D6` 保留机制**：`cloud_bash`、Skill 三层模型（`Definition` / `SourceStore` / `Instance` + 安装标记）、Skill 修改逐次确认（不设会话级授权）、按 provider 身份记录的图片能力门以及三仓契约版本协商，均已被 **`D6`** 显式锁定；未经所有者批准不得移除。
3. **禁止跨仓复制核心代码**：`locus-product` 只能通过 `src/product/runtime-api.js` 与 `src/product/harness-api.js` 消费锁定到永久 `main` SHA 的独立包，不得在 Product 内维护 Runtime 或 Harness 的重复实现。
4. **工具预算续期必须留在宿主控制面**：`renew_tool_budget`（每次 `+64` 轮、过去 10 轮全错即拒、连续 20 轮全错强制暂停）严格由 **Harness 宿主层**执行，绝不放进沙箱，且续期调用本身绝不能清零 `consecutiveErrors`。
5. **能写出代码 ≠ 能自动安装信任（`D10`、`D14`）**：模型可以在工作区写出并打包 `.locus`，但导入安装必须是人类在 UI 上的显式点击，严禁增加任何由模型自动触发的静默安装路径。

---

## 四、四仓职责边界速查

| 仓库 | 负责范围 | 严禁包含 |
| :--- | :--- | :--- |
| **`boccchi2993/locus-runtime`** | VFS、工作区适配器、Shell、Pyodide Worker、Grep Worker、`NetworkRuntime`、MCP 客户端 | Vue、模型协议、对话历史、产品界面状态 |
| **`boccchi2993/locus-harness`** | `AgentSession`、`TaskRunner`、`ModelClient`/适配器（SSE）、审批控制器、`CapabilityManager`、`ToolBudget` | DOM、Vue、VFS/Pyodide 实现、具体 OPFS/IDB 存储 |
| **`boccchi2993/locus-product`** | Vue 参考工作台、持久化接线、`.locus` 解析与导入 UI、官方能力目录、Cloudflare `/proxy` 与 `/fetch` | 重复的 Runtime/Harness 内核；任何针对特定外部服务的硬编码特例（`D15`） |
| **`boccchi2993/locus-example-capabilities`** | 官方 `.locus` 能力包、`catalog.json`、`locus_capability_sdk`、`vendor/wheels/` | Product 运行时或界面代码 |

---

## 五、编码 Agent 提交前自检清单

- [ ] 已对照 `docs/DECISIONS.md`，确认未违背 `D1`–`D15+` 任何锁定决定。
- [ ] 已按 **`D8`** 给新增约束归类（*A 安全边界配对抗测试* / *B 模块化或跨 Agent 契约* / *C 工程洁癖应删除*）。
- [ ] 已确认该不变量由哪篇现行 `docs/` 文档负责，并在同一提交中同步更新文档。
- [ ] 已按顺序跑通 `npm run build` → `npm test`（以及受影响范围的浏览器门禁）。
