// Candidate-Runtime integration: REAL Bash/Python exit codes through the
// Product ToolPort into visible Timeline cards. This is deliberately not
// part of the default browser-gate registry because the formal Runtime pin
// predates numeric shell exit codes. Run it only against Runtime PR #21's
// exact commit (or when both package manifests lock that same commit). It
// uses harmless missing-file and SystemExit(7) commands; no permission,
// network, or security-boundary scenarios are included.
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const {
  allocateFreePort, closeChrome, closeManagedProcess, connectToTarget,
  isProcessAlive, launchChrome, launchManagedProcess, startServiceWithRetry,
  waitForCdp, waitForHttp, waitForPageTarget, waitForRuntimeCondition,
} = require('./helpers/chrome.cjs');
const { loadPythonManifest } = require('./helpers/python-manifest.cjs');
const {
  loadPinnedAssets, startM3cPythonAssetServer, buildM3cAssetInterceptionScript,
} = require('./helpers/m3c-python-servers.cjs');

const ROOT = path.join(__dirname, '..');
const VITE_CLI = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
const RUNTIME_CANDIDATE_SHA = '975baba6943d1a3fbe0097658b2925fa3f154b1e';
function verifyRuntimeCandidate() {
  const entry = require.resolve('locus-runtime');
  const gitSha = spawnSync('git', ['-C', path.dirname(entry), 'rev-parse', 'HEAD'], { encoding: 'utf8' });
  const sourceIsCandidate = gitSha.status === 0 && gitSha.stdout.trim() === RUNTIME_CANDIDATE_SHA;
  const manifest = require('../package.json');
  const lock = require('../package-lock.json');
  const declared = manifest.dependencies?.['locus-runtime'] || '';
  const resolved = lock.packages?.['node_modules/locus-runtime']?.resolved || '';
  const pinIsCandidate = declared.endsWith('#' + RUNTIME_CANDIDATE_SHA)
    && resolved.endsWith('#' + RUNTIME_CANDIDATE_SHA);
  if (!sourceIsCandidate && !pinIsCandidate) {
    throw new Error('blocked: this browser test requires Runtime candidate ' + RUNTIME_CANDIDATE_SHA
      + '; the formal pinned Runtime does not supply numeric shell exit codes.');
  }
  return sourceIsCandidate ? 'candidate checkout' : 'package and lock pin';
}
const RUNTIME_CANDIDATE_SOURCE = verifyRuntimeCandidate();
console.log('# verified Runtime candidate ' + RUNTIME_CANDIDATE_SHA + ' (' + RUNTIME_CANDIDATE_SOURCE + ')');
const { base: PYODIDE_CDN, manifest: PY_MANIFEST } = loadPythonManifest();

async function buildAndStartPreview() {
  const buildDir = await fs.mkdtemp(path.join(os.tmpdir(), 'locus-p2-runtime-candidate-dist-'));
  const build = spawnSync(process.execPath, [VITE_CLI, 'build', '--outDir', buildDir], { cwd: ROOT, encoding: 'utf8' });
  if (build.status !== 0) {
    await fs.rm(buildDir, { recursive: true, force: true });
    throw new Error('candidate Runtime Product build failed (exit ' + build.status + '): '
      + String(build.stderr || build.stdout || '').slice(-800));
  }
  console.log('# built the Product bundle in an isolated temporary directory with the verified candidate Runtime installed');
  try {
    const bound = await startServiceWithRetry(async (port) => {
      const child = launchManagedProcess(process.execPath, [
        VITE_CLI, 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort', '--outDir', buildDir,
      ], { cwd: ROOT, port, label: 'candidate Runtime exit-card Vite preview' });
      try {
        await waitForHttp('http://127.0.0.1:' + port + '/', { process: child, timeoutMs: 20000 });
      } catch (error) {
        const raced = !isProcessAlive(child)
          && /EADDRINUSE|address already in use/.test(child.stderrTail + '\n' + child.stdoutTail);
        await closeManagedProcess(child);
        if (raced) {
          const bindError = new Error('candidate exit-card preview could not bind port ' + port);
          bindError.code = 'EADDRINUSE';
          throw bindError;
        }
        throw error;
      }
      return child;
    }, await allocateFreePort());
    return { handle: bound.handle, buildDir, appUrl: 'http://127.0.0.1:' + bound.port + '/?e2e=1&wire=1' };
  } catch (error) {
    await fs.rm(buildDir, { recursive: true, force: true });
    throw error;
  }
}

function literal(value) { return JSON.stringify(value); }

async function evaluate(cdp, expression, timeoutMs = 120000) {
  const result = await cdp.send('Runtime.evaluate', {
    expression, awaitPromise: true, returnByValue: true, timeout: timeoutMs,
  });
  if (result?.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails).slice(0, 800));
  return result?.result?.value;
}

function toolCall(id, command) {
  return { choices: [{ message: { role: 'assistant', content: null, tool_calls: [{
    id, type: 'function', function: { name: 'bash', arguments: JSON.stringify({ input: command }) },
  }] }, finish_reason: 'tool_calls' }] };
}

function finalAnswer(text) {
  return { choices: [{ message: { role: 'assistant', content: text }, finish_reason: 'stop' }] };
}

async function main() {
  let passed = 0;
  let failed = 0;
  let chrome = null;
  let cdp = null;
  let profileDir = null;
  let assetServer = null;
  let preview = null;
  const check = (name, condition, detail) => {
    if (condition) { passed++; console.log('PASS ' + name); }
    else { failed++; console.log('FAIL ' + name + (detail ? ' | ' + String(detail).slice(0, 500) : '')); }
  };

  try {
    preview = await buildAndStartPreview();
    const assets = await loadPinnedAssets(ROOT, PYODIDE_CDN, PY_MANIFEST);
    const missing = PY_MANIFEST.filter((entry) => !assets.bytes.has(entry.name)).map((entry) => entry.name);
    if (missing.length) throw new Error('Pinned Python assets unavailable; missing ' + JSON.stringify(missing));
    console.log('# Python assets ready: ' + assets.bytes.size + ' (' + assets.cacheHits + ' cached, ' + assets.realCdnDownloads + ' downloaded)');
    assetServer = await startM3cPythonAssetServer(PY_MANIFEST);
    for (const [name, bytes] of assets.bytes) assetServer.bytes.set(name, bytes);

    profileDir = await fs.mkdtemp(path.join(os.tmpdir(), 'locus-runtime-exit-cards-'));
    chrome = await launchChrome(preview.appUrl, {
      chromePath: process.env.CHROME,
      label: 'candidate Runtime exit-card Chrome',
      profileDir,
      extraArgs: ['--window-size=1440,900'],
    });
    await waitForCdp(chrome);
    let target = await waitForPageTarget(chrome, preview.appUrl, { timeoutMs: 15000 });
    cdp = await connectToTarget(target);
    await waitForRuntimeCondition(cdp,
      '!!(window.__locus && window.__locusWire && document.querySelector(".app-shell"))',
      { process: chrome, phase: 'runtime-exit-card-initial-boot', timeoutMs: 20000 });

    // Apply before reload so every pinned Python CDN request is intercepted
    // before the product bundle or Runtime session is initialized.
    await cdp.send('Page.enable');
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: buildM3cAssetInterceptionScript(PYODIDE_CDN, assetServer.origin),
    });
    await evaluate(cdp, 'location.reload(); "reloading"');
    await waitForRuntimeCondition(cdp,
      '!!(window.__locus && window.__locusWire && window.__pyAssetFetches && document.querySelector(".app-shell"))',
      { process: chrome, phase: 'runtime-exit-card-app-boot', timeoutMs: 25000 });
    await evaluate(cdp, 'window.__locus.actions.whenBooted');

    await evaluate(cdp, `(async () => {
      await window.__locus.actions.resetAllData();
      const s = window.__locus.store.settings;
      s.apiBase = 'https://exit-card.example/v1'; s.dialect = 'openai';
      s.model = 'exit-card-fixture'; s.apiKey = 'TEST-ONLY-EXIT-CARD';
      s.maxTokens = null; s.remember = false;
      window.__locus.actions.applySettings();
      await window.__locus.actions.persistSettingsIfNeeded();
    })()`);

    async function runAndCheck(title, command, code, id) {
      const responses = [toolCall(id, command), finalAnswer('Exit-code fixture finished.')];
      await evaluate(cdp, `(function () {
        window.__locusWire.responses = ${literal(responses)};
        window.__locus.actions.newTask();
        window.__locus.actions.submit(${literal(title)});
        return 'started';
      })()`);
      await waitForRuntimeCondition(cdp,
        `(function () { var c = window.__locus.store.conversations.find(function (x) { return x.title === ${literal(title)}; }); return c ? c.status : null; })()`,
        { process: chrome, phase: 'exit-card-' + id, timeoutMs: 120000, predicate: (value) => value === 'completed' });
      const state = await evaluate(cdp, `(function () {
        var c = window.__locus.store.conversations.find(function (x) { return x.title === ${literal(title)}; });
        var item = c && c.items.find(function (x) { return x.kind === 'tool' && x.tool === 'bash'; });
        var timeline = document.querySelector('.timeline');
        var card = timeline && Array.from(timeline.querySelectorAll('.item-tool')).find(function (el) {
          return el.querySelector('.tool-name')?.textContent.trim() === 'bash';
        });
        return {
          success: item && item.result && item.result.success,
          exitCode: item && item.result && item.result.exitCode,
          state: item && item.state,
          displayedExit: card && card.querySelector('.tool-exit-code')?.textContent.trim(),
          failedMark: !!(card && card.querySelector('.result-mark.fail')),
          greenMark: !!(card && card.querySelector('.result-mark.ok')),
          failedHeader: card && card.querySelector('.tool-state.failed')?.textContent.trim(),
        };
      })()`);
      check(id + ' real tool result contains the exact nonzero exit code and failed state',
        state?.exitCode === code && state.success === false && state.state === 'failed', JSON.stringify(state));
      check(id + ' Timeline shows the exact exit code with a failure marker, never a green check',
        state?.displayedExit === 'exit ' + code && state.failedMark && !state.greenMark
          && state.failedHeader === 'exit ' + code, JSON.stringify(state));
    }

    await runAndCheck('real Bash missing-file exit 1', 'cat /tmp/locus-p2-exit-card-missing-975baba6943d1a3fbe0097658b2925fa3f154b1e', 1, 'BASH-EXIT-1');
    await runAndCheck('real Python exit 7', "python <<'PY'\nraise SystemExit(7)\nPY", 7, 'PYTHON-EXIT-7');
    const pythonFetches = await evaluate(cdp, 'window.__pyAssetFetches');
    check('Python ran through the local pinned-asset route', Array.isArray(pythonFetches) && pythonFetches.length > 0,
      JSON.stringify({ count: pythonFetches?.length || 0 }));
    check('exit-code UI regression reported no unhandled browser errors',
      (await evaluate(cdp, '(window.__e2eErrors || []).length')) === 0);
    console.log('---');
    console.log('e2e-runtime-exit-cards: ' + passed + ' passed, ' + failed + ' failed');
    process.exitCode = failed ? 1 : 0;
  } catch (error) {
    console.error('RUNTIME EXIT CARD E2E FAIL: ' + (error && error.stack || error));
    process.exitCode = 1;
  } finally {
    try { cdp?.close(); } catch (e) {}
    if (chrome) await closeChrome(chrome);
    if (profileDir) { try { await fs.rm(profileDir, { recursive: true, force: true }); } catch (e) {} }
    if (assetServer) await assetServer.close();
    if (preview?.handle) await closeManagedProcess(preview.handle);
    if (preview?.buildDir) { try { await fs.rm(preview.buildDir, { recursive: true, force: true }); } catch (e) {} }
  }
}

main().catch((error) => { console.error(error && error.stack || error); process.exitCode = 1; });
