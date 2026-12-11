# Locus

**Every browser tab is a zero-cost Agent sandbox.**

[Live Reference Workbench](https://locus-browser-agent-runtime.pages.dev) · [中文文档 (README.zh-CN)](README.zh-CN.md) · [For AI Agents: Full Technical Brief & Reading Guide](docs/AGENT-READING-GUIDE.md) · [Documentation Home](docs/README.md) · [Apache-2.0](LICENSE) · [Economics & Benchmarks](docs/ECONOMICS-AND-BENCHMARKS.md)

Stop paying per-second cloud container bills for free and low-tier users—and stop limiting web AI assistants, companions, and game characters to plain-text chat bubbles.

Locus is a **zero-install, browser-native execution sandbox and agent harness** built as framework-free ES modules (`locus-runtime` + `locus-harness`), paired with a live reference workbench (`locus-product`). It gives any web AI agent a real local workspace—a Linux-like virtual filesystem, bounded shell, hash-verified Pyodide Python runtime, bounded HTTP/MCP client, and explicit permission gates—running directly inside the user's browser tab with **zero backend sandbox servers**.

---

## Why Locus? Two Concrete Problems It Solves

### 1. Offload cloud sandbox costs for free & low-ARPU users
Cloud micro-VMs (Firecracker, Docker, managed sandboxes) make sense for high-ARPU coding agents, not for millions of free or low-tier web users running everyday file, table, chart, and text tasks. Locus pushes lightweight execution to the client browser:
- **Shell/VFS without Pyodide downloads**: Pure shell and VFS operations (`ls`, `cat`, `grep`, `sed`, writing HTML/SVG/Markdown artifacts) require **0 MB of additional Pyodide bootstrap downloads**; application code and requested assets are separate.
- **On-demand Python**: A SHA-256-verified Pyodide runtime (`pandas`, `numpy`, plus offline capability wheels like `python-docx`, `openpyxl`, `pypdf`) boots lazily only when Python is actually executed.
- **Data stays local**: Uploaded files, mounted folders, and durable `/home/locus` state live in the browser profile (OPFS + IndexedDB), never on a remote execution server.

### 2. Zero-infra, zero-friction sandbox layer for startups & web AI apps
If you are building a consumer AI product—an AI companion, an interactive fiction / roleplay web game, a vertical SaaS helper, or a document tool—storing chat history in the cloud is cheap, but plain text alone cannot produce real deliverable files. Spinning up cloud containers per user kills unit economics, and asking users to install local binaries kills conversion.

By embedding `locus-runtime` + `locus-harness` headlessly into your web app:
- **Give AI characters real hands**: An AI companion or NPC in a web game can actually typeset a downloadable love letter (`.docx` or styled HTML), compose a real playable `.mid` melody in Python, sketch an SVG map or card, or maintain a structured notebook in OPFS—producing real artifacts instead of stopping at text-only replies.
- **Zero user mental overhead**: Your host app supplies the model proxy and pre-mounted capabilities silently. End users never see API keys, terminal prompts, or installation dialogs unless you choose to expose them.

| Dimension | Cloud Micro-VM Sandbox | Locus (Browser-Native Sandbox) |
| :--- | :--- | :--- |
| **Per-user compute cost** | Metered per second / per container | **$0** (runs in the user's browser tab) |
| **Cold start** | Container boot + network round-trip | No additional Pyodide download for Shell/VFS; lazy Pyodide on first Python call |
| **User setup** | None (server-hosted) | **Zero install** (works in standard desktop/mobile browsers) |
| **Privacy / locality** | User files uploaded to remote container | **Local-first** (OPFS / File System Access API stay on-device) |
| **Security boundary** | Remote VM isolation | **Explicit Model-vs-Host boundary** (no-network CSP Python worker, approval gates, host-held credentials) |
| **Best fit** | Heavy Linux builds, native binaries, multi-GB workloads | **Everyday light agent work**: docs, spreadsheets, charts, HTML/SVG/MIDI artifacts, structured web/MCP tasks |

---

## Reference Workbench vs. Embeddable Core

The live link above ([locus-browser-agent-runtime.pages.dev](https://locus-browser-agent-runtime.pages.dev)) is the **Reference Workbench** (`locus-product`)—a bring-your-own-key web app for inspecting, testing, and authoring capabilities in the open.

Underneath it, Locus is split into **four independent repositories** so you can embed only the headless core without taking Vue or workbench UI state:

| Repository | Role | UI / Framework Dependency |
| :--- | :--- | :--- |
| **[locus-runtime](https://github.com/boccchi2993/locus-runtime)** | Browser execution substrate: Linux-like VFS, OPFS/LocalDirectory adapters, bounded shell, strict-CSP Pyodide Python worker, grep worker, bounded HTTP & MCP client | **None** (pure ESM + string worker assets) |
| **[locus-harness](https://github.com/boccchi2993/locus-harness)** | Agent orchestration: `AgentSession`, native SSE streaming (`OpenAI Chat`, `OpenAI Responses`, `Anthropic Messages`), provider-native replay, approval controller, capability composition, host-managed tool budget renewal & 20-error circuit breaker | **None** (pure ESM; injected `ToolPort` & storage ports) |
| **[locus-product](https://github.com/boccchi2993/locus-product)** *(this repo)* | Reference Workbench: Vue 3 UI, IndexedDB/OPFS persistence, `.locus` package import/review UI, official capability catalog, Cloudflare Pages `/proxy` & `/fetch` edge relays | Vue 3 + Vite + Cloudflare Pages |
| **[locus-example-capabilities](https://github.com/boccchi2993/locus-example-capabilities)** | Official `.locus` capability packages (`word-docx`, `excel-openpyxl`, `pdf-tools`, `charts`, `deepseek-web`, `capability-authoring`) + `locus_capability_sdk` + public `catalog.json` | Pure Python / `.locus` ZIP packages |

---

## What Works Today

- **Native SSE streaming & clean cancellation**: Incremental text, reasoning, and tool-call streaming across OpenAI Chat Completions, OpenAI Responses, and Anthropic Messages, relayed without whole-body buffering through Cloudflare Pages Functions (`/proxy`).
- **One-click official capability catalog**: Install deterministic `.locus` packages (`Word Documents`, `Excel Workbooks`, `PDF Tools`, `Charts`, `Capability Authoring`, `DeepSeek Web`) with SHA-256 verification and explicit human review before activation.
- **Self-hosted capability authoring**: Install `capability-authoring` and ask Locus to design, test, and package a brand-new `.locus` capability directly inside the browser—then inspect and import it through the same explicit trust gate as any third-party package.
- **Host-controlled tool budgets & error circuit breaker**: Tasks start with 128 business tool calls; models can request `+64` extensions through the host-owned `renew_tool_budget` tool only when recent calls are not all failing, while 20 consecutive business-tool failures trigger an automatic pause.
- **Explicit permission & credential boundaries**:
  - **Single honest security boundary** (see [DECISIONS.md D1](docs/DECISIONS.md#d1)): Model-controlled inputs/code/outputs vs. Host code.
  - **No-network Python**: Untrusted Python executes inside a strict-CSP `srcdoc` worker (`connect-src 'none'`) verified by request-counter tests.
  - **Host-held credentials**: The credential policy excludes API keys and MCP tokens from VFS, Pyodide memory, tool outputs, and conversation history; existing canary tests check covered model-visible sinks; credential variables are substituted by the host only when target origin/prefix bindings match.
  - **Standalone MCP packages**: External integrations (such as read-only GitHub MCP) ship as installable `.locus` packages rather than hardcoded product special cases.

---

## Try the Reference Workbench in 60 Seconds

1. Open **[locus-browser-agent-runtime.pages.dev](https://locus-browser-agent-runtime.pages.dev)**.
2. Open **Settings**, pick a provider preset (**DeepSeek**, **OpenAI**, **Anthropic**, or **Custom**), enter your API key, and click **Test connection**.
3. Pick a starter card on the home screen (Word report, Excel workbook, or SVG chart) or open the **Official Capabilities** catalog in Settings. Review the package summary in the import dialog and confirm.
4. Send the prompt, watch the streaming tool execution in real time, and download the generated file from **Artifacts**—or click **+** to upload local files / mount a local folder.

---

## Embed Headlessly in Your Own Web App

Install the headless packages in your existing bundled frontend:

```bash
npm install locus-runtime @guanhua097/locus-harness
```

**Release status:** these are the approved npm names. Public-registry installation has not yet been verified for this documentation revision; run this command after both releases are available. For prerelease evaluation, use the release owner's candidate tarballs. The repository remains named `locus-harness`; its npm package/import is `@guanhua097/locus-harness`.

Save the module below as `headless.js` and import it from your frontend entry. Its asynchronous `main()` entry supports an `es2020` build target without top-level await. Serve over HTTPS or localhost in a browser with OPFS. Your same-origin `POST /api/chat` must accept OpenAI Chat Completions JSON (including `messages`, `tools`, `model`, and `stream`) and return compatible JSON or unbuffered SSE. The host backend authenticates the user, validates the model alias and tool schema, and attaches its provider key. An endpoint with another wire format needs an explicit request/response adapter. `/api/chat` is a host endpoint, not a route supplied by these packages.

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

This is a single-task, text-file example: it allocates a unique `note-<UUID>.md` path for each task in a dedicated OPFS directory, requires that file to exist after completion, and returns `{ path, text }`. Conversation history stays in memory. Use host-selected per-user directories and your own persistence ports for longer-lived sessions. `onDelta` receives model SSE events; `onEvent` receives agent lifecycle and tool events. Pass an `AbortSignal` to cancel; completed filesystem writes remain. Shell/VFS work starts without downloading Pyodide; Python is lazy and requires the worker CSP and bootstrap assets described in the [Runtime README](https://github.com/boccchi2993/locus-runtime#deployment-notes-csp-assets).

---

## Documentation & Reading Order

- **Are you an AI agent reading this repository?** Start with **[docs/AGENT-READING-GUIDE.md](docs/AGENT-READING-GUIDE.md)** for the full technical brief, design rationale, product scenarios, exact task-routed reading order, and locked invariants.
- **Humans & Contributors**: Browse the curated **[Documentation Home](docs/README.md)**, or jump straight to:
  - [Architecture Overview](docs/ARCHITECTURE.md) — layer boundaries, 4 substrate capabilities, and core-vs-product split
  - [Security & Authority Model](docs/SECURITY-MODEL.md) — authority vs. approval, trust zones, and explicit non-claims
  - [Architecture Decisions (DECISIONS.md)](docs/DECISIONS.md) — authoritative ADR ledger (`D1`–`D15+`)
  - [Capability Install & `.locus` Format](docs/CAPABILITY-INSTALL.md) — deterministic packages, import confirmation, and persistence
  - [Capability Authoring & Self-Hosting](docs/CAPABILITY-AUTHORING.md) — building and testing new capabilities
  - [Model Protocol & Streaming](docs/MODEL-PROTOCOL.md) — provider-native replay, SSE streaming, and budgets
  - [Network Runtime](docs/NETWORK-RUNTIME.md) — bounded HTTP, `/fetch` relay, SSRF guardrails, and write approvals
  - [Testing & Browser Gates](docs/TESTING.md) — adversarial proof and headless Chrome verification
  - [Roadmap](docs/ROADMAP.md) — what is shipped and what comes next

---

## Local Development

Requires **Node.js 22+**. Browser gates require Chrome/Chromium.

```bash
npm ci
npm run build                  # required before tests (some gates inspect dist/)
npm test                       # Node unit suites
node tests/run-browser-gates.cjs
```

To run the local Cloudflare Pages preview (including `/proxy` and `/fetch` Functions):

```bash
npm run dev
```

---

## License

Apache-2.0 — see [LICENSE](LICENSE).
