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

If you only want the browser sandbox inside your own frontend (zero Vue, zero workbench chrome):

```js
import { createRuntime, createWorkspace, createMemoryWorkspace } from 'locus-runtime';
import { OPFSWorkspace } from 'locus-runtime/workspace';
import { PY_WORKER_SOURCE, GREP_WORKER_SOURCE } from 'locus-runtime/worker-assets';

const runtime = await createRuntime({
  workerAssets: {
    pyWorkerSource: PY_WORKER_SOURCE,
    grepWorkerSource: GREP_WORKER_SOURCE,
  },
});

const session = runtime.createSession();
const vfs = createWorkspace();

// Mount durable OPFS per user/character or lightweight in-memory workspace
const root = await navigator.storage.getDirectory();
const deskDir = await root.getDirectoryHandle('agent-desk', { create: true });
vfs.mount('/home/locus', new OPFSWorkspace(deskDir, { name: 'desk' }), 'read-write');
vfs.mount('/mnt/download', createMemoryWorkspace({ name: 'artifacts' }), 'read-write');

// Shell execution requires no additional Pyodide download
const out = await session.execute({
  kind: 'shell',
  input: 'echo "# Keepsake Letter" > /mnt/download/letter.md && ls /mnt/download',
  context: { filesystem: vfs },
});
```

Pair `locus-runtime` with `createAgentSession` and `createModelClient` from **[locus-harness](https://github.com/boccchi2993/locus-harness)** to wire your app's existing model proxy and stream structured agent events directly into your own UI.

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
