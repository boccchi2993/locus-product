# Locus Documentation

[Back to README](../README.md) · [中文 README](../README.zh-CN.md) · [For AI Agents: Reading Guide](AGENT-READING-GUIDE.md)

The linked economics evidence uses “0 MB” only for avoided additional Pyodide downloads; dated latency observations and existing defensive checks retain their recorded scope.

This directory holds the living normative documentation for Locus alongside the code. **Executable code and tests on `main`, together with [`DECISIONS.md`](DECISIONS.md), are the source of truth.**

Historical repository-split records (`M0`–`M4`), phase handoffs, and point-in-time audits live in [`docs/archive/`](archive/README.md) so the top level stays focused on current behavior.

---

## Start Here

| Document | Purpose |
| :--- | :--- |
| **[AGENT-READING-GUIDE.md](AGENT-READING-GUIDE.md)** ([中文版](AGENT-READING-GUIDE.zh-CN.md)) | **AI Agents start here**: authority hierarchy, task-routed reading tracks, and locked invariants |
| **[ARCHITECTURE.md](ARCHITECTURE.md)** | Layer model, 4 browser substrate capabilities, 4-repository ownership, and headless embedding boundary |
| **[DECISIONS.md](DECISIONS.md)** | Authoritative architecture decision ledger (`D1`–`D15+`) shared across all Locus repos |
| **[DESIGN-PRINCIPLES.md](DESIGN-PRINCIPLES.md)** | Rules used to decide where functionality belongs |
| **[CONCEPTS.md](CONCEPTS.md)** | Canonical vocabulary and terminology |
| **[SECURITY-MODEL.md](SECURITY-MODEL.md)** | Single Model-vs-Host boundary, authority vs. approval, trust zones, and explicit non-claims |
| **[ROADMAP.md](ROADMAP.md)** | Shipped capabilities and upcoming milestones |

---

## Core Runtime & Protocol Specs

| Document | Purpose |
| :--- | :--- |
| [RUNTIME-MODEL.md](RUNTIME-MODEL.md) | One task end-to-end: task binding, VFS, Python, streaming, tool budget, and settlement |
| [MODEL-PROTOCOL.md](MODEL-PROTOCOL.md) | Provider-native replay, SSE streaming (`OpenAI Chat`, `Responses`, `Anthropic`), and tool budgets |
| [CONTEXT-MANAGEMENT.md](CONTEXT-MANAGEMENT.md) | Append-only history, low-water budget trimming, and truncated tool-output retrieval |
| [LINUX-LIKE-VFS.md](LINUX-LIKE-VFS.md) | Virtual filesystem namespace, mounts, and path authority |
| [NETWORK-RUNTIME.md](NETWORK-RUNTIME.md) | Bounded HTTP/HTTPS, `/fetch` edge relay, SSRF guardrails, and write approvals |
| [APPROVALS.md](APPROVALS.md) | Suspend/resume human approval framework |
| [PERSISTENCE.md](PERSISTENCE.md) | IndexedDB (schema 4), OPFS durable home, credential storage (`D12`), and crash recovery |
| [IMAGE-INPUT.md](IMAGE-INPUT.md) | Perception boundary and provider-scoped image capability gate |

---

## Capabilities, Packages & MCP

| Document | Purpose |
| :--- | :--- |
| [EXTENSION-MODEL.md](EXTENSION-MODEL.md) | Capability / Plugin / Skill / MCP composition model and official catalog |
| [CAPABILITY-INSTALL.md](CAPABILITY-INSTALL.md) | `.locus` package format, `LOCUS.md` closed manifest, user-confirmed import, and persistence (`D10`) |
| [CAPABILITY-PACKAGE.md](CAPABILITY-PACKAGE.md) | Capability project layout, validation, deterministic build, and inspect contract |
| [CAPABILITY-BOUNDARIES.md](CAPABILITY-BOUNDARIES.md) | Core-vs-extension admission rules and SkillInstance mutation rules |
| [CAPABILITY-AUTHORING.md](CAPABILITY-AUTHORING.md) | Authoring workflow and self-hosting acceptance boundary |
| [C3-CREDENTIALS-MCP.md](C3-CREDENTIALS-MCP.md) | Credential bindings, `curl` credential variables, and remote Streamable HTTP MCP (`D15`) |
| [C4-CAPABILITY-AUTHORING.md](C4-CAPABILITY-AUTHORING.md) | `capability-authoring` package, `locus_capability_sdk`, and third-party wheels (`D14`) |

---

## Verification & Archive

| Document | Purpose |
| :--- | :--- |
| **[ECONOMICS-AND-BENCHMARKS.md](ECONOMICS-AND-BENCHMARKS.md)** ([中文版](ECONOMICS-AND-BENCHMARKS.zh-CN.md)) | Verified cloud tariffs, reproducible unit economics, primary literature, and scoped Locus benchmark/security evidence |
| [TESTING.md](TESTING.md) | Adversarial testing philosophy, unit suites, and headless Chrome browser gates |
| [LIVE-ACCEPTANCE-2026-12.md](LIVE-ACCEPTANCE-2026-12.md) | December 2026 live model, streaming, catalog, and self-hosting acceptance record |
| **[archive/README.md](archive/README.md)** | Archived M0–M4 repository split records, old handoffs, previews, and point-in-time audits |

---

## Maintenance Rule

Every behavioral change should answer:
1. Which invariant does this rely on or change?
2. Which document in `docs/` owns that invariant?
3. Which test proves the new statement?
