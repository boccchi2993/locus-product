# Evidence — GitHub read-only MCP acceptance on the Cloudflare Pages preview

Companion evidence for the PR from `test/github-readonly-mcp-acceptance`
(the one adding `tests/fixtures/github-readonly.locus`). This branch holds no
product code — only the raw records and screenshots of the run — and is not
meant to be merged. Delete it freely once the acceptance is closed.

| File | What it is |
| --- | --- |
| `01-deploy.txt` | wrangler deploy output, the deployment-list rows, HTTP smoke test |
| `02-preflight-unauthenticated.txt` | CORS preflight and an unauthenticated `initialize` against GitHub's endpoint, both URL spellings |
| `03-binding-probe.txt` | which `(mcp.url, pathPrefix)` pairs the merged stack packs |
| `04-node-inspect-commit.txt` | the real product install path over the built archive in Node (dummy token, no network) |
| `05-npm-test-summary.txt` | `npm test` on the PR branch |
| `06-chrome-command-line.txt` | how the Chrome instance used for the run was launched |
| `chrome-01-preview-started.png` | the preview page started in regular Chrome |
| `chrome-02-import-confirm.png` | the import confirmation with the endpoint list |
| `chrome-03-connect-step.png` | the connect step — where the run stopped, token field empty |

No credential appears anywhere. No GitHub token was available or used on the
machine; the model key field is empty in every screenshot; step 4 of `04` uses
a literal dummy string. The wrangler account email is redacted.

Environment: Windows 10.0.26200 x64 · Node v24.10.0 · npm 11.6.1 · wrangler 4.124.0 ·
Google Chrome 158.0.8127.88 (the owner's regular instance started from the taskbar
shortcut; its only flag was `--profile-directory="Profile 1"` — no debugging or
security-relaxing flags; see `chrome-command-line.txt`).
