# GitHub (all tools, read-only)

TEST ONLY acceptance package: GitHub's official MCP server, all toolsets combined, read-only (`https://api.githubcopilot.com/mcp/x/all/readonly`) behind one bearer credential, for the owner-run acceptance on a Cloudflare Pages preview deployment. The package names the credential only: the token is entered by the user in the page and never ships in the package.

## 凭据绑定

验收端点是 `https://api.githubcopilot.com/mcp/x/all/readonly`（路径不带尾斜杠）。包核心要求 `pathPrefix` 以 `/` 开头并结尾，`/mcp/x/all/readonly/` 覆盖不了这个端点，因此这里用能覆盖它的最窄前缀 `/mcp/x/all/`。令牌只会发往 `mcp/github-all-readonly/mcp.json` 声明的那个服务器地址。

## 更改记录

- 1.0.0（2026-12-01）：验收用首个版本
```locus-manifest
{"author":"locus-owner","files":[{"path":"capability.json","sha256":"223cde54944f02e11cfda6ed6fa40ab018595da7682bc040798de19434255045","size":849},{"path":"mcp/github-all-readonly/mcp.json","sha256":"c125952be86e6cf5c0ebbfdd754275695eb89dcc75d245b3050aa86a312f517d","size":431},{"path":"skills/github-all-readonly/SKILL.md","sha256":"cc25f50a7249d10580575eaac12f75b48665c08f23d9c5f23767d318d2447fbe","size":1668},{"path":"skills/github-all-readonly/skill.json","sha256":"60f783af4c22fe6fbe3cd64de545bcb4ff177d64fc9f9590dbd86393a88fade8","size":281}],"id":"github-all-readonly","purpose":"TEST ONLY acceptance package: GitHub's official all-toolset read-only MCP server (https://api.githubcopilot.com/mcp/x/all/readonly) for the owner-run real-service acceptance.","schemaVersion":1,"version":"1.0.0"}
```
