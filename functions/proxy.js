// Cloudflare Pages Function: POST /proxy
//
// Intentionally provider-agnostic HTTPS API relay for demo/development:
// it forwards to any HTTPS endpoint so Locus works with OpenAI-compatible,
// Anthropic-compatible, self-hosted and enterprise model gateways.
// NOT a production multi-tenant proxy (no rate limiting / access policy).
//
// Guardrails (chosen to not break provider compatibility):
// - POST only (+ OPTIONS preflight)
// - HTTPS upstream only
// - request body size limit (MAX_PROXY_BODY_BYTES), pre-checked via
//   Content-Length and enforced by stream counting otherwise
// - inbound read deadline (PROXY_INBOUND_TIMEOUT_MS, default 30s) → 408
// - buffered upstream timeout (PROXY_TIMEOUT_MS, default 30s) → 504
// - SSE requests (Accept: text/event-stream or JSON stream: true) use
//   PROXY_STREAM_TIMEOUT_MS (default 120s) for headers and each idle read
// - redirects are NOT followed (redirect: 'manual') → 502
// - response size limit (MAX_PROXY_RESPONSE_BYTES, default 8MB), enforced
//   via Content-Length when present and by stream counting otherwise
// - only auth-related headers are forwarded; credentials and bodies are
//   never logged or echoed in error messages
// - every response carries X-Locus-Relay: 1 so the client can distinguish an
//   authoritative relay answer from a missing function (platform 404)

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': '*',
  'Access-Control-Expose-Headers': 'X-Locus-Relay',
  'Access-Control-Max-Age': '86400',
};

const FORWARDED_HEADERS = ['authorization', 'x-api-key', 'anthropic-version'];
const EVENT_STREAM = 'text/event-stream';

// Statuses that must carry a null body; the Response constructor throws a
// TypeError if constructed with a body for any of these.
const NULL_BODY_STATUSES = new Set([204, 205]);

function getMaxBodyBytes(env) {
  const configured = Number.parseInt(env.MAX_PROXY_BODY_BYTES || '', 10);
  return Number.isFinite(configured) && configured > 0 ? configured : 1024 * 1024;
}

function getMaxResponseBytes(env) {
  const configured = Number.parseInt(env.MAX_PROXY_RESPONSE_BYTES || '', 10);
  return Number.isFinite(configured) && configured > 0 ? configured : 8 * 1024 * 1024;
}

function getBufferedTimeoutMs(env) {
  const configured = Number.parseInt(env.PROXY_TIMEOUT_MS || '', 10);
  return Number.isFinite(configured) && configured > 0 ? configured : 30000;
}

function getStreamTimeoutMs(env) {
  const configured = Number.parseInt(env.PROXY_STREAM_TIMEOUT_MS || '', 10);
  return Number.isFinite(configured) && configured > 0 ? configured : 120000;
}

function getInboundTimeoutMs(env) {
  const configured = Number.parseInt(env.PROXY_INBOUND_TIMEOUT_MS || '', 10);
  return Number.isFinite(configured) && configured > 0 ? configured : 30000;
}

function json(status, payload) {
  return Response.json(payload, { status, headers: { ...CORS_HEADERS, 'X-Locus-Relay': '1' } });
}

function parseTarget(rawTarget) {
  if (!rawTarget) {
    return { error: json(400, { error: { message: 'Missing X-Target-URL header' } }) };
  }

  let target;
  try {
    target = new URL(rawTarget);
  } catch {
    return { error: json(400, { error: { message: 'Invalid X-Target-URL header' } }) };
  }

  if (target.protocol !== 'https:') {
    return { error: json(403, { error: { message: 'Target URL must use HTTPS' } }) };
  }

  return { target };
}

// Read the inbound request body under a byte cap and a deadline. An
// over-limit Content-Length is rejected without touching the body; chunked
// bodies are counted per chunk and cancelled on overflow. A stalled client
// body surfaces as 408. AbortController cannot cancel a req.body read, so
// the deadline is a Promise.race followed by an explicit reader cancel.
async function readBody(req, maxBodyBytes, inboundTimeoutMs) {
  const contentLength = Number.parseInt(req.headers.get('content-length') || '', 10);
  if (Number.isFinite(contentLength) && contentLength > maxBodyBytes) {
    return { error: json(413, { error: { message: 'Request body too large' } }) };
  }

  const timeoutError = new Error('inbound-timeout');
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(timeoutError), inboundTimeoutMs);
  });

  try {
    if (!req.body) {
      const body = await Promise.race([req.text(), deadline]);
      if (new TextEncoder().encode(body).length > maxBodyBytes) {
        return { error: json(413, { error: { message: 'Request body too large' } }) };
      }
      return { body };
    }

    const reader = req.body.getReader();
    const chunks = [];
    let received = 0;
    try {
      for (;;) {
        const { done, value } = await Promise.race([reader.read(), deadline]);
        if (done) break;
        received += value.byteLength;
        if (received > maxBodyBytes) {
          await reader.cancel().catch(() => {});
          return { error: json(413, { error: { message: 'Request body too large' } }) };
        }
        chunks.push(value);
      }
    } catch (e) {
      await reader.cancel().catch(() => {});
      throw e;
    } finally {
      reader.releaseLock();
    }

    const merged = new Uint8Array(received);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return { body: new TextDecoder().decode(merged) };
  } catch (e) {
    if (e === timeoutError) {
      return { error: json(408, { error: { message: 'Client body read timed out after ' + inboundTimeoutMs + 'ms' } }) };
    }
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

// Read a response body with a hard byte cap, aborting mid-stream when the
// upstream uses chunked encoding and exceeds the limit. The caller's
// AbortController governs the whole buffered body lifetime.
async function readResponseCapped(upstream, maxBytes) {
  if (!upstream.body) {
    return { body: await upstream.text() };
  }

  const reader = upstream.body.getReader();
  const chunks = [];
  let received = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > maxBytes) {
        await reader.cancel().catch(() => {});
        return { error: json(413, { error: { message: 'Upstream response too large' } }) };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const merged = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { body: new TextDecoder().decode(merged) };
}

function streamResponseCapped(body, maxBytes, idleTimeoutMs, upstreamController, cleanup) {
  const reader = body.getReader();
  let received = 0;
  let timer;
  let finished = false;

  function cancelUpstream(reason) {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    cleanup();
    upstreamController.abort(reason);
    const cancellation = reader.cancel(reason).catch(() => {});
    try { reader.releaseLock(); } catch { /* a pending read can still own the lock */ }
    return cancellation;
  }

  return new ReadableStream({
    async pull(downstream) {
      const deadline = new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new Error('Upstream event stream idle for ' + idleTimeoutMs + 'ms')),
          idleTimeoutMs,
        );
      });

      try {
        const { done, value } = await Promise.race([reader.read(), deadline]);
        if (finished) return;
        if (done) {
          finished = true;
          reader.releaseLock();
          cleanup();
          downstream.close();
          return;
        }
        received += value.byteLength;
        if (received > maxBytes) throw new Error('Upstream response too large');
        downstream.enqueue(value);
      } catch (error) {
        if (finished) return;
        downstream.error(error);
        // Headers have already been sent. Fail the stream and stop upstream.
        void cancelUpstream(error);
      } finally {
        clearTimeout(timer);
      }
    },
    cancel: cancelUpstream,
  }, { highWaterMark: 0 });
}

function requestsEventStream(req, body) {
  if (req.headers.get('accept')?.split(',').some((type) => type.split(';', 1)[0].trim().toLowerCase() === EVENT_STREAM)) return true;
  try { return JSON.parse(body)?.stream === true; } catch { return false; }
}

// POST /proxy
export async function onRequestPost(context) {
  const req = context.request;
  const env = context.env || {};
  const { target, error: targetError } = parseTarget(req.headers.get('X-Target-URL'));
  if (targetError) return targetError;

  const { body, error: bodyError } = await readBody(req, getMaxBodyBytes(env), getInboundTimeoutMs(env));
  if (bodyError) return bodyError;

  const headers = new Headers({ 'Content-Type': 'application/json' });
  for (const h of FORWARDED_HEADERS) {
    const v = req.headers.get(h);
    if (v) headers.set(h, v);
  }
  const wantsStream = requestsEventStream(req, body);
  if (wantsStream) headers.set('Accept', EVENT_STREAM);

  const controller = new AbortController();
  const disconnect = () => controller.abort(req.signal.reason);
  const cleanup = () => req.signal?.removeEventListener('abort', disconnect);
  if (req.signal?.aborted) disconnect();
  else req.signal?.addEventListener('abort', disconnect, { once: true });

  const timeoutMs = wantsStream ? getStreamTimeoutMs(env) : getBufferedTimeoutMs(env);
  // Buffered responses keep one deadline through the complete body. An
  // accepted event stream replaces it with an idle timeout for each read.
  let timedOutWaiting = false;
  const timer = setTimeout(() => {
    timedOutWaiting = true;
    controller.abort();
  }, timeoutMs);
  let streaming = false;

  let upstream;
  try {
    try {
      upstream = await fetch(target.href, {
        method: 'POST',
        headers,
        body,
        redirect: 'manual',
        signal: controller.signal,
      });
    } catch (e) {
      if (timedOutWaiting) {
        return json(504, { error: { message: 'Upstream timed out after ' + timeoutMs + 'ms' } });
      }
      return json(502, { error: { message: 'proxy: upstream fetch failed' } });
    }

    // Do not follow redirects; an API endpoint that redirects is almost
    // certainly a misconfiguration or a protocol downgrade attempt.
    if (upstream.status >= 300 && upstream.status < 400) {
      controller.abort();
      return json(502, { error: { message: 'Upstream returned a redirect (HTTP ' + upstream.status + '); redirects are not followed' } });
    }

    const maxResponseBytes = getMaxResponseBytes(env);
    const contentLength = Number.parseInt(upstream.headers.get('content-length') || '', 10);
    if (Number.isFinite(contentLength) && contentLength > maxResponseBytes) {
      controller.abort();
      return json(413, { error: { message: 'Upstream response too large' } });
    }

    const contentType = upstream.headers.get('content-type') || 'application/json';
    const responseHeaders = {
      'Content-Type': contentType,
      ...CORS_HEADERS,
      'X-Locus-Relay': '1',
    };
    const mediaType = contentType.split(';', 1)[0].trim().toLowerCase();
    if (wantsStream && upstream.ok && upstream.body && mediaType === EVENT_STREAM) {
      responseHeaders['Content-Type'] = EVENT_STREAM;
      responseHeaders['Cache-Control'] = 'no-cache';
      responseHeaders['X-Accel-Buffering'] = 'no';
      const stream = streamResponseCapped(upstream.body, maxResponseBytes, timeoutMs, controller, cleanup);
      const response = new Response(stream, { status: upstream.status, headers: responseHeaders });
      streaming = true;
      return response;
    }

    let responseBody, responseError;
    try {
      ({ body: responseBody, error: responseError } =
        await readResponseCapped(upstream, maxResponseBytes));
    } catch (e) {
      if (timedOutWaiting) {
        return json(504, { error: { message: 'Upstream timed out after ' + timeoutMs + 'ms' } });
      }
      return json(502, { error: { message: 'Upstream body read failed' } });
    }
    if (responseError) return responseError;

    if (NULL_BODY_STATUSES.has(upstream.status)) {
      return new Response(null, { status: upstream.status, headers: responseHeaders });
    }
    return new Response(responseBody, { status: upstream.status, headers: responseHeaders });
  } finally {
    clearTimeout(timer);
    if (!streaming) cleanup();
  }
}

// OPTIONS /proxy (CORS preflight)
export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}
