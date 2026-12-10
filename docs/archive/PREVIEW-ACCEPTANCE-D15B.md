# D15 修订版预览验收说明（独立 GitHub 能力包）

> 分支：`github-package-d15b`（PR boccchi2993/locus-product#64 的修订交付）
> 预览：Cloudflare Pages 分支部署 — `https://github-package-d15b.locus-browser-agent-runtime.pages.dev`
> 本说明同时是该预览的验收入口：**包的下载链接就在本页（§1），由预览站点自身提供。**

这一版把 GitHub 从"产品内置连接"改为**独立安装、启用和卸载的 .locus 能力包**：
空白安装和卸载后的 Locus 没有 GitHub 菜单项、设置行、占位提示、默认技能或后台连接；
连接入口只在用户通过正常导入流程安装后出现（DECISIONS.md D15，2026-12-02 修订）。

## 1. 下载独立包

预览构建直接托管包产物（vite public 目录）：

```
https://github-package-d15b.locus-browser-agent-runtime.pages.dev/downloads/locus-github-1.0.0.locus
```

下载后文件位于本机下载目录（浏览器）或 `/mnt/download/locus-github-1.0.0.locus`（代理
下载进 Locus 的场景）。包源文件与可重建构建脚本在仓库 `packages/github-readonly/source/`
与 `scripts/build-github-package.mjs`（`node scripts/build-github-package.mjs` 逐字节复验，
`--write` 重建），产物同时提交在 `packages/github-readonly/locus-github-1.0.0.locus`。

## 2. 空白检查（先做这一步）

用**全新浏览器 profile**打开预览 origin：

- 「设置 → Capabilities」为空（No optional capabilities available yet）；
- 「设置 → Connections」只有空态文案（No external connections …）；
- composer "+" 菜单没有任何 Connect …/GitHub 项；
- 全页面搜不到 `api.githubcopilot.com`（产品不内置任何 GitHub 端点）。

## 3. 创建只读访问令牌（所有者在页面内完成）

1. 打开 [github.com → Settings → Developer settings → Fine-grained personal access tokens](https://github.com/settings/personal-access-tokens/new?name=Locus&description=Logo%20GitHub%20%28read-only%29)（或从 github.com 设置页手动进入）。
2. Resource owner = 本人；Repository access = **Only select repositories**（选择允许 Locus 读取的仓库）。
3. Permissions = **Pull requests: Read-only** 与 **Contents: Read-only**（Metadata 自动附带）；若希望 Locus 读 issues，再加 **Issues: Read-only**。
4. Generate token，复制值（`github_pat_…`）。**令牌只粘贴进 Locus 的连接表单**；验收记录一律省略令牌值。

## 4. 安装与首次连接

1. 「设置 → Capabilities → Import .locus file…」选择下载的包（或从 `/mnt/download` 路径导入）。
2. 确认导入 → 连接步骤显示凭据行，文案以 **"GitHub says:"** 开头（包的 `firstConnect` 文案，
   含创建令牌的说明）。
3. 在任意输入框粘贴令牌（勾选 Remember on this device = 本机保存）。Locus 只把它发往
   `https://api.githubcopilot.com/mcp/`（`Authorization: Bearer …`），并做**真实验证**
   （initialize → tools/list）成功后才显示 Connected · N tools。
4. 从聊天进入（"+" 菜单的 Connect GitHub (read-only)…）时：设置是覆盖层，草稿不被触碰；
   验证成功后设置自动关闭、焦点回到 composer（回到原任务）。

## 5. 重连（401 恢复）

- 令牌被服务拒绝（过期/吊销）后：凭据标记 rejected（值丢弃、绑定记录保留），设置卡片读
  **Reconnect required**；任务内弹出**每个凭据版本一次**的重连卡（包的 `credentialRejected`
  文案），取消后保留为手动恢复入口，刷新后由持久 pending 记录恢复。
- 迟到的旧 401（请求发出后凭据已被替换）不作废新连接、不弹卡。
- 卡上的「继续任务」是一条新用户消息（含"不得重放结果未知的写操作"的规则）。

## 6. 卸载清理

「设置 → Capabilities」对 `locus-github` 执行 Uninstall（两步确认）→ 刷新后：

- GitHub 的连接卡片、聊天入口消失（Connections 回到空态）；
- 待重连卡消失；
- 本地连接记录（MCP connection record）被删除。

## 7. 自动化证据（受控服务，CI 可绑定端口）

`node tests/e2e-github-connection.cjs`（全新 profile，stand-in 服务绑定自由端口）覆盖：
空白无 GitHub → 导入 → 包文案首次连接（错令牌 401 → 包的 credentialRejected 文案 → 正确
令牌真实验证 → 回到原任务草稿）→ 真实发现工具并读取一个 PR（受控固定结果）→ 任务内 401 →
重连卡 → 刷新恢复 → 迟到的旧 401 → 卸载+刷新全清理 → 非 GitHub MCP 包跑同一套首次连接/重连
并验证缺文案时的通用兜底 → 泄漏扫描。单元：`npm test`（50 套件，含 connection-recovery 两套
105 项检查）。

## 8. 待完成（若停在授权阶段）

- **已通过的受控用例**：上述 §7 全部（真实协议线，受控 stand-in；不含真实 GitHub 凭据）。
- **待完成的真实用例**（需要所有者在页面内填写真实只读令牌，记录省略凭据值）：
  真实 GitHub 端点 `initialize + tools/list`（官方只读端点约 74 个工具）→ 读取一个真实 PR
  （`pull_request_read`）→ 真实 401（吊销该令牌后）走 §5 重连。
