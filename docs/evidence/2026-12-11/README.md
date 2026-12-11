# Source verification — 2026-12-11

This audit accompanies [English economics](../../ECONOMICS-AND-BENCHMARKS.md) and [中文成本文档](../../ECONOMICS-AND-BENCHMARKS.zh-CN.md).

- [editor-http.jsonl](editor-http.jsonl): LF publication copy of GET result records emitted on Windows during retrieval. Every cited external URL has an observed final HTTP 200 and UTC retrieval timestamp; v2 records also retain requested URLs and redirect hops.
- [horcrux-paper-http.jsonl](horcrux-paper-http.jsonl): final original-paper HTTP 200 receipt for the corrected Horcrux metric split; original CRLF bytes and both hashes are indexed by the raw-log manifest.
- [source-review.json](source-review.json): exact title/byline/venue checks, short literal excerpts, verified price fields, and the reason each source supports the document.
- [cost-model-output.json](cost-model-output.json): output of `node scripts/economics-model.mjs --json`, retaining unrounded calculated values.
- [raw-log-manifest.json](raw-log-manifest.json): original raw-log and LF publication-copy hashes, byte counts, and verified receipt equality. The original CRLF file remains unchanged at `.econ-local-raw/editor-http-original-through-v2.jsonl`.
- [validation.txt](validation.txt): actual document/link/model/build/unit validation output for this change.

Full retrieved HTML/PDF snapshots are retained locally in `.econ-local-raw/` in this independent checkout and identified by SHA-256 in the review/GET logs. They are not redistributed as part of this documentation commit. Initial HTML hashes identify UTF-8 body snapshots written by the client, rather than compressed wire bytes. The v2 manual-redirect HttpClient records identify saved response bytes; PDF hashes also identify saved response bytes.

An initial direct request to the Google Research publication page failed TLS setup. A subsequent real GET through the user's existing loopback HTTP proxy returned HTTP 200; the successful response is the citation evidence. No OS proxy settings were changed.

Prices are time-stamped observations, not a future price guarantee. Resource units and minima are copied from each provider's own page. The cost model intentionally separates gross resource subtotals from account fees/allowances and uses an explicit illustrative Worker relay invoice.

Locus observations are traced to the Product baseline's `docs/LIVE-ACCEPTANCE-2026-12.md` and the pinned source tests. This task did not generate new real-model latency samples or reproduce sandbox vulnerabilities. The production 0.48 s transfer and local-preview 47.709 s SSE run retain their distinct environments. A 0.35 s TTFB is not asserted because the committed acceptance record does not substantiate it.

## Review corrections

The Wasm citation now follows the original PDF page-1 full names/order rather than the reordered Google metadata. Explicit Modal region multipliers and Starter/Team monthly allowances, E2B one-time credit and Pro concurrency ceiling, and the AWS region/architecture are stated in both languages. Cloudflare uses its canonical `/containers/platform/pricing/` address; the original request and 301→200 chain remain in the receipts. Horcrux is an independently re-fetched fifth primary source with its evaluated client-latency scope. Luna’s independent evidence was consulted without merging its different model numbers into this model.

Published audit copies use LF so default `git diff --check` works. Original HTTP and prior validation output remain unchanged in the local raw directory. No attack probe is executed, described, or exported by the v2 documentation verification. Normal UI/responsive and Node functional checks are reported separately from historical defensive contracts and real-model observations.

## Final Horcrux metric correction

The original paper, §6/6.2, distinguishes cold-cache median browser-computation reductions (31–44%), Page Load Time improvements (18–29%), and Speed Index improvements (24–37%). Its abstract combines load-time improvements as 18–37%; that combined range is no longer assigned to Page Load Time alone. The final PDF GET and retained snapshot support the correction. Other scope, prices, formulas, and computed costs are unchanged.
