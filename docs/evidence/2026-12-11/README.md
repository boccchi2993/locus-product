# Source verification — 2026-12-11

This audit accompanies [English economics](../../ECONOMICS-AND-BENCHMARKS.md) and [中文成本文档](../../ECONOMICS-AND-BENCHMARKS.zh-CN.md).

- [editor-http.jsonl](editor-http.jsonl): original GET result records emitted by Windows PowerShell during retrieval. Every cited external URL has an observed HTTP 200 and UTC retrieval timestamp.
- [source-review.json](source-review.json): exact title/byline/venue checks, short literal excerpts, verified price fields, and the reason each source supports the document.
- [cost-model-output.json](cost-model-output.json): output of `node scripts/economics-model.mjs --json`, retaining unrounded calculated values.
- [validation.txt](validation.txt): actual document/link/model/build/unit validation output for this change.

Full retrieved HTML/PDF snapshots are retained locally in `.econ-local-raw/` in this independent checkout and identified by SHA-256 in the review/GET logs. They are not redistributed as part of this documentation commit. HTML hashes identify the UTF-8 body snapshots written by the client, rather than compressed wire bytes. The PDF hash identifies its saved response bytes.

An initial direct request to the Google Research publication page failed TLS setup. A subsequent real GET through the user's existing loopback HTTP proxy returned HTTP 200; the successful response is the citation evidence. No OS proxy settings were changed.

Prices are time-stamped observations, not a future price guarantee. Resource units and minima are copied from each provider's own page. The cost model intentionally separates gross resource subtotals from account fees/allowances and uses an explicit illustrative Worker relay invoice.

Locus observations are traced to the Product baseline's `docs/LIVE-ACCEPTANCE-2026-12.md` and the pinned source tests. This task did not generate new real-model latency samples or reproduce sandbox vulnerabilities. The production 0.48 s transfer and local-preview 47.709 s SSE run retain their distinct environments. A 0.35 s TTFB is not asserted because the committed acceptance record does not substantiate it.
