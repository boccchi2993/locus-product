// ============================================================
//  PRODUCT MCP VERIFICATION (connect-then-verify)
//
//  "Connected" is shown only after the REAL protocol interaction
//  succeeded: initialize → notifications/initialized → tools/list — run
//  through the SAME runtime client and the SAME port contract a task
//  uses (so a connect verifies exactly what a task will do), then the
//  session is disposed (best-effort DELETE).
//
//  Pure module: NO Vue, NO DOM, NO store.js. The runtime factory arrives
//  as `createClient` (the store passes the package's createMcpTaskClient;
//  tests pass a fake). The token is resolved by the runtime through the
//  credential port at send time and never appears here.
//
//  Outcome — never throws for a connection reason:
//    { ok: true,  tools: [...], report: null }
//    { ok: false, kind, reason, httpStatus, message }
//  kind ∈ 'credential-rejected' (401 — the service refused the value)
//       | 'forbidden'            (403 — the value is accepted, the
//                                 server/action is not permitted for it)
//       | 'unavailable'          (protocol / handshake refusal, 4xx/5xx)
//       | 'unreachable'          (timeout | cors | network | stream)
//       | 'malformed'            (not an MCP server answer)
//  `transient` is the Product's classification of a kind+reason pair:
//  true when the SAME connection may work on the next use (nothing about
//  the user's decision was wrong), false when reconnecting is the way out.
// ============================================================

const TRANSIENT_UNAVAILABLE = /^http-(429|5\d\d)$/;

export function transientConnectionFailure(kind, reason) {
  if (kind === 'unreachable') return true;
  if (kind === 'unavailable') return TRANSIENT_UNAVAILABLE.test(String(reason || ''));
  return false;
}

export function classifyMcpVerificationFailure(error, report) {
  if (report && report.kind) {
    return {
      kind: report.kind,
      reason: report.reason || null,
      httpStatus: report.httpStatus === undefined ? null : report.httpStatus,
    };
  }
  const code = error && error.mcpCode ? String(error.mcpCode) : '';
  if (code === 'credential-refused') return { kind: 'credential-rejected', reason: null, httpStatus: 401 };
  if (code === 'forbidden') return { kind: 'forbidden', reason: 'http-403', httpStatus: 403 };
  if (code === 'unavailable' || code === 'unsupported-protocol') {
    return { kind: 'unavailable', reason: code === 'unsupported-protocol' ? 'unsupported-protocol' : null, httpStatus: null };
  }
  if (code === 'unreachable' || code === 'stream-early-end' || code === 'no-response') {
    return { kind: 'unreachable', reason: (error && error.lostReason) || 'network', httpStatus: null };
  }
  return { kind: 'malformed', reason: null, httpStatus: null };
}

export async function verifyMcpServer({ server, credentials, createClient, corsProbeTimeoutMs } = {}) {
  if (!server || typeof server.id !== 'string' || typeof server.url !== 'string') {
    throw new Error('verifyMcpServer requires a server { id, url }');
  }
  if (typeof createClient !== 'function') {
    throw new Error('verifyMcpServer requires the runtime client factory (createClient)');
  }
  const reports = [];
  const port = {
    // The server is presented as connected: the user just decided to
    // connect it, and the verification IS the handshake a task would do.
    servers: async () => [{
      id: server.id,
      displayName: server.displayName || server.id,
      description: server.description || null,
      url: server.url,
      auth: server.auth === undefined ? null : server.auth,
      credential: server.credential === undefined ? null : server.credential,
      state: 'connected',
      reason: null,
    }],
    setState: () => {},
    noteFailure: () => {},
    noteSuccess: () => {},
    // Every structured report is collected; ownership is taken so the
    // runtime never writes a state for the verification handshake.
    reportConnection: (serverId, report) => {
      if (serverId !== server.id || !report || typeof report !== 'object') return true;
      reports.push(report);
      return true;
    },
    elicit: async () => ({ action: 'cancel' }),
  };
  const deps = { credentials };
  if (Number.isFinite(corsProbeTimeoutMs) && corsProbeTimeoutMs >= 0) deps.corsProbeTimeoutMs = corsProbeTimeoutMs;
  const client = createClient(port, deps);
  try {
    const tools = await client.listTools(server.id, {});
    const list = Array.isArray(tools) ? tools : [];
    return {
      ok: true,
      tools: list.map((t) => (t && typeof t === 'object' ? { name: t.name, description: typeof t.description === 'string' ? t.description : null } : { name: String(t), description: null })),
      toolCount: list.length,
      report: null,
    };
  } catch (e) {
    const report = reports.length ? reports[reports.length - 1] : null;
    const verdict = classifyMcpVerificationFailure(e, report);
    return Object.assign(verdict, {
      ok: false,
      transient: transientConnectionFailure(verdict.kind, verdict.reason),
      message: e && e.message ? String(e.message) : String(e),
    });
  } finally {
    try { await client.dispose(); } catch (e) { /* best effort */ }
  }
}
