# 成本与实测证据

[English](ECONOMICS-AND-BENCHMARKS.md) · [文档目录](README.md) · [来源审计](evidence/2026-12-11/README.md)

核验日期：**2026-12-11**。本文分别标明公开费率、场景假设、归档观测与可执行契约。Product 基线为 `f650b1debd270d30214a82075be3ca9afe0f63ff`；其锁定的 Runtime 与 Harness 提交分别为 `415878e917b5496ce9ac3ea9ce3183fe1c28ba13`、`f528f74c70566ea46374463827681a63b5cab884`。

## 1. 透明单位经济模型

浏览器卸载让轻量文件、文本与文档任务无需运营方为每位用户运行执行容器。浏览器提供计算和本地工作区存储；运营方仍需核算应用分发、可选转发流量、模型推理与外部服务。

### 一手公开资源费率

以下均为美元价格，已于 **2026-12-11** 通过真实 HTTP GET 获取。一手发布机构为 E2B、Modal、Amazon Web Services、Cloudflare；这些定价页没有个人作者署名。精确页面标题、响应哈希、短摘录与核对说明保存在[审计记录](evidence/2026-12-11/README.md)。

| 运行时与一手定价页 | 公开资源单价 | 下文采用的配置与计费方式 |
| --- | --- | --- |
| [E2B — Pricing](https://e2b.dev/pricing) | $0.000014/vCPU·秒；$0.0000045/GiB·秒 | 1 vCPU + 1 GiB，活跃与空闲运行期间均计费，按秒计费。这是所选配置，不代表默认沙箱规格。 |
| [Modal — Pricing: Pay per second for GPUs and CPUs](https://modal.com/pricing) | **Sandbox** 非抢占费率：$0.00003942/物理核·秒；$0.00000667/GiB·秒。页面将 1 物理核描述为相当于 2 vCPU。 | 活跃平均使用 0.5 物理核；空闲 CPU 按 0.125 核最低值计费；全程平均驻留内存 1 GiB。这是最低预留下的使用量假设，不是预留峰值 CPU。计费取 max(request, usage)。 |
| [AWS Fargate Pricing](https://aws.amazon.com/fargate/pricing/) | Linux/x86，美国东部（弗吉尼亚北部）：$0.000011244/vCPU·秒；$0.000001235/GB·秒。AWS 此处将 GB 定义为 1024³ 字节。 | 1 vCPU + 2 GiB，每个新启动的 Linux 任务最低计费 60 秒，之后按整秒计费。从镜像下载开始计时。含 20 GB 临时存储，假设没有额外付费存储。 |
| [Cloudflare Containers — Pricing](https://developers.cloudflare.com/containers/platform/pricing/) | $0.000020/活跃 vCPU·秒；$0.0000025/配置 GiB·秒；$0.00000007/配置磁盘 GB·秒 | `standard-2`：1 vCPU + 6 GiB + 12 GB 磁盘。假设活跃 CPU 为 1 vCPU，空闲 CPU 为 0；内存与磁盘计费至休眠。计量粒度 10 ms。 |

这些产品提供的资源组合不同，因此明确列出规格与计费方式。任务时长是场景输入，不是跨厂商相同吞吐的实测结果。

### 公式与敏感性假设

以下两档均为**免费用户：10 万免费 DAU 与 100 万免费 DAU**。设 `D` 为 DAU，`k` 为每用户每日任务数，`a` 为含计费启动过程的活跃秒数，`i` 为空闲保活秒数，`N = 30 × D × k`。每个动作分别启动沙箱，并在 `a + i` 后结束；采用池化、复用或其他超时时间时，可替换计费存活时间重新计算。模型假设容量足够，且没有超出所列平均值的额外计费 CPU 或内存。

| 场景 | k | a | i | 每动作运行秒数 | 场景解释 |
| --- | ---: | ---: | ---: | ---: | --- |
| 低 | 1 | 3 | 2 | 5 | 每日一次短文件/文本操作，很快释放 |
| 中 | 3 | 10 | 20 | 30 | 数次轻操作，保留短暂交互等待 |
| 高 | 5 | 30 | 90 | 120 | 更多文档操作，保留更长会话 |

**地区与额度口径。** E2B 公开费率表不按地区拆分；其 $100 额度为一次性额度，表中未扣。Modal 各行采用**未指定容器地区**的基准价（乘数 1）。其[地区选择文档](https://modal.com/docs/guide/region-selection)规定：显式选择宽区域为 **1.15×**，细区域为 **1.75×**；复算时用 `C_Modal(region) = C_Modal(base) × region_multiplier`。最低预留为 **0.125 物理核与 128 MiB**；模型假设平均驻留内存为 1 GiB。Starter 的 **$30/月**与 Team 的 **$100/月**计算额度未扣。AWS 只使用前述**美国东部（弗吉尼亚北部）、Linux/x86**示例。这些行是在所列条件下按公开标价进行的用量外推。

这些数值用于敏感性分析，不是实测用户行为。每月资源计费小计为：

```text
E2B   = N × (a+i) × (0.000014 + 0.0000045)
Modal = N × [0.00003942 × (0.5a + 0.125i) + 0.00000667 × (a+i)]
AWS   = N × max(60, ceil(a+i)) × (0.000011244 + 2 × 0.000001235)
CF    = N × [0.000020 × a + (6 × 0.0000025 + 12 × 0.00000007) × (a+i)]
```

这里的整秒场景都能被 Cloudflare 的 10 ms 粒度整除。AWS 对 5 秒、30 秒场景仍适用 60 秒最低计费。

| DAU | 场景 | 每月任务数 | E2B | Modal Sandbox | Fargate | CF Containers | Locus 沙箱 | Locus 边缘（假设） |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 100,000 | 低 | 3,000,000 | $277.50 | $307.01 | $2,468.52 | $417.60 | $0.00 | $5.00 |
| 100,000 | 中 | 9,000,000 | $4,995.00 | $4,461.75 | $7,405.56 | $6,076.80 | $0.00 | $5.30 |
| 100,000 | 高 | 15,000,000 | $33,300.00 | $27,527.63 | $24,685.20 | $37,512.00 | $0.00 | $7.40 |
| 1,000,000 | 低 | 30,000,000 | $2,775.00 | $3,070.05 | $24,685.20 | $4,176.00 | $0.00 | $13.40 |
| 1,000,000 | 中 | 90,000,000 | $49,950.00 | $44,617.50 | $74,055.60 | $60,768.00 | $0.00 | $37.40 |
| 1,000,000 | 高 | 150,000,000 | $333,000.00 | $275,276.25 | $246,852.00 | $375,120.00 | $0.00 | $61.40 |

四个云端列是**未计账户费、未扣包含额度的资源用量原价小计**，不是总账单或容量报价。Locus 边缘列包含下文示例的 $5 账户费与相应额度。计算真实账单时，应先按资源项目扣除厂商包含用量，再加所选账户/并发套餐、网络、持久存储及服务费。E2B 公布 Pro 为 $150/月另加用量和并发扩容费；Modal 公布 Starter 为 $0、Team 为 $250/月另加计算费，并有套餐对应额度。Cloudflare 的 $5 Workers Paid 套餐含 25 GiB·小时、375 vCPU·分钟、200 磁盘 GB·小时；Containers 还计 Worker 与 Durable Object 用量。表中云端小计未扣促销或协议折扣。

容量是独立输入：`平均存活沙箱数 = N × (a+i) / 2,592,000`；峰值并发还取决于应用到达分布与所选套餐。DAU 本身不能确定可部署容量。**100 万免费 DAU 高档**平均约 **6,944 个存活沙箱**，超过 E2B 公开 Pro 的 **1,100** 并发上限。因此该行为标价外推，不表示公开 Pro 套餐能承载该容量；容量与 Enterprise 报价是独立输入。

### Locus 执行与轻量转发

对这些在浏览器执行的动作，`C_sandbox = $0`：运营方无需启动执行容器。用户设备提供 CPU、RAM、能源与本地存储。

边缘示例假设：**每动作一次动态转发请求，每请求消耗 5 ms Worker CPU**，使用独立付费账户。这两项都不是 Locus 跑分。已核验的 [Cloudflare Workers 定价页](https://developers.cloudflare.com/workers/platform/pricing/) 列明 $5/月，含每月 1,000 万次请求，超出 $0.30/百万次；含 3,000 万 CPU·毫秒，超出 $0.02/百万 CPU·毫秒。Pages Functions 采用 Workers 计费。

```text
Q = N × relay_requests_per_action
C_edge = 5
       + 0.30 × max(0, Q - 10,000,000) / 1,000,000
       + 0.02 × max(0, Q × cpu_ms_per_request - 30,000,000) / 1,000,000
C_Locus = 0 sandbox containers + C_edge + application/asset delivery + remote services
```

纯本地工作不需要执行转发；嵌入方也可以使用已有模型端点。请以实测流量替换 `Q` 与 CPU·毫秒。表格将模型 token、API/MCP 服务费、资源/CDN 分发、应用托管放在执行对比之外，这些仍是宿主产品预算中的明确项目。普通 Worker 转发示例假设没有付费 Durable Object 用量。

通过 [`scripts/economics-model.mjs`](../scripts/economics-model.mjs) 复算所有行：

```sh
node scripts/economics-model.mjs
node scripts/economics-model.mjs --json
```

## 2. 一手论文与工程依据

以下来源均于 **2026-12-11** 获得 HTTP 200。它们支撑架构机制；上文 Locus 成本来自公开费率与假设计数，不是这些作者报告的 Locus 结果。

| 精确标题与来源 | 作者；会议/刊物与年份 | 核对结论与 Locus 对应关系 |
| --- | --- | --- |
| [Firecracker: Lightweight Virtualization for Serverless Applications](https://www.usenix.org/conference/nsdi20/presentation/agache)（[论文原文](https://files.usenix.org/s3fs-public/cdn/nsdi20-paper-agache.pdf)） | Alexandru Agache、Marc Brooker、Andreea Florescu、Alexandra Iordache、Anthony Liguori、Rolf Neugebauer、Phil Piwonka、Diana-Maria Popa。17th USENIX Symposium on Networked Systems Design and Implementation（NSDI '20），2020。 | 论文在最小 Linux 配置下报告每微虚拟机低于 5 MB 开销、低于 125 ms 启动至应用代码，并描述 Lambda 的预启动池与调度。专用虚拟化让隔离更经济，同时仍存在服务端内存、启动与调度工作；Locus 将模型中的轻执行移至客户端。这些历史论文数据不是当前厂商或 Locus 跑分。 |
| [Bringing the Web up to Speed with WebAssembly](https://github.com/WebAssembly/spec/blob/main/papers/pldi2017.pdf)（[PDF 字节](https://raw.githubusercontent.com/WebAssembly/spec/main/papers/pldi2017.pdf)） | Andreas Haas、Andreas Rossberg、Derek L. Schuff、Ben L. Titzer、Michael Holman、Dan Gohman、Luke Wagner、Alon Zakai、JF Bastien（按论文首页顺序）。ACM SIGPLAN Conference on Programming Language Design and Implementation（PLDI），2017。 | 形式语义、校验与低开销安全执行确立了 Wasm 作为实用编译目标的基础。这支撑 Locus 的浏览器执行底座；实际 Python/文档性能取决于任务、运行时与设备，因此接近原生的编译执行能力不等于所有 Python 代码的速度承诺。 |
| [Pyodide: Bringing the scientific Python stack to the browser](https://hacks.mozilla.org/2019/04/pyodide-bringing-the-scientific-python-stack-to-the-browser/) | Michael Droettboom。Mozilla Hacks，2019-04-16；工程文章。 | 实现将 CPython 与科学计算包带入浏览器，可视化案例省去了远端内核交互的网络往返。Locus 在本地变换与文件生成中采用相同的计算放置优势；成本收益来自模型中删除服务端执行，不是这篇文章提供了云成本实测。 |
| [WebAssembly on Cloudflare Workers](https://blog.cloudflare.com/webassembly-on-cloudflare-workers/) | Kenton Varda。Cloudflare Blog，2018-10-01；工程文章。 | 该部署展示了边缘运行时中的 Wasm 沙箱与已编译语言代码复用，提供可移植 Wasm 执行的工程依据；Locus 另行加入宿主控制、已核验启动资源与 Python 严格无网络权限契约。 |
| [Horcrux: Automatic JavaScript Parallelism for Resource-Efficient Web Computation](https://www.usenix.org/conference/osdi21/presentation/mardani) | Shaghayegh Mardani、Ayush Goel、Ronny Ko、Harsha V. Madhyastha、Ravi Netravali。15th USENIX Symposium on Operating Systems Design and Implementation（OSDI ’21），2021。 | 在[论文 §6/6.2 的冷缓存评估](https://www.usenix.org/system/files/osdi21-mardani.pdf)中，浏览器计算延迟中位数下降 31–44%，**Page Load Time 改善 18–29%**，**Speed Index 改善 24–37%**；实验覆盖 650 余个页面、三款手机及 LTE/Wi-Fi。摘要将加载改善合写为 18–37%，不能把该范围单独归给 Page Load Time。这支持客户端计算与调度对延迟的重要性；既不是 Locus 结果，也不是云成本基准。 |

Wasm 平台允许宿主提供 API。Locus 更严格的 Python 网络与凭据权限来自自身[安全模型](SECURITY-MODEL.md)及 [D1/D2](DECISIONS.md)，不能仅由 Wasm 推导。

## 3. Locus 观测值与防御性证据

下表的“0 MB”指 **Shell/VFS 路径不额外下载 Pyodide/启动资源**，不包括应用 JavaScript 和用户主动请求的资源，不代表零 RAM 或整个应用零字节。现有证据确立懒执行路径，没有提供跨设备通用的毫秒延迟分布。

| 主张 | 保留证据与范围 | 复现或契约路径 |
| --- | --- | --- |
| Shell/VFS 不下载 Python | Runtime 生命周期 LC1c 记录 prepare 阶段零下载；LC6f 在没有 Python 实例时执行非 Python Shell。Python 启动延迟到需要时发生。 | 锁定 SHA 的 Runtime：`tests/python-lifecycle.test.cjs`、`tests/shell.test.cjs`；Product [`tests/store-python-lifecycle.test.mjs`](../tests/store-python-lifecycle.test.mjs)。 |
| 核验后按需启动 Python | 宿主核对启动资源大小与 SHA-256；能力 wheel 在 READY 前经校验并离线安装。 | Runtime：`tests/python-bootstrap-integrity.test.cjs`、`tests/e2e-python-bootstrap.cjs`、`tests/e2e-python-plugin-runtime.cjs`。Product [`tests/e2e-m3c-python-integration.cjs`](../tests/e2e-m3c-python-integration.cjs)。 |
| 6.63 MB Word 包经 `/fetch` 0.48 s 拉取 | [2026-12-10 生产 RC2 验活](LIVE-ACCEPTANCE-2026-12.md#rc2-production-release-update-2026-12-10)：HTTP 200，SHA-256 与目录一致，部署 `17fa121e-b87e-40f2-9a44-bcbc9cc7c345`。这是一次归档传输观测；已提交验收记录不足以确定 0.35 s TTFB。 | 转发实现 [`functions/fetch.js`](../functions/fetch.js)；[`tests/fetch.test.mjs`](../tests/fetch.test.mjs)。新的线上拉取应另记 URL、字节数、哈希、计时与网络环境。 |
| 真实模型 SSE 在 47.709 s 后完成、无 504 | [本地预览验收](LIVE-ACCEPTANCE-2026-12.md#results)，Product `f857c91b70c478b7b562e7c00099be67902a43cd`；另一次 Stop 保留 861 字符。这是本地预览观测，不是生产模型验收通过。 | [`tests/stream-controller.test.mjs`](../tests/stream-controller.test.mjs)、[`tests/e2e-streaming.cjs`](../tests/e2e-streaming.cjs)（受控 HTTP 流式 fixture，不重建该次历史模型运行）。 |
| 严格 CSP 的 Python 无网络边界 | 既有防御性断言检查 `connect-src 'none'`，并断言未授权探针请求为零。允许的宿主请求提供计数器正向基线；不能只以异常文本作为证据。 | Product [`tests/e2e-m3c-python-integration.cjs`](../tests/e2e-m3c-python-integration.cjs)，B-NET/B-PY；Runtime `tests/e2e-python-browser-authority.cjs`。本次证据更新不新增漏洞复现。 |
| 凭据不进入模型可达状态 | D2 禁止原始密钥进入 VFS、Python、工具输出、历史。既有 canary 断言抽查模型可见/历史/DOM 等出口；宿主凭据持久化是 D12 下另行默认保存的本地存储。 | [`tests/credentials.test.mjs`](../tests/credentials.test.mjs)、[`tests/credential-wiring.test.mjs`](../tests/credential-wiring.test.mjs)、[`tests/e2e-credentials.cjs`](../tests/e2e-credentials.cjs)，E-C10；[安全模型](SECURITY-MODEL.md#10-secrets)。 |
| 宿主续期与连续 20 次工具错误暂停 | 默认 128 次业务工具调用；批准续期增加 64 次。最近 10 次业务调用均失败时锁定续期；续期不清零错误；连续 20 次业务工具失败暂停派发。这是工具错误，不是 20 轮模型对话。 | 锁定 SHA 的 Harness：`src/tool-budget.js`、`tests/tool-budget.test.mjs`；Product [`tests/product-integration.test.mjs`](../tests/product-integration.test.mjs)，I9/I10，以及 [`tests/task-limit-settings.test.cjs`](../tests/task-limit-settings.test.cjs)。 |

表中将归档测量与既有测试契约分别标明。计数器/canary 断言证明所覆盖的出口与用例，不是普适安全认证。唯一边界仍是模型可控内容与受信任宿主代码，遵循 [DECISIONS D1](DECISIONS.md#d1)。

从干净的 Product 检出运行标准验证入口：

```sh
npm ci
npm run build
npm test
node scripts/economics-model.mjs
```

构建后，普通 Chrome UI 与响应式检查使用 `node tests/run-browser-gates.cjs e2e-ui.cjs e2e-responsive.cjs`。Product 没有 `test:e2e` npm 脚本。若覆盖 `BROWSER_GATE_PORT`，必须同时把 `E2E_APP_URL` 设为相同预览端口并带 `/?e2e=1`；这些套件否则仍访问默认 4173 端口。独立的 `node tests/e2e-streaming.cjs` fixture 需要 Chrome、已构建的 `dist/`、可由 `NODE_PATH` 或 `MINIFLARE_PATH` 解析的 Miniflare（fixture 文件头记录版本 4.20251125.0），以及位于 `PATH` 或由 `OPENSSL` 指定的 OpenSSL。它创建自己的本地 HTTPS fixture，只信任该 fixture CA；不会重放归档的真实模型样本。这些工具是环境前提，不是新增的 Product 包依赖。

依赖 Chrome 的证据由既有[浏览器门禁入口](../tests/run-browser-gates.cjs)及其[套件注册表](../tests/helpers/browser-gate-suites.cjs)管理；前提条件见[测试说明](TESTING.md)。Runtime 测试路径属于锁定 Runtime SHA 的独立检出，因为发布的依赖包包含运行时源码，不包含上游测试树。重新本地运行产生新的观测；0.48 s 传输与 47.709 s 模型会话仍是有日期的历史记录。

## 4. 消费级场景与贡献毛利

架构机会在于：向大规模消费级用户提供能产出文件的动作，而每次动作不再增加执行容器存活时间。云端服务同样可以生成这些格式；浏览器计算放置改变的是单动作成本，并让用户授权的本地工作区直接参与。

| 场景 | 浏览器执行路径 | 经济影响与能力前提 |
| --- | --- | --- |
| AI 伴侣或虚拟恋人 | Shell/VFS 写出排版 HTML 情书与 SVG 纪念卡；按需 Python 配合已安装 Word 能力生成 `.docx`。纯 Python 可以构造标准 MIDI `.mid` 字节，无需额外音乐包。 | 更多文件交互复用本地 CPU 与 OPFS 持久状态。MIDI 播放需要兼容播放器或合成器；能生成文件不代表所有浏览器都能直接播放音频。这些是组合方式，不是新增跑分。 |
| 手机优先的 Word 流程，无需安装桌面软件 | 具备 `showDirectoryPicker` 的兼容浏览器在用户授权后，通过 `LocalDirectoryWorkspace` 挂载本地目录；目录选择器不可用时，OPFS 与显式上传/导出提供本地文档路径。Word 修改使用已安装能力。 | 执行留在授权浏览器工作区，不需要运营方文档容器。目录挂载取决于浏览器/设备 API，不宣称每种 Android 浏览器都支持。 |
| 初创 SaaS 文档交付 | 嵌入无框架依赖的 Runtime/Harness，接入宿主已有模型端点，在浏览器工作区生成交付文件。 | 文档生成增加的执行容器费为 $0；宿主核算推理、应用分发、转发/API 用量，无需运营文档执行后端即可提供该功能。 |

用贡献毛利公式表达条件：

```text
Contribution = allocated feature revenue - other variable costs - execution costs
Cloud execution = metered sandbox resource cost + applicable platform/network charges
Browser execution = $0 sandbox fee + attributable relay/asset/service cost
```

以 **10 万 DAU 中档**为例：假设每动作分摊收入 $0.001、其他变动成本 $0.0005（这是业务假设，不是实测变现）。每月 900 万动作对应收入 $9,000、其他变动成本 $4,500。采用 E2B 模型计算费 $4,995 时，未计套餐/网络费前贡献为 **−$495**；采用本地执行与示例 $5.30 转发费时，未计额外资源/服务费前贡献为 **+$4,494.70**。浏览器功能贡献转正的条件为 `分摊收入 > 其他变动成本 + 归属的浏览器分发/转发成本`。当宿主的真实输入满足此不等式时，浏览器卸载可以把原本负贡献的交互变为正贡献。

架构师可利用模型与 [HTTP 审计](evidence/2026-12-11/README.md)，用自己的实测输入替换所有价格、时长、资源平均值、转发次数与收入假设。
