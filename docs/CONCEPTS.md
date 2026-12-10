# Locus concepts and terminology

This page is the canonical vocabulary for current Locus architecture.

## Browser substrate

**Execution** — local computation; current production runtime is Python/Pyodide.

**Filesystem** — the Linux-like VFS namespace and mount authorities.

**Network** — bounded HTTP/HTTPS through `NetworkRuntime`.

**Perception** — the model-input boundary for non-text data; current implementation is image input.

These are architecture categories, not four model tools.

## Harness

The orchestration layer: AgentSession, provider adapters, approvals, persistence, capability composition, task binding, and backend selection.

## Model-facing tools

The execution tools are `bash` and `cloud_bash` (unconfigured; expected to fail). The Harness exposes `renew_tool_budget` as a host-managed control, with a shell MCP fallback. The bounded shell registry is separate.

## Capability

The user-facing product unit. A Capability composes Plugins, Skills, and MCP requirements. States: `disabled`, `needs-connection`, `ready`, `error`.

The [official catalog](https://github.com/boccchi2993/locus-example-capabilities/blob/main/catalog.json) lists six .locus capabilities. Download and installation are separate steps.

## Plugin

Local implementation code whose descriptor authority is `none`. D10/D13 use verified Python wheel artifacts delivered from installed packages, with offline worker installation and an import check before READY.

## SkillDefinition

Publisher-owned immutable metadata: id, version, displayName, description. Inline source/path fields are rejected.

## SkillSourceStore

Trusted default Markdown for a `(skillId, version)`, separate from descriptor metadata.

## SkillInstance

Capability-private durable working copy at:

```
/home/locus/.skills/<capability-id>/<skill-id>.skill
```

Definitions may be shared; instances are never shared. Read is free; create/write/delete requires a fresh behavior-change confirmation. Remove Capability deletes its instances; re-add restores defaults.

## MCP

External authority: credentials, durable remote state, structured remote operations, or authenticated data.

Remote bearer-authenticated Streamable HTTP MCP ships through standalone capabilities (D15), with credentials mediated by the host and operations subject to approval. Browser-native OAuth and local stdio MCP are not shipped.

## TaskEnvironment

A deeply frozen per-task identity snapshot containing resolved capabilities, plugins, SkillInstance metadata/paths, MCP states, and runtime extension identity.

It freezes what the task started with, not all mutable filesystem bytes.

## Approval

A suspend/resume human decision about a specific action the harness already has technical authority to attempt.

Approval is not authority.

## Behavior mutation

A persistent change to future agent workflow guidance. SkillInstance create/write/delete is the current behavior-mutation class.

## ModelCapabilityRegistry

The image-input compatibility registry in the locus-harness core (`src/capabilities.js`).

Despite the shared word, this is not the user-facing Capability composition registry in the Product-owned `src/extensions.js`.

## Workspace

The optional external directory explicitly granted by the user and mounted at `/mnt/workspace`.

It is not the VFS root.

## Artifact

A generated file under `/mnt/download` exposed by the UI for explicit user download.

## Relay

An optional network/model transport helper. A relay is not a remote execution sandbox and must not silently enlarge authority.

## Capability Project

An editable source directory containing one Capability manifest plus its local Plugin, Skill, MCP metadata, tests, and build artifacts. Merely existing in a workspace grants no install authority.

## Capability Bundle

The validated logical build output of a Capability Project: normalized runtime descriptors, immutable Skill default bytes, Plugin artifact bytes, and generated size/hash integrity metadata.

D10 defines .locus as a deterministic store-only ZIP with a closed manifest. The reader also accepts older compatible deflate packages.

## Package Registration

The act of making an explicitly approved Capability Bundle available to CapabilityManager. Installed bundles persist locally and are re-verified on boot.

Registration is distinct from enabling a Capability.

## Capability Authoring SDK

The deterministic local library for validating projects, building bundles, and inspecting packages. The official capability-authoring@1.1.2 bundles locus_capability_sdk 1.3.0 and a Skill for the workflow, including offline third-party wheel tools.
