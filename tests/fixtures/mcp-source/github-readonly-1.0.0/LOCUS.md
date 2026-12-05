# GitHub (read-only)

TEST ONLY acceptance package: GitHub's official read-only MCP server (`https://api.githubcopilot.com/mcp/readonly`) behind one bearer credential, for the owner-run acceptance on a Cloudflare Pages preview deployment. The package names the credential only: the token is entered by the user in the page and never ships in the package.

## 凭据绑定

验收要求凭据绑定到 `https://api.githubcopilot.com` 与 `/mcp/readonly` 路径。包核心要求 `pathPrefix` 以 `/` 结尾，而 `/mcp/readonly/` 覆盖不了上面这个不带尾斜杠的端点，因此这里用能覆盖该端点的最窄前缀 `/mcp/`。令牌只会发往 `mcp/github-readonly/mcp.json` 声明的那个服务器地址。

## 更改记录

- 1.0.0（2026-11-30）：验收用首个版本
```locus-manifest
{"author":"locus-owner","files":[{"path":"capability.json","sha256":"8a3a4de1a0019ed50a754c5f22de3b3fe045c8a8ee3c8704aeac13bdc2de618d","size":810},{"path":"mcp/github-readonly/mcp.json","sha256":"f825bcfe787050c52a1aad09921e37651a73bbd454ba3bead0119e80b1e0939b","size":363},{"path":"skills/github-readonly/SKILL.md","sha256":"cb1334ebf314484d0a8180f68da264c65837687ce14c8a281dc2f347434d986d","size":1442},{"path":"skills/github-readonly/skill.json","sha256":"57dda72a60f555e4894f250daf752bc753e77e86e324258dafc7e37b5a7c68b5","size":262}],"id":"github-readonly","purpose":"TEST ONLY acceptance package: GitHub's official read-only MCP server (https://api.githubcopilot.com/mcp/readonly) for the owner-run real-service acceptance.","schemaVersion":1,"version":"1.0.0"}
```
