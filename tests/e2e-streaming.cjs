// Local acceptance: npm run build, then run with Miniflare 4.20251125.0 on
// NODE_PATH and OpenSSL on PATH. MINIFLARE_PATH and OPENSSL can point
// directly at the two tools.
// This uses real HTTP in Chrome and real HTTPS between workerd and the
// streaming fixture. Only the local fixture's self-signed CA is trusted.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs/promises');
const https = require('node:https');
const { once } = require('node:events');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { Miniflare } = require(process.env.MINIFLARE_PATH || 'miniflare');
const {
  closeChrome, connectToTarget, launchChrome,
  waitForCdp, waitForPageTarget, waitForRuntimeCondition,
} = require('./helpers/chrome.cjs');

const root = path.join(__dirname, '..');
const tailDelay = Number(process.env.STREAM_TEST_DELAY_MS ?? 31_000);
const mimeTypes = {
  '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css',
};

async function asset(request) {
  const pathname = new URL(request.url).pathname;
  const filename = path.resolve(root, 'dist', pathname === '/' ? 'index.html' : '.' + pathname);
  if (!filename.startsWith(path.join(root, 'dist') + path.sep)) return new Response(null, { status: 404 });
  try {
    return new Response(await fs.readFile(filename), {
      headers: { 'content-type': mimeTypes[path.extname(filename)] || 'application/octet-stream' },
    });
  } catch {
    return new Response(null, { status: 404 });
  }
}

function frame(delta, finishReason = null) {
  return 'data: ' + JSON.stringify({ choices: [{ index: 0, delta, finish_reason: finishReason }] }) + '\n\n';
}

function makeFixture(tls) {
  const calls = [];
  const errors = [];
  const upstream = https.createServer(tls, async (request, response) => {
    try {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString());
      assert.equal(request.url, '/v1/chat/completions');
      assert.equal(request.headers.accept, 'text/event-stream');
      assert.equal(body.stream, true);
      const call = { firstAt: Date.now(), response, closedAt: 0, finishedAt: 0 };
      calls.push(call);
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      response.write(frame({ reasoning_content: 'Thinking in the fixture' }));
      response.write(frame({ content: calls.length === 1 ? 'Part one' : 'Keep this part' }));
      const timer = setTimeout(() => {
        call.finishedAt = Date.now();
        response.write(frame({ content: ' and part two' }));
        response.end(frame({}, 'stop') + 'data: [DONE]\n\n');
      }, tailDelay);
      // Leave the first request quiet for over 30s. The second also
      // exercises prompt disconnect handling for providers with heartbeats.
      const heartbeat = calls.length === 2
        ? setInterval(() => response.write(': heartbeat\n\n'), 350) : null;
      response.on('close', () => {
        clearInterval(heartbeat);
        clearTimeout(timer);
        if (!response.writableEnded) call.closedAt = Date.now();
      });
    } catch (error) {
      errors.push(error);
      response.writeHead(500).end();
    }
  });
  return { upstream, calls, errors };
}

async function main() {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'locus-sse-gate-'));
  const keyFile = path.join(temp, 'key.pem');
  const certFile = path.join(temp, 'cert.pem');
  let mf, chrome, cdp, upstream;
  try {
    execFileSync(process.env.OPENSSL || 'openssl', [
      'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
      '-keyout', keyFile, '-out', certFile, '-subj', '/CN=localhost',
      '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1',
    ], { stdio: 'ignore', windowsHide: true });
    const cert = await fs.readFile(certFile, 'utf8');
    const fixture = makeFixture({ cert, key: await fs.readFile(keyFile, 'utf8') });
    upstream = fixture.upstream;
    upstream.listen(0, '127.0.0.1');
    await once(upstream, 'listening');

    mf = new Miniflare({ workers: [{
      compatibilityDate: '2025-05-01',
      unsafeDirectSockets: [{ host: '127.0.0.1', port: 0 }],
      modulesRoot: root,
      modules: [
        {
          type: 'ESModule',
          path: path.join(root, '__stream_gate.mjs'),
          contents: [
            'import { onRequestPost } from "./functions/proxy.js";',
            'export default { fetch(request, env) {',
            '  return new URL(request.url).pathname === "/proxy"',
            '    ? onRequestPost({ request, env }) : env.ASSETS.fetch(request);',
            '} };',
          ].join('\n'),
        },
        {
          type: 'ESModule',
          path: path.join(root, 'functions/proxy.js'),
          contents: (await fs.readFile(path.join(root, 'functions/proxy.js'), 'utf8')),
        },
      ],
      serviceBindings: { ASSETS: asset },
      outboundService: { network: {
        allow: ['private'],
        tlsOptions: { trustedCertificates: [cert] },
      } },
    }] });
    const app = (await mf.unsafeGetDirectURL()).href;
    const settings = JSON.stringify({
      "set-api-base": 'https://127.0.0.1:' + upstream.address().port + '/v1',
      'set-proxy': app + 'proxy',
      'set-api-key': 'local-sse-fixture-placeholder',
      'set-dialect': 'openai',
      'set-model': 'fixture-sse',
    });

    chrome = await launchChrome('about:blank', { chromePath: process.env.CHROME, label: 'streaming e2e Chrome' });
    await waitForCdp(chrome, { timeoutMs: 15000 });
    cdp = await connectToTarget(await waitForPageTarget(chrome, 'about:blank', { timeoutMs: 15000 }));
    await cdp.send('Network.enable');
    const relayRequests = new Set();
    const cancelledRequests = [];
    cdp.on('Network.requestWillBeSent', ({ requestId, request }) => {
      if (request.url === app + 'proxy') relayRequests.add(requestId);
    });
    cdp.on('Network.loadingFailed', ({ requestId, canceled }) => {
      if (canceled && relayRequests.has(requestId)) cancelledRequests.push(requestId);
    });
    await cdp.send('Page.navigate', { url: app });

    const wait = (expression, timeoutMs = 8000) => waitForRuntimeCondition(cdp, expression, {
      timeoutMs, process: chrome, description: expression,
    });
    async function evaluate(expression) {
      const result = await cdp.send('Runtime.evaluate', { expression, returnByValue: true });
      if (result.exceptionDetails) throw new Error(result.result?.description || result.exceptionDetails.text);
      return result.result?.value;
    }
    await wait('document.querySelector(".empty-hint button.linklike")');
    await evaluate('document.querySelector(".empty-hint button.linklike").click()');
    await wait('document.querySelector("#set-api-base")');
    await evaluate([
      'for (const [id, value] of Object.entries(' + settings + ')) {',
      '  const field = document.getElementById(id); field.value = value;',
      '  field.dispatchEvent(new Event(field.tagName === "SELECT" ? "change" : "input", { bubbles: true }));',
      '}',
      'const remember = document.querySelector(".check-field input");',
      'if (remember.checked) remember.click();',
      'document.querySelector("[data-testid=settings-close]").click();',
    ].join('\n'));
    await wait('!document.querySelector("[data-testid=settings-close]")');

    async function send(message) {
      await evaluate([
        '(() => { const input = document.querySelector(".composer-input");',
        'input.value = ' + JSON.stringify(message) + ';',
        'input.dispatchEvent(new Event("input", { bubbles: true })); })()',
      ].join('\n'));
      await wait('document.querySelector("button[aria-label=Send]:enabled")');
      await evaluate('document.querySelector("button[aria-label=Send]").click()');
    }
    const preview = 'document.querySelector("[data-testid=streaming-answer]")?.textContent';
    const stopped = '!document.querySelector("[data-testid=stop-generation]")';
    await wait('document.querySelector(".composer-input") && document.querySelector("button[aria-label=Send]")');
    await send('Wait for both SSE parts');
    await wait(preview + '?.includes("Part one") || document.querySelector(".item-error")');
    const firstError = await evaluate('document.querySelector(".item-error")?.textContent');
    assert.ok(!firstError, firstError || fixture.errors.map(String).join(', '));
    await wait('document.querySelector(".reasoning-body")?.textContent.includes("Thinking in the fixture")');
    assert.ok(!fixture.calls[0].response.writableEnded);
    const firstAt = Date.now() - fixture.calls[0].firstAt;
    console.log('PASS real HTTPS SSE first text and reasoning rendered after ' + firstAt + 'ms while upstream was still open');
    await wait(stopped + ' && document.querySelector(".assistant-text")?.textContent.includes("Part one and part two")', tailDelay + 8000);
    const finishedAt = fixture.calls[0].finishedAt - fixture.calls[0].firstAt;
    assert.ok(finishedAt >= tailDelay - 25);
    await wait('document.querySelectorAll(".item-assistant").length === 1');
    console.log('PASS final SSE answer arrived after ' + finishedAt + 'ms with one Timeline item');

    await send('Stop the next SSE response');
    await wait(preview + '?.includes("Keep this part")');
    await wait('document.querySelector("[data-testid=stop-generation]")?.textContent.includes("Stop generating")');
    const alreadyCancelled = cancelledRequests.length;
    await evaluate('document.querySelector("[data-testid=stop-generation]").click()');
    await wait(stopped + ' && document.querySelector(".stream-text")?.textContent.includes("Keep this part")');
    const deadline = Date.now() + 8000;
    while (!fixture.calls[1].closedAt && Date.now() < deadline) await delay(25);
    assert.equal(cancelledRequests.length, alreadyCancelled + 1, 'Chrome did not cancel the relay request');
    assert.ok(fixture.calls[1].closedAt, 'the proxy did not close the upstream SSE connection');
    assert.equal(fixture.calls[1].finishedAt, 0);
    assert.deepEqual(fixture.errors, []);
    console.log('PASS Stop generating canceled the Chrome request, closed upstream and kept the partial response');
  } finally {
    cdp?.close();
    if (chrome) await closeChrome(chrome);
    if (mf) await mf.dispose();
    if (upstream?.listening) await new Promise((resolve) => upstream.close(resolve));
    await Promise.all([fs.rm(keyFile, { force: true }), fs.rm(certFile, { force: true })]);
    await fs.rmdir(temp);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
