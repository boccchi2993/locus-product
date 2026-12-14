# 能力导入结果的可靠性修复方案

2026-12-14 · 待实施 · 涉及 locus-product 与 locus-example-capabilities

目标是让用户和模型能准确回答三个问题：刚才导入的是哪个包，用户是否确认，包现在能否使用。当前最紧迫的风险是串读另一份报告、把取消或启用失败当成可用，以及提交结束后再次记录相反的结果。没有证据表明这些问题绕过了用户确认或已经造成生产数据丢失。

## 优先级和交付顺序

| 顺序 | 改动 | 验收底线 |
|---|---|---|
| P1-A，立即 | 示例能力的读取规则与 Product 文档 | 不用目录末项认领本次操作。取消即停止，启用失败不得报可用 |
| P1-B，立即 | Product 的提交、取消、关闭和刷新 | 同一次尝试最多产生一个终态。刷新失败不能推翻已提交的事实 |
| P1-C，随 B 交付 | Product 报告写入和裁剪 | 并发不覆盖，迟到的回调不改变另一尝试的结论 |
| P2，随后 | 引入能从交付追到结果的标识 | 即使同包同版本重复导入，也能匹配本次操作，旧报告仍可读 |

A 与 B 可并行。C 可独立做服务测试，再接入 B 的状态机。不要让 A 等待新字段、下一版 Runtime 或 P2。短期兼容现有 schema，保留现有安装确认、凭据隔离、包校验和失败记录。以下均为方案，不表示已经修复或发布。

### 核查基线

- Product [main f650b1d](https://github.com/boccchi2993/locus-product/tree/f650b1d) 和 [stable e5a2942](https://github.com/boccchi2993/locus-product/tree/e5a2942) 的 [报告服务](../src/capability-import-reports.js) 一致。两版 store 中提交成功、刷新异常、取消这几条路径表现相同。分支状态不能证明当前线上版本。
- 示例仓库 [669a0ab 的 SKILL §5 步骤 5–6](https://github.com/boccchi2993/locus-example-capabilities/blob/669a0ab/capabilities/capability-authoring/skills/capability-authoring/SKILL.md#L215-L246) 要求按文件名读最后一份。Product [C4 §2.4 和 §4](./C4-CAPABILITY-AUTHORING.md) 也需要更正。现有 [测试的读取辅助函数](../tests/capability-import-reports.test.mjs#L330-L340) 已经注明不同 slug 在同一秒内按字母排序，并按报告内的 at 选取。
- 下文复现使用 Node 24、真实报告模块及提取的 store 函数。时钟、文件系统和下游调用可控。并发、失败路径是局部复现，未测实际用户发生频率。

## A　先识别本次交付，再判断结果

文件名时间戳只到秒。后缀 `~02` 能区分同一秒、同一 slug 下的顺序写入。不同 slug 共用一秒时，最大文件名可能属于更早的操作；即使 at 晚于其他报告，也可能属于别的包。

**短期读取规则**

1. 交付前记录现有报告文件集合和目标包的 id、version、可用的文件名或路径。目录最多保留 20 份，取集合差时允许旧文件已被清理。避免只记录一个最大文件名。
2. 用户反馈后读取新增候选。对已经存在的同名文件不能凭名称推断是否更新。有明确 id、version 时逐项匹配，同时核对 source、label 与已知导入入口。用户从本地文件导入时 label 可能只有文件名，不能要求与 VFS 绝对路径相等。检查失败的报告可能没有 id 和 version，只有能唯一关联的诊断才归给目标包。
3. 在匹配范围内按 JSON 的 at 排时间线。多次尝试无法区分、时间并列、文件损坏、只有无关结果或报告写入失败时，显示“本次导入结果待核实”。允许短暂等候异步落盘，再查看已安装列表、版本和启用状态。不能据此要求用户重复导入。安装列表只能证明当前状态，不能证明本次确认。
4. 先看 userAction，再看 stage、ok 和 result。说明写入 SKILL 和 C4，并用示例覆盖以下分支。

| 观察 | 正确响应 |
|---|---|
| cancelled，即使 inspect / ok=true | 用户取消。停止，保留交付物。不自行升版、重打包或重新弹窗 |
| inspect / ok=false | 检查被拒绝，说明具体诊断。先确认对应文件 |
| confirmed / commit / ok=false | 用户确认过，但提交过程报错。先核对包状态，避免盲目重试 |
| confirmed / commit / ok=true，enabled=false、enableError 非空或状态为 error | 已安装但未启用或启用失败。说明原因，提供启用或排错入口 |
| confirmed / commit / ok=true，enabled 缺失或为 null | 同版本重复导入或替换可能没有该字段，按当前能力状态判断，不能把 null 当 true |
| 已就绪、已启用 | 可以说明用法。还有待连接的凭据或服务时标明待连接，不宣称远端调用已经验证 |

依据见 [提交与自动启用](../src/capability-packages.js#L441-L489)、[确认及取消](../src/ui/store.js#L1112-L1214)。导入报告不加入密钥、授权头、提交 token 或原始凭据。报告只能证明导入阶段的结果。要证明新插件确实工作，还需独立任务的实际工具调用和输出。

## B　一个尝试只结算一次

[确认函数](../src/ui/store.js#L1112-L1192) 先记成功，再刷新包列表，两者位于同一 try 内。刷新抛错会再写一条 capability_commit_failed。catch 还会恢复带 summary 的对象，[取消函数](../src/ui/store.js#L1193-L1214) 由此把关闭错误提示当成一次新取消。[对话框](../src/components/CapabilityImportDialog.vue#L73-L82) 在提交中禁用了确认按钮，但取消入口也需要保护。

**建议实施**

- 在文件与路径两个入口为一次检查创建独立状态。检查失败直接结束，检查成功进入待确认。仅待确认允许取消或确认。确认时在首个 await 前同步切换为提交中；界面禁用重复确认和取消，store 同样检查，避免其他入口绕过 UI。
- 把提交、连接状态投影、刷新和通知分开处理。以包管理器返回的结果为依据，提交后的投影、连接面板、列表刷新失败只提示相应阶段，保留已知提交结果和恢复入口。注意 [commitCapabilityPackage](../src/ui/store.js#L386-L394) 内部还有同步投影，不能只移动最后一次刷新。若底层写入后才抛错且提交状态未知，先核对存储，不能断言已回滚。
- 由同一个终态处理函数在异步写报告前标记尝试已结束。提交失败进入独立错误视图，不再保留可取消的待确认 summary。关闭结果页、关闭连接面板和刷新列表不写新导入报告。重试先重新检查，使用新尝试。
- 检查和提交的回调只更新所属尝试，不能用旧结果覆盖后来打开的界面。保留用户未决定就刷新或关闭页面时不写报告的约定。报告落盘失败另报存储问题，不能回滚成功安装或要求重新提交。

**局部复现矩阵**：固定一个有效 summary，以可控的提交返回、刷新函数和报告收集器调用 confirmCapabilityImport，再按需调用 cancelCapabilityImport。提交次数和报告数均需断言。

| 注入及操作 | 修复前观察 | 通过标准 |
|---|---|---|
| 提交 ready，刷新正常 | 成功一份 | 保持一份，刷新后状态正确 |
| 提交返回 enabled=false 和 enableError | ok=true，启用失败单列 | 保留字段，界面和读取方都提示未启用 |
| 待确认直接取消 | inspect / ok=true / cancelled | 仅此一份，提交次数为零 |
| 提交拒绝后关闭 | 失败后又记 cancelled | 仅失败一份 |
| 提交成功后刷新抛错，再关闭 | 成功、失败、取消共三份 | 成功一份，另有刷新提示，可只重试刷新 |
| 提交 promise 未完成时再次确认、取消 | 待补真实交互测试 | 提交调用一次，最终一份，无取消记录 |

## C　报告写入不能互相覆盖

[record](../src/capability-import-reports.js#L125-L163) 先列目录，再选名、写入和裁剪。并发调用可能同时看见空目录。以下代码可在 Product 根目录执行，无需网络、账号或真实用户数据。

```bash
node --input-type=module <<'JS'
import { createImportReports } from './src/capability-import-reports.js'
function fixture() {
  const files = new Map()
  let t = Date.parse('2026-10-31T06:22:18.100Z')
  const provider = {
    list: async () => [...files.keys()].map(name => ({ kind: 'file', name })),
    write: async (path, bytes) => files.set(path.split('/').pop(),
      JSON.parse(new TextDecoder().decode(bytes))),
    remove: async path => files.delete(path.split('/').pop())
  }
  const service = createImportReports({ resolveHome: () => provider, now: () => new Date(t) })
  return { files, record: service.record, advance: () => { t += 800 } }
}
const first = { id: 'zulu', version: '1.0.0', stage: 'commit', ok: true, userAction: 'confirmed' }
const second = { ...first, id: 'alpha', stage: 'inspect', userAction: 'cancelled' }
const a = fixture()
await a.record(first)
a.advance()
await a.record(second)
const byName = a.files.get([...a.files.keys()].sort().at(-1))
const byTime = [...a.files.values()].sort((x,y) => x.at.localeCompare(y.at)).at(-1)
console.log('name vs time', byName.id, byTime.id)
const b = fixture()
const names = await Promise.all([b.record(first), b.record({ ...second, id: first.id })])
console.log('concurrent names / count', names, b.files.size)
JS
```

当前输出为 zulu、alpha，随后两个同名文件，目录只剩一份。上半段验证文件名的局限，不能只改成取全目录最大的 at。下半段是两个独立尝试的服务级用例，未宣称真实浏览器每次点击都会重现。

- 同一写入者按目标存储串行处理选名、写入和裁剪。前一项失败不能阻塞后续记录。保留每次解析当前挂载的行为，避免切换工作区时把旧结果写到新存储。
- 共享 OPFS 的多标签页需要跨页面协调或能独立保证唯一性的命名方案。单页面队列只能解决单页面竞争。验收时让两个独立服务共享同一个 provider，固定同秒同包，验证两个内容均能读回。保留原有同名顺序测试。
- 裁剪只处理报告，按有效时间保留最近 20 份，时间并列采用稳定次序，不能用字母序推断业务因果。覆盖跨 slug、同毫秒、清理后续写、写入失败、损坏 JSON 和旧格式。保持失败可见，避免裁剪误删无关文件。
- 后续可用不含秘密的 attemptId 标记一次尝试，保证唯一写入。它只解决尝试去重；若需匹配交付，还要让交付方能获得对应的公开标识，例如包摘要与交付关联值。相同摘要可能对应多次尝试。不得复用内部提交 token。字段演进和旧包兼容另行评审。

## 合并前验证

1. Product 扩展 [单测](../tests/capability-import-reports.test.mjs) 与 [浏览器测试](../tests/e2e-import-reports.cjs)。新增断言先在原提交复现，再在候选提交验证。文件和路径入口都测，检查失败、取消、确认、连接、重复导入都覆盖。验证报告内容和实际包状态，不能只查文件个数。
2. Product 按顺序执行 `npm ci`、`npm run build`、`npm test`、`node tests/run-browser-gates.cjs`。Examples 在独立分支更改 SKILL、相应测试与包版本，执行 `npm ci`、`npm test`、`npm run build`、`npm run check`。增加误认其他包、取消、启用失败和没有新报告的固定样例。用生成的包在候选 Product 上走一次真实导入。旧版已安装包需要显式升级。
3. 记录两仓候选 SHA、首次失败、通过日志和生成包摘要。保留现有测试和仓库合并规则。文档 PR 的 CI 只能证明文档变更未破坏基线，不能代替上述修复验证。

## 其他风险的处理边界

- [Runtime 当前锁定版 diffOut](https://github.com/boccchi2993/locus-runtime/blob/415878e9/src/worker-assets.js#L707-L730) 仍核对同大小文件内容。保留该路径，增量同步落地前加 mmap、同尺寸覆写、恢复 mtime、删除与重命名的全量对照用例。仅比较钩子命中的文件会漏掉未命中的修改。现阶段没有依据要求回滚 Runtime。
- [B-PY1 跟踪记录](../TODO.md#L92-L108) 与端口、Chrome 就绪和导入排序故障分别处理。保留原始异常和探针计数，不以其他 CI 修复关闭该项。不要因过期交接描述删除 [持久授权](./APPROVALS.md#L93-L98)。
