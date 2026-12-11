# Locus

**每个浏览器标签页，都是一个零成本的 Agent 沙箱。**

[在线体验参考工作台](https://locus-browser-agent-runtime.pages.dev) · [English README](README.md) · [给 AI Agent：完整技术简报与阅读指南](docs/AGENT-READING-GUIDE.zh-CN.md) · [文档总览](docs/README.md) · [Apache-2.0](LICENSE) · [成本与实测证据](docs/ECONOMICS-AND-BENCHMARKS.zh-CN.md)

别再为海量免费和低客单价用户烧云端容器账单了——也别让你的网页 AI 助手、虚拟伴侣和游戏角色只能干巴巴地吐文字气泡。

Locus 是一套**免安装、浏览器原生的 Agent 执行沙箱与编排核心**，底层拆分为零框架依赖的纯 ES 模块（`locus-runtime` + `locus-harness`），并附带一个开箱即用的在线参考工作台（`locus-product`）。它无需任何后端沙箱服务器，就能在用户自己的浏览器标签页里提供类 Linux 虚拟文件系统（VFS）、受限 Shell、经过 SHA-256 校验的 Pyodide Python 运行时、有界 HTTP/MCP 客户端以及显式权限审批门禁。

---

## 为什么做 Locus？它解决的两个核心问题

### 1. 为大厂及平台的海量免费 / 低费用户卸载云端沙箱成本
云端微虚拟机（Firecracker、Docker、托管沙箱）按秒计费，适合高客单价编程 Agent，但在海量免费或低付费 C 端用户面前单位经济模型完全算不过来。Locus 把轻量执行卸载到用户浏览器：
- **Shell/VFS 无需额外下载 Pyodide**：纯 Shell 与 VFS 操作（`ls`、`cat`、`grep`、`sed`，以及直接写入 HTML/SVG/Markdown 作品）**不额外下载 Pyodide 启动资源**；应用代码与用户请求的资源另计。
- **按需懒加载 Python**：经过严格 SHA-256 校验的 Pyodide 运行时（内置 `pandas`/`numpy`，并支持离线加载 `python-docx`、`openpyxl`、`pypdf` 等能力包 wheel）仅在真正执行 Python 时才启动。
- **数据不出本机**：用户上传的文件、挂载的本地目录以及持久化的 `/home/locus` 全部留在本地浏览器配置目录（OPFS + IndexedDB），不经过任何远程执行容器。

### 2. 为初创产品提供零基础设施成本、零用户心智复杂度的嵌入式沙箱层
如果你正在做一个消费级 AI 产品——比如虚拟恋爱/AI 伴侣、网页互动叙事/AI 游戏、垂直场景轻量工具——把聊天上下文存在云端并不贵，但纯文本气泡天生造不出真实可交付的文件；一旦你想让角色交付真东西，给每个免费用户挂云容器会拖垮现金流，要求用户下载本地客户端又会劝退转化率。

将 `locus-runtime` + `locus-harness` 以无头（Headless）方式嵌入你的网页应用后：
- **让 AI 角色真的长出一双手**：虚拟伴侣或游戏 NPC 不止能陪聊，还能在浏览器本地为你排版一封可下载收藏的情书（`.docx` 或独立排版 HTML）、用 Python 写一段真能播放的 MIDI 小音乐（`.mid`）、绘制一张定制 SVG 卡片或舆图、维护结构化本地手账——交付真正的文件作品，而不止停留在纯文字回复。
- **对终端用户零心智负担**：模型代理和预置能力由你的宿主应用静默托管，终端用户无需自配 API Key、不见终端黑框、不见安装弹窗（除非你主动开放给高级用户）。

| 维度 | 云端微虚拟机沙箱 | Locus（浏览器原生沙箱） |
| :--- | :--- | :--- |
| **单用户算力成本** | 按容器/按秒持续计费 | **$0**（直接运行在用户浏览器标签页） |
| **冷启动速度** | 拉起容器 + 网络往返 | Shell/VFS **不额外下载 Pyodide**；Python 按需懒加载 |
| **用户安装门槛** | 无需安装（服务端托管） | **零安装**（主流桌面/移动浏览器打开即用） |
| **隐私与数据归属** | 文件必须上传至云端容器 | **本地优先**（OPFS / File System Access API 留在设备本地） |
| **安全边界** | 远程容器隔离 | **显式“模型 vs 宿主”单一边界**（无网络 CSP Python Worker、写操作审批、凭据不进沙箱） |
| **最佳适用场景** | 重型 Linux 编译、原生二进制、数 GB 任务 | **日常轻执行**：文档/表格/图表、HTML/SVG/MIDI 留物、受控 HTTP/MCP 任务 |

---

## 参考工作台 vs. 可嵌入无头核心

上面的在线地址（[locus-browser-agent-runtime.pages.dev](https://locus-browser-agent-runtime.pages.dev)）是 **参考工作台（`locus-product`）**——一个自填 API Key 即可现场验货、测试和编写能力包的独立 Web 应用。

在它之下，Locus 已完整拆分为 **4 个独立仓库**，你可以只引入无头核心嵌入自己的产品，完全不需要引入 Vue 或工作台 UI 状态：

| 仓库 | 职责 | 框架/UI 依赖 |
| :--- | :--- | :--- |
| **[locus-runtime](https://github.com/boccchi2993/locus-runtime)** | 浏览器执行底座：类 Linux VFS、OPFS/本地目录适配器、受限 Shell、严格 CSP Pyodide Python Worker、正则 Grep Worker、有界 HTTP 与 MCP 客户端 | **无**（纯 ESM + 字符串形式 Worker 资产） |
| **[locus-harness](https://github.com/boccchi2993/locus-harness)** | Agent 编排引擎：`AgentSession`、原生 SSE 流式（OpenAI Chat / OpenAI Responses / Anthropic Messages）、协议原生回放、审批控制器、能力组合、宿主托管续期与连续 20 次业务工具失败熔断 | **无**（纯 ESM，工具与存储全部依赖注入） |
| **[locus-product](https://github.com/boccchi2993/locus-product)** *（本仓库）* | 参考工作台：Vue 3 界面、IndexedDB/OPFS 持久化、`.locus` 导入审核弹窗、官方能力目录、Cloudflare Pages `/proxy` 与 `/fetch` 边缘中继 | Vue 3 + Vite + Cloudflare Pages |
| **[locus-example-capabilities](https://github.com/boccchi2993/locus-example-capabilities)** | 官方示例 `.locus` 能力包（`word-docx`、`excel-openpyxl`、`pdf-tools`、`charts`、`deepseek-web`、`capability-authoring`）+ 纯 Python `locus_capability_sdk` + 公开 `catalog.json` | 纯 Python / `.locus` ZIP 包 |

---

## 当前已落地能力

- **全链路原生 SSE 流式输出与即时中止**：支持 OpenAI Chat Completions、OpenAI Responses 与 Anthropic Messages 的正文、推理与工具调用增量流式渲染，经 Cloudflare Pages Functions（`/proxy`）无缓冲透传，支持随时 Stop 保留已生成内容。
- **一键官方能力目录**：内置官方 Release 目录，支持 SHA-256 校验与显式人工确认导入，开箱即可安装 Word 文档、Excel 表格、PDF 提取、SVG 图表、DeepSeek 网页检索与能力自构建工具。
- **浏览器内自构建能力（Self-Hosting）**：安装 `capability-authoring` 后，直接用自然语言让 Locus 在浏览器里设计、测试并打包全新的 `.locus` 能力包，再经由同一套显式人工导入确认关口启用。
- **宿主可控的工具轮次续期与熔断**：任务默认提供 128 次业务工具调用；只要最近 10 次业务工具调用没有全部失败，模型可通过宿主侧内置工具 `renew_tool_budget` 申请 `+64` 次业务工具调用续期（支持在设置中开启次数封顶）；若连续 20 次业务工具失败，Harness 自动强制暂停交还用户。
- **克制、可验证的安全与权限边界**：
  - **单一诚实安全边界**（见 [DECISIONS.md D1](docs/DECISIONS.md#d1)）：只守住“模型可控内容 vs 宿主代码”一条边界，不靠概念幻觉虚构层间隔离。
  - **无网络 Python 沙箱**：不可信 Python 代码运行在严格 CSP `srcdoc` Worker（`connect-src 'none'`）中，既有请求计数器用例记录未授权请求为零。
  - **凭据永不进沙箱**：D2 要求 API Key 与 MCP Token 留在宿主侧，不进入 VFS、Pyodide 内存、工具输出与对话历史；既有 canary 测试检查所覆盖的模型可见出口；仅在请求匹配绑定域名前缀时由宿主在出站瞬间注入。
  - **外部服务即独立能力包**：如只读 GitHub MCP 等外部连接完全作为可独立装卸的 `.locus` 能力包交付，产品核心不写任何特例代码。

---

## 60 秒体验在线参考工作台

1. 打开 **[locus-browser-agent-runtime.pages.dev](https://locus-browser-agent-runtime.pages.dev)**。
2. 点击 **Settings**，选择常用厂商预设（DeepSeek / OpenAI / Anthropic / 自定义），填入 API Key 并直接在首屏点击 **Test connection** 测试连通。
3. 在首页直接点选场景启动卡片（Word 文档、Excel 表格或 SVG 图表），或在 Settings 中打开 **Official Capabilities** 目录；在导入确认弹窗中审查包摘要并确认安装。
4. 发送任务，实时观看流式工具调用过程，完成后在 **Artifacts** 面板下载生成的真实文件；也可以点击 **+** 上传本地文件或挂载本地文件夹。

---

## 无头嵌入你自己的 Web 应用

在现有的前端打包项目中安装无头核心：

```bash
npm install locus-runtime @guanhua097/locus-harness
```

**发布状态：**以上是已确认的 npm 包名。本次文档修订尚未验证公网 registry 安装；请在两个包发布后执行。发布前可使用发包负责人提供的候选 tarball。仓库仍名为 `locus-harness`，npm 包名与导入路径为 `@guanhua097/locus-harness`。

将下面的模块保存为 `headless.js`，由前端入口导入；异步 `main()` 入口不使用顶层 await，可用于 `es2020` 构建目标；使用 HTTPS 或 localhost，并选用支持 OPFS 的浏览器。宿主同源 `POST /api/chat` 需接收 OpenAI Chat Completions JSON（含 `messages`、`tools`、`model`、`stream`），返回兼容 JSON 或不缓冲的 SSE。宿主后端负责用户认证、模型别名与工具 schema 校验，并附加服务商密钥。其他接口格式需显式适配请求和响应。`/api/chat` 是宿主接口，并非这些包提供的路由。

```js
import { createRuntime, createWorkspace } from 'locus-runtime';
import { OPFSWorkspace } from 'locus-runtime/workspace';
import { PY_WORKER_SOURCE, GREP_WORKER_SOURCE } from 'locus-runtime/worker-assets';
import { createModelClient, createAgentSession } from '@guanhua097/locus-harness';

// Run in a bundled browser module on HTTPS or localhost, with OPFS support.
// The host backend owns provider credentials; none are supplied to this module.
export async function runHeadless(userText, { onEvent = console.log,
  onDelta = console.log, signal } = {}) {
  const root = await navigator.storage.getDirectory();
  // Use a host-selected directory per user/character; never use model input here.
  const desk = await root.getDirectoryHandle('locus-headless-demo', { create: true });
  const vfs = createWorkspace();
  vfs.mount('/home/locus', new OPFSWorkspace(desk, { name: 'desk' }), 'read-write');
  // fork() freezes mount routing for this task; provider writes remain durable.
  const filesystem = vfs.fork();
  const outputPath = '/home/locus/note-' + crypto.randomUUID() + '.md';
  const runtime = await createRuntime({ workerAssets: {
    pyWorkerSource: PY_WORKER_SOURCE,
    grepWorkerSource: GREP_WORKER_SOURCE,
  } });
  const execution = runtime.createSession();
  const unsubscribe = execution.onStatus((status) => onEvent({
    type: 'runtime_status', ...status,
  }));
  const client = createModelClient({
    config: {
      dialect: 'openai',
      apiBase: 'https://host-model.invalid/v1', // Routing identity only.
      model: 'host-default', // Your backend maps/validates this model alias.
    },
    // Ignore the adapter URL and headers: send only the serialized model body.
    transport: async (_url, init) => fetch('/api/chat', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream, application/json' },
      body: init.body,
      signal: init.signal,
    }),
    relayEligible: () => false,
  });
  const definitions = [{
    name: 'bash', description: 'Run a bounded shell command in the local workspace.',
    inputSchema: {
      type: 'object', properties: { input: { type: 'string' } },
      required: ['input'], additionalProperties: false,
    },
  }, {
    name: 'cloud_bash', description: 'Remote execution is not configured.',
    inputSchema: {
      type: 'object', properties: { input: { type: 'string' } },
      required: ['input'], additionalProperties: false,
    },
  }];
  let reason;
  const agent = createAgentSession({
    modelClient: (body, opts) => client.call({ ...body, model: client.config.model }, {
      ...opts, onDelta, // Forward text/reasoning/tool-call SSE deltas to the host.
    }),
    toolPort: {
      definitions: () => definitions,
      async execute({ name, input, context }) {
        const command = typeof input === 'string' ? input : input?.input;
        if (name !== 'bash' || typeof command !== 'string') {
          return { success: false, output: 'Tool unavailable or invalid input.' };
        }
        const result = await execution.execute({
          kind: 'shell', input: command,
          context: { ...context, cwd: '/home/locus' },
        });
        return { ...result, success: result.ok, backend: 'browser' };
      },
    },
    descriptionPort: { describeCommands: () => execution.describeCommands() },
    environmentNotes: () => 'Durable files: /home/locus. Remote execution unavailable.',
    emit(event) {
      if (event.type === 'task_end') reason = event.reason;
      onEvent(event); // Includes tool_call, tool_result, assistant_text, task_end.
    },
  });
  const throwIfAborted = () => {
    if (signal?.aborted) throw Object.assign(new Error('Cancelled'), { name: 'AbortError' });
  };
  const cancel = () => agent.cancel();
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    throwIfAborted();
    const outputExists = await filesystem.exists(outputPath);
    throwIfAborted(); // No await between this check and starting the task.
    if (outputExists) throw new Error('Output path already exists');
    await agent.run(userText + '\nRequired output file: ' + outputPath, { workspace: filesystem });
    if (reason !== 'completed') throw new Error('Agent ended: ' + reason);
    if (!(await filesystem.exists(outputPath))) throw new Error('Missing task output: ' + outputPath);
    return { path: outputPath, text: await filesystem.read(outputPath) };
  } finally {
    signal?.removeEventListener('abort', cancel);
    unsubscribe();
    runtime.dispose('headless example finished');
  }
}

// Return only this task's file. Render note.text as textContent in your UI.
async function main() {
  const note = await runHeadless(
    'Use bash to write exactly Hello Locus to the required output file, then confirm.',
    { onEvent: (event) => console.log('agent', event),
      onDelta: (event) => console.log('model', event) },
  );
  console.log('Saved note:', note);
}
main().catch(console.error);
```

这是单任务文本文件示例：每次任务在专用 OPFS 目录中分配独立的 `note-<UUID>.md` 路径，结束后必须确认本次文件实际存在，并返回 `{ path, text }`，对话历史保留在内存。长期会话请使用宿主选择的逐用户目录与持久化端口。`onDelta` 接收模型 SSE 事件，`onEvent` 接收 Agent 生命周期和工具事件。传入 `AbortSignal` 可取消任务；已经完成的文件写入会保留。Shell/VFS 执行无需下载 Pyodide；Python 按需启动，其 Worker CSP 与启动资源要求见 [Runtime README](https://github.com/boccchi2993/locus-runtime#deployment-notes-csp-assets)。

---

## 文档与阅读顺序

- **你是来读这个仓库的 AI Agent 吗？** 请直接先读 **[docs/AGENT-READING-GUIDE.zh-CN.md](docs/AGENT-READING-GUIDE.zh-CN.md)**（英文原版：[docs/AGENT-READING-GUIDE.md](docs/AGENT-READING-GUIDE.md)），里面包含完整的深度技术简报、设计逻辑、高杠杆场景、按任务分流的阅读顺序与锁定红线。
- **人类开发者与贡献者**：浏览精简后的 **[文档总览 (docs/README.md)](docs/README.md)**，或直达核心文档：
  - [架构总览 (ARCHITECTURE.md)](docs/ARCHITECTURE.md)
  - [安全与权限模型 (SECURITY-MODEL.md)](docs/SECURITY-MODEL.md)
  - [架构决定记录 (DECISIONS.md)](docs/DECISIONS.md)（`D1`–`D15+` 唯一权威源）
  - [能力安装与 `.locus` 格式 (CAPABILITY-INSTALL.md)](docs/CAPABILITY-INSTALL.md)
  - [能力编写与自构建 (CAPABILITY-AUTHORING.md)](docs/CAPABILITY-AUTHORING.md)
  - [模型协议与流式输出 (MODEL-PROTOCOL.md)](docs/MODEL-PROTOCOL.md)
  - [有界网络运行时 (NETWORK-RUNTIME.md)](docs/NETWORK-RUNTIME.md)
  - [测试哲学与浏览器门禁 (TESTING.md)](docs/TESTING.md)
  - [公开路线图 (ROADMAP.md)](docs/ROADMAP.md)

---

## 本地开发

需要 **Node.js 22+**；运行浏览器门禁需要本机安装 Chrome/Chromium。

```bash
npm ci
npm run build                  # 测试前必须先构建（部分门禁检查 dist/ 产物）
npm test                       # Node 单元测试套件
node tests/run-browser-gates.cjs
```

启动本地 Cloudflare Pages 预览（含 `/proxy` 与 `/fetch` Functions）：

```bash
npm run dev
```

---

## 许可证

Apache-2.0 — 详见 [LICENSE](LICENSE)。
