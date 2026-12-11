# Economics and Benchmarks

[中文](ECONOMICS-AND-BENCHMARKS.zh-CN.md) · [Documentation](README.md) · [Source audit](evidence/2026-12-11/README.md)

Verified on **2026-12-11**. This document separates published tariffs, explicit scenario assumptions, archived observations, and executable contracts. The Product baseline is `f650b1debd270d30214a82075be3ca9afe0f63ff`; its pinned Runtime and Harness commits are `415878e917b5496ce9ac3ea9ce3183fe1c28ba13` and `f528f74c70566ea46374463827681a63b5cab884`.

## 1. Transparent unit economics

Browser offload removes the operator's per-user execution container from lightweight file, text, and document tasks. The browser supplies compute and local workspace storage; the operator still budgets application delivery, optional relay traffic, model inference, and external services.

### Published resource rates

All prices below are USD, retrieved by real HTTP GET on **2026-12-11**. Corporate publishers are E2B, Modal, Amazon Web Services, and Cloudflare; these pricing pages have no individual author byline. Their exact page titles, response hashes, short excerpts, and review notes are retained in the [audit](evidence/2026-12-11/README.md).

| Runtime and primary pricing page | Published resource prices | Configuration and metering used below |
| --- | --- | --- |
| [E2B — Pricing](https://e2b.dev/pricing) | $0.000014/vCPU-second; $0.0000045/GiB-second | 1 vCPU + 1 GiB, both billed throughout active and idle running time; per-second billing. This is a selected configuration, not a claim about the default sandbox. |
| [Modal — Pricing: Pay per second for GPUs and CPUs](https://modal.com/pricing) | **Sandbox** non-preemptible rates: $0.00003942/physical-core-second; $0.00000667/GiB-second. One physical core is described as 2 vCPU equivalent. | Active mean CPU 0.5 physical core; idle mean CPU charged at the 0.125-core minimum; mean resident memory 1 GiB throughout. These are usage assumptions with the minimum reservation, not a reservation of peak CPU. Billing uses max(request, usage). |
| [AWS Fargate Pricing](https://aws.amazon.com/fargate/pricing/) | Linux/x86, US East (N. Virginia): $0.000011244/vCPU-second; $0.000001235/GB-second. AWS defines GB here as 1024³ bytes. | 1 vCPU + 2 GiB, 60-second minimum for each newly launched Linux task, then whole seconds. Billing starts with image download. Included 20 GB ephemeral storage; no extra storage assumed. |
| [Cloudflare Containers — Pricing](https://developers.cloudflare.com/containers/platform/pricing/) | $0.000020/active-vCPU-second; $0.0000025/provisioned-GiB-second; $0.00000007/provisioned-disk-GB-second | `standard-2`: 1 vCPU + 6 GiB + 12 GB disk. Active CPU assumed 1 vCPU, idle CPU 0; memory and disk persist until sleep. 10 ms metering. |

The shapes and metering policies are explicit because these products offer different resource bundles. Task durations are scenario inputs, not measured equal-throughput results across vendors.

### Formula and sensitivity assumptions

Both cohorts below are **free users: 100,000 free DAU and 1,000,000 free DAU**. Let `D` be DAU, `k` tasks per user per day, `a` active seconds including any billed startup, `i` idle keepalive seconds, and `N = 30 × D × k`. Each modeled action launches its own sandbox and retires it after `a + i`; pooling, reuse, or a different timeout can be evaluated by replacing billed lifetime. The model assumes sufficient capacity and no extra billed CPU or memory above the stated averages.

| Scenario | k | a | i | Running seconds/action | Rationale |
| --- | ---: | ---: | ---: | ---: | --- |
| Low | 1 | 3 | 2 | 5 | One brief file/text action, prompt retirement |
| Medium | 3 | 10 | 20 | 30 | Several light actions, short interactive wait |
| High | 5 | 30 | 90 | 120 | More document actions and longer retained sessions |

**Region and credit scope.** E2B's public rate table does not split rates by region; its $100 credit is one-time and is not deducted. Modal rows use base rates with **no container region specified** (multiplier 1). Its [Region selection](https://modal.com/docs/guide/region-selection) documentation applies a **1.15×** multiplier for a broad region and **1.75×** for a narrow region; use `C_Modal(region) = C_Modal(base) × region_multiplier`. The minimum reservation is **0.125 physical core and 128 MiB**; the model assumes 1 GiB average resident memory. Starter's **$30/month** and Team's **$100/month** compute allowances are not deducted. AWS uses only the stated **US East (N. Virginia), Linux/x86** example. The rows are list-rate usage extrapolations under these explicit conditions.

These values describe sensitivity, not measured user behavior. Monthly metered compute subtotals are:

```text
E2B   = N × (a+i) × (0.000014 + 0.0000045)
Modal = N × [0.00003942 × (0.5a + 0.125i) + 0.00000667 × (a+i)]
AWS   = N × max(60, ceil(a+i)) × (0.000011244 + 2 × 0.000001235)
CF    = N × [0.000020 × a + (6 × 0.0000025 + 12 × 0.00000007) × (a+i)]
```

The integer-second scenarios are exact multiples of Cloudflare's 10 ms quantum. The 60-second AWS floor applies even to the 5- and 30-second scenarios.

| DAU | Scenario | Tasks/month | E2B | Modal Sandbox | Fargate | CF Containers | Locus sandbox | Locus edge (assumed) |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 100,000 | Low | 3,000,000 | $277.50 | $307.01 | $2,468.52 | $417.60 | $0.00 | $5.00 |
| 100,000 | Medium | 9,000,000 | $4,995.00 | $4,461.75 | $7,405.56 | $6,076.80 | $0.00 | $5.30 |
| 100,000 | High | 15,000,000 | $33,300.00 | $27,527.63 | $24,685.20 | $37,512.00 | $0.00 | $7.40 |
| 1,000,000 | Low | 30,000,000 | $2,775.00 | $3,070.05 | $24,685.20 | $4,176.00 | $0.00 | $13.40 |
| 1,000,000 | Medium | 90,000,000 | $49,950.00 | $44,617.50 | $74,055.60 | $60,768.00 | $0.00 | $37.40 |
| 1,000,000 | High | 150,000,000 | $333,000.00 | $275,276.25 | $246,852.00 | $375,120.00 | $0.00 | $61.40 |

The four cloud columns are **gross resource usage before account fees and included credits**, not an all-in invoice or a capacity quotation. The Locus edge column includes the illustrative $5 account fee and allowances specified below. To calculate an actual invoice, apply the provider's component-level included usage, then add the selected account/concurrency plan, networking, persistent storage, and service charges. E2B lists Pro at $150/month plus usage and concurrency add-ons; Modal lists Starter at $0 and Team at $250/month plus compute, with plan-specific credits. Cloudflare includes 25 GiB-hours, 375 vCPU-minutes, and 200 disk-GB-hours in its $5 Workers Paid plan; Containers also incur Worker and Durable Object usage. Promotions and negotiated discounts are not deducted from the cloud subtotals.

Capacity is a separate input: `average live sandboxes = N × (a+i) / 2,592,000`; peak concurrency requires the application's arrival distribution and the chosen plan. DAU alone does not specify deployable capacity. The **1,000,000-free-DAU high** case averages approximately **6,944 live sandboxes**, above E2B's publicly listed **1,100** Pro concurrency ceiling. That row is a list-rate extrapolation, not a claim that the public Pro plan can supply it; capacity and any Enterprise quote are separate inputs.

### Locus execution and the thin relay

For these browser-executed actions, `C_sandbox = $0`: no operator-hosted execution container is launched. The user's device supplies CPU, RAM, energy, and local storage.

For a concrete edge illustration, assume **one dynamic relay request per action and 5 ms of Worker CPU per request** on a dedicated paid account. Neither assumption is a Locus benchmark. The verified [Cloudflare Workers pricing page](https://developers.cloudflare.com/workers/platform/pricing/) lists $5/month, 10 million included monthly requests, $0.30/additional million requests, 30 million included CPU-ms, and $0.02/additional million CPU-ms. Pages Functions use Workers billing.

```text
Q = N × relay_requests_per_action
C_edge = 5
       + 0.30 × max(0, Q - 10,000,000) / 1,000,000
       + 0.02 × max(0, Q × cpu_ms_per_request - 30,000,000) / 1,000,000
C_Locus = 0 sandbox containers + C_edge + application/asset delivery + remote services
```

Pure local work needs no execution relay; an embedding can also use its existing model endpoint. Replace `Q` and CPU-ms with measured relay traffic. The table leaves model tokens, API/MCP charges, asset/CDN distribution, and application hosting outside the execution comparison; those remain explicit line items in the host product's budget. It assumes no paid Durable Object usage for the plain Worker relay.

Recompute every row with [`scripts/economics-model.mjs`](../scripts/economics-model.mjs):

```sh
node scripts/economics-model.mjs
node scripts/economics-model.mjs --json
```

## 2. Primary literature and engineering evidence

Each source below was fetched with HTTP 200 on **2026-12-11**. These sources support architectural mechanisms; the Locus costs above are calculated from tariffs and assumptions, not reported by these authors.

| Exact title and source | Authors; venue/year | Relevant finding and Locus connection |
| --- | --- | --- |
| [Firecracker: Lightweight Virtualization for Serverless Applications](https://www.usenix.org/conference/nsdi20/presentation/agache) ([original paper](https://files.usenix.org/s3fs-public/cdn/nsdi20-paper-agache.pdf)) | Alexandru Agache, Marc Brooker, Andreea Florescu, Alexandra Iordache, Anthony Liguori, Rolf Neugebauer, Phil Piwonka, Diana-Maria Popa. 17th USENIX Symposium on Networked Systems Design and Implementation (NSDI '20), 2020. | The paper reports less than 5 MB overhead per microVM and boot to application code in less than 125 ms with its minimal Linux configuration; it also describes Lambda's pre-booted pool and scheduling. Specialized virtualization makes isolation economical while retaining server memory, startup, and scheduling work; Locus shifts the modeled light execution to the client instead. These historical paper results are not current vendor or Locus benchmarks. |
| [Bringing the Web up to Speed with WebAssembly](https://github.com/WebAssembly/spec/blob/main/papers/pldi2017.pdf) ([PDF bytes](https://raw.githubusercontent.com/WebAssembly/spec/main/papers/pldi2017.pdf)) | Andreas Haas, Andreas Rossberg, Derek L. Schuff, Ben L. Titzer, Michael Holman, Dan Gohman, Luke Wagner, Alon Zakai, JF Bastien (paper first-page order). ACM SIGPLAN Conference on Programming Language Design and Implementation (PLDI), 2017. | Formal semantics, validation, and low-overhead safe execution establish Wasm as a practical compilation target. This supports Locus's browser execution substrate; actual Python/document performance depends on workload, runtime, and device, so near-native compiled execution is not a blanket Python speed claim. |
| [Pyodide: Bringing the scientific Python stack to the browser](https://hacks.mozilla.org/2019/04/pyodide-bringing-the-scientific-python-stack-to-the-browser/) | Michael Droettboom. Mozilla Hacks, April 16, 2019; engineering article. | The implementation brings CPython and scientific packages into the browser, and its visualization example removes remote-kernel round trips. Locus uses the same placement advantage for local transformations and artifact creation; the cost benefit follows from removing server execution in the model, not from a measured cloud-cost claim in this article. |
| [WebAssembly on Cloudflare Workers](https://blog.cloudflare.com/webassembly-on-cloudflare-workers/) | Kenton Varda. Cloudflare Blog, October 1, 2018; engineering article. | The deployment demonstrates Wasm sandboxing and reuse of compiled-language code in an edge runtime. It supplies practical engineering evidence for portable Wasm execution; Locus adds its own host controls, verified bootstrap, and strict no-network Python authority contract. |
| [Horcrux: Automatic JavaScript Parallelism for Resource-Efficient Web Computation](https://www.usenix.org/conference/osdi21/presentation/mardani) | Shaghayegh Mardani, Ayush Goel, Ronny Ko, Harsha V. Madhyastha, Ravi Netravali. 15th USENIX Symposium on Operating Systems Design and Implementation (OSDI ’21), 2021. | In the [paper’s §6/6.2 cold-cache evaluation](https://www.usenix.org/system/files/osdi21-mardani.pdf), median browser computation delays fall 31–44%, **Page Load Time improves 18–29%**, and **Speed Index improves 24–37%** across over 650 pages, three phones, and LTE/Wi-Fi. The abstract combines load-time improvements as 18–37%; that range must not be assigned solely to Page Load Time. This supports the significance of client computation/scheduling for latency; it is neither a Locus result nor a cloud-cost benchmark. |

The Wasm platform permits host-provided APIs. Locus's narrower Python network and credential authority comes from its [security model](SECURITY-MODEL.md) and [D1/D2](DECISIONS.md), not from Wasm alone.

## 3. Locus observations and defensive evidence

“0 MB” below means **zero additional Pyodide/bootstrap download on the Shell/VFS path**, excluding application JavaScript and user-requested assets. It is not a zero-RAM or zero-byte application claim. The current evidence establishes lazy execution; it does not provide a device-independent millisecond latency distribution.

| Claim | Retained evidence and scope | Reproduction or contract path |
| --- | --- | --- |
| Shell/VFS without Python download | Runtime lifecycle LC1c records zero prepare-time downloads; LC6f runs non-Python shell work without a Python instance. Python startup is deferred until needed. | Runtime at the pinned SHA: `tests/python-lifecycle.test.cjs`, `tests/shell.test.cjs`; Product [`tests/store-python-lifecycle.test.mjs`](../tests/store-python-lifecycle.test.mjs). |
| Verified on-demand Python | The host verifies bootstrap sizes and SHA-256; capability wheels are validated and installed offline before READY. | Runtime: `tests/python-bootstrap-integrity.test.cjs`, `tests/e2e-python-bootstrap.cjs`, `tests/e2e-python-plugin-runtime.cjs`. Product [`tests/e2e-m3c-python-integration.cjs`](../tests/e2e-m3c-python-integration.cjs). |
| 6.63 MB Word package through `/fetch` in 0.48 s | [Production RC2 acceptance, 2026-12-10](LIVE-ACCEPTANCE-2026-12.md#rc2-production-release-update-2026-12-10): HTTP 200, catalog SHA-256 matched, deployment `17fa121e-b87e-40f2-9a44-bcbc9cc7c345`. One archived transfer observation; the committed acceptance record does not establish a 0.35 s TTFB. | Relay implementation [`functions/fetch.js`](../functions/fetch.js); [`tests/fetch.test.mjs`](../tests/fetch.test.mjs). A fresh live fetch must record its own URL, bytes, hash, timing, and network context. |
| Real-model SSE completed after 47.709 s without 504 | [Local-preview acceptance](LIVE-ACCEPTANCE-2026-12.md#results), Product `f857c91b70c478b7b562e7c00099be67902a43cd`; Stop separately retained 861 characters. The observation is local preview, not a production model pass. | [`tests/stream-controller.test.mjs`](../tests/stream-controller.test.mjs), [`tests/e2e-streaming.cjs`](../tests/e2e-streaming.cjs) (controlled HTTP streaming fixture; does not recreate that historical model run). |
| Strict-CSP Python no-network boundary | Existing defensive assertions inspect `connect-src 'none'` and assert zero unauthorized probe requests. A permitted host request provides a positive counter baseline; exception text alone is not the oracle. | Product [`tests/e2e-m3c-python-integration.cjs`](../tests/e2e-m3c-python-integration.cjs), B-NET/B-PY; Runtime `tests/e2e-python-browser-authority.cjs`. No new exploit reproduction is part of this evidence update. |
| Credentials remain outside model-reachable state | D2 excludes raw secrets from VFS, Python, tool output, and history. Existing canary assertions sample model-facing/history/DOM sinks; host credential persistence remains a separate, default-save local store under D12. | [`tests/credentials.test.mjs`](../tests/credentials.test.mjs), [`tests/credential-wiring.test.mjs`](../tests/credential-wiring.test.mjs), [`tests/e2e-credentials.cjs`](../tests/e2e-credentials.cjs), E-C10; [security model](SECURITY-MODEL.md#10-secrets). |
| Host renewal and 20 consecutive-error pause | Default allowance 128 business calls; approved renewal adds 64. Ten recent failed business calls lock renewal; renewal does not reset errors; 20 consecutive business-tool failures pause dispatch. These are tool failures, not 20 model turns. | Harness at the pinned SHA: `src/tool-budget.js`, `tests/tool-budget.test.mjs`; Product [`tests/product-integration.test.mjs`](../tests/product-integration.test.mjs), I9/I10, and [`tests/task-limit-settings.test.cjs`](../tests/task-limit-settings.test.cjs). |

This table identifies archived measurements and existing test contracts separately. Counter/canary assertions establish the surfaces and cases exercised; they are not universal security certification. The single boundary remains model-controlled content versus trusted host code, per [DECISIONS D1](DECISIONS.md#d1).

From a clean Product checkout, the standard verification entry points are:

```sh
npm ci
npm run build
npm test
node scripts/economics-model.mjs
```

For ordinary Chrome UI and responsive checks after building, run `node tests/run-browser-gates.cjs e2e-ui.cjs e2e-responsive.cjs`. Product has no `test:e2e` npm script. If `BROWSER_GATE_PORT` is overridden, set `E2E_APP_URL` to the same preview port with `/?e2e=1`; these suites otherwise retain port 4173. The separate `node tests/e2e-streaming.cjs` fixture requires Chrome, a built `dist/`, Miniflare (the fixture header records 4.20251125.0) resolvable through `NODE_PATH` or `MINIFLARE_PATH`, and OpenSSL on `PATH` or through `OPENSSL`. It creates its own local HTTPS fixture and trusts that fixture CA only; it is not a replay of the archived real-model sample. These tools are prerequisites rather than additional Product package dependencies.

Chrome-dependent evidence uses the existing [browser-gate runner](../tests/run-browser-gates.cjs) and its [suite registry](../tests/helpers/browser-gate-suites.cjs); see [testing](TESTING.md) for prerequisites. Runtime test paths belong to a separate checkout at the pinned Runtime SHA, because published dependency packages contain runtime source rather than the upstream test tree. A new local run produces a new observation; the 0.48 s transfer and 47.709 s model session remain dated archive entries.

## 4. Consumer scenarios and contribution margin

The architectural opportunity is to attach useful file-producing actions to large consumer cohorts without adding an execution-container lifetime to every action. A cloud service can also produce these formats; browser placement changes the per-action cost and gives a granted local workspace direct participation.

| Scenario | Browser execution path | Economic effect and capability condition |
| --- | --- | --- |
| AI companion or virtual partner | Shell/VFS writes styled HTML letters and SVG keepsakes; on-demand Python plus an installed Word capability produces `.docx`. Pure Python can construct standard MIDI `.mid` bytes without an extra music package. | More artifact-producing interactions share local CPU and durable OPFS state. MIDI playback requires a compatible player or synthesizer; artifact generation does not imply universal browser audio playback. These are composition patterns, not new benchmark runs. |
| Phone-first Word workflow, zero installed desktop software | A compatible browser with `showDirectoryPicker` and user permission mounts a local folder through `LocalDirectoryWorkspace`; OPFS and explicit file upload/export provide the local-document path where the directory picker is unavailable. Word edits use the installed capability. | The work stays in the granted browser workspace for execution and does not require an operator-side document container. Folder mounting depends on the browser/device API; no claim is made that every Android browser exposes it. |
| Startup SaaS document delivery | Embed the framework-free Runtime/Harness, supply the host's model endpoint, and create deliverables in the browser workspace. | Document generation adds $0 execution-container fee; the host budgets inference, app distribution, and any relay/API use. This enables document features without operating a document-execution backend. |

Use contribution margin rather than an unconditional profitability promise:

```text
Contribution = allocated feature revenue - other variable costs - execution costs
Cloud execution = metered sandbox resource cost + applicable platform/network charges
Browser execution = $0 sandbox fee + attributable relay/asset/service cost
```

Illustration using the **100,000-DAU medium** case: assume $0.001 allocated revenue per action and $0.0005 other variable cost per action (these are business assumptions, not measured monetization). At 9 million actions, revenue is $9,000 and other variable cost is $4,500. E2B's modeled compute subtotal of $4,995 yields **−$495** contribution before plan/network charges; local execution with the illustrative $5.30 relay yields **+$4,494.70** before any additional asset/service charges. The condition for a margin-positive browser feature is `allocated revenue > other variable costs + attributable browser-delivery/relay costs`. Browser offload can therefore make a previously negative-contribution interaction positive when the host's actual inputs satisfy that inequality.

The model and [HTTP audit](evidence/2026-12-11/README.md) let an architect replace every price, duration, resource average, relay count, and revenue assumption with their own measured inputs.
