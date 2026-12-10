# Live acceptance for the December 2026 candidate

## Scope

A Windows Chromium session tested the packaged local Pages preview of Product commit `f857c91b70c478b7b562e7c00099be67902a43cd`. The checks below used a real model and the normal in-app integrations. The acceptance target was the local preview.

## Results

| Scenario | Result |
| --- | --- |
| GitHub read | A read-only request retrieved a README from a public repository through the installed GitHub capability. The initial proxy request failed and a subsequent request succeeded. |
| Streaming and cancellation | Text arrived in multiple updates. Stop preserved 861 visible characters and the task was marked cancelled. A separate streaming run completed after 47.709 seconds without HTTP 504. |
| Official capability import | The first catalog request returned HTTP 504. A subsequent request opened the import dialog, installed the official Word capability, and produced a DOCX that was opened and parsed. |
| Model-authored capability | The authoring task built and inspected a new Word capability. Its SDK checks reported zero diagnostics and 23 tests passed. A human confirmed import. A separate task invoked the installed capability and produced a second parseable DOCX of 2,357 bytes. |
| Bash compatibility | During authoring, grep treated a context option as a path and Python treated its module option as a filename. The task succeeded using a direct Python test script. Harness separately rejected some Bash requests at input validation. The retained evidence cannot establish where the malformed arguments originated. |

## GitHub and release status

The acceptance candidate's original pull-request CI had a passing unit job and a failing packaged-browser job. The failing suite reported 55 passing assertions and one failure. GitHub Actions run `48351466280` records this result.

That report is the local preview record; the later production release is documented below.

## RC2 Production Release Update (2026-12-10)

| Repository | Production release main SHA |
| --- | --- |
| locus-runtime | `415878e917b5496ce9ac3ea9ce3183fe1c28ba13` |
| locus-harness | `f528f74c70566ea46374463827681a63b5cab884` |
| locus-example-capabilities | `1b9c5a3b344b23e0f6bc65c42c3f11610c919e78` |
| locus-product | `a02fcb2a087a12d1b250f59a271fc999c8f9ac44` |

Cloudflare Pages production deployed as `17fa121e-b87e-40f2-9a44-bcbc9cc7c345`. The public site and keyless checks passed; `/fetch` returned HTTP 200 for the official 6.63 MB Word package in 0.48 s with SHA-256 matching the catalog. The owner waived true-model production Test Connection, SSE, Stop, and the nonzero Bash exit-code UI check. Those are not production passes; the real-model work above was on the local preview.
