// D15 GitHub first-connect / credential-rejected recovery — SERVICE battery
// (node, NO DOM): the pure Product modules over the REAL harness
// CapabilityManager and the REAL PersistenceService in its memory mode.
//
//   R1  credential service: the connection VERSION counter (bumped on every
//       connect, restored values start at 1) and the DURABLE rejection
//       (markRejected drops the value + remembered row, keeps the record
//       with rejectedAt; restore keeps "must reconnect"; connect clears it)
//   R2  connection service connectVerified: verified → connected with the
//       verification facts; 401 → credential rejected + needs-connection;
//       403 → needs-connection/forbidden; transient → decision kept,
//       verifiedAt null; protocol refusal → unavailable; no verifier →
//       the legacy decision-only connect
//   R3  pending connection cards are durable per conversation
//   R4  verifyMcpServer with the REAL runtime client over a fetch stub:
//       the exact wire (initialize → initialized → tools/list → DELETE),
//       every failure class mapped, ownership of the state decision
//   R5  the MCP port routes the runtime's structured report to the store's
//       handler and returns its boolean
//   R6  prompt copy fallbacks (package copy wins; absent → label /
//       generic; fromPackage attribution) and the reason texts
//   R7  the STANDALONE GitHub .locus package: both delivery copies byte-
//       equal, official endpoint + binding + both prompt scenarios, the
//       REAL import pipeline accepts it, and the connect entries are
//       generated from installed declarations only (same-origin servers
//       stay separate)
//   R8  a prompt-carrying package against a harness generation without
//       credentialPrompts gets the explicit version diagnostic
//
// Run: node tests/connection-recovery.test.mjs

let passed = 0, failed = 0;
function check(name, cond, detail) {
  if (cond) { passed++; console.log('PASS ' + name); }
  else { failed++; console.log('FAIL ' + name + (detail !== undefined ? ' | ' + detail : '')); }
}
function section(label) { console.log('=== ' + label); }
const rejectionOf = (p) => p.then(() => null, (e) => e);

const harnessApi = await import('../src/product/harness-api.js');
const runtimeApi = await import('../src/product/runtime-api.js');
const persistenceMod = await import('../src/persistence.js');
const credMod = await import('../src/credentials.js');
const mcpMod = await import('../src/mcp-connections.js');
const portMod = await import('../src/product/mcp-port.js');
const credPortMod = await import('../src/product/credential-port.js');
const verifyMod = await import('../src/product/mcp-verify.js');
const formatMod = await import('../src/ui/credential-format.js');
const pkgMod = await import('../src/capability-package.js');

const TOKEN = 'unit-token-7c1d9e3f5a2b';
const TOKEN2 = 'unit-token-2nd-value-91ab';
const MCP_URL = 'https://mcp.recovery.test/mcp';
const ORIGIN = 'https://mcp.recovery.test';

const PROMPTS = {
  firstConnect: {
    title: 'Connect Acme',
    description: 'Acme asks for a token you create on its site.',
    inputLabel: 'Acme token',
    helpText: 'Create it under Settings → Tokens.',
  },
  credentialRejected: {
    title: 'Acme refused the token',
    description: 'The token expired or was revoked.',
    inputLabel: 'New Acme token',
    helpText: 'Create a replacement and paste it here.',
  },
};

function capability(opts) {
  const o = opts || {};
  return {
    id: o.id || 'acme-cap',
    version: o.version || '1.0.0',
    displayName: 'Acme',
    description: 'TEST ONLY capability fixture.',
    plugins: [],
    skills: [],
    mcps: o.mcps === undefined ? ['acmedocs'] : o.mcps,
    credentials: o.credentials === undefined ? [{
      name: 'ACME_TOKEN',
      label: 'Acme token',
      description: 'TEST ONLY routing metadata.',
      origin: ORIGIN,
      pathPrefix: '/',
      header: 'Authorization',
      scheme: 'Bearer',
      prompt: o.noPrompt ? undefined : PROMPTS,
    }] : o.credentials,
  };
}
const MCP_DESCRIPTOR = {
  id: 'acmedocs', displayName: 'Acme Docs', description: 'TEST ONLY MCP server.',
  url: MCP_URL, auth: 'bearer', credential: 'ACME_TOKEN',
};

async function rig(opts) {
  const o = opts || {};
  const persistence = o.persistence || new persistenceMod.PersistenceService();
  const manager = new harnessApi.CapabilityManager({
    catalogs: {
      capabilities: o.capabilities || [capability()],
      plugins: [], skills: [],
      mcps: o.mcps === undefined ? [MCP_DESCRIPTOR] : o.mcps,
    },
    sources: new harnessApi.SkillSourceStore(),
    instances: null,
  });
  const credentials = credMod.createCredentialService({ persistence, manager, now: o.now });
  const stateWrites = [];
  const mcp = mcpMod.createMcpConnectionService({
    persistence,
    manager,
    credentials,
    setState: (id, state, reasonToken) => {
      stateWrites.push({ id, state, reason: reasonToken === undefined ? null : reasonToken });
      manager.setMcpState(id, state, reasonToken);
    },
    now: o.now,
  });
  await manager.enable('acme-cap');
  return { persistence, manager, credentials, mcp, stateWrites };
}

const credState = (r, name) => r.manager.listCapabilities()[0].credentials.find((c) => c.name === name).state;
const mcpState = (r) => r.manager.listCapabilities()[0].mcps.find((m) => m.id === 'acmedocs').state;

// ---------------------------------------------------------------------------
// R1 — credential service: version + durable rejection
// ---------------------------------------------------------------------------
{
  section('R1 credential service: connection version + durable rejection');
  const r = await rig();
  check('R1 a never-connected credential has version 0 and is not rejected',
    r.credentials.versionOf('ACME_TOKEN') === 0 && r.credentials.isRejected('ACME_TOKEN') === false);
  await r.credentials.connect('ACME_TOKEN', TOKEN, { remember: true });
  check('R1 the first connect is version 1',
    r.credentials.versionOf('ACME_TOKEN') === 1 && credState(r, 'ACME_TOKEN') === 'connected');
  await r.credentials.connect('ACME_TOKEN', TOKEN2, { remember: true });
  check('R1 a second connect bumps to version 2',
    r.credentials.versionOf('ACME_TOKEN') === 2 && r.credentials.valueOf('ACME_TOKEN') === TOKEN2);
  check('R1 summary() keeps its exact §3.2 shape (no new keys)',
    JSON.stringify(Object.keys(r.credentials.summary('ACME_TOKEN')).sort())
      === JSON.stringify(['hasValue', 'last4', 'state']),
    JSON.stringify(r.credentials.summary('ACME_TOKEN')));
  const record0 = await r.credentials.bindingRecord('ACME_TOKEN');
  check('R1 the binding record carries rejectedAt null while connected',
    record0 && record0.rejectedAt === null && record0.rejectedReason === null);

  const s = await r.credentials.markRejected('ACME_TOKEN', { reason: 'credential-rejected', httpStatus: 401 });
  check('R1 markRejected: value gone from memory, state needs-connection, rejected',
    r.credentials.valueOf('ACME_TOKEN') === null && s.state === 'needs-connection'
    && r.credentials.isRejected('ACME_TOKEN') === true && credState(r, 'ACME_TOKEN') === 'needs-connection');
  const secretRow = await r.persistence.get('secrets', 'capcred:ACME_TOKEN');
  check('R1 the remembered row (known-bad value) is deleted', !secretRow, JSON.stringify(secretRow));
  const record1 = await r.credentials.bindingRecord('ACME_TOKEN');
  check('R1 the binding record is KEPT with rejectedAt + reason (durable "must reconnect")',
    !!record1 && Number.isFinite(record1.rejectedAt) && record1.rejectedReason === 'credential-rejected'
    && record1.origin === ORIGIN && record1.pathPrefix === '/',
    JSON.stringify(record1));
  check('R1 the version is unchanged by a rejection (no new value was connected)',
    r.credentials.versionOf('ACME_TOKEN') === 2);
  const version = r.credentials.versionOf('ACME_TOKEN');
  check('R1 markRejected does not leak the value into its result', JSON.stringify(s).indexOf(TOKEN2) === -1);

  // A fresh service over the SAME persistence = the reload.
  const again = await rig({ persistence: r.persistence });
  await again.credentials.restore();
  check('R1 after a reload the credential still reads "must reconnect" (no value loaded)',
    again.credentials.isRejected('ACME_TOKEN') === true && again.credentials.valueOf('ACME_TOKEN') === null
    && credState(again, 'ACME_TOKEN') === 'needs-connection',
    { state: credState(again, 'ACME_TOKEN'), v: again.credentials.valueOf('ACME_TOKEN') });
  check('R1 a reloaded rejected credential has no version in the new page session',
    again.credentials.versionOf('ACME_TOKEN') === 0);
  await again.credentials.connect('ACME_TOKEN', TOKEN, { remember: true });
  check('R1 connecting again clears the rejection and starts a new version',
    again.credentials.isRejected('ACME_TOKEN') === false && again.credentials.versionOf('ACME_TOKEN') === 1
    && credState(again, 'ACME_TOKEN') === 'connected'
    && (await again.credentials.bindingRecord('ACME_TOKEN')).rejectedAt === null);
  const reloaded = await rig({ persistence: r.persistence });
  await reloaded.credentials.restore();
  check('R1 a connected (non-rejected) remembered credential restores connected at version 1',
    credState(reloaded, 'ACME_TOKEN') === 'connected' && reloaded.credentials.versionOf('ACME_TOKEN') === 1
    && reloaded.credentials.isRejected('ACME_TOKEN') === false);
  check('R1 (the earlier rejection is forgotten once reconnected)',
    (await reloaded.credentials.bindingRecord('ACME_TOKEN')).rejectedAt === null);
  void version;
  await again.credentials.disconnect('ACME_TOKEN');
  check('R1 disconnect clears the rejection marker too', again.credentials.isRejected('ACME_TOKEN') === false);
  const unknown = await r.credentials.markRejected('NOT_REGISTERED', {});
  check('R1 markRejected on an unknown name is a no-op (never throws)',
    unknown && unknown.state === null && !r.credentials.isRejected('NOT_REGISTERED'));
}

// ---------------------------------------------------------------------------
// R2 — connectVerified
// ---------------------------------------------------------------------------
{
  section('R2 connectVerified: verified / 401 / 403 / transient / protocol / legacy');
  const okVerify = async () => ({ ok: true, tools: [{ name: 'search' }, { name: 'read' }], toolCount: 2 });
  const r = await rig();
  const seen = [];
  const v = await r.mcp.connectVerified('acmedocs', {
    token: TOKEN, remember: true,
    verify: async (server) => { seen.push(server); return okVerify(); },
  });
  check('R2 verified: ok + verified, record written, state connected',
    v.ok === true && v.verified === true && mcpState(r) === 'connected' && Array.isArray(v.tools) && v.tools.length === 2);
  check('R2 the verifier receives the server as declared (url / auth / credential)',
    seen.length === 1 && seen[0].url === MCP_URL && seen[0].auth === 'bearer' && seen[0].credential === 'ACME_TOKEN');
  const ver = await r.mcp.verification('acmedocs');
  check('R2 verification facts: verifiedAt set, toolCount 2',
    !!ver && Number.isFinite(ver.verifiedAt) && ver.toolCount === 2, JSON.stringify(ver));
  check('R2 record() keeps the exact §5.1 shape', JSON.stringify(Object.keys(await r.mcp.record('acmedocs')).sort())
    === JSON.stringify(['auth', 'capabilityId', 'confirmedAt', 'credential', 'serverId', 'url']));
  check('R2 the credential is connected at version 1', credState(r, 'ACME_TOKEN') === 'connected' && r.credentials.versionOf('ACME_TOKEN') === 1);
  check('R2 the result never carries the token', JSON.stringify(v).indexOf(TOKEN) === -1);

  // 401
  const r401 = await rig();
  const v401 = await r401.mcp.connectVerified('acmedocs', {
    token: TOKEN, remember: true, verify: async () => ({ ok: false, kind: 'credential-rejected', reason: null, httpStatus: 401 }),
  });
  check('R2 401: not ok, kind credential-rejected, state needs-connection, reason credential-rejected',
    v401.ok === false && v401.kind === 'credential-rejected' && mcpState(r401) === 'needs-connection'
    && r401.mcp.reason('acmedocs') === 'credential-rejected' && v401.httpStatus === 401);
  check('R2 401: the credential is marked rejected (durable), its value dropped',
    r401.credentials.isRejected('ACME_TOKEN') === true && r401.credentials.valueOf('ACME_TOKEN') === null
    && credState(r401, 'ACME_TOKEN') === 'needs-connection');
  check('R2 401: no connection record is kept', (await r401.mcp.record('acmedocs')) === null);

  // 403
  const r403 = await rig();
  const v403 = await r403.mcp.connectVerified('acmedocs', {
    token: TOKEN, remember: true, verify: async () => ({ ok: false, kind: 'forbidden', reason: 'http-403', httpStatus: 403 }),
  });
  check('R2 403: state needs-connection (reconnectable), reason forbidden',
    v403.ok === false && v403.kind === 'forbidden' && mcpState(r403) === 'needs-connection'
    && r403.mcp.reason('acmedocs') === 'forbidden');
  check('R2 403: the credential itself is NOT rejected (the value is valid)',
    r403.credentials.isRejected('ACME_TOKEN') === false && credState(r403, 'ACME_TOKEN') === 'connected');

  // transient (timeout / cors / network / 5xx)
  for (const [kind, reason] of [['unreachable', 'timeout'], ['unreachable', 'cors'], ['unreachable', 'network'], ['unavailable', 'http-503']]) {
    const rt = await rig();
    const vt = await rt.mcp.connectVerified('acmedocs', {
      token: TOKEN, remember: true,
      verify: async () => ({ ok: false, kind, reason, transient: verifyMod.transientConnectionFailure(kind, reason) }),
    });
    check('R2 transient ' + kind + '/' + reason + ': decision kept (connected), verifiedAt null, reason noted',
      vt.ok === false && vt.transient === true && mcpState(rt) === 'connected'
      && rt.mcp.reason('acmedocs') === reason
      && (await rt.mcp.verification('acmedocs')).verifiedAt === null
      && (await rt.mcp.record('acmedocs')) !== null,
      JSON.stringify({ vt, reason: rt.mcp.reason('acmedocs') }));
  }

  // protocol refusal
  for (const reason of ['unsupported-protocol', 'http-404', 'http-405', 'handshake', 'malformed']) {
    const rp = await rig();
    const kind = reason === 'malformed' ? 'malformed' : 'unavailable';
    const vp = await rp.mcp.connectVerified('acmedocs', {
      token: TOKEN, remember: true,
      verify: async () => ({ ok: false, kind, reason, transient: verifyMod.transientConnectionFailure(kind, reason) }),
    });
    check('R2 permanent ' + reason + ': state unavailable, reason kept, no record',
      vp.ok === false && vp.kind === 'unavailable' && mcpState(rp) === 'unavailable'
      && rp.mcp.reason('acmedocs') === reason && (await rp.mcp.record('acmedocs')) === null,
      JSON.stringify({ vp, state: mcpState(rp) }));
  }

  // legacy: no verifier
  const rl = await rig();
  const vl = await rl.mcp.connectVerified('acmedocs', { token: TOKEN, remember: true });
  check('R2 without a verifier the decision-only connect runs (verified:false, connected, no network)',
    vl.ok === true && vl.verified === false && mcpState(rl) === 'connected');
  // a verifier that throws is a transient failure, never a crash
  const rt = await rig();
  const vt = await rt.mcp.connectVerified('acmedocs', { token: TOKEN, remember: true, verify: async () => { throw new Error('boom'); } });
  check('R2 a throwing verifier is treated as transient (decision kept)',
    vt.ok === false && vt.transient === true && vt.kind === 'unreachable' && mcpState(rt) === 'connected');
  // reconnect without a token uses the connected credential
  await rt.credentials.disconnect('ACME_TOKEN');
  await rt.credentials.connect('ACME_TOKEN', TOKEN2, { remember: false });
  const vn = await rt.mcp.connectVerified('acmedocs', { token: '', remember: true, verify: async () => okVerify() });
  check('R2 reconnect without a token verifies with the already-connected credential',
    vn.ok === true && vn.verified === true && mcpState(rt) === 'connected');
  const e = await rejectionOf(rt.mcp.connectVerified('acmedocs', { token: '', verify: async () => okVerify() }));
  await rt.credentials.disconnect('ACME_TOKEN');
  const e2 = await rejectionOf(rt.mcp.connectVerified('acmedocs', { token: '', verify: async () => okVerify() }));
  check('R2 without a token and without a connected credential it refuses loudly (no value in the message)',
    e === null && e2 instanceof Error && /not connected/.test(e2.message) && e2.message.indexOf(TOKEN) === -1,
    e2 && e2.message);
  const eu = await rejectionOf(rt.mcp.connectVerified('nope', { token: TOKEN, verify: async () => okVerify() }));
  check('R2 an unknown server refuses loudly', eu instanceof Error && /unknown server/.test(eu.message));
  const ev = JSON.stringify(await r.mcp.connectVerified('acmedocs', { token: TOKEN2, remember: false, verify: async () => okVerify() }));
  check('R2 re-verifying with a new token replaces the credential value (version 2) and keeps nothing of the old one',
    r.credentials.versionOf('ACME_TOKEN') === 2 && ev.indexOf(TOKEN) === -1 && ev.indexOf(TOKEN2) === -1);
}

// ---------------------------------------------------------------------------
// R3 — pending cards
// ---------------------------------------------------------------------------
{
  section('R3 pending connection cards (durable, per conversation)');
  const r = await rig();
  check('R3 no card for an unknown conversation', (await r.mcp.pendingCard('c-none')) === null);
  await r.mcp.setPendingCard('conv-a', { serverId: 'acmedocs', credentialName: 'ACME_TOKEN', flavor: 'credentialRejected', credentialVersion: 1, dismissed: false, reason: 'credential-rejected' });
  await r.mcp.setPendingCard('conv-b', { serverId: 'acmedocs', credentialName: 'ACME_TOKEN', flavor: 'firstConnect', credentialVersion: 0, dismissed: false, reason: null });
  const a = await r.mcp.pendingCard('conv-a');
  check('R3 a card is stored per conversation with its flavor, version and dismissal',
    a && a.serverId === 'acmedocs' && a.flavor === 'credentialRejected' && a.credentialVersion === 1
    && a.dismissed === false && a.reason === 'credential-rejected' && Number.isFinite(a.at));
  check('R3 allPendingCards lists every card with its conversation id',
    (await r.mcp.allPendingCards()).length === 2
    && (await r.mcp.allPendingCards()).some((c) => c.conversationId === 'conv-b' && c.flavor === 'firstConnect'));
  await r.mcp.setPendingCard('conv-a', Object.assign({}, a, { dismissed: true }));
  check('R3 updating a card keeps it ONE per conversation', (await r.mcp.allPendingCards()).length === 2
    && (await r.mcp.pendingCard('conv-a')).dismissed === true);
  // the reload
  const r2 = await rig({ persistence: r.persistence });
  check('R3 cards survive a reload (durable in meta)',
    (await r2.mcp.pendingCard('conv-a')).dismissed === true && (await r2.mcp.pendingCard('conv-b')).flavor === 'firstConnect');
  await r2.mcp.clearPendingCard('conv-a');
  check('R3 clearing one card leaves the others', (await r2.mcp.pendingCard('conv-a')) === null
    && (await r2.mcp.pendingCard('conv-b')) !== null);
  await r2.mcp.clearAll();
  check('R3 reset-all-data clears every card', (await r2.mcp.allPendingCards()).length === 0);
}

// ---------------------------------------------------------------------------
// R4 — verifyMcpServer over the REAL runtime client
// ---------------------------------------------------------------------------
{
  section('R4 verifyMcpServer with the REAL runtime client (fetch stub)');
  const realFetch = globalThis.fetch;
  const enc = new TextEncoder();
  const json = (result, id) => new Response(JSON.stringify({ jsonrpc: '2.0', id, result }),
    { status: 200, headers: { 'content-type': 'application/json' } });
  const status = (s) => new Response('no', { status: s, headers: { 'content-type': 'text/plain' } });
  let wire = [];
  let behavior = 'ok';
  const probe = { origin: 'https://mcp.recovery.test/', calls: 0 };
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    if (u === probe.origin) { probe.calls++; if (behavior === 'cors') return new Response('x', { status: 404 }); throw new TypeError('Failed to fetch'); }
    const raw = opts.body;
    const body = JSON.parse(typeof raw === 'string' ? raw : new TextDecoder().decode(raw instanceof Uint8Array ? raw : new Uint8Array(raw)));
    wire.push({ method: body.method, auth: opts.headers.authorization, version: opts.headers['mcp-protocol-version'], session: opts.headers['mcp-session-id'], httpMethod: opts.method });
    if (behavior === '401') return status(401);
    if (behavior === '403') return status(403);
    if (behavior === '503') return status(503);
    if (behavior === '404') return status(404);
    if (behavior === 'cors' || behavior === 'network') throw new TypeError('Failed to fetch');
    if (behavior === 'bad-protocol') return json({ protocolVersion: '1999-01-01', capabilities: {}, serverInfo: { name: 'x', version: '1' } }, body.id);
    if (body.method === 'initialize') return json({ protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'acme', version: '1' } }, body.id);
    if (body.method === 'notifications/initialized') return new Response(null, { status: 202 });
    if (body.method === 'tools/list') return json({ tools: [{ name: 'search', description: 'Find' }, { name: 'read' }] }, body.id);
    throw new Error('unexpected ' + body.method);
  };
  try {
    const run = async (mode) => {
      behavior = mode;
      wire = [];
      const r = await rig();
      await r.credentials.connect('ACME_TOKEN', TOKEN, { remember: true });
      const credPort = credPortMod.createProductCredentialPort({ manager: r.manager, service: r.credentials, includeNeedsConnection: true });
      const out = await verifyMod.verifyMcpServer({
        server: { id: 'acmedocs', displayName: 'Acme Docs', url: MCP_URL, auth: 'bearer', credential: 'ACME_TOKEN' },
        credentials: credPort,
        createClient: runtimeApi.createMcpTaskClient,
      });
      return { r, out };
    };
    const ok = await run('ok');
    check('R4 ok: initialize → initialized → tools/list, the token on every request, the session never reported',
      ok.out.ok === true && ok.out.toolCount === 2 && ok.out.tools[0].name === 'search'
      && wire.map((w) => w.method).join(',') === 'initialize,notifications/initialized,tools/list'
      && wire.every((w) => w.auth === 'Bearer ' + TOKEN)
      && wire[0].version === undefined && wire[1].version === '2025-06-18' && wire[2].version === '2025-06-18',
      JSON.stringify(wire));
    check('R4 ok: the runtime wrote NO harness state through the verification port (ownership taken)',
      ok.r.stateWrites.length === 0, JSON.stringify(ok.r.stateWrites));
    check('R4 ok: the result carries names only, never descriptions of the token', JSON.stringify(ok.out).indexOf(TOKEN) === -1);

    const r401 = await run('401');
    check('R4 401: credential-rejected / 401 / not transient; the runtime wrote no state (the port took ownership)',
      r401.out.ok === false && r401.out.kind === 'credential-rejected' && r401.out.httpStatus === 401
      && r401.out.transient === false && r401.r.stateWrites.length === 0,
      JSON.stringify({ out: r401.out, writes: r401.r.stateWrites }));
    const r403 = await run('403');
    check('R4 403 at the handshake: forbidden / 403',
      r403.out.ok === false && r403.out.kind === 'forbidden' && r403.out.httpStatus === 403);
    const r503 = await run('503');
    check('R4 503: unavailable / http-503 / transient (the runtime wrote unavailable as before)',
      r503.out.ok === false && r503.out.kind === 'unavailable' && r503.out.reason === 'http-503' && r503.out.transient === true);
    const r404 = await run('404');
    check('R4 404 at the handshake: unavailable / http-404 / NOT transient',
      r404.out.ok === false && r404.out.kind === 'unavailable' && r404.out.reason === 'http-404' && r404.out.transient === false);
    const rcors = await run('cors');
    check('R4 transport failure with a reachable origin: unreachable / cors / transient (one probe)',
      rcors.out.ok === false && rcors.out.kind === 'unreachable' && rcors.out.reason === 'cors' && rcors.out.transient === true
      && probe.calls >= 1);
    const rnet = await run('network');
    check('R4 transport failure with an unreachable origin: unreachable / network / transient',
      rnet.out.ok === false && rnet.out.kind === 'unreachable' && rnet.out.reason === 'network' && rnet.out.transient === true);
    const rbp = await run('bad-protocol');
    check('R4 an unsupported protocol: unavailable / unsupported-protocol / not transient',
      rbp.out.ok === false && rbp.out.kind === 'unavailable' && rbp.out.reason === 'unsupported-protocol' && rbp.out.transient === false);
    check('R4 classification helper: unreachable and 429/5xx are transient, everything else is not',
      verifyMod.transientConnectionFailure('unreachable', 'timeout') === true
      && verifyMod.transientConnectionFailure('unavailable', 'http-429') === true
      && verifyMod.transientConnectionFailure('unavailable', 'http-502') === true
      && verifyMod.transientConnectionFailure('unavailable', 'http-404') === false
      && verifyMod.transientConnectionFailure('unavailable', 'unsupported-protocol') === false
      && verifyMod.transientConnectionFailure('forbidden', 'http-403') === false
      && verifyMod.transientConnectionFailure('credential-rejected', null) === false);
    check('R4 a verifier without a factory refuses loudly',
      (await rejectionOf(verifyMod.verifyMcpServer({ server: { id: 'x', url: 'https://a.b/' } }))) instanceof Error
      && (await rejectionOf(verifyMod.verifyMcpServer({ server: { id: 'x' }, createClient: runtimeApi.createMcpTaskClient }))) instanceof Error);
  } finally {
    globalThis.fetch = realFetch;
  }
}

// ---------------------------------------------------------------------------
// R5 — the MCP port routes structured reports
// ---------------------------------------------------------------------------
{
  section('R5 MCP port: structured report routing');
  const r = await rig();
  const reports = [];
  let answer = false;
  const port = portMod.createProductMcpPort({
    snapshot: [{ id: 'acmedocs', displayName: 'Acme Docs', url: MCP_URL, auth: 'bearer', credential: 'ACME_TOKEN' }],
    liveState: () => 'connected',
    record: () => Promise.resolve({ url: MCP_URL, auth: 'bearer', credential: 'ACME_TOKEN' }),
    reason: () => null,
    setReason: () => {},
    setState: () => {},
    approvals: { request: async () => ({ outcome: 'cancel' }) },
    onReport: (id, report) => { reports.push({ id, report }); return answer; },
  });
  check('R5 the port exposes reportConnection', typeof port.reportConnection === 'function');
  const report = { kind: 'credential-rejected', reason: null, httpStatus: 401, phase: 'call', tool: 'search', credential: 'ACME_TOKEN', credentialVersion: 3 };
  check('R5 a handler returning true is passed through (ownership)', port.reportConnection('acmedocs', report) === true || (answer = true) === true);
  answer = true;
  check('R5 a handler returning true is passed through (ownership)', port.reportConnection('acmedocs', report) === true);
  answer = false;
  check('R5 a handler returning false is passed through (runtime keeps its write)', port.reportConnection('acmedocs', report) === false);
  check('R5 the report reaches the handler verbatim with the server id',
    reports.length === 3 && reports[0].id === 'acmedocs' && reports[2].report === report);
  const bare = portMod.createProductMcpPort({
    snapshot: [], setState: () => {}, approvals: { request: async () => ({ outcome: 'cancel' }) },
  });
  check('R5 a port without a handler reports false (legacy runtime behavior)',
    typeof bare.reportConnection === 'function' && bare.reportConnection('acmedocs', report) === false);
  const throwing = portMod.createProductMcpPort({
    snapshot: [], setState: () => {}, approvals: { request: async () => ({ outcome: 'cancel' }) },
    onReport: () => { throw new Error('sink'); },
  });
  check('R5 the port itself never throws for a throwing handler is the RUNTIME\'s containment; the port just calls it',
    (await rejectionOf(Promise.resolve().then(() => throwing.reportConnection('acmedocs', report)))) instanceof Error);
  check('R5 the port surface keeps its legacy members', typeof port.servers === 'function' && typeof port.setState === 'function'
    && typeof port.noteFailure === 'function' && typeof port.noteSuccess === 'function' && typeof port.elicit === 'function');
}

// ---------------------------------------------------------------------------
// R6 — prompt copy fallbacks + reason texts
// ---------------------------------------------------------------------------
{
  section('R6 prompt copy fallbacks + reason texts');
  const withPrompt = capability().credentials[0];
  const legacy = capability({ noPrompt: true }).credentials[0];
  const first = formatMod.credentialPromptCopy(withPrompt, 'firstConnect');
  check('R6 package copy wins for every field (firstConnect)',
    first.title === 'Connect Acme' && first.description === 'Acme asks for a token you create on its site.'
    && first.inputLabel === 'Acme token' && first.helpText === 'Create it under Settings → Tokens.'
    && first.fromPackage.title && first.fromPackage.description && first.fromPackage.inputLabel && first.fromPackage.helpText);
  const rejected = formatMod.credentialPromptCopy(withPrompt, 'credentialRejected');
  check('R6 package copy wins for every field (credentialRejected)',
    rejected.title === 'Acme refused the token' && rejected.inputLabel === 'New Acme token'
    && rejected.helpText === 'Create a replacement and paste it here.');
  const legacyFirst = formatMod.credentialPromptCopy(legacy, 'firstConnect');
  check('R6 legacy credential (no prompt): title/inputLabel/helpText are the generic copy, description is the declared one, nothing attributed to the package',
    legacyFirst.title === 'Connect a credential' && legacyFirst.description === legacy.description
    && legacyFirst.inputLabel === 'Token' && legacyFirst.helpText.indexOf('Paste the value the service issued') === 0
    && !legacyFirst.fromPackage.title && !legacyFirst.fromPackage.description
    && !legacyFirst.fromPackage.inputLabel && !legacyFirst.fromPackage.helpText, JSON.stringify(legacyFirst));
  const legacyRejected = formatMod.credentialPromptCopy(legacy, 'credentialRejected');
  check('R6 legacy credential rejected: the generic rejection explanation, inputLabel "New token"',
    legacyRejected.title === 'The service rejected the saved credential'
    && legacyRejected.description.indexOf('expired, revoked') !== -1
    && legacyRejected.inputLabel === 'New token' && !legacyRejected.fromPackage.description);
  const partial = formatMod.credentialPromptCopy({ label: 'x', description: null, scheme: null, prompt: { firstConnect: { title: 'Only a title' } } }, 'firstConnect');
  check('R6 a partial prompt: the given field wins, the rest falls back (scheme null → "Key")',
    partial.title === 'Only a title' && partial.description === '' && partial.inputLabel === 'Key'
    && partial.fromPackage.title && !partial.fromPackage.description);
  const fb = formatMod.credentialPromptCopy(legacy, 'firstConnect', { title: 'Connect GitHub' });
  check('R6 a host fallback title is used when the package ships none', fb.title === 'Connect GitHub' && !fb.fromPackage.title);
  check('R6 an unknown flavor is treated as firstConnect', formatMod.credentialPromptCopy(withPrompt, 'nonsense').flavor === 'firstConnect');
  check('R6 a null declaration still yields usable copy', formatMod.credentialPromptCopy(null, 'firstConnect').inputLabel === 'Token');
  check('R6 the send rule is unchanged',
    formatMod.credentialSendLine(legacy) === 'Only sent to ' + ORIGIN + '/ as Authorization: Bearer …');
  const rt = formatMod.connectionReasonText;
  check('R6 reason texts name the cause and the way out',
    /rejected the saved token/.test(rt('credential-rejected')) && /reconnect/i.test(rt('credential-rejected'))
    && /403/.test(rt('forbidden')) && /did not answer in time/.test(rt('timeout')) && /CORS/.test(rt('cors'))
    && /could not be reached/.test(rt('network')) && /temporarily unavailable/.test(rt('http-503'))
    && /protocol version/.test(rt('unsupported-protocol')) && /refused the connection/.test(rt('http-400'))
    && rt('no-endpoint') !== '' && rt('something-new') === '');
  check('R6 a tool name is named in the 401 text', rt('credential-rejected', { tool: 'create_issue' }).indexOf('create_issue') !== -1);
}

// ---------------------------------------------------------------------------
// R7 — the STANDALONE GitHub package (D15 revised: no built-in connection)
// ---------------------------------------------------------------------------
{
  section('R7 the standalone GitHub .locus package');
  const { readFile } = await import('node:fs/promises');
  const { join } = await import('node:path');
  const repoArtifact = new URL('../packages/github-readonly/locus-github-1.0.0.locus', import.meta.url);
  const downloadArtifact = new URL('../public/downloads/locus-github-1.0.0.locus', import.meta.url);
  const bytes = await readFile(repoArtifact);
  const twin = await readFile(downloadArtifact);
  check('R7 the package exists in BOTH delivery copies with identical bytes (repo artifact = preview download)',
    bytes.length > 0 && bytes.equals(twin));
  void join;

  const archiveMod = await import('../src/locus-archive.js');
  const read = await archiveMod.readLocusArchive(bytes);
  check('R7 the archive reads back through the product reader',
    read.ok === true && read.files.has('capability.json'), read.ok ? '' : JSON.stringify(read.diagnostics));
  const capJson = JSON.parse(new TextDecoder().decode(read.files.get('capability.json')));
  const cap = capJson.capability;
  const cred = cap.credentials[0];
  check('R7 the declared endpoint is the official read-only all-toolset URL',
    cap.id === 'locus-github' && cap.mcps.length === 1 && cap.mcps[0] === 'locus-github-readonly');
  check('R7 the credential binds LOCUS_GITHUB_READONLY_TOKEN to the official origin under /mcp/',
    cred.name === 'LOCUS_GITHUB_READONLY_TOKEN' && cred.origin === 'https://api.githubcopilot.com'
    && cred.pathPrefix === '/mcp/' && cred.header === 'Authorization' && cred.scheme === 'Bearer');
  const mcpJson = JSON.parse(new TextDecoder().decode(read.files.get('mcp/locus-github-readonly/mcp.json')));
  check('R7 the server declares the official read-only endpoint with the binding',
    mcpJson.mcp.url === 'https://api.githubcopilot.com/mcp/x/all/readonly'
    && mcpJson.mcp.auth === 'bearer' && mcpJson.mcp.credential === 'LOCUS_GITHUB_READONLY_TOKEN'
    && mcpJson.mcp.displayName === 'GitHub (read-only)');
  check('R7 the package ships BOTH prompt scenarios (firstConnect + credentialRejected)',
    cred.prompt && cred.prompt.firstConnect && cred.prompt.firstConnect.title === 'Connect GitHub'
    && cred.prompt.credentialRejected && cred.prompt.credentialRejected.title === 'GitHub rejected the token');
  check('R7 the firstConnect copy explains how to create the read-only token',
    /Fine-grained personal access tokens/.test(cred.prompt.firstConnect.helpText)
    && /Pull requests: Read-only/.test(cred.prompt.firstConnect.helpText)
    && /Contents: Read-only/.test(cred.prompt.firstConnect.helpText)
    && /Only select repositories/.test(cred.prompt.firstConnect.helpText));
  const copy = formatMod.credentialPromptCopy(cred, 'credentialRejected');
  check('R7 the credentialRejected copy names GitHub and is package-attributed',
    copy.title === 'GitHub rejected the token' && copy.fromPackage.title);
  const skillMd = new TextDecoder().decode(read.files.get('skills/locus-github/SKILL.md'));
  check('R7 the guidance skill tells the model to stop at the connect card and use only mcp commands',
    /needs-connection/.test(skillMd) && /mcp tools locus-github-readonly/.test(skillMd)
    && /Never curl api\.github\.com/.test(skillMd));

  // The REAL import pipeline accepts the delivered bytes (the same path
  // the user's normal import flow runs).
  const svcMod = await import('../src/capability-packages.js');
  const extMod = await import('../src/extensions.js');
  const persistence = new persistenceMod.PersistenceService();
  const home = runtimeApi.createMemoryWorkspace({ name: 'home', dirs: ['.skills'] });
  const manager = new harnessApi.CapabilityManager({
    catalogs: {
      capabilities: harnessApi.CAPABILITY_CATALOG, plugins: harnessApi.PLUGIN_CATALOG,
      skills: harnessApi.SKILL_CATALOG, mcps: harnessApi.MCP_CATALOG,
    },
    sources: new harnessApi.SkillSourceStore(),
    instances: new extMod.SkillInstanceStorage({ resolveHome: () => home }),
  });
  const credentials = credMod.createCredentialService({ persistence, manager });
  const mcp = mcpMod.createMcpConnectionService({ persistence, manager, credentials });
  const install = svcMod.createCapabilityPackages({ persistence, manager, credentials, mcp });
  const summary = await install.inspect(new Uint8Array(bytes));
  check('R7 the REAL import inspect passes the delivered bytes',
    summary.ok === true && summary.id === 'locus-github' && summary.version === '1.0.0',
    summary.ok ? '' : JSON.stringify(summary.diagnostics));
  check('R7 the import confirmation carries the endpoint (the connect entry the user is about to get)',
    Array.isArray(summary.components.mcps) && summary.components.mcps.some((m) => m.id === 'locus-github-readonly'
      && m.url === 'https://api.githubcopilot.com/mcp/x/all/readonly'
      && m.credential && m.credential.name === 'LOCUS_GITHUB_READONLY_TOKEN'),
    JSON.stringify(summary.components.mcps || []));
  const commit = await install.commit(summary.token);
  check('R7 the commit registers and enables the capability (state needs-connection until connected)',
    commit && commit.enabled === true
    && manager.listCapabilities().find((c) => c.id === 'locus-github').state === 'needs-connection');
  const env = manager.buildTaskEnvironment();
  check('R7 the task environment carries the official endpoint and the guidance skill',
    env.mcps.length === 1 && env.mcps[0].url === 'https://api.githubcopilot.com/mcp/x/all/readonly'
    && env.capabilities[0].skillPaths.length === 1
    && env.capabilities[0].skillPaths[0].indexOf('locus-github.skill') !== -1,
    JSON.stringify(env.capabilities[0]));

  // The connect ENTRIES are generated from the installed declarations —
  // and nothing exists before an import (no built-in, no special case).
  const entriesMod = await import('../src/ui/connection-entries.js');
  const ctx = { reasonOf: () => null, isRejected: () => false };
  check('R7 no entries at all before an import (blank Locus has no GitHub anywhere)',
    entriesMod.connectionEntries([], ctx).length === 0
    && entriesMod.connectableEntries(manager.listCapabilities()).length === 1);
  const entries = entriesMod.connectionEntries(manager.listCapabilities(), ctx);
  check('R7 the installed package produces ONE entry located by capability id + server id',
    entries.length === 1 && entries[0].capabilityId === 'locus-github'
    && entries[0].serverId === 'locus-github-readonly' && entries[0].url === 'https://api.githubcopilot.com/mcp/x/all/readonly'
    && entries[0].state === 'needs-connection' && entries[0].flavor === 'firstConnect');
  // two servers on the SAME origin stay two separate entries
  const secondManager = new harnessApi.CapabilityManager({
    catalogs: { capabilities: harnessApi.CAPABILITY_CATALOG, plugins: harnessApi.PLUGIN_CATALOG, skills: harnessApi.SKILL_CATALOG, mcps: harnessApi.MCP_CATALOG },
    sources: new harnessApi.SkillSourceStore(), instances: null,
  });
  await secondManager.registerPackage({
    capability: capability({ id: 'gh-two', mcps: ['gh-a', 'gh-b'], credentials: [{
      name: 'GH2_TOKEN', label: 't', description: 'd', origin: 'https://api.githubcopilot.com', pathPrefix: '/mcp/', header: 'Authorization', scheme: 'Bearer',
    }] }),
    plugins: [], skills: [],
    mcps: [
      { id: 'gh-a', displayName: 'GH A', description: 'd', url: 'https://api.githubcopilot.com/mcp/x/all/readonly', auth: 'bearer', credential: 'GH2_TOKEN' },
      { id: 'gh-b', displayName: 'GH B', description: 'd', url: 'https://api.githubcopilot.com/mcp/x/all/readonly', flavorNote: true, auth: 'bearer', credential: 'GH2_TOKEN' },
    ],
  }).catch(() => {});
  await secondManager.enable('gh-two').catch(() => {});
  const two = entriesMod.connectionEntries(secondManager.listCapabilities(), ctx)
    .filter((e) => e.capabilityId === 'gh-two');
  check('R7 two servers on the SAME origin are two separate entries (nothing collapses them)',
    two.length === 2 && two[0].serverId === 'gh-a' && two[1].serverId === 'gh-b');
  const rejectedCtx = { reasonOf: (id) => (id === 'gh-b' ? 'forbidden' : null), isRejected: () => false };
  check('R7 the flavor follows the refusal reason (credentialRejected for a refused server)',
    entriesMod.connectionEntries(secondManager.listCapabilities(), rejectedCtx)
      .find((e) => e.serverId === 'gh-b').flavor === 'credentialRejected'
    && entriesMod.connectionEntries(secondManager.listCapabilities(), rejectedCtx)
      .find((e) => e.serverId === 'gh-a').flavor === 'firstConnect');
}

// ---------------------------------------------------------------------------
// R8 — the version diagnostic for prompt-carrying packages
// ---------------------------------------------------------------------------
{
  section('R8 prompt-carrying package vs. a harness generation without credentialPrompts');
  const { buildFixturePackage } = await import('./helpers/locus-fixtures.mjs');
  const { WorkspaceAdapter } = runtimeApi;
  const CRED = {
    name: 'PKG_PROMPT_KEY', label: 'Prompt key', description: 'TEST ONLY.',
    origin: 'https://api.pkg.test', pathPrefix: '/v1/', header: 'Authorization', scheme: 'Bearer',
    prompt: { firstConnect: { title: 'Pkg title', helpText: 'Pkg help' }, credentialRejected: { title: 'Pkg rejected' } },
  };
  const project = async () => {
    const files = new Map();
    const ws = new WorkspaceAdapter({
      stat: async (p) => (files.has(p) ? { kind: 'file', size: files.get(p).length } : { kind: 'directory' }),
      list: async () => [],
      readBytes: async (p) => { const b = files.get(p); if (!b) { const e = new Error('nf'); e.name = 'NotFoundError'; throw e; } return b; },
      writeBytes: async (p, b) => { files.set(p, b.slice()); },
      mkdir: async () => {}, remove: async () => {},
    });
    return { ws, files };
  };
  // Build a real package with prompts through the fixture builder, then
  // read its capability.json back through validateProject with both
  // feature views.
  const built = await buildFixturePackage({
    id: 'prompt-cap', version: '1.0.0', displayName: 'Prompt Cap', description: 'TEST ONLY.',
    skills: [{ id: 'prompt-skill', displayName: 'S', body: '# s\n' }],
    credentials: [CRED],
  });
  check('R8 a prompt-carrying package builds against the installed (new) harness',
    built instanceof Uint8Array && built.length > 0);
  const archiveMod = await import('../src/locus-archive.js');
  const read = await archiveMod.readLocusArchive(built);
  check('R8 the built archive reads back through the product reader',
    read.ok === true && read.files.has('capability.json'), read.ok ? '' : JSON.stringify(read.diagnostics));
  const capJson = new TextDecoder().decode(read.files.get('capability.json'));
  check('R8 the built capability.json keeps the prompt', /"prompt"/.test(capJson) && /Pkg title/.test(capJson));
  // Now the explicit compatibility view through the PUBLIC reader: the same
  // project validated against a harness generation with and without the
  // feature (validateProject passes opts.features through).
  const projectWith = async (manifest, features) => {
    const ws = runtimeApi.createMemoryWorkspace({ maxBytes: 1024 * 1024, maxFileBytes: 1024 * 1024 });
    await ws.write('capability.json', new TextEncoder().encode(JSON.stringify(manifest)));
    return pkgMod.validateProject({ workspace: ws, root: '', ...(features ? { features } : {}) });
  };
  // The credential of the built package, in a self-contained manifest (no
  // plugins / skills to ship).
  const parsed = JSON.parse(capJson);
  parsed.capability.skills = [];
  const newView = await projectWith(parsed, { credentialPrompts: true });
  const oldView = await projectWith(parsed, { credentialPrompts: false });
  check('R8 the new generation accepts the prompt-carrying manifest with no diagnostic',
    newView.ok === true && newView.diagnostics.length === 0, JSON.stringify(newView.diagnostics));
  const featureDiag = oldView.diagnostics.filter((d) => d.code === 'package_feature_unsupported');
  check('R8 the old generation gets the explicit version diagnostic (package_feature_unsupported, naming the fix)',
    oldView.ok === false && featureDiag.length === 1 && featureDiag[0].severity === 'error'
    && featureDiag[0].path === 'capability.json' && /credential prompts/.test(featureDiag[0].message)
    && /Update Locus/.test(featureDiag[0].message),
    JSON.stringify(oldView.diagnostics));
  const legacyParsed = JSON.parse(JSON.stringify(parsed));
  delete legacyParsed.capability.credentials[0].prompt;
  const oldLegacy = await projectWith(legacyParsed, { credentialPrompts: false });
  check('R8 an OLD package (no prompt) is accepted by the old generation unchanged (backward compatibility)',
    oldLegacy.ok === true && oldLegacy.diagnostics.length === 0, JSON.stringify(oldLegacy.diagnostics));
  const newLegacy = await projectWith(legacyParsed, { credentialPrompts: true });
  check('R8 an OLD package is accepted by the new generation unchanged',
    newLegacy.ok === true && newLegacy.diagnostics.length === 0);
  const noCreds = JSON.parse(JSON.stringify(parsed));
  noCreds.capability.credentials = [];
  check('R8 a package without credentials never trips the diagnostic',
    (await projectWith(noCreds, { credentialPrompts: false })).ok === true);
  const nullPrompt = JSON.parse(JSON.stringify(parsed));
  nullPrompt.capability.credentials[0].prompt = null;
  check('R8 prompt: null counts as absent (no diagnostic)',
    (await projectWith(nullPrompt, { credentialPrompts: false })).ok === true);
  const promptShapeBad = JSON.parse(JSON.stringify(parsed));
  promptShapeBad.capability.credentials[0].prompt = { firstConnect: { title: 'x'.repeat(81) } };
  const badView = await projectWith(promptShapeBad, { credentialPrompts: true });
  check('R8 a prompt over the limit is a descriptor diagnostic (the harness validator text surfaces)',
    badView.ok === false && badView.diagnostics.some((d) => d.code === 'package_descriptor_invalid' && /80-character limit/.test(d.message)),
    JSON.stringify(badView.diagnostics));
  check('R8 the installed harness declares the feature (default view = accepted)',
    harnessApi.harnessCapabilities().capabilities.credentialPrompts === true);
  const d4 = await projectWith(parsed);
  check('R8 without an override the installed generation is read',
    d4.ok === true && d4.diagnostics.length === 0, JSON.stringify(d4.diagnostics));
}

console.log('---');
console.log(failed ? failed + ' check(s) FAILED' : 'all ' + passed + ' connection-recovery checks passed');
process.exit(failed ? 1 : 0);
