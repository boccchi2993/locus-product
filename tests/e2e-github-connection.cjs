// D15 REVISED GitHub connection BROWSER gate (self-contained: own build,
// own servers, own Chrome with a FRESH profile) — the REAL built app over
// a controlled MCP stand-in on a CI-BINDABLE free port (no port-443
// fixture pair: with the built-in GitHub connection gone, no product
// path pins an official origin, so the gate packages name a free
// loopback port directly; host-resolver-rules + TEST-ONLY self-signed
// cert keep everything on this machine).
//
//   G1  BLANK Locus: fresh profile boot — the capability list, the chat
//       ("+") menu and Settings (Connections included) have NO GitHub
//       anywhere, no connect entries, no placeholder rows
//   G2  IMPORT the standalone GitHub-shaped package: the entries appear;
//       the composer draft is typed first; the "+" entry opens the
//       server's panel with the PACKAGE firstConnect copy; a wrong token
//       → http-401 → the PACKAGE credentialRejected copy; the right
//       token → REAL wire verification; Settings closes and the ORIGINAL
//       TASK's draft is still there (return to chat)
//   G3  the connected package REALLY discovers its tools and reads a PR:
//       scripted-model task → mcp tools (real discovery) → mcp call
//       pull_request_read (real tools/call; the stand-in returns a fixed
//       PR record, never echoing arguments)
//   G4  a 401 MID-TASK → credential rejected (durable), the ONE
//       credentialRejected card (package copy), retry never re-raises a
//       dismissed card, reload restores it from the pending record, the
//       reconnect from the card verifies, "Continue task" is a NEW turn
//   G5  the LATE stale 401: a request parked in flight while the user
//       reconnects lands after the replacement — the newer connection
//       is NOT invalidated, no card
//   G6  UNINSTALL + reload: the GitHub entries, the pending card and the
//       LOCAL CONNECTION RECORD are all gone; Connections shows the
//       empty state again
//   G7  the NON-GitHub package (NO prompts): the same first-connect and
//       reconnect flows with the GENERIC fallback copy
//   G8  leak sweep: tokens never in the DOM / conversations
//
// Screenshots go to a TEMP dir. The app itself is served from dist by
// the gate's own server (with the /proxy relay like the other gates).
const { execFileSync, spawnSync } = require('child_process');
const fs = require('fs');
const http = require('http');
const https = require('https');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const {
  allocateFreePort, closeChrome, connectToTarget, launchChrome, listenWithRetry,
  waitForCdp, waitForPageTarget, waitForRuntimeCondition,
} = require('./helpers/chrome.cjs');

process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'; // TEST ONLY: this suite's own self-signed stand-in

const ROOT = path.join(__dirname, '..');
const VITE_CLI = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
const SHOT_DIR = process.env.D15_SHOTS_DIR
  || path.join(os.tmpdir(), 'locus-d15b-shots-' + new Date().toISOString().replace(/[:.]/g, '-'));

const GH_HOST = 'github.stand-in.example';
const WRONG_TOKEN = 'd15-wrong-token-deadbeef01';
const GH_RIGHT_TOKEN = 'd15-gh-right-token-9f8e7d6c5b4a';
const GH_RETOKEN = 'd15-gh-reconnect-token-1122334455';
const WIKI_RIGHT_TOKEN = 'd15-wiki-right-token-a1b2c3d4e5';
const WIKI_RETOKEN = 'd15-wiki-reconnect-token-f6a7b8c9';

// ---------- the controlled MCP stand-in (HTTPS, free port) ----------
// Strict counting server with permissive CORS. Modes: ok | 401 | park.
//   park  — the NEXT initialize is held until /__release, then refused
//           with 401 (the stale-credential scenario: the request went out
//           with the value the server has since stopped accepting)
// Each ENDPOINT (/mcp/x/all/readonly, /plain/mcp) accepts its own token
// set; everything else is refused with 401.
const counts = { preflights: 0, initialize: 0, initialized: 0, toolsList: 0, toolsCall: 0, deletes: [], unauthorized: 0, violations: [] };
let mode = 'ok';
let parkArmed = false;
const parked = [];
const validFor = (p, token) => {
  if (p.startsWith('/mcp/')) return ['Bearer ' + GH_RIGHT_TOKEN, 'Bearer ' + GH_RETOKEN].includes(token);
  if (p.startsWith('/plain/')) return ['Bearer ' + WIKI_RIGHT_TOKEN, 'Bearer ' + WIKI_RETOKEN].includes(token);
  return false;
};
const GH_TOOLS = [
  { name: 'pull_request_read', description: 'Read a pull request',
    inputSchema: { type: 'object', properties: { owner: { type: 'string' }, repo: { type: 'string' }, pullRequestNumber: { type: 'number' }, method: { type: 'string' } }, required: ['owner', 'repo', 'pullRequestNumber', 'method'] } },
  { name: 'get_file_contents', description: 'Read a file',
    inputSchema: { type: 'object', properties: { owner: { type: 'string' }, repo: { type: 'string' }, path: { type: 'string' } }, required: ['owner', 'repo', 'path'] } },
];
const WIKI_TOOLS = [
  { name: 'search_pages', description: 'Search wiki pages',
    inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } },
];
const PR_RECORD = 'PR62 title=fix-mcp-elicitation-form state=MERGED author=boccchi2993 base=main';
function cors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', '*, Authorization');
  res.setHeader('Access-Control-Expose-Headers', 'Mcp-Session-Id, WWW-Authenticate');
}
const json = (res, code, obj) => {
  res.writeHead(code, { 'content-type': 'application/json' });
  res.end(JSON.stringify(obj));
};
const refuse = (res) => {
  res.setHeader('WWW-Authenticate', 'Bearer error="invalid_token"');
  res.writeHead(401, { 'content-type': 'text/plain' });
  res.end('unauthorized');
};
function strict(req, p) {
  if (!validFor(p, req.headers.authorization)) { counts.unauthorized++; return 401; }
  const accept = String(req.headers.accept || '');
  if (!accept.includes('application/json') || !accept.includes('text/event-stream')) {
    counts.violations.push('Accept must carry both types');
    return 400;
  }
  return null;
}
function makeStandin(cert) {
  return https.createServer({ key: cert.key, cert: cert.cert }, (req, res) => {
    cors(res);
    if (req.method === 'OPTIONS') { counts.preflights++; res.writeHead(204); return res.end(); }
    const p = req.url.split('?')[0];
    if (req.method === 'GET' && p === '/__counts') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify(Object.assign({ parked: parked.length }, counts)));
    }
    if (req.method === 'POST' && p === '/__mode') {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        try {
          const parsed = JSON.parse(body);
          mode = parsed.mode || 'ok';
          if (mode === 'park') parkArmed = true;
        } catch (e) { mode = 'ok'; }
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ mode }));
      });
      return;
    }
    if (req.method === 'POST' && p === '/__release') {
      while (parked.length) parked.shift()();
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ released: true }));
    }
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      let body = null;
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null'); } catch (e) { res.writeHead(400); return res.end(); }
      if (req.method === 'DELETE') {
        const bad = strict(req, p);
        if (bad) { res.writeHead(bad); return res.end(); }
        counts.deletes.push({ sessionId: req.headers['mcp-session-id'] || null });
        res.writeHead(204);
        return res.end();
      }
      if (req.method !== 'POST') { res.writeHead(405); return res.end(); }
      if (body.method === 'initialize') {
        if (parkArmed) {
          // Park ONCE (the in-flight task request), then behave normally —
          // the reconnect verify that follows must pass through.
          parkArmed = false;
          mode = 'ok';
          const wait = new Promise((resolve) => parked.push(resolve));
          return wait.then(() => {
            // Released: the old value is no longer accepted (revoked).
            return refuse(res);
          });
        }
        const bad = strict(req, p);
        if (bad) return refuse(res);
        counts.initialize++;
        // The client records the session from this response header; the
        // task-end dispose then fires one DELETE per issued session.
        res.setHeader('mcp-session-id', 'sess-d15b-' + counts.initialize);
        return json(res, 200, { jsonrpc: '2.0', id: body.id, result: {
          protocolVersion: '2025-06-18', capabilities: { tools: {} },
          serverInfo: { name: 'standin', version: '1' },
        } });
      }
      const bad = strict(req, p);
      if (bad) return refuse(res);
      if (body.method === 'notifications/initialized') { counts.initialized++; res.writeHead(202); return res.end(); }
      if (body.method === 'tools/list') {
        counts.toolsList++;
        if (mode === '401') { mode = 'ok'; return refuse(res); }
        return json(res, 200, { jsonrpc: '2.0', id: body.id, result: { tools: p.startsWith('/plain/') ? WIKI_TOOLS : GH_TOOLS } });
      }
      if (body.method === 'tools/call') {
        counts.toolsCall++;
        return json(res, 200, { jsonrpc: '2.0', id: body.id, result: {
          content: [{ type: 'text', text: p.startsWith('/plain/')
            ? 'WIKI-FIXED-RESULT (never echoes arguments)'
            : 'D15B ' + PR_RECORD + ' (never echoes arguments)' }], isError: false,
        } });
      }
      res.writeHead(400);
      res.end();
    });
  });
}

// ---------- the app server (dist + the /proxy relay like e2e-mcp) ----------
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.woff2': 'font/woff2', '.locus': 'application/octet-stream' };
function makeAppServer(distDir, relay) {
  return http.createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const p = req.url.split('?')[0];
    if (p === '/proxy' && req.method === 'POST') {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', async () => {
        const request = new Request('http://localhost/proxy', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: Buffer.concat(chunks),
        });
        let resp;
        try { resp = await relay.onRequestPost({ request, env: {} }); }
        catch (e) { res.writeHead(500, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: { code: 'network_relay_failed', message: String(e && e.message || e) } })); }
        const outHeaders = {};
        resp.headers.forEach((v, k) => { outHeaders[k] = v; });
        res.writeHead(resp.status, outHeaders);
        if (resp.status === 204 || resp.status === 205 || resp.status === 304) return res.end();
        return res.end(Buffer.from(await resp.arrayBuffer()));
      });
      return;
    }
    let rel = p === '/' ? '/index.html' : p;
    const file = path.join(distDir, rel);
    if (!file.startsWith(distDir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404);
      return res.end('not found');
    }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
}

// ---------- CDP helpers (the e2e-mcp shape) ----------
let cdp = null;
async function evaluate(cdp2, expression, timeoutMs) {
  const result = await cdp2.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, timeout: timeoutMs || 120000 });
  if (result && result.exceptionDetails) throw new Error('page threw: ' + JSON.stringify(result.exceptionDetails).slice(0, 600));
  return result && result.result && result.result.value;
}
const waitExpr = (js, ms) => '(async () => { const t0 = Date.now(); while (Date.now() - t0 < ' + (ms || 5000) + ') { if (' + js + ') return true; await new Promise((r) => setTimeout(r, 50)); } return false; })()';
const clickTestid = (testid) => evaluate(cdp,
  '(function () { const el = document.querySelector(\'[data-testid="' + testid + '"]\'); if (!el) return "missing"; el.click(); return "clicked"; })()');
const testidExpr = (testid) => '(() => { const el = document.querySelector(\'[data-testid="' + testid + '"]\'); return el ? el.textContent.trim() : null; })()';
const testidText = (testid) => evaluate(cdp, testidExpr(testid));
function setInputValue(testid, value) {
  return evaluate(cdp,
    '(function () { const el = document.querySelector(\'[data-testid="' + testid + '"]\'); if (!el) return "missing";'
    + ' el.value = ' + JSON.stringify(value) + '; el.dispatchEvent(new Event("input", { bubbles: true }));'
    + ' el.dispatchEvent(new Event("change", { bubbles: true })); return "set"; })()');
}
// A fenced tool-call reply for the e2e model seam (the text protocol the
// ?e2e=1 scripted transport parses).
const TICKS = String.fromCharCode(96, 96, 96);
const FENCE = (input) => TICKS + 'json\n' + JSON.stringify({ tool: 'bash', input }) + '' + String.fromCharCode(10) + TICKS;
let shotCount = 0;
async function screenshot(cdp2, name, scrollTestid) {
  if (scrollTestid) {
    await evaluate(cdp2, '(function () { const el = document.querySelector(\'[data-testid="' + scrollTestid + '"]\'); if (el && el.scrollIntoView) el.scrollIntoView({ block: "center" }); return "scrolled"; })()');
    await new Promise((r) => setTimeout(r, 150));
  }
  const shot = await cdp2.send('Page.captureScreenshot', { format: 'png' });
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  fs.writeFileSync(path.join(SHOT_DIR, name), Buffer.from(shot.data, 'base64'));
  shotCount++;
}
async function armReplies(replies) {
  const shaped = replies.map((r) => (typeof r === 'string'
    ? { content: r, rawMessage: { role: 'assistant', content: [{ type: 'text', text: r }] } } : r));
  await evaluate(cdp, 'window.__e2eReplies.length = 0; window.__e2eReplies.push(' + shaped.map((r) => JSON.stringify(r)).join(',') + '); "armed"');
}
async function runTask(replies, prompt, timeoutMs) {
  await armReplies(replies);
  await evaluate(cdp, 'window.__d15Task = window.__locus.actions.submit(' + JSON.stringify(prompt) + '); "fired"');
  return await evaluate(cdp,
    'window.__d15Task.then(function () { return "task-done"; }, function (e) { return "task-error: " + (e && e.message || e); })',
    timeoutMs || 240000);
}
const allToolOutputsExpr = '(function () { const conv = window.__locus.store.conversations.find(function (c) { return c.id === window.__locus.store.liveConversationId; }); if (!conv) return ""; return conv.items.filter(function (i) { return i.kind === "tool"; }).map(function (i) { return String(i.result && i.result.output || ""); }).join("\\n"); })()';
const lastToolOutputExpr = '(function () { const conv = window.__locus.store.conversations.find(function (c) { return c.id === window.__locus.store.liveConversationId; }); if (!conv) return null; const t = conv.items.filter(function (i) { return i.kind === "tool"; }); const last = t[t.length - 1]; return last && last.result ? String(last.result.output || "") : null; })()';
const lastUserTextExpr = '(function () { const conv = window.__locus.store.conversations.find(function (c) { return c.id === window.__locus.store.liveConversationId; }); if (!conv) return null; const u = conv.items.filter(function (i) { return i.kind === "user"; }).pop(); return u ? u.content : null; })()';
const openSettings = () => evaluate(cdp, 'window.__locus.store.settingsOpen = true; "open"');
const closeSettings = () => evaluate(cdp, 'window.__locus.store.settingsOpen = false; "closed"');
const openPlusMenu = () => evaluate(cdp, '(function () { var b = document.querySelector(\'.composer .plus-toggle, .composer [aria-label="Add context"]\'); if (!b) return "missing"; b.click(); return "opened"; })()');
const closePlusMenu = () => evaluate(cdp, '(function () { var b = document.querySelector(\'.plus-backdrop\'); if (b) b.click(); return "closed"; })()');
async function countsFetch(port) {
  const res = await fetch('https://127.0.0.1:' + port + '/__counts');
  return JSON.parse(await res.text());
}
async function setMode(port, m) {
  const res = await fetch('https://127.0.0.1:' + port + '/__mode', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode: m }) });
  return JSON.parse(await res.text());
}
async function releaseParked(port) {
  const res = await fetch('https://127.0.0.1:' + port + '/__release', { method: 'POST' });
  return JSON.parse(await res.text());
}
async function writePackageIntoDownload(bytes, vfsPath) {
  const b64 = Buffer.from(bytes).toString('base64');
  return evaluate(cdp,
    '(async function () { var bin = atob(' + JSON.stringify(b64) + ');'
    + ' var bytes = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);'
    + ' await window.__locus.vfs.write(' + JSON.stringify(vfsPath) + ', bytes); return "written"; })()');
}

async function main() {
  let passed = 0;
  let failed = 0;
  const check = (name, condition, detail) => {
    if (condition) { passed++; console.log('PASS ' + name); }
    else { failed++; console.log('FAIL ' + name + (detail !== undefined ? ' | ' + String(detail).slice(0, 500) : '')); }
  };

  console.log('# building dist (vite build)');
  const build = spawnSync(process.execPath, [VITE_CLI, 'build'], { stdio: 'inherit', cwd: ROOT });
  if (build.status !== 0) { console.error('build failed'); process.exit(1); }

  // ---- the stand-in packages (built per run against the chosen port) ----
  const standin = await import(pathToFileURL(path.join(ROOT, 'tests', 'helpers', 'standin-packages.mjs')));
  const ghPort = await allocateFreePort();
  const GH_ORIGIN = 'https://' + GH_HOST;
  const ghPkg = await standin.buildGhStandinPackage(GH_ORIGIN, ghPort);
  const wikiPkg = await standin.buildPlainWikiPackage(GH_ORIGIN, ghPort);

  // ---- the certificate for the controlled stand-in host ----
  const certDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'locus-d15b-cert-'));
  const cert = { key: '', cert: '' };
  try {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-keyout',
      path.join(certDir, 'key.pem'), '-out', path.join(certDir, 'cert.pem'),
      '-days', '3', '-nodes', '-subj', '/CN=' + GH_HOST,
      '-addext', 'subjectAltName=DNS:' + GH_HOST], { stdio: 'ignore' });
    cert.key = fs.readFileSync(path.join(certDir, 'key.pem'), 'utf8');
    cert.cert = fs.readFileSync(path.join(certDir, 'cert.pem'), 'utf8');
  } catch (e) {
    console.error('this gate needs openssl on PATH to mint the test certificate');
    process.exit(3);
  }

  const ghServer = makeStandin(cert);
  const bind = (srv, port) => new Promise((resolve, reject) => {
    srv.once('error', reject);
    srv.listen(port, '127.0.0.1', () => resolve());
  });
  try {
    await bind(ghServer, ghPort); // CI-bindable free port — never 443
  } catch (e) {
    ghServer.close();
    console.error('cannot bind the stand-in on :' + ghPort + ' (' + (e.code || e.message) + ')');
    process.exit(1);
  }
  const relayPath = path.join(ROOT, 'functions', 'fetch.js').split(String.fromCharCode(92)).join('/');
  const relay = await import('file://' + relayPath);
  const { server: appServer, port: appPort } = await listenWithRetry(
    () => makeAppServer(path.join(ROOT, 'dist'), relay), await allocateFreePort());
  const appUrl = 'http://127.0.0.1:' + appPort + '/?e2e=1';

  let chrome = null;
  let profileDir = null;
  try {
    // FRESH browser profile every run (requirement 4): mkdtemp + launch.
    profileDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'locus-d15b-profile-'));
    chrome = await launchChrome(appUrl, {
      chromePath: process.env.CHROME,
      label: 'd15b Chrome',
      profileDir,
      extraArgs: [
        '--window-size=1440,900',
        '--host-resolver-rules=MAP ' + GH_HOST + ' 127.0.0.1',
        '--ignore-certificate-errors',
        '--no-proxy-server',
      ],
    });
    await waitForCdp(chrome);
    const target = await waitForPageTarget(chrome, appUrl, { timeoutMs: 15000 });
    cdp = await connectToTarget(target);
    await waitForRuntimeCondition(cdp,
      '!!(window.__locus && window.__locus.vfs && window.__locus.approvals && window.__locus.capabilityComposition && document.querySelector(".app-shell"))',
      { process: chrome, phase: 'd15b-app-boot', description: 'd15b e2e unavailable: app did not boot', timeoutMs: 30000 });
    await evaluate(cdp, 'window.__e2eReplies.length = 0; "queue reset"');

    // ---------- G1: the BLANK Locus (fresh profile) ----------
    check('G1 blank boot: the capability manager holds NOTHING (no builtin GitHub)',
      await evaluate(cdp, waitExpr('window.__locus.store.capabilities.length === 0', 8000))
      && await evaluate(cdp, '!window.__locus.store.capabilities.some(function (c) { return c.id === "locus-github"; })'));
    await openSettings();
    check('G1 the Connections section shows the EMPTY state (no GitHub card, no placeholder rows)',
      await evaluate(cdp, waitExpr('!!document.querySelector(\'[data-testid="connections-section"]\') && !!document.querySelector(\'[data-testid="connections-empty"]\')', 8000))
      && await evaluate(cdp, '!document.querySelector(\'[data-testid="connection-card"]\') && !document.querySelector(\'[data-testid="github-connection-state"]\') && !document.querySelector(\'[data-testid="github-unavailable"]\')'));
    check('G1 the Capabilities section is empty',
      await evaluate(cdp, waitExpr('!!document.querySelector(\'[data-testid="capabilities-empty"]\')', 8000)));
    await closeSettings();
    await openPlusMenu();
    await evaluate(cdp, waitExpr('!!document.querySelector(\'.plus-menu\')', 5000));
    check('G1 the "+" menu carries NO connect entries and NO GitHub item on a blank install',
      await evaluate(cdp, '!document.querySelector(\'[data-testid^="plus-connect-"]\')')
      && await evaluate(cdp, '!document.querySelector(\'[data-testid="plus-connect-github"]\')'));
    await closePlusMenu();
    await screenshot(cdp, 'g1-blank.png');

    // ---------- G2: import the standalone GitHub-shaped package ----------
    check('G2 the standalone package bytes are served for download from the built app (the preview download link works)',
      await (async () => {
        const res = await fetch('http://127.0.0.1:' + appPort + '/downloads/locus-github-1.0.0.locus');
        if (res.status !== 200) return false;
        const disk = fs.readFileSync(path.join(ROOT, 'packages', 'github-readonly', 'locus-github-1.0.0.locus'));
        return Buffer.from(await res.arrayBuffer()).equals(disk);
      })());
    const draft = 'Read PR 62 of locus-product through GitHub please';
    await evaluate(cdp,
      '(function () { var el = document.querySelector(\'.composer textarea\'); if (!el) return "missing";'
      + ' el.value = ' + JSON.stringify(draft) + '; el.dispatchEvent(new Event("input", { bubbles: true })); return "set"; })()');
    await writePackageIntoDownload(ghPkg.bytes, '/mnt/download/gh-standin-1.0.0.locus');
    await openSettings();
    check('G2 the import path flow accepts the package',
      (await setInputValue('capability-import-path', '/mnt/download/gh-standin-1.0.0.locus')) === 'set'
      && (await clickTestid('capability-import-path-button')) === 'clicked');
    await waitForRuntimeCondition(cdp, testidExpr('capability-import-dialog') + ' !== null',
      { process: chrome, phase: 'g2-import', timeoutMs: 15000 });
    check('G2 Import confirmed', (await clickTestid('capability-import-confirm')) === 'clicked');
    // The connect step opens (a needs-connection credential + server): the
    // PACKAGE firstConnect copy renders on the credential row.
    await waitForRuntimeCondition(cdp, testidExpr('import-credential-row-GH_STANDIN_TOKEN') + ' !== null',
      { process: chrome, phase: 'g2-connect-step', timeoutMs: 20000 });
    const stepRow = await testidText('import-credential-row-GH_STANDIN_TOKEN');
    check('G2 the import connect step renders the PACKAGE firstConnect copy',
      (stepRow || '').includes('Connect GitHub') && (stepRow || '').includes('The stand-in package explains')
      && (stepRow || '').includes('Personal access token'),
      stepRow);
    await screenshot(cdp, 'g2-import-step.png', 'import-credential-row-GH_STANDIN_TOKEN');
    // Leave the connect step for now ("skip this time"): the chat-entry
    // flow below is the FIRST-CONNECT moment this gate focuses on.
    check('G2 the connect step is left for the dedicated first-connect flow (skipped)',
      (await clickTestid('capability-import-skip')) === 'clicked');
    await closeSettings();

    // the "+" menu now carries the generated entry (by server id)
    await openPlusMenu();
    check('G2 the "+" menu gained the generated connect entry for the installed server',
      await evaluate(cdp, waitExpr('!!document.querySelector(\'[data-testid="plus-connect-gh-standin-readonly"]\')', 5000))
      && ((await testidText('plus-connect-gh-standin-readonly')) || '').includes('Connect GitHub'),
      await testidText('plus-connect-gh-standin-readonly'));
    check('G2 clicking the chat entry opens Settings directly on that server\'s panel',
      (await clickTestid('plus-connect-gh-standin-readonly')) === 'clicked'
      && await evaluate(cdp, waitExpr('!!document.querySelector(\'[data-testid="connection-connect-dialog-gh-standin-readonly"]\') && !!document.querySelector(\'.settings-panel\')', 8000)));
    const draftKept = await evaluate(cdp,
      '(function () { var el = document.querySelector(\'.composer textarea\'); return el ? el.value : null; })()');
    check('G2 the draft is preserved while Settings is open (overlay — the composer is untouched)',
      draftKept === draft, draftKept);
    check('G2 the panel shows the PACKAGE firstConnect copy with the provider attribution',
      ((await testidText('connection-title-gh-standin-readonly')) || '') === 'Connect GitHub'
      && ((await testidText('connection-provider-gh-standin-readonly')) || '').includes('The stand-in package explains')
      && ((await testidText('connection-sendline-gh-standin-readonly')) || '').includes('/mcp/'),
      JSON.stringify({ title: await testidText('connection-title-gh-standin-readonly'), provider: await testidText('connection-provider-gh-standin-readonly') }));
    await screenshot(cdp, 'g2-first-connect.png', 'connection-connect-dialog-gh-standin-readonly');

    // wrong token → 401 → the PACKAGE credentialRejected copy
    check('G2 a wrong token is typed and submitted',
      (await setInputValue('connection-input-gh-standin-readonly', WRONG_TOKEN)) === 'set'
      && (await clickTestid('connection-confirm-gh-standin-readonly')) === 'clicked');
    await evaluate(cdp, waitExpr('((document.querySelector(\'[data-testid="connection-refusal-gh-standin-readonly"]\')||{}).textContent||"") !== ""', 15000));
    check('G2 the refusal line names http-401',
      /http-401/.test((await testidText('connection-refusal-gh-standin-readonly')) || ''),
      await testidText('connection-refusal-gh-standin-readonly'));
    check('G2 the panel switched to the PACKAGE credentialRejected copy',
      ((await testidText('connection-title-gh-standin-readonly')) || '') === 'GitHub rejected the token'
      && ((await testidText('connection-provider-gh-standin-readonly')) || '').includes('expired, revoked'),
      await testidText('connection-title-gh-standin-readonly'));
    check('G2 the credential was NOT left connected after the refusal',
      await evaluate(cdp, '(function () { var c = window.__locus.store.capabilities.find(function (c) { return c.id === "gh-standin"; }); return !!c && c.credentials[0].state === "needs-connection"; })()'));

    // the right token → verified on the REAL wire → back to the original task
    check('G2 the right token is typed and submitted',
      (await setInputValue('connection-input-gh-standin-readonly', GH_RIGHT_TOKEN)) === 'set'
      && (await clickTestid('connection-confirm-gh-standin-readonly')) === 'clicked');
    await waitForRuntimeCondition(cdp,
      '(function () { var c = window.__locus.store.capabilities.find(function (c) { return c.id === "gh-standin"; }); return !!c && !!c.mcps[0] && c.mcps[0].state === "connected"; })()',
      { process: chrome, phase: 'g2-connected', timeoutMs: 30000 });
    const c2 = await countsFetch(ghPort);
    check('G2 the verified connect ran the REAL wire: initialize + initialized + tools/list + DELETE (the wrong token refused once)',
      c2.initialize === 1 && c2.initialized === 1 && c2.toolsList === 1 && c2.deletes.length === 1 && c2.unauthorized === 1,
      JSON.stringify(c2));
    check('G2 Settings closed after the verified connect (the chat origin)',
      await evaluate(cdp, waitExpr('!document.querySelector(\'.settings-panel\')', 8000)));
    check('G2 the ORIGINAL TASK\'s draft is still in the composer (return to chat)',
      (await evaluate(cdp, '(function () { var el = document.querySelector(\'.composer textarea\'); return el ? el.value : null; })()')) === draft);
    await screenshot(cdp, 'g2-connected.png');
    check('G2 neither token value appears in the DOM',
      !(await evaluate(cdp, 'document.body.textContent.includes(' + JSON.stringify(WRONG_TOKEN) + ')'))
      && !(await evaluate(cdp, 'document.body.textContent.includes(' + JSON.stringify(GH_RIGHT_TOKEN) + ')')));

    // ---------- G3: real discovery + read a PR ----------
    {
      const settled = await runTask([
        FENCE('mcp tools gh-standin-readonly'),
        FENCE('mcp call gh-standin-readonly pull_request_read \'{"owner":"boccchi2993","repo":"locus-product","pullRequestNumber":62,"method":"get"}\''),
        'Done.',
      ], draft, 240000);
      const outputs = await evaluate(cdp, allToolOutputsExpr);
      check('G3 the task discovered the tools for real (tools/list) and read the PR (tools/call)',
        settled === 'task-done' && /pull_request_read/.test(outputs) && /get_file_contents/.test(outputs)
        && outputs.includes(PR_RECORD),
        JSON.stringify({ settled, outputs: String(outputs).slice(0, 300) }));
      const c3 = await (async () => {
        // The task's dispose is fire-and-forget at task end: poll briefly.
        let c = null;
        for (let i = 0; i < 60; i++) {
          await new Promise((r) => setTimeout(r, 300));
          c = await countsFetch(ghPort);
          if (c.initialize === 2 && c.deletes.length === 2) break;
        }
        return c;
      })();
      check('G3 the wire saw the task\'s own session (initialize + tools/list + one call) and both sessions were disposed',
        c3.initialize === 2 && c3.toolsList === 2 && c3.toolsCall === 1 && c3.deletes.length === 2,
        JSON.stringify(c3));
      await screenshot(cdp, 'g3-pr-read.png');
    }

    // ---------- G4: a 401 mid-task → ONE reconnect card → Continue ----------
    await setMode(ghPort, '401');
    const settled4 = await runTask([
      FENCE('mcp tools gh-standin-readonly'),
      'Continue after the reconnect.',
    ], 'try GitHub again please', 240000);
    check('G4 the task hit the refusal (http-401 in the tool output) and finished',
      settled4 === 'task-done' && /http-401/.test((await evaluate(cdp, lastToolOutputExpr)) || ''),
      JSON.stringify({ settled: settled4, out: (await evaluate(cdp, lastToolOutputExpr)) || '' }).slice(0, 400));
    await waitForRuntimeCondition(cdp,
      '!!document.querySelector(\'[data-testid="connection-card"]\') && document.querySelector(\'[data-testid="connection-card"]\').getAttribute("data-state") === "pending"',
      { process: chrome, phase: 'g4-card', timeoutMs: 10000 });
    check('G4 the connection card shows the PACKAGE credentialRejected copy',
      (await testidText('connection-card-title')) === 'GitHub rejected the token'
      && ((await testidText('connection-card-provider')) || '').includes('expired, revoked'),
      JSON.stringify({ title: await testidText('connection-card-title'), provider: await testidText('connection-card-provider') }));
    await screenshot(cdp, 'g4-card.png', 'connection-card');
    check('G4 the durable "must reconnect" survives a reload',
      await evaluate(cdp, 'location.reload(); "reloading"') === 'reloading'
      && await (async () => {
        const t2 = await waitForPageTarget(chrome, appUrl, { timeoutMs: 20000 });
        cdp = await connectToTarget(t2);
        await waitForRuntimeCondition(cdp, '!!(window.__locus && window.__locus.store && document.querySelector(".app-shell"))', { process: chrome, phase: 'g4-reboot', timeoutMs: 30000 });
        return waitExpr('!!document.querySelector(\'[data-testid="connection-card"]\')', 8000);
      })());
    check('G4 the reloaded card is the reconnect flavor', (await testidText('connection-card-title')) === 'GitHub rejected the token');
    check('G4 dismissing keeps the card as the manual entry',
      (await clickTestid('connection-card-cancel')) === 'clicked'
      && (await evaluate(cdp, 'document.querySelector(\'[data-testid="connection-card"]\').getAttribute("data-state")')) === 'dismissed');
    await setMode(ghPort, '401');
    const settledRetry = await runTask(['again'], 'try again please', 120000);
    check('G4 a retry does NOT re-raise the dismissed card (still dismissed)',
      settledRetry === 'task-done'
      && (await evaluate(cdp, '(document.querySelector(\'[data-testid="connection-card"]\')||{getAttribute:function(){return "gone"}}).getAttribute("data-state")')) === 'dismissed');
    check('G4 the manual entry re-raises the card',
      (await clickTestid('connection-card-reopen')) === 'clicked'
      && (await evaluate(cdp, 'document.querySelector(\'[data-testid="connection-card"]\').getAttribute("data-state")')) === 'pending');
    await setMode(ghPort, 'ok');
    check('G4 the reconnect token is typed into the card and verified',
      (await setInputValue('connection-card-input', GH_RETOKEN)) === 'set'
      && (await clickTestid('connection-card-confirm')) === 'clicked');
    const reconnected = await waitForRuntimeCondition(cdp,
      '(document.querySelector(\'[data-testid="connection-card"]\')||{getAttribute:function(){return null}}).getAttribute("data-state") === "connected"',
      { process: chrome, phase: 'g4-reconnected', timeoutMs: 30000 })
      .then(() => true, async (e) => {
        console.error('card on timeout: state=' + await evaluate(cdp, '(document.querySelector(\'[data-testid="connection-card"]\')||{getAttribute:function(){return null}}).getAttribute("data-state")')
          + ' | store=' + JSON.stringify(await evaluate(cdp, '(function(){var c=window.__locus.store.connectionCard;return c?{status:c.status,serverId:c.serverId,reason:c.reason}:null;})()'))
          + ' | err=' + ((await testidText('connection-card-error')) || '')
          + ' | refusal=' + ((await testidText('connection-card-refusal')) || ''));
        throw e;
      });
    check('G4 the card reached the connected state', reconnected === true);
    const c4 = await countsFetch(ghPort);
    check('G4 the reconnect verified on the wire (G2 verify + G3 task + G4 task + G4 reconnect sessions); the REFUSED task\'s session stays undeleted because the rejected value was dropped (the best-effort DELETE cannot authenticate)',
      c4.initialize === 4 && c4.deletes.length === 3, JSON.stringify(c4));
    const usersBefore = await evaluate(cdp,
      '(function () { var conv = window.__locus.store.conversations.find(function (c) { return c.id === window.__locus.store.liveConversationId; }); return conv ? conv.items.filter(function (i) { return i.kind === "user"; }).length : -1; })()');
    check('G4 Continue task sends a NEW turn with the no-replay rule',
      (await clickTestid('connection-card-continue')) === 'clicked'
      && await evaluate(cdp, waitExpr('(function () { var conv = window.__locus.store.conversations.find(function (c) { return c.id === window.__locus.store.liveConversationId; }); return conv ? conv.items.filter(function (i) { return i.kind === "user"; }).length : -1; })() === ' + (usersBefore + 1), 20000))
      && /Do not repeat any write operation/.test((await evaluate(cdp, lastUserTextExpr)) || ''),
      await evaluate(cdp, lastUserTextExpr));
    await armReplies(['Resumed after reconnect.']);
    check('G4 the RETOKEN appears nowhere in the DOM or the conversation',
      !(await evaluate(cdp, 'document.body.textContent.includes(' + JSON.stringify(GH_RETOKEN) + ')'))
      && !(await evaluate(cdp, 'JSON.stringify(window.__locus.store.conversations).includes(' + JSON.stringify(GH_RETOKEN) + ')')));
    await screenshot(cdp, 'g4-continue.png');

    // ---------- G5: the LATE stale 401 ----------
    {
      await setMode(ghPort, 'park');
      await armReplies([FENCE('mcp tools gh-standin-readonly'), 'after stale']);
      await evaluate(cdp, 'window.__d15Task = window.__locus.actions.submit("stale forty-one please"); "fired"');
      let parkedSeen = false;
      for (let i = 0; i < 200 && !parkedSeen; i++) {
        await new Promise((r) => setTimeout(r, 100));
        parkedSeen = (await countsFetch(ghPort)).parked >= 1;
      }
      check('G5 the task\'s request is parked in flight', parkedSeen);
      // meanwhile the user replaces the credential (a verified reconnect)
      const rr = await evaluate(cdp,
        '(async function () { var r = await window.__locus.actions.connectMcpServer("gh-standin-readonly", { token: ' + JSON.stringify(GH_RIGHT_TOKEN) + ', remember: true, fromTask: true }); return { ok: r.ok, verified: r.verified }; })()');
      check('G5 the replacement reconnect verified while the old request was in flight',
        !!rr && rr.ok === true && rr.verified === true, JSON.stringify(rr));
      await releaseParked(ghPort); // the OLD request's 401 lands now
      const settled5 = await evaluate(cdp,
        'window.__d15Task.then(function () { return "task-done"; }, function (e) { return "task-error: " + (e && e.message || e); })', 120000);
      check('G5 the parked request returned the stale 401 to the model and the task settled',
        settled5 === 'task-done' && /http-401/.test((await evaluate(cdp, lastToolOutputExpr)) || ''),
        JSON.stringify({ settled: settled5, out: (await evaluate(cdp, lastToolOutputExpr)) || '' }).slice(0, 300));
      check('G5 the stale 401 did not drop the newer connection: still connected, no card, credential not rejected',
        await evaluate(cdp, '(function () { var c = window.__locus.store.capabilities.find(function (c) { return c.id === "gh-standin"; }); return !!c && c.mcps[0].state === "connected" && window.__locus.store.connectionCard === null; })()')
        && await evaluate(cdp, '!window.__locus.actions.credentialRejected("GH_STANDIN_TOKEN")'));
      await setMode(ghPort, 'ok');
    }

    // ---------- G6: the NON-GitHub package (generic fallback copy) — same flows, run BEFORE the second reload ----------
    await writePackageIntoDownload(wikiPkg.bytes, '/mnt/download/plainwiki-1.0.0.locus');
    await openSettings();
    check('G6 the non-GitHub package imports',
      (await setInputValue('capability-import-path', '/mnt/download/plainwiki-1.0.0.locus')) === 'set'
      && (await clickTestid('capability-import-path-button')) === 'clicked');
    await waitForRuntimeCondition(cdp, testidExpr('capability-import-dialog') + ' !== null',
      { process: chrome, phase: 'g6-import', timeoutMs: 15000 });
    check('G6 Import confirmed', (await clickTestid('capability-import-confirm')) === 'clicked');
    await waitForRuntimeCondition(cdp, testidExpr('import-credential-row-WIKI_TOKEN') + ' !== null',
      { process: chrome, phase: 'g6-connect-step', timeoutMs: 20000 });
    const wikiRow = await testidText('import-credential-row-WIKI_TOKEN');
    check('G6 the import step for the prompt-less package uses the GENERIC firstConnect copy',
      (wikiRow || '').includes('Connect a credential') && (wikiRow || '').includes('Wiki token')
      && (wikiRow || '').includes('Paste the value the service issued'),
      wikiRow);
    // Leave the connect step (skip): the "+"-entry flow below is the
    // first-connect moment this section mirrors from the GitHub package.
    check('G6 the connect step is skipped for the dedicated flow',
      (await clickTestid('capability-import-skip')) === 'clicked');
    await closeSettings();

    // the generic first-connect copy via the "+" entry (the server is
    // still needs-connection, so the generated entry exists)
    const wikiDraft = 'Search the wiki for onboarding';
    await evaluate(cdp,
      '(function () { var el = document.querySelector(\'.composer textarea\'); if (!el) return "missing";'
      + ' el.value = ' + JSON.stringify(wikiDraft) + '; el.dispatchEvent(new Event("input", { bubbles: true })); return "set"; })()');
    await openPlusMenu();
    check('G6 the "+" menu carries the non-GitHub entry too',
      await evaluate(cdp, waitExpr('!!document.querySelector(\'[data-testid="plus-connect-wiki-server"]\')', 5000)));
    check('G6 opening it lands on the server panel with the GENERIC copy',
      (await clickTestid('plus-connect-wiki-server')) === 'clicked'
      && await evaluate(cdp, waitExpr('!!document.querySelector(\'[data-testid="connection-connect-dialog-wiki-server"]\')', 8000))
      && ((await testidText('connection-title-wiki-server')) || '') === 'Connect Plain Wiki server'
      && ((await evaluate(cdp, '(function () { var l = document.querySelector(\'label[for="cred-panel-input-connection-wiki-server"]\'); return l ? l.textContent.trim() : null; })()')) || '') === 'Token',
      JSON.stringify({ title: await testidText('connection-title-wiki-server'), label: await evaluate(cdp, '(function () { var l = document.querySelector(\'label[for="cred-panel-input-connection-wiki-server"]\'); return l ? l.textContent.trim() : null; })()') }));
    // a 401 at this panel → the GENERIC credentialRejected copy
    await setMode(ghPort, '401');
    check('G6 a refused token shows the GENERIC refusal (missing package copy ⇒ generic fallback)',
      (await setInputValue('connection-input-wiki-server', WRONG_TOKEN)) === 'set'
      && (await clickTestid('connection-confirm-wiki-server')) === 'clicked'
      && await evaluate(cdp, waitExpr('((document.querySelector(\'[data-testid="connection-refusal-wiki-server"]\')||{}).textContent||"").indexOf("http-401") !== -1', 15000)));
    check('G6 the panel switched to the GENERIC credentialRejected copy (host fallback title stays; the generic label + refusal line carry the rejection)',
      ((await testidText('connection-title-wiki-server')) || '') === 'Connect Plain Wiki server'
      && ((await evaluate(cdp, '(function () { var l = document.querySelector(\'label[for="cred-panel-input-connection-wiki-server"]\'); return l ? l.textContent.trim() : null; })()')) || '') === 'New token'
      && /refused this token/.test((await testidText('connection-refusal-wiki-server')) || ''),
      JSON.stringify({ title: await testidText('connection-title-wiki-server'), label: await evaluate(cdp, '(function () { var l = document.querySelector(\'label[for="cred-panel-input-connection-wiki-server"]\'); return l ? l.textContent.trim() : null; })()') }));
    await screenshot(cdp, 'g6-generic-rejected.png', 'connection-connect-dialog-wiki-server');
    // reconnect with the right token through the same panel
    await setMode(ghPort, 'ok');
    check('G6 the right token reconnects through the same panel (verified on the wire)',
      (await setInputValue('connection-input-wiki-server', WIKI_RETOKEN)) === 'set'
      && (await clickTestid('connection-confirm-wiki-server')) === 'clicked'
      && await evaluate(cdp, waitExpr('(function () { var c = window.__locus.store.capabilities.find(function (c) { return c.id === "plainwiki"; }); return !!c && !!c.mcps[0] && c.mcps[0].state === "connected"; })()', 30000)));
    const c7 = await countsFetch(ghPort);
    check('G6 the "+"-entry connect ran the REAL wire (two sessions since G4: the G5 reconnect verify + the wiki verify, both disposed)',
      c7.initialize === c4.initialize + 2 && c7.deletes.length === c4.deletes.length + 2, JSON.stringify(c7));
    await closeSettings();
    // in-task 401 → the GENERIC rejection card copy
    await setMode(ghPort, '401');
const settled7 = await runTask([FENCE('mcp tools wiki-server'), 'ok noted.'], wikiDraft, 240000);
        const g6card = await waitForRuntimeCondition(cdp,
      '!!document.querySelector(\'[data-testid="connection-card"]\') && document.querySelector(\'[data-testid="connection-card"]\').getAttribute("data-state") === "pending"',
      { process: chrome, phase: 'g6-card', timeoutMs: 30000 })
      .then(() => true, async (e) => {
        console.error('g6-card on timeout: settled=' + settled7
          + ' | store=' + JSON.stringify(await evaluate(cdp, '(function () { return { card: window.__locus.store.connectionCard, busy: window.__locus.store.busy, errs: (window.__e2eErrors || []).slice(0, 3) }; })()'))
          + ' | wire=' + JSON.stringify(await countsFetch(ghPort)));
        throw e;
      });
    check('G6 the in-task card for the prompt-less package uses the GENERIC rejection copy (fallback title; generic label + description)',
      g6card === true && settled7 === 'task-done'
      && (await testidText('connection-card-title')) === 'Connect Plain Wiki server'
      && ((await evaluate(cdp, '(function () { var l = document.querySelector(\'label[for="cred-panel-input-connection-card"]\'); return l ? l.textContent.trim() : null; })()')) || '') === 'New token'
      && /expired, revoked or no longer allowed/.test((await testidText('connection-card-provider')) || ''),
      JSON.stringify({ settled: settled7, title: await testidText('connection-card-title') }));
    await screenshot(cdp, 'g6-card.png', 'connection-card');
    await setMode(ghPort, 'ok');
    check('G6 the card reconnect verifies (the same flows as the GitHub-shaped package)',
      (await setInputValue('connection-card-input', WIKI_RIGHT_TOKEN)) === 'set'
      && (await clickTestid('connection-card-confirm')) === 'clicked'
      && await evaluate(cdp, waitExpr('(document.querySelector(\'[data-testid="connection-card"]\')||{getAttribute:function(){return null}}).getAttribute("data-state") === "connected"', 30000)));
    await evaluate(cdp, '(function () { var b = document.querySelector(\'[data-testid="connection-card-dismiss"]\'); if (b) b.click(); return "cleared"; })()');


    // ---------- G7: uninstall + reload clears the GitHub package EVERYTHING ----------
    await openSettings();
    check('G7 the installed package is uninstalled (two-step confirm)',
      await evaluate(cdp, waitExpr('!!document.querySelector(\'[data-testid="capability-package-uninstall-gh-standin"]\')', 8000))
      && (await clickTestid('capability-package-uninstall-gh-standin')) === 'clicked'
      && (await clickTestid('capability-package-uninstall-confirm-gh-standin')) === 'clicked');
    await evaluate(cdp, waitExpr('!window.__locus.store.capabilities.some(function (c) { return c.id === "gh-standin"; })', 8000));
    await closeSettings();
    await evaluate(cdp, 'location.reload(); "reloading"');
    {
      const t2 = await waitForPageTarget(chrome, appUrl, { timeoutMs: 20000 });
      cdp = await connectToTarget(t2);
      await waitForRuntimeCondition(cdp, '!!(window.__locus && window.__locus.store && document.querySelector(".app-shell"))', { process: chrome, phase: 'g7-reboot', timeoutMs: 30000 });
    }
    await openSettings();
    check('G7 after uninstall + reload: the GitHub cards are gone (the OTHER installed package\'s card remains — entries are per capability)',
      await evaluate(cdp, waitExpr('!!document.querySelector(\'[data-testid="connection-wiki-server"]\')', 8000))
      && await evaluate(cdp, '!document.querySelector(\'[data-testid="connection-gh-standin-readonly"]\')')
      && await evaluate(cdp, '!document.querySelector(\'[data-testid^="connection-connect-dialog-gh-standin-readonly"]\')'));
    check('G7 the capability list no longer has the GitHub package (the other one remains)',
      await evaluate(cdp, '!window.__locus.store.capabilities.some(function (c) { return c.id === "gh-standin"; })')
      && await evaluate(cdp, 'window.__locus.store.capabilities.some(function (c) { return c.id === "plainwiki"; })'));
    await closeSettings();
    await openPlusMenu();
    await evaluate(cdp, waitExpr('!!document.querySelector(\'.plus-menu\')', 5000));
    check('G7 the "+" menu has no GitHub connect entry anymore (the connected wiki server has none either)',
      await evaluate(cdp, '!document.querySelector(\'[data-testid="plus-connect-gh-standin-readonly"]\')'));
    await closePlusMenu();
    check('G7 the local connection record of the removed server is gone (and no pending card)',
      await evaluate(cdp, '(async function () { var rec = await window.__locus.actions.mcpConnectionRecord("gh-standin-readonly"); var pending = window.__locus.store.connectionCard; return rec === null && pending === null; })()'));
    await screenshot(cdp, 'g7-uninstalled.png');

    // ---------- G8: leak sweep ----------
    const leak = await evaluate(cdp,
      '(function () { var bad = [' + [WRONG_TOKEN, GH_RIGHT_TOKEN, GH_RETOKEN, WIKI_RIGHT_TOKEN, WIKI_RETOKEN].map((t) => JSON.stringify(t)).join(',') + '];'
      + ' var dom = document.body.textContent;'
      + ' var conv = JSON.stringify(window.__locus.store.conversations);'
      + ' for (var i = 0; i < bad.length; i++) { if (dom.indexOf(bad[i]) !== -1 || conv.indexOf(bad[i]) !== -1) return "leak:" + i; }'
      + ' return "clean"; })()');
    check('G8 no token (wrong / right / reconnect, both packages) appears in the DOM or the conversations', leak === 'clean', leak);

    console.log('# d15b gate: ' + passed + ' passed, ' + failed + ' failed; screenshots: ' + shotCount + ' in ' + SHOT_DIR);
    process.exitCode = failed ? 1 : 0;
  } finally {
    if (cdp) { try { await closeChrome(chrome, profileDir); } catch (e) { /* contained */ } }
    ghServer.close();
    appServer.close();
  }
}

main().catch((e) => { console.error('D15B GATE FAIL:', e && e.stack || e); process.exit(1); });
