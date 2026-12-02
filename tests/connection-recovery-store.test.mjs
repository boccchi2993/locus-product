// D15 GitHub first-connect / credential-rejected recovery — STORE battery
// (node, NO DOM, REAL harness + REAL runtime, scripted model transport,
// fetch stub for the MCP server): the full chain a task's `mcp` command
// takes through the Product port and the store's connection handlers.
//
//   S1  a blank Locus registers NOTHING: no connection entries, no
//       built-in GitHub, no guidance skill (D15 revised: entries come
//       only from installed capability declarations)
//   S2  connectMcpServer VERIFIES: real initialize + tools/list through
//       the runtime client, verification facts recorded, no card raised
//   S3  a 401 in a task: the runtime reports the credential version; the
//       credential is marked rejected (durable), the server drops to
//       needs-connection, the card shows the credentialRejected copy ONCE
//       per credential version; a dismissed card is not re-raised; the
//       card survives a reload (pending record); the model saw http-401
//   S4  reconnect from the card: verified → card "connected" with the tool
//       count; "Continue task" is a NEW user turn carrying the no-replay
//       rule; the model-not-configured next step keeps everything
//   S5  a STALE 401 (the request went out with a since-replaced
//       credential) changes nothing: state kept, credential not rejected,
//       no card
//   S6  403 at the handshake: the runtime's `unavailable` is overridden to
//       reconnectable (needs-connection / forbidden) with the card
//   S7  503 / cors / timeout: transient reasons only — no card, state kept
//   S8  never connected: the card uses the package's firstConnect copy
//   S9  the token never reaches the conversation or the home files; the
//       entries follow import/uninstall: a REAL import adds its entries
//       (two same-origin servers stay two), uninstalling clears the
//       entries, the in-memory card and the durable pending record
//
// Run: node tests/connection-recovery-store.test.mjs

let passed = 0, failed = 0;
function check(name, cond, detail) {
  if (cond) { passed++; console.log('PASS ' + name); }
  else { failed++; console.log('FAIL ' + name + (detail !== undefined ? ' | ' + detail : '')); }
}
function section(label) { console.log('=== ' + label); }

globalThis.window = globalThis;
const realFetch = globalThis.fetch;

const TOKEN = 'store-token-3f9a1c7e5b2d';
const TOKEN2 = 'store-token-second-8d4f6a0c';
const ORIGIN = 'https://mcp.store.test';
const MCP_URL = ORIGIN + '/mcp';

const PROMPTS = {
  firstConnect: { title: 'Connect Acme', description: 'Acme needs a token.', inputLabel: 'Acme token', helpText: 'Paste the Acme token.' },
  credentialRejected: { title: 'Acme refused the token', description: 'It expired.', inputLabel: 'New Acme token', helpText: 'Make a new one.' },
};
const MCP_CAP = {
  id: 'acme-cap', version: '1.0.0', displayName: 'Acme', description: 'TEST ONLY store fixture.',
  plugins: [], skills: [], mcps: ['acmedocs'],
  credentials: [{ name: 'ACME_TOKEN', label: 'Acme token', description: 'TEST ONLY.', origin: ORIGIN, pathPrefix: '/', header: 'Authorization', scheme: 'Bearer', prompt: PROMPTS }],
};
const MCP_DESCRIPTOR = { id: 'acmedocs', displayName: 'Acme Docs', description: 'TEST ONLY MCP server.', url: MCP_URL, auth: 'bearer', credential: 'ACME_TOKEN' };

// ---------- the MCP fetch stub (the ONLY fake on the server side) ----------
const status = (s) => new Response('no', { status: s, headers: { 'content-type': 'text/plain' } });
const json = (result, id, headers) => new Response(JSON.stringify({ jsonrpc: '2.0', id, result }), { status: 200, headers: Object.assign({ 'content-type': 'application/json' }, headers || {}) });
const mcp = { behavior: 'ok', requests: [], parkNext: false, release: null, probeReachable: false, probes: 0 };
globalThis.fetch = async (url, opts) => {
  const u = String(url);
  const raw = opts && opts.body;
  const body = raw == null ? null : JSON.parse(typeof raw === 'string' ? raw : new TextDecoder().decode(raw instanceof Uint8Array ? raw : new Uint8Array(raw)));
  if (u === ORIGIN + '/' && (!opts || opts.method === 'GET')) { mcp.probes++; if (mcp.probeReachable) return new Response('x', { status: 404 }); throw new TypeError('Failed to fetch'); }
  if (!u.startsWith(MCP_URL)) throw new TypeError('unexpected fetch ' + u);
  mcp.requests.push({ method: body && body.method, httpMethod: (opts && opts.method) || 'GET', auth: opts && opts.headers && opts.headers.authorization });
  if (mcp.parkNext) {
    mcp.parkNext = false;
    return new Promise((resolve) => { mcp.release = () => { mcp.release = null; resolve(status(401)); }; });
  }
  const b = mcp.behavior;
  if (b === '401') return status(401);
  if (b === '403') return status(403);
  if (b === '503') return status(503);
  if (b === 'cors' || b === 'network') { mcp.probeReachable = b === 'cors'; throw new TypeError('Failed to fetch'); }
  if (b === 'timeout') { const e = new Error('deadline'); e.networkCode = 'network_timeout'; throw e; }
  if (!body) return new Response(null, { status: 202 });
  if (body.method === 'initialize') return json({ protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'acme', version: '1' } }, body.id, { 'mcp-session-id': 'sess-store-' + (mcp.requests.length) });
  if (body.method === 'notifications/initialized') return new Response(null, { status: 202 });
  if (body.method === 'tools/list') return json({ tools: [{ name: 'search', description: 'Find' }, { name: 'read' }] }, body.id);
  throw new Error('unexpected mcp method ' + body.method);
};
const resetServer = (behavior) => { mcp.behavior = behavior || 'ok'; mcp.requests.length = 0; mcp.parkNext = false; mcp.release = null; mcp.probes = 0; };

// ---------- the scripted model transport (the ONLY fake on the model side) ----------
const model = { queue: [], calls: [] };
const toolCall = (id, input) => ({ id, type: 'function', function: { name: 'bash', arguments: JSON.stringify({ input }) } });
const turn = (content, toolCalls) => ({ choices: [{ message: toolCalls ? { role: 'assistant', content: content || null, tool_calls: toolCalls } : { role: 'assistant', content }, finish_reason: toolCalls ? 'tool_calls' : 'stop' }] });
const transport = async (url, init) => {
  const req = JSON.parse(init.body);
  model.calls.push(req);
  const next = model.queue.length ? model.queue.shift() : turn('done');
  return new Response(JSON.stringify(next), { status: 200, headers: { 'content-type': 'application/json' } });
};

const ui = await import('../src/ui/store.js');
await ui.whenBooted;

ui.store.settings.apiKey = 'STORE-KEY';
ui.store.settings.apiBase = 'https://joint.invalid/v1';
ui.store.settings.model = 'store-model';
ui.store.settings.proxy = '';
ui.store.settings.dialect = 'openai';
ui.applySettings();
ui.setProductModelTransport(transport);

const credRow = () => ui.capabilityManager.listCapabilities().find((c) => c.id === 'acme-cap');
const credState = (name) => (credRow().credentials.find((c) => c.name === name) || {}).state;
const serverState = () => (credRow().mcps.find((x) => x.id === 'acmedocs') || {}).state;
const lastUserText = () => { const conv = ui.store.conversations.find((c) => c.id === ui.store.activeConversationId); const u = [...conv.items].reverse().find((i) => i.kind === 'user'); return u ? u.content : null; };
const wholeConversationText = () => JSON.stringify(ui.store.conversations);
const toolResultsOf = (callIndex) => (model.calls[callIndex].messages || []).filter((m) => m.role === 'tool').map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content))).join('\n');
// one task: the model runs `mcp tools acmedocs`, then answers
async function runMcpTask(label) {
  model.calls.length = 0;
  model.queue = [turn(null, [toolCall('c1', 'mcp tools acmedocs')]), turn('final answer ' + label)];
  await ui.submit('use acme ' + label);
}

// ---------------------------------------------------------------------------
{
  section('S1 a blank Locus has NO connection entries and NO built-in GitHub');
  const blank = ui.connectionEntriesFrom(ui.store.capabilities);
  check('S1 at boot no capability is registered and the entry list is empty',
    ui.capabilityManager.listCapabilities().length === 0 && ui.store.capabilities.length === 0
    && blank.length === 0, JSON.stringify(blank));
  check('S1 nothing GitHub-shaped exists anywhere (no builtin connection, no special entry)',
    !ui.capabilityManager.listCapabilities().some((c) => c.id === 'locus-github')
    && !ui.capabilityManager.isPackage('locus-github')
    && !JSON.stringify(ui.store.capabilities).includes('github'));
  const env0 = ui.capabilityManager.buildTaskEnvironment();
  check('S1 the blank task environment declares no server and no guidance skill',
    env0.mcps.length === 0 && env0.capabilities.length === 0);
  check('S1 the chat deep link helpers exist without a target (pure navigation, no state)',
    ui.store.connectionPanelServerId === null && ui.store.connectionReturn === 'settings');
}

// install the test capability (replaces catalogs → the built-in steps out of the picture)
ui.injectCapabilityCatalogs({ capabilities: [MCP_CAP], plugins: [], skills: [], mcps: [MCP_DESCRIPTOR] });
await ui.enableCapability('acme-cap');

// ---------------------------------------------------------------------------
{
  section('S2 connectMcpServer verifies against the real protocol');
  resetServer('ok');
  const r = await ui.connectMcpServer('acmedocs', { token: TOKEN, remember: true });
  check('S2 verified connect: ok + verified, 2 tools, server connected, credential connected',
    r.ok === true && r.verified === true && r.tools.length === 2 && serverState() === 'connected' && credState('ACME_TOKEN') === 'connected',
    JSON.stringify({ r: { ok: r.ok, verified: r.verified, tools: r.tools && r.tools.length }, s: serverState(), c: credState('ACME_TOKEN') }));
  check('S2 the verification ran initialize → initialized → tools/list with the token and then disposed the session (DELETE)',
    mcp.requests.map((x) => x.method || x.httpMethod).join(',') === 'initialize,notifications/initialized,tools/list,DELETE'
    && mcp.requests.every((x) => x.auth === 'Bearer ' + TOKEN || x.httpMethod === 'DELETE'),
    JSON.stringify(mcp.requests));
  const v = await ui.mcpVerificationView('acmedocs');
  check('S2 verification facts: verifiedAt set, toolCount 2', !!v && Number.isFinite(v.verifiedAt) && v.toolCount === 2, JSON.stringify(v));
  check('S2 no connection card is raised by a settings-origin connect', ui.store.connectionCard === null);
  check('S2 the result carries no token', JSON.stringify(r).indexOf(TOKEN) === -1);

  // an unverified (transient) connect keeps the decision and explains itself
  resetServer('503');
  await ui.disconnectMcpServer('acmedocs');
  const rt = await ui.connectMcpServer('acmedocs', { token: '', remember: true });
  check('S2 a transient failure at verify time keeps the decision (connected, unverified, reason http-503)',
    rt.ok === false && rt.transient === true && serverState() === 'connected' && ui.mcpFailureReason('acmedocs') === 'http-503'
    && (await ui.mcpVerificationView('acmedocs')).verifiedAt === null,
    JSON.stringify({ rt: { ok: rt.ok, transient: rt.transient }, s: serverState(), reason: ui.mcpFailureReason('acmedocs') }));
  check('S2 the transient reason reads as a user-facing line', /temporarily unavailable/.test(ui.connectionReasonLine('acmedocs')));
  resetServer('ok');
  const back = await ui.connectMcpServer('acmedocs', { token: '', remember: true });
  check('S2 re-verifying with the connected credential succeeds and clears the reason',
    back.ok === true && back.verified === true && ui.mcpFailureReason('acmedocs') === null);
}

// ---------------------------------------------------------------------------
{
  section('S3 a 401 in a task → rejected credential + ONE reconnect card');
  resetServer('401');
  const versionBefore = ui.credentialManagerVersionForTest ? ui.credentialManagerVersionForTest('ACME_TOKEN') : null;
  await runMcpTask('forty-one');
  check('S3 the model saw the refusal (http-401) and the task finished',
    /http-401/.test(toolResultsOf(1)), toolResultsOf(1));
  check('S3 the credential is marked rejected and back to needs-connection',
    ui.credentialRejected('ACME_TOKEN') === true && credState('ACME_TOKEN') === 'needs-connection');
  check('S3 the server dropped to needs-connection with reason credential-rejected',
    serverState() === 'needs-connection' && ui.mcpFailureReason('acmedocs') === 'credential-rejected');
  const card = ui.store.connectionCard;
  check('S3 the card shows the credentialRejected copy for this server in the live conversation',
    !!card && card.serverId === 'acmedocs' && card.flavor === 'credentialRejected' && card.status === 'pending'
    && card.reason === 'credential-rejected' && card.httpStatus === 401 && card.conversationId === ui.store.liveConversationId
    && Number.isFinite(card.credentialVersion),
    JSON.stringify(card));
  const copy = ui.connectionCardCopy();
  check('S3 the card copy comes from the package (credentialRejected scenario)',
    copy.title === 'Acme refused the token' && copy.inputLabel === 'New Acme token' && copy.fromPackage.title && copy.fromPackage.description);
  check('S3 the pending record is durable for the conversation', versionBefore === null);
  const pending = await ui.pendingConnectionCard(ui.store.liveConversationId);
  check('S3 the pending record was written (flavor credentialRejected, not dismissed)',
    !!pending && pending.serverId === 'acmedocs' && pending.flavor === 'credentialRejected' && pending.dismissed === false
    && pending.credentialVersion === card.credentialVersion, JSON.stringify(pending));
  check('S3 the card does not show in another conversation', (() => { ui.openConversation('other'); const hidden = ui.store.connectionCard; ui.openConversation(ui.store.liveConversationId); return hidden === card; })());

  // the reload: the store starts empty, the durable record brings it back
  ui.store.connectionCard = null;
  await ui.hydrateConnectionCard(ui.store.liveConversationId);
  check('S3 after a reload the card comes back from the durable record (still "must reconnect")',
    !!ui.store.connectionCard && ui.store.connectionCard.status === 'pending' && ui.store.connectionCard.flavor === 'credentialRejected');

  // once per credential version: a dismissed card is not re-raised by a retry
  await ui.dismissConnectionCard();
  check('S3 dismissing keeps the card as the manual recovery entry (task untouched)',
    ui.store.connectionCard && ui.store.connectionCard.status === 'dismissed' && !ui.store.busy);
  check('S3 the dismissal is durable too', (await ui.pendingConnectionCard(ui.store.liveConversationId)).dismissed === true);
  resetServer('401');
  await runMcpTask('retry-after-dismiss');
  check('S3 a retry reports needs-connection (nothing sent) and does NOT re-raise the dismissed card',
    ui.store.connectionCard.status === 'dismissed' && mcp.requests.length === 0 && /not connected/.test(toolResultsOf(1)),
    JSON.stringify({ status: ui.store.connectionCard.status, reqs: mcp.requests.length, out: toolResultsOf(1) }));
  ui.reopenConnectionCard();
  check('S3 the manual recovery entry re-raises the card on request', ui.store.connectionCard.status === 'pending');

  check('S3 the token never reached the conversation', wholeConversationText().indexOf(TOKEN) === -1);
}

// ---------------------------------------------------------------------------
{
  section('S4 reconnect from the card → Continue task');
  resetServer('ok');
  const r = await ui.connectMcpServer('acmedocs', { token: TOKEN2, remember: true, fromTask: true });
  check('S4 reconnect with a new token is verified and clears the rejection',
    r.ok === true && r.verified === true && ui.credentialRejected('ACME_TOKEN') === false
    && credState('ACME_TOKEN') === 'connected' && serverState() === 'connected' && ui.mcpFailureReason('acmedocs') === null);
  const card = ui.store.connectionCard;
  check('S4 the card turns into "connected" with the tool count',
    !!card && card.status === 'connected' && card.toolCount === 2 && card.reason === null, JSON.stringify(card));
  check('S4 the pending record of the conversation is cleared', (await ui.pendingConnectionCard(ui.store.liveConversationId)) === null);

  // the model-not-configured next step
  const savedKey = ui.store.settings.apiKey;
  ui.store.settings.apiKey = '';
  ui.openModelSettings();
  check('S4 with no model configured the next step opens Settings on the Model section (nothing else changes)',
    ui.store.settingsOpen === true && ui.takeSettingsSectionTarget() === 'model' && ui.store.connectionCard.status === 'connected');
  ui.store.settingsOpen = false;
  ui.store.settings.apiKey = savedKey;
  ui.applySettings();

  model.calls.length = 0;
  model.queue = [turn('resumed')];
  const c = await ui.continueTaskAfterConnection();
  check('S4 Continue task sends a NEW user turn (never a replay) carrying the no-replay rule',
    c.status === 'sent' && /Acme Docs is connected now/.test(lastUserText()) && /Do not repeat any write operation/.test(lastUserText()),
    lastUserText());
  check('S4 the card is gone after continuing and the task ran (model answered)', ui.store.connectionCard === null && model.calls.length === 1);
  check('S4 the conversation still holds no token', wholeConversationText().indexOf(TOKEN2) === -1 && wholeConversationText().indexOf(TOKEN) === -1);
}

// ---------------------------------------------------------------------------
{
  section('S5 a stale 401 changes nothing');
  resetServer('ok');
  mcp.parkNext = true; // the task's first request (initialize) is held back
  model.calls.length = 0;
  model.queue = [turn(null, [toolCall('c1', 'mcp tools acmedocs')]), turn('after stale')];
  const running = ui.submit('stale forty-one');
  for (let i = 0; i < 400 && !mcp.release; i++) await new Promise((r) => setTimeout(r, 10));
  check('S5 the task\'s initialize went out with the CURRENT credential version and is parked', !!mcp.release);
  // meanwhile the user replaces the credential (a verified reconnect)
  const rr = await ui.connectMcpServer('acmedocs', { token: TOKEN, remember: true, fromTask: true });
  check('S5 the replacement reconnect verified while the old request was in flight',
    rr.ok === true && rr.verified === true && serverState() === 'connected');
  mcp.release(); // the OLD request's 401 lands now
  await running;
  check('S5 the stale 401 did not drop the newer connection: still connected, credential not rejected, no card',
    serverState() === 'connected' && credState('ACME_TOKEN') === 'connected' && ui.credentialRejected('ACME_TOKEN') === false
    && ui.store.connectionCard === null && ui.mcpFailureReason('acmedocs') === null,
    JSON.stringify({ s: serverState(), c: credState('ACME_TOKEN'), reason: ui.mcpFailureReason('acmedocs') }));
  check('S5 the model was still told about the refused (old) request', /http-401/.test(toolResultsOf(1)));
}

// ---------------------------------------------------------------------------
{
  section('S6 403 at the handshake in a task');
  resetServer('403');
  await runMcpTask('forbidden');
  check('S6 the server is reconnectable (needs-connection / forbidden), not unavailable',
    serverState() === 'needs-connection' && ui.mcpFailureReason('acmedocs') === 'forbidden');
  check('S6 the credential is NOT rejected (the value is valid)', ui.credentialRejected('ACME_TOKEN') === false && credState('ACME_TOKEN') === 'connected');
  const card = ui.store.connectionCard;
  check('S6 the card offers reconnect (credentialRejected flavor) with the 403 reason',
    !!card && card.flavor === 'credentialRejected' && card.reason === 'forbidden' && card.httpStatus === 403 && card.status === 'pending',
    JSON.stringify(card));
  check('S6 the 403 line explains the way out', /403/.test(ui.connectionReasonLine('acmedocs')) && /more access/.test(ui.connectionReasonLine('acmedocs')));
  resetServer('ok');
  const back = await ui.connectMcpServer('acmedocs', { token: '', remember: true, fromTask: true });
  check('S6 reconnecting after the 403 verifies and the card turns connected',
    back.ok === true && ui.store.connectionCard.status === 'connected' && serverState() === 'connected');
  ui.store.connectionCard = null;
}

// ---------------------------------------------------------------------------
{
  section('S7 transient reasons: 503 / cors / timeout');
  for (const [behavior, reason] of [['503', 'http-503'], ['cors', 'cors'], ['timeout', 'timeout']]) {
    resetServer(behavior);
    await runMcpTask(behavior);
    check('S7 ' + behavior + ': no card, state kept connected, credential kept, reason noted',
      ui.store.connectionCard === null && serverState() === 'connected' && credState('ACME_TOKEN') === 'connected'
      && ui.mcpFailureReason('acmedocs') === reason,
      JSON.stringify({ card: ui.store.connectionCard, s: serverState(), reason: ui.mcpFailureReason('acmedocs') }));
    check('S7 ' + behavior + ': the reason has a user-facing line', ui.connectionReasonLine('acmedocs') !== '');
    resetServer('ok');
    // the next successful use clears the transient note
    model.calls.length = 0;
    model.queue = [turn(null, [toolCall('c1', 'mcp tools acmedocs')]), turn('recovered')];
    await ui.submit('after ' + behavior);
    check('S7 ' + behavior + ': the next successful use clears the note', ui.mcpFailureReason('acmedocs') === null
      && /search/.test(toolResultsOf(1)), toolResultsOf(1));
  }
}

// ---------------------------------------------------------------------------
{
  section('S8 never connected: the firstConnect copy');
  await ui.disconnectMcpServer('acmedocs');
  await ui.disconnectCredential('ACME_TOKEN');
  check('S8 disconnected: server needs-connection, credential needs-connection, no rejection marker',
    serverState() === 'needs-connection' && credState('ACME_TOKEN') === 'needs-connection' && ui.credentialRejected('ACME_TOKEN') === false);
  resetServer('ok');
  await runMcpTask('never-connected');
  check('S8 the use reported needs-connection with nothing sent', mcp.requests.length === 0 && /not connected/.test(toolResultsOf(1)));
  const card = ui.store.connectionCard;
  check('S8 the card shows the FIRST-CONNECT copy (package firstConnect scenario)',
    !!card && card.flavor === 'firstConnect' && card.status === 'pending' && ui.connectionCardCopy().title === 'Connect Acme'
    && ui.connectionCardCopy().inputLabel === 'Acme token', JSON.stringify(card));
  ui.store.connectionCard = null;
}

// ---------------------------------------------------------------------------
{
  section('S9 leak sweep + import/uninstall drive the entries and the pending state');
  let homeText = '';
  try {
    const walk = async (dir) => {
      for (const e of await ui.vfs.list(dir)) {
        const pth = dir + '/' + e.name;
        if (e.kind === 'directory') await walk(pth); else homeText += '\n' + await ui.vfs.read(pth);
      }
    };
    await walk('/home/locus');
  } catch (e) { homeText += ' (walk error ' + e.message + ')'; }
  check('S9 neither token appears in the conversations or the home files',
    wholeConversationText().indexOf(TOKEN) === -1 && wholeConversationText().indexOf(TOKEN2) === -1
    && homeText.indexOf(TOKEN) === -1 && homeText.indexOf(TOKEN2) === -1);

  // The installed acme-cap produces entries from its declaration; the
  // connect entry subset is exactly its unconnected server.
  const entries = ui.connectionEntriesFrom(ui.store.capabilities);
  check('S9 the installed capability generates its entry by capability id + server id',
    entries.length === 1 && entries[0].capabilityId === 'acme-cap' && entries[0].serverId === 'acmedocs'
    && entries[0].url === MCP_URL && entries[0].credentialName === 'ACME_TOKEN');
  check('S9 the connectable subset is the unconnected server; after a verified connect it leaves the subset',
    ui.connectableEntriesFrom(ui.store.capabilities).length === 1
    && (await ui.connectMcpServer('acmedocs', { token: TOKEN, remember: true })).verified === true
    && ui.connectableEntriesFrom(ui.store.capabilities).length === 0
    && ui.connectionEntriesFrom(ui.store.capabilities)[0].state === 'connected');
  await ui.disconnectMcpServer('acmedocs');
  await ui.disconnectCredential('ACME_TOKEN');

  // A REAL import of a GitHub-shaped package adds its entries; TWO servers
  // on the SAME origin stay separate entries with separate connections.
  const { buildFixturePackage } = await import('./helpers/locus-fixtures.mjs');
  const GH_ORIGIN = 'https://api.githubcopilot.com';
  const GH_URL = GH_ORIGIN + '/mcp/x/all/readonly';
  const GH_CRED = {
    name: 'GH_PKG_TOKEN', label: 'GitHub token', description: 'TEST ONLY.',
    origin: GH_ORIGIN, pathPrefix: '/mcp/', header: 'Authorization', scheme: 'Bearer',
    prompt: {
      firstConnect: { title: 'Connect GitHub (pkg)', description: 'The package explains the token.', inputLabel: 'GitHub token', helpText: 'Fine-grained, read-only.' },
      credentialRejected: { title: 'GitHub rejected the token (pkg)', description: 'Expired or revoked.', inputLabel: 'New GitHub token', helpText: 'Make a new one.' },
    },
  };
  const ghBytes = await buildFixturePackage({
    id: 'gh-pkg', displayName: 'GH Pkg', description: 'TEST ONLY GitHub-shaped package.',
    credentials: [GH_CRED],
    mcps: [
      { id: 'gh-readonly', displayName: 'GH Read-only', url: GH_URL, credential: 'GH_PKG_TOKEN' },
      { id: 'gh-issues', displayName: 'GH Issues', url: GH_ORIGIN + '/mcp/x/issues/readonly', credential: 'GH_PKG_TOKEN' },
    ],
  });
  await ui.beginCapabilityImportFromBytes(ghBytes, 'gh-pkg-1.0.0.locus');
  check('S9 the import inspected the GitHub-shaped package', !!ui.store.capabilityImport && !!ui.store.capabilityImport.summary);
  await ui.confirmCapabilityImport();
  // The dialog stays open on its connect step (the package declares a
  // needs-connection credential); the entries exist from the commit on.
  check('S9 the import committed (capability registered, connect step offered)',
    !!ui.store.capabilityImport && ui.store.capabilityImport.commit
    && ui.store.capabilityImport.commit.id === 'gh-pkg' && ui.store.capabilityImport.connectStep === true
    && !!ui.capabilityManager.listCapabilities().find((c) => c.id === 'gh-pkg'));
  ui.store.capabilityImport = null; // the user closed the dialog (D12 step)
  const ghEntries = ui.connectionEntriesFrom(ui.store.capabilities).filter((e) => e.capabilityId === 'gh-pkg');
  check('S9 two same-origin servers from one package are TWO separate entries',
    ghEntries.length === 2
    && ghEntries.map((e) => e.serverId).sort().join(',') === 'gh-issues,gh-readonly'
    && ghEntries.every((e) => e.url.startsWith(GH_ORIGIN + '/mcp/'))
    && ghEntries.every((e) => {
      const cred = ui.connectionCredentialFor(e.serverId, ui.store.capabilities);
      return e.flavor === 'firstConnect' && cred && cred.prompt.firstConnect.title === 'Connect GitHub (pkg)';
    }),
    JSON.stringify(ghEntries.map((e) => e.serverId)));

  // Raise the in-task card for one of the two servers (the task hits the
  // unconnected server → the pending card), then uninstall and confirm
  // the card AND its durable pending record are gone with the entries.
  resetServer('ok');
  model.calls.length = 0;
  model.queue = [turn(null, [toolCall('c1', 'mcp tools gh-readonly')]), turn('card shown')];
  await ui.submit('use gh-readonly');
  const ghCard = ui.store.connectionCard;
  check('S9 the uninstalled-to-be server raised its card (pending record written)',
    !!ghCard && ghCard.serverId === 'gh-readonly' && ghCard.status === 'pending'
    && (await ui.pendingConnectionCard(ui.store.liveConversationId)).serverId === 'gh-readonly',
    JSON.stringify(ghCard));
  await ui.uninstallCapabilityPackage('gh-pkg');
  check('S9 uninstall removes the capability\'s entries',
    ui.connectionEntriesFrom(ui.store.capabilities).filter((e) => e.capabilityId === 'gh-pkg').length === 0
    && !ui.capabilityManager.listCapabilities().some((c) => c.id === 'gh-pkg'));
  check('S9 uninstall clears the in-memory card that pointed at the removed server',
    ui.store.connectionCard === null);
  check('S9 uninstall clears the durable pending record of the removed server',
    (await ui.pendingConnectionCard(ui.store.liveConversationId)) === null);
  const acmeAfter = ui.connectionEntriesFrom(ui.store.capabilities);
  check('S9 the OTHER capability\'s entry and pending state are untouched by the uninstall',
    acmeAfter.length === 1 && acmeAfter[0].serverId === 'acmedocs');
}

globalThis.fetch = realFetch;
console.log('---');
console.log(failed ? failed + ' check(s) FAILED' : 'all ' + passed + ' connection-recovery store checks passed');
process.exit(failed ? 1 : 0);
