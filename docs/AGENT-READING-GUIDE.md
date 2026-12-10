# Agent Reading Guide — How to Read Locus Docs Without Wasting Context

[中文版 (AGENT-READING-GUIDE.zh-CN.md)](AGENT-READING-GUIDE.zh-CN.md) · [Back to README](../README.md) · [Documentation Home](README.md)

If you are an AI agent (coding assistant, architecture reviewer, integration agent, or researcher) reading this repository, **do not scan `docs/` alphabetically and do not read `docs/archive/` unless you are explicitly auditing history.**

Follow the authority hierarchy and task-routed reading order below.

---

## 1. Source-of-Truth Hierarchy (Resolve Conflicts Strictly in This Order)

When two files disagree, trust the higher level and treat the lower level as documentation drift:

1. **Executable code & tests on `main`** across the four repositories (`locus-runtime`, `locus-harness`, `locus-product`, `locus-example-capabilities`).
2. **`docs/DECISIONS.md` (`D1`–`D15+`)** — the single authoritative ledger of architectural decisions shared across all repos. Never override a locked decision without explicit owner approval.
3. **Living normative specs in `docs/*.md`** (`ARCHITECTURE.md`, `SECURITY-MODEL.md`, `RUNTIME-MODEL.md`, `MODEL-PROTOCOL.md`, `NETWORK-RUNTIME.md`, `CAPABILITY-INSTALL.md`, etc.).
4. **`docs/archive/`** — historical split logs (`M0`–`M4`), old handoffs, and point-in-time audits. **Never treat anything in `docs/archive/` as current state.**

---

## 2. Task-Routed Reading Order (Pick Your Track)

### Track A: Evaluating Locus / Explaining Architecture (5-minute fast path)
Read in this exact order, then stop unless asked to go deeper:
1. `../README.md` — positioning (cloud-container offloading + zero-infra embeddable browser sandbox) and 4-repo split.
2. `docs/ARCHITECTURE.md` — 4 substrate categories, layer boundaries, and `AgentSession` event model.
3. `docs/SECURITY-MODEL.md` — authority vs. approval, no-network CSP Python, and explicit non-claims.
4. `docs/DECISIONS.md` — skim headings `D1`–`D15+` (especially `D1`, `D2`, `D4`, `D6`, `D8`, `D10`, `D15`).
5. `docs/ROADMAP.md` — what is shipped vs. planned.

### Track B: Embedding Locus Headlessly into Another Web App or AI Game
**Do NOT read `locus-product/src/ui/store.js` (~3,800 lines) first**—it is the reference workbench UI state, not a dependency for embedding. Read in this order:
1. `../README.md` (Section: *Reference Workbench vs. Embeddable Core* & *Embed Headlessly*).
2. `locus-runtime/README.md` — `createRuntime`, `createWorkspace`, `OPFSWorkspace`, `worker-assets`, and lazy Pyodide behavior (0 MB for pure Shell/VFS tasks).
3. `locus-harness/README.md` — `createAgentSession`, `createModelClient` (SSE streaming), `ToolPort`, and `renew_tool_budget` / 20-error pause events.
4. `docs/RUNTIME-MODEL.md` & `docs/MODEL-PROTOCOL.md` — task binding, provider-native replay, and streaming events.
5. `docs/NETWORK-RUNTIME.md` — only if your host needs bounded `curl`/MCP requests or a `/fetch` relay.
6. Only if you need concrete wiring reference: inspect `locus-product/src/product/runtime-api.js`, `src/product/harness-api.js`, `src/tools.js`, and `functions/proxy.js`.

### Track C: Authoring or Debugging a `.locus` Capability Package
1. `docs/EXTENSION-MODEL.md` — `Capability = Plugin (code) + Skill (knowledge) + MCP (authority)`.
2. `docs/CAPABILITY-INSTALL.md` — `.locus` store-only ZIP structure, `LOCUS.md` closed manifest, and import verification rules.
3. `docs/CAPABILITY-AUTHORING.md` & `docs/C4-CAPABILITY-AUTHORING.md` — authoring flow and self-hosting security boundary.
4. `docs/DECISIONS.md` (`D10`, `D11`, `D13`, `D14`, `D15`) — wheel ABI (`cp312` / `pyodide_2024_0_wasm32`), third-party wheel rules, and standalone MCP packages.
5. `locus-example-capabilities/README.md` and `capabilities/charts/` (or `capabilities/word-docx/`) for a live reference package.

### Track D: Modifying Code in Any Locus Repository (Mandatory for Coding Agents)
1. **`docs/DECISIONS.md` (mandatory first read)** — check `D1`–`D15+` before touching any boundary or deleting any "unused-looking" abstraction.
2. Target repository's `AGENTS.md` / `CLAUDE.md` and `README.md`.
3. Relevant spec in `docs/` (for example: `MODEL-PROTOCOL.md` + `CONTEXT-MANAGEMENT.md` for Harness changes; `SECURITY-MODEL.md` + `LINUX-LIKE-VFS.md` + `NETWORK-RUNTIME.md` for Runtime changes; `PERSISTENCE.md` for storage changes).
4. `docs/TESTING.md` — adversarial proof style and build-before-test requirements (`npm run build && npm test`).

---

## 3. Five Invariants Agents Frequently Misunderstand

1. **Single Security Boundary (`D1`, `D2`)**: Locus enforces **one** security boundary—**Model-controlled inputs/code/outputs vs. Host code**. Runtime, Harness, and Product share one JS realm; their split is a modularity boundary, not an isolation boundary. Credentials may live in host code but must **never** enter VFS, Pyodide memory, tool outputs, or conversation history.
2. **Do Not "Simplify Away" `D6` Mechanisms**: `cloud_bash`, the 3-layer Skill model (`Definition` / `SourceStore` / `Instance` + install markers), per-mutation Skill confirmation (no session grant), the provider-scoped image capability gate, and 3-repo contract negotiation are explicitly locked by **`D6`**. Do not remove them as "over-engineering" without owner approval.
3. **Zero Core Duplication**: `locus-product` consumes `locus-runtime` and `locus-harness` strictly through `src/product/runtime-api.js` and `src/product/harness-api.js` pinned to full `main` commit SHAs. Never copy Runtime or Harness logic into Product.
4. **Host-Owned Budget Renewal (`renew_tool_budget`)**: Tool budget renewal (`+64` calls, blocked if all 10 recent business calls failed, forced pause at 20 consecutive errors) executes strictly in the **Harness host control plane**, never inside the sandbox, and renewal calls must never reset `consecutiveErrors`.
5. **Writing Code ≠ Installing Trust (`D10`, `D14`)**: A model may write and build a `.locus` file inside a workspace, but installing it is an explicit human UI click. Never add an automatic or model-triggered install path.

---

## 4. Four-Repository Ownership Map

| Repo | Owns | Must Never Own |
| :--- | :--- | :--- |
| **`boccchi2993/locus-runtime`** | VFS, workspace adapters, shell, Pyodide worker, grep worker, `NetworkRuntime`, MCP client | Vue, model protocols, provider history, product UI state |
| **`boccchi2993/locus-harness`** | `AgentSession`, `TaskRunner`, `ModelClient`/adapters (SSE), approvals, `CapabilityManager`, `ToolBudget` | DOM, Vue, VFS/Pyodide implementation, OPFS/IDB concrete stores |
| **`boccchi2993/locus-product`** | Vue workbench UI, persistence wiring, `.locus` archive/import UI, official catalog UI, Cloudflare `/proxy` & `/fetch` | Duplicate Runtime/Harness cores; hardcoded third-party service integrations (`D15`) |
| **`boccchi2993/locus-example-capabilities`** | Official `.locus` capability packages, `catalog.json`, `locus_capability_sdk`, `vendor/wheels/` | Product runtime/UI code |

---

## 5. Pre-Change Checklist for Coding Agents

Before opening a PR or modifying architecture:
- [ ] Checked `docs/DECISIONS.md` to confirm no locked decision (`D1`–`D15+`) is violated.
- [ ] Classified any new constraint using **`D8`** (*A: Security boundary with adversarial test* / *B: Modularity or cross-agent contract* / *C: Aesthetic perfectionism — omit*).
- [ ] Confirmed which living doc in `docs/` owns the invariant and updated it in the same commit if behavior changed.
- [ ] Ran `npm run build` before `npm test` (and browser gates where applicable).
