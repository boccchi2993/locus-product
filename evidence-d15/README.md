# D15 GitHub first-connect acceptance evidence (2026-12-01)

TEST-ONLY branch (like test/mcp-github-preview-evidence): no product code,
acceptance evidence only, safe to delete after review.

- Preview deployment: https://github-connect-d15.locus-browser-agent-runtime.pages.dev
  (Cloudflare Pages preview, branch github-connect-d15; production untouched)
- Product: 212d8de8 (feat/github-first-connect-recovery)
- Harness: 577ce0c3 (feat/credential-prompts, PR #18)
- Runtime: 03017465 (feat/mcp-structured-connection-reports, PR #18)

## Real-GitHub walkthrough — 22/22 passed

Fresh-profile Chrome on the preview origin (?e2e=1: ONLY the model replies
scripted; the connection, the verified handshake and every tools/list /
tools/call hit the REAL https://api.githubcopilot.com/mcp/x/all/readonly).

- discovery: the settings Connections card + the composer chat entry
- connect panel: GitHub-official PAT page link + permission guidance
- verified connect: initialize + tools/list against real GitHub →
  "Verified · 74 tools available"
- the conversation: mcp servers / mcp tools (real 74 tools) /
  pull_request_read get (real PR #62 title+state) / get_files (real changed
  files)
- recovery: disconnect → firstConnect card → re-enter token → verified →
  "Continue task" (new user turn with the no-replay rule)
- OAuth probes (in-page fetch from the preview origin): PRM + AS metadata
  READABLE; DCR candidate, token endpoint, device endpoint ALL blocked
  (Failed to fetch — no CORS) → browser OAuth infeasible, token path
  shipped (DECISIONS D15 §2, TODO D15-FOLLOWUP)
- leak sweep: token never in DOM / conversations / home files

Files: walk-results.json (per-check results), oauth-probes.json (raw probe
outcomes), walk-run.log (console), walk-*.png (screens).
