// /proxy timeout-lifecycle regression tests (node, mocked global fetch).
// Run: node tests/proxy.test.mjs
//
// Key invariant (V0.1.1): the upstream timeout must cover request start →
// response headers → response BODY COMPLETE. Headers arriving fast must not
// disarm the timer while the body still hangs; a mid-body stall must surface
// as 504 "Upstream timed out", never as 502/413.

import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { onRequestPost } from '../functions/proxy.js';

let passed = 0, failed = 0;
function check(name, cond, detail) {
  if (cond) { passed++; console.log('PASS ' + name); }
  else { failed++; console.log('FAIL ' + name + (detail !== undefined ? ' | ' + detail : '')); }
}

const realFetch = globalThis.fetch;

function makeRequest({ stream = false, accept = stream ? 'text/event-stream' : '' } = {}) {
  return new Request('https://pages.test/proxy', {
    method: 'POST',
    headers: {
      'X-Target-URL': 'https://api.upstream.test/v1/messages',
      ...(accept ? { Accept: accept } : {}),
    },
    body: JSON.stringify({ model: 'm', messages: [] }),
  });
}

// A response whose headers arrive instantly but whose body stream never
// completes on its own — it only errors when the abort signal fires.
function hangingBodyResponse(signal) {
  const stream = new ReadableStream({
    start(ctrl) {
      ctrl.enqueue(new TextEncoder().encode('{"partial":'));
      signal.addEventListener('abort', () => {
        ctrl.error(signal.reason || new DOMException('The operation was aborted.', 'AbortError'));
      });
    },
  });
  return new Response(stream, { status: 200, headers: { 'content-type': 'application/json' } });
}

function eventStreamFixture({ strictLock = false } = {}) {
  let source;
  let signal;
  let accept;
  let cancelled = false;
  const body = new ReadableStream({
    start(controller) { source = controller; },
    cancel() { cancelled = true; },
  });
  if (strictLock) {
    const getReader = body.getReader.bind(body);
    body.getReader = () => {
      const reader = getReader();
      reader.releaseLock = () => { throw new TypeError('Cannot release an active reader'); };
      return reader;
    };
  }
  globalThis.fetch = async (_url, options) => {
    signal = options.signal;
    accept = options.headers.get('accept');
    return new Response(body, {
      headers: { 'content-type': 'text/event-stream; charset=utf-8' },
    });
  };
  return {
    source,
    get accept() { return accept; },
    get signal() { return signal; },
    get cancelled() { return cancelled; },
  };
}

async function checkEventStreams() {
  const request = () => makeRequest({ stream: true });
  const encode = (value) => new TextEncoder().encode(value);
  const decode = (value) => new TextDecoder().decode(value);

  const live = eventStreamFixture();
  live.source.enqueue(encode('data: first\n\n'));
  const response = await onRequestPost({
    request: request(),
    env: { PROXY_TIMEOUT_MS: '10', PROXY_STREAM_TIMEOUT_MS: '1000' },
  });
  const reader = response.body.getReader();
  assert.equal(live.accept, 'text/event-stream');
  assert.equal(response.headers.get('content-type'), 'text/event-stream');
  assert.equal(response.headers.get('cache-control'), 'no-cache');
  assert.equal(response.headers.get('x-accel-buffering'), 'no');
  assert.equal(response.headers.get('x-locus-relay'), '1');
  assert.equal(decode((await reader.read()).value), 'data: first\n\n');
  await delay(30);
  assert.equal(live.signal.aborted, false);
  live.source.enqueue(encode('data: 第二段\n\n'));
  live.source.close();
  assert.equal(decode((await reader.read()).value), 'data: 第二段\n\n');
  assert.equal((await reader.read()).done, true);
  check('P12 SSE delivers bytes before completion and past the JSON deadline', true);

  const stalled = eventStreamFixture();
  stalled.source.enqueue(encode('data: first\n\n'));
  const stalledResponse = await onRequestPost({
    request: request(), env: { PROXY_STREAM_TIMEOUT_MS: '25' },
  });
  const stalledReader = stalledResponse.body.getReader();
  assert.equal(decode((await stalledReader.read()).value), 'data: first\n\n');
  await assert.rejects(stalledReader.read(), /event stream idle/);
  assert.equal(stalled.cancelled, true);
  assert.equal(stalled.signal.aborted, true);
  check('P13 an idle SSE body fails the downstream read and releases upstream', true);

  const oversized = eventStreamFixture();
  oversized.source.enqueue(encode('1234'));
  oversized.source.enqueue(encode('5678'));
  const oversizedResponse = await onRequestPost({
    request: request(), env: { MAX_PROXY_RESPONSE_BYTES: '6' },
  });
  const oversizedReader = oversizedResponse.body.getReader();
  assert.equal(decode((await oversizedReader.read()).value), '1234');
  await assert.rejects(oversizedReader.read(), /response too large/);
  assert.equal(oversized.cancelled, true);
  assert.equal(oversized.signal.aborted, true);
  check('P14 SSE response cap counts cumulative bytes and stops upstream', true);

  const cancelled = eventStreamFixture();
  const cancelledResponse = await onRequestPost({ request: request(), env: {} });
  const cancelledReader = cancelledResponse.body.getReader();
  const pendingRead = cancelledReader.read();
  await delay(0);
  await cancelledReader.cancel();
  assert.equal((await pendingRead).done, true);
  assert.equal(cancelled.cancelled, true);
  assert.equal(cancelled.signal.aborted, true);
  check('P15 cancelling a pending downstream read stops upstream', true);

  globalThis.fetch = async () => Response.json({ error: 'Invalid key' }, { status: 401 });
  const unauthorized = await onRequestPost({ request: request(), env: {} });
  assert.equal(unauthorized.status, 401);
  assert.deepEqual(await unauthorized.json(), { error: 'Invalid key' });
  check('P16 an SSE request preserves a provider JSON error', true);

  const bodyOptIn = eventStreamFixture();
  bodyOptIn.source.enqueue(encode('data: body opt-in\n\n'));
  bodyOptIn.source.close();
  const bodyResponse = await onRequestPost({ request: new Request('https://pages.test/proxy', {
    method: 'POST',
    headers: { 'X-Target-URL': 'https://api.upstream.test/v1/messages' },
    body: JSON.stringify({ stream: true }),
  }) });
  assert.equal(bodyOptIn.accept, 'text/event-stream');
  assert.equal(bodyResponse.headers.get('content-type'), 'text/event-stream');
  assert.equal(await bodyResponse.text(), 'data: body opt-in\n\n');
  check('P17 a JSON stream flag opts in without Accept', true);

  globalThis.fetch = async (_url, { signal }) => {
    await delay(5000, undefined, { signal });
  };
  const lateHeaders = await onRequestPost({
    request: request(), env: { PROXY_STREAM_TIMEOUT_MS: '25' },
  });
  assert.equal(lateHeaders.status, 504);
  check('P18 the header wait is bounded for an SSE request', true);

  const strict = eventStreamFixture({ strictLock: true });
  const mixedAccept = makeRequest({ accept: 'application/json, Text/Event-Stream; q=0.9' });
  const removeListener = mixedAccept.signal.removeEventListener.bind(mixedAccept.signal);
  let disconnected = false;
  mixedAccept.signal.removeEventListener = (type, listener) => {
    if (type === 'abort') disconnected = true;
    removeListener(type, listener);
  };
  const strictResponse = await onRequestPost({ request: mixedAccept, env: { PROXY_TIMEOUT_MS: '5' } });
  const strictReader = strictResponse.body.getReader();
  assert.equal(strict.accept, 'text/event-stream');
  const pending = strictReader.read();
  await strictReader.cancel();
  assert.equal((await pending).done, true);
  assert.equal(strict.cancelled, true);
  assert.equal(strict.signal.aborted, true);
  assert.equal(disconnected, true);
  check('P19 mixed Accept streams and strict reader release cannot prevent cleanup or abort', true);
}

async function run() {
  // ---------- P1. mid-body stall → 504 (not 502, not 413) ----------
  globalThis.fetch = async (url, opts) => hangingBodyResponse(opts.signal);
  const t0 = Date.now();
  const res1 = await onRequestPost({ request: makeRequest(), env: { PROXY_TIMEOUT_MS: '300' } });
  const elapsed = Date.now() - t0;
  const body1 = await res1.json();
  check('P1 hanging body → 504', res1.status === 504, 'status=' + res1.status);
  check('P1 timeout message', body1.error && /Upstream timed out after 300ms/.test(body1.error.message),
    JSON.stringify(body1));
  check('P1 actually waited for the body phase', elapsed >= 250, elapsed + 'ms');

  // ---------- P2. normal complete body still works (timer cleared in finally) ----------
  globalThis.fetch = async () =>
    new Response('{"ok":true}', { status: 200, headers: { 'content-type': 'application/json' } });
  const res2 = await onRequestPost({ request: makeRequest(), env: { PROXY_TIMEOUT_MS: '5000' } });
  check('P2 complete body passes through', res2.status === 200 && (await res2.text()) === '{"ok":true}');

  // ---------- P3. slow-but-complete body under the cap succeeds ----------
  globalThis.fetch = async () => {
    const stream = new ReadableStream({
      async start(ctrl) {
        ctrl.enqueue(new TextEncoder().encode('{"a":'));
        await new Promise((r) => setTimeout(r, 200));
        ctrl.enqueue(new TextEncoder().encode('1}'));
        ctrl.close();
      },
    });
    return new Response(stream, { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const res3 = await onRequestPost({ request: makeRequest(), env: { PROXY_TIMEOUT_MS: '2000' } });
  check('P3 slow body within timeout succeeds', res3.status === 200 && (await res3.text()) === '{"a":1}');

  // ---------- P4. oversize body still 413 (not masked as timeout) ----------
  globalThis.fetch = async () =>
    new Response('x'.repeat(64), { status: 200, headers: { 'content-type': 'application/json', 'content-length': '64' } });
  const res4 = await onRequestPost({
    request: makeRequest(),
    env: { PROXY_TIMEOUT_MS: '5000', MAX_PROXY_RESPONSE_BYTES: '10' },
  });
  const body4 = await res4.json();
  check('P4 oversized → 413', res4.status === 413 && /too large/.test(body4.error.message),
    res4.status + ' ' + JSON.stringify(body4));

  // ---------- P5. redirect still 502, never followed ----------
  globalThis.fetch = async () => new Response(null, { status: 302, headers: { location: 'https://evil.test/' } });
  const res5 = await onRequestPost({ request: makeRequest(), env: {} });
  check('P5 redirect → 502', res5.status === 502, 'status=' + res5.status);

  // ---------- P6. null-body statuses must not throw ----------
  for (const [tag, status] of [['P6a', 204], ['P6b', 205]]) {
    globalThis.fetch = async () => new Response(null, { status });
    const res = await onRequestPost({ request: makeRequest(), env: {} });
    const text = await res.text();
    check(tag + ' upstream ' + status + ' → ' + status + ', empty body', res.status === status && text === '',
      'status=' + res.status + ' body=' + JSON.stringify(text));
  }

  // ---------- P7. every response carries X-Locus-Relay: 1 ----------
  globalThis.fetch = async () =>
    new Response('{"ok":true}', { status: 200, headers: { 'content-type': 'application/json' } });
  const res7 = await onRequestPost({ request: makeRequest(), env: {} });
  check('P7 passthrough carries X-Locus-Relay: 1', res7.headers.get('x-locus-relay') === '1',
    'x-locus-relay=' + res7.headers.get('x-locus-relay'));
  globalThis.fetch = async () => new Response(null, { status: 302, headers: { location: 'https://evil.test/' } });
  const res7b = await onRequestPost({ request: makeRequest(), env: {} });
  check('P7b relay error carries X-Locus-Relay: 1', res7b.headers.get('x-locus-relay') === '1',
    'x-locus-relay=' + res7b.headers.get('x-locus-relay'));

  // ---------- P8. Content-Length over limit → 413 without reading the body ----------
  let bodyTouched = false;
  const untouchedReq = {
    headers: new Headers({
      'X-Target-URL': 'https://api.upstream.test/v1/messages',
      'content-length': '1048577',
    }),
    get body() { bodyTouched = true; return null; },
    text() { bodyTouched = true; return Promise.resolve(''); },
  };
  const res8 = await onRequestPost({ request: untouchedReq, env: {} });
  const body8 = await res8.json();
  check('P8 Content-Length precheck → 413, body never read', res8.status === 413
    && /too large/.test(body8.error.message) && bodyTouched === false,
    'status=' + res8.status + ' bodyTouched=' + bodyTouched);

  // ---------- P9. chunked inbound over limit (no Content-Length) → 413 ----------
  const bigStream = new ReadableStream({
    start(ctrl) {
      ctrl.enqueue(new TextEncoder().encode('x'.repeat(32)));
      ctrl.enqueue(new TextEncoder().encode('y'.repeat(32)));
      ctrl.close();
    },
  });
  const chunkedReq = new Request('https://pages.test/proxy', {
    method: 'POST',
    headers: { 'X-Target-URL': 'https://api.upstream.test/v1/messages' },
    body: bigStream,
    duplex: 'half',
  });
  const res9 = await onRequestPost({
    request: chunkedReq,
    env: { MAX_PROXY_BODY_BYTES: '10' },
  });
  const body9 = await res9.json();
  check('P9 chunked inbound over limit → 413', res9.status === 413 && /too large/.test(body9.error.message),
    'status=' + res9.status + ' ' + JSON.stringify(body9));

  // ---------- P10. stalled inbound body → 408 ----------
  const stalledStream = new ReadableStream({ start() {} }); // never enqueues, never closes
  const stalledReq = new Request('https://pages.test/proxy', {
    method: 'POST',
    headers: { 'X-Target-URL': 'https://api.upstream.test/v1/messages' },
    body: stalledStream,
    duplex: 'half',
  });
  const res10 = await onRequestPost({
    request: stalledReq,
    env: { PROXY_INBOUND_TIMEOUT_MS: '200' },
  });
  const body10 = await res10.json();
  check('P10 stalled inbound body → 408', res10.status === 408
    && /Client body read timed out after 200ms/.test(body10.error.message),
    'status=' + res10.status + ' ' + JSON.stringify(body10));

  // ---------- P11. mid-body upstream stream error (not timeout) → 502 ----------
  globalThis.fetch = async () => {
    const stream = new ReadableStream({
      start(ctrl) {
        ctrl.enqueue(new TextEncoder().encode('{"partial":'));
        ctrl.error(new Error('upstream reset'));
      },
    });
    return new Response(stream, { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const res11 = await onRequestPost({ request: makeRequest(), env: { PROXY_TIMEOUT_MS: '5000' } });
  const body11 = await res11.json();
  check('P11 mid-body stream error → 502', res11.status === 502
    && /Upstream body read failed/.test(body11.error.message),
    'status=' + res11.status + ' ' + JSON.stringify(body11));

  await checkEventStreams();

  globalThis.fetch = realFetch;
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
}

run().catch((e) => { globalThis.fetch = realFetch; console.error('TEST RUNNER FAIL', e); process.exit(1); });
