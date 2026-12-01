# GitHub (read-only)

Connect Locus to GitHub through GitHub's official remote MCP server, read-only toolset
(`https://api.githubcopilot.com/mcp/x/all/readonly`). After you install this package and
connect it, Locus can read pull requests, issues, files and commits of the repositories
you chose — it can never write to GitHub.

## Connect (one time)

1. Create a fine-grained personal access token on GitHub:
   github.com → Settings → Developer settings → Fine-grained personal access tokens →
   "Generate new token". Resource owner = you; Repository access = "Only select
   repositories" (the ones Locus may read); Permissions = "Pull requests: Read-only" and
   "Contents: Read-only" (Metadata is added automatically). Add "Issues: Read-only" only
   if Locus should read issues.
2. After the import, Locus opens the connect form ("GitHub says: …" is this package's own
   explanation). Paste the token there. Locus sends it only to
   `https://api.githubcopilot.com/mcp/` as `Authorization: Bearer …` — never to anyone
   else, never into a conversation, and it verifies the connection with a real
   initialize + tools/list before it says "Connected".
3. The entry appears only because you installed this package: uninstalling it removes
   the entry, the connect form and the pending-reconnect state again.

## 更改记录

- 1.0.0（2026-12-02）：独立包首个版本（取代随产品内置的连接）
```locus-manifest
{"author":"locus-owner","files":[{"path":"capability.json","sha256":"e7f6c49e374dffce491d3ec0e23c4203c8ca318456330240da9dab9d6b6987d7","size":1806},{"path":"mcp/locus-github-readonly/mcp.json","sha256":"8b4790a7cb2787e82b8bebfc9aff2a57d2d002ce6a2b251f2bdeb3c149295d97","size":369},{"path":"skills/locus-github/SKILL.md","sha256":"add2baed909c4cdc4662af14dde640a8c7c2baed3e3baed2d8297ba0df7cb0fa","size":1533},{"path":"skills/locus-github/skill.json","sha256":"5879cf3c9ffd3149e6726c39d5f1911c94fdb146f8734144c9250fbee0b544ab","size":262}],"id":"locus-github","purpose":"GitHub official remote MCP server, read-only toolset, as an independently installable capability package.","schemaVersion":1,"version":"1.0.0"}
```
