# Locus extension model

> **Capability composes them for the user.**  
> **Plugin adds code.**  
> **Skill adds knowledge.**  
> **MCP adds authority.**

## 1. Capability

Capability is the normal user-facing installation/configuration unit. It declaratively references Plugins, SkillDefinitions, and MCP requirements.

The official six-item Release catalog is shipped (D11). Catalog download verifies the asset checksum and goes through the same explicit import and persistence path as a local .locus file (D10).

Capability runtime composition and Capability package distribution are separate layers. The package/authoring contract is defined in [CAPABILITY-PACKAGE.md](CAPABILITY-PACKAGE.md); a package must normalize into the existing runtime descriptors rather than replacing them.

## 2. TaskEnvironment

Capability state resolves into an immutable per-task snapshot. Plugins/MCP dedupe by identity. Skill definitions may be reused, but SkillInstances are private to each Capability.

## 3. Plugin

Plugin means local implementation code.

Closed v1 rules:

- authority is `none`;
- no credential/network/DOM bridge;
- preparation happens before runtime READY;
- a broken required plugin fails honestly;
- ordinary runtime APIs are preferred over new domain tools.

Current plugins enter Python only as verified wheel artifacts in installed .locus packages (D10/D13); the obsolete source-text payload path is not supported. See [Capability installation](CAPABILITY-INSTALL.md).


## 4. Trusted Plugin Runtime v1 — milestones

### v1A — offline wheel bootstrap primitive (implemented)

The lowest runtime primitive is implemented and proven with the Package Core
synthetic wheel (`locus_test_plugin-1.0.0-py3-none-any.whl`):

```
verified wheel bytes (trusted harness payload)
  -> strict-CSP Pyodide worker
  -> worker re-verifies exact size + SHA-256 (WebCrypto)
  -> harness-derived /tmp scratch path
  -> OFFLINE install: micropip + emfs: + deps=False (measured on the pinned
     Pyodide 0.26.4; zero network by construction and by request counter)
  -> declared import smoke test
  -> bootstrap installer retired (micropip.install becomes a denial)
  -> network lockdown
  -> READY
  -> ordinary user Python: import locus_test_plugin; answer() == 42
```

Supporting facts:

- `PYTHON_BOOTSTRAP_MANIFEST` gained ONLY the exact micropip closure
  declared by the pinned pyodide-lock.json (`micropip-0.6.0`,
  `packaging-23.2`), size/hash-pinned. Since the three-repository switch
  the manifest lives in the locus-runtime core's `src/shell.js`; the
  product-side witness is `tests/helpers/python-manifest.cjs` (reads the
  installed pinned package), the CDN-bytes verifier belongs to the
  locus-runtime repository, and this product repo carries only the
  provenance snapshot `tests/fixtures/pyodide-lock-snapshot.json`.
  Plugin wheels themselves
  NEVER enter the manifest: bootstrap assets are the Locus runtime trusted
  base, plugin artifacts are extension payload delivered in the bootstrap
  MESSAGE.
- The trusted harness (`PythonRuntime.configureExtensions`) validates the
  wheel payload (canonical plugin id matching the descriptors'
  `EXTENSION_ID_PATTERN`, exactly one `.whl` artifact per module, schema,
  basename-only `.whl` filename, `python-wheel` format, size bounds <= the
  package artifact bound, lowercase hex SHA-256, bytes view with
  `byteLength == size`) and takes an OWN COPY of the exact declared byte
  range — a caller mutating its bytes or the surrounding backing buffer
  afterwards can never change future boots.
- The worker NEVER trusts the channel: it re-verifies byte identity before
  writing anything, installs from `/tmp/locus-plugin-artifacts/<sha256>/`,
  deletes the scratch file in every outcome, and smoke-imports every
  declared import. Any mismatch or failed smoke import fails the boot
  closed: no install, no READY.
- `deps=False` is the Package v1 contract (exactly one wheel, no
  dependency closure, no package index). After the trusted install,
  `micropip.install`/`add_mock_package`/`remove_mock_package` become
  denials; remote installs are additionally dead at the requirement
  parser and behind the browser CSP (zero requests, request-counter
  proven). `pyodide.loadPackage` / `loadPackagesFromImports` stay denied.
  Plugin install time is bounded by the initialization bootstrap budget,
  never the 30s user execution budget.

Product now persists and re-verifies approved .locus packages, then supplies verified wheel artifacts to CapabilityManager and the offline worker loader. No source-text plugin loader is part of this path. The reference capability and self-hosted authoring workflow were live-accepted in the [December preview](LIVE-ACCEPTANCE-2026-12.md).

No worker/Plugin network authority, arbitrary model URL, marketplace, PyPI
resolver, dependency solver, model-triggered install, or new model tool in
v1.

## 5. Capability packages and authoring

A Capability package is an authoring/distribution unit, not a new runtime authority layer.

The intended flow is:

```
project -> validate -> build -> explicit user import -> CapabilityManager -> TaskEnvironment
```

A model may author package files in a user-authorized workspace, but installation remains a separate explicit user trust action.

The package core validates projects, builds deterministic store-only .locus archives and inspects their manifest without writing or establishing trust. Product ships import review, durable registration, artifact delivery, and boot re-verification. The official capability-authoring package bundles the local SDK for self-hosted authoring and offline wheel inspection (D14). The user still owns the import decision.

See [CAPABILITY-PACKAGE.md](CAPABILITY-PACKAGE.md) and [CAPABILITY-AUTHORING.md](CAPABILITY-AUTHORING.md).

## 6. Skills

SkillDefinition is immutable metadata. SkillSourceStore holds defaults. Enabling a Capability materializes a private durable SkillInstance. Shared definition does not mean shared user state.

## 7. MCP

MCP is for credentials, durable remote state, structured remote actions, and authenticated data. Standalone capabilities can declare remote bearer-authenticated Streamable HTTP MCP servers (D15). Host credentials stay out of the model and worker; connection and actions follow their own authorization and approval rules.

## 8. Candidate product studies

`docs/plugins/` contains exploratory Spreadsheet/Document/PDF requirements. They are not a committed first batch or priority order.

The shipped official document capabilities are separate from these exploratory studies.

## 9. Core admission test

Local code -> Plugin. Workflow knowledge -> Skill. External authority -> MCP. Composition -> Capability. Genuine missing machine substrate -> core/provider discussion.

“Convenient as a tool” is not enough.