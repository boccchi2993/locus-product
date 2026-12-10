// Settings → preset → production model adapter wire regression. This drives
// the real Settings controls in a browser and inspects the outbound body at
// the model transport seam; no external provider, tools, or permission
// boundaries are exercised.
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const {
  closeChrome, connectToTarget, launchChrome, waitForCdp,
  waitForPageTarget, waitForRuntimeCondition,
} = require('./helpers/chrome.cjs');

const BASE_URL = process.env.E2E_APP_URL || 'http://127.0.0.1:4173/';
const APP_URL = BASE_URL.replace(/\/$/, '') + '/?e2e=1&wire=1';
const ANTHROPIC_BASE = 'https://api.anthropic.com';
const ANTHROPIC_MODEL = 'claude-haiku-4-5-20251001';

function literal(value) { return JSON.stringify(value); }

async function evaluate(cdp, expression, timeoutMs = 30000) {
  const result = await cdp.send('Runtime.evaluate', {
    expression, awaitPromise: true, returnByValue: true, timeout: timeoutMs,
  });
  if (result?.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails).slice(0, 800));
  return result?.result?.value;
}

async function run() {
  let passed = 0;
  let failed = 0;
  let chrome = null;
  let cdp = null;
  let profileDir = null;
  const check = (name, condition, detail) => {
    if (condition) { passed++; console.log('PASS ' + name); }
    else { failed++; console.log('FAIL ' + name + (detail ? ' | ' + String(detail).slice(0, 400) : '')); }
  };

  try {
    profileDir = await fs.mkdtemp(path.join(os.tmpdir(), 'locus-settings-model-identity-'));
    chrome = await launchChrome(APP_URL, {
      chromePath: process.env.CHROME, label: 'settings model-identity wire Chrome', profileDir,
      extraArgs: ['--window-size=1440,900'],
    });
    await waitForCdp(chrome);
    const target = await waitForPageTarget(chrome, APP_URL, { timeoutMs: 15000 });
    cdp = await connectToTarget(target);
    await waitForRuntimeCondition(cdp,
      '!!(window.__locus && window.__locusWire && document.querySelector(".app-shell"))',
      { process: chrome, phase: 'settings-model-identity-boot', timeoutMs: 20000 });
    await evaluate(cdp, 'window.__locus.actions.whenBooted');
    await evaluate(cdp, 'window.__locus.actions.resetAllData()');

    const scenarios = [
      {
        id: 'same-name-endpoint-and-protocol-change',
        base: 'https://custom-gateway.example/v1', dialect: 'openai', model: ANTHROPIC_MODEL,
        expectedSetting: null, expectedWire: 16384,
      },
      {
        id: 'same-name-endpoint-only-change',
        base: 'https://custom-anthropic.example/v1', dialect: 'anthropic', model: ANTHROPIC_MODEL,
        expectedSetting: null, expectedWire: 16384,
      },
      {
        id: 'same-name-protocol-only-change',
        base: ANTHROPIC_BASE, dialect: 'openai', model: ANTHROPIC_MODEL,
        expectedSetting: null, expectedWire: 16384,
      },
      {
        id: 'different-model-only-change',
        base: ANTHROPIC_BASE, dialect: 'anthropic', model: 'claude-haiku-custom',
        expectedSetting: null, expectedWire: 16384,
      },
      {
        id: 'same-full-identity-preserves-manual-cap',
        base: ANTHROPIC_BASE, dialect: 'anthropic', model: ANTHROPIC_MODEL,
        cap: 1234, expectedSetting: 1234, expectedWire: 1234,
      },
      {
        id: 'canonical-same-endpoint-preserves-manual-cap',
        base: 'https://API.ANTHROPIC.COM:443/', dialect: 'anthropic', model: ANTHROPIC_MODEL,
        cap: 2345, expectedSetting: 2345, expectedWire: 2345,
      },
      {
        id: 'blank-model-uses-effective-default-identity',
        preset: 'deepseek', base: 'https://api.deepseek.com/anthropic', dialect: 'auto', model: '',
        cap: 3456, expectedSetting: 3456, expectedWire: 3456,
        expectedBase: 'https://api.deepseek.com/anthropic', expectedDialect: 'anthropic',
        expectedModel: 'deepseek-flash', expectedUrl: 'https://api.deepseek.com/anthropic/v1/messages',
      },
    ];

    for (const scenario of scenarios) {
      const title = 'identity wire ' + scenario.id;
      const selection = await evaluate(cdp, `(async () => {
        const L = window.__locus;
        L.store.settingsOpen = true;
        const s = L.store.settings;
        s.apiBase = ${literal(scenario.base)};
        s.dialect = ${literal(scenario.dialect)};
        s.model = ${literal(scenario.model)};
        s.apiKey = 'TEST-ONLY-MODEL-IDENTITY';
        s.maxTokens = ${literal(scenario.cap ?? 999999)};
        s.contextWindow = null;
        s.remember = false;
        L.actions.applySettings();
        await new Promise(resolve => setTimeout(resolve, 0));
        const provider = document.querySelector('#set-provider');
        if (!provider) throw new Error('Settings provider select is not mounted');
        provider.value = ${literal(scenario.preset || 'anthropic')};
        provider.dispatchEvent(new Event('change', { bubbles: true }));
        await new Promise(resolve => setTimeout(resolve, 0));
        s.apiKey = 'TEST-ONLY-MODEL-IDENTITY';
        L.actions.applySettings();
        L.store.settingsOpen = false;
        await L.actions.persistSettingsIfNeeded();
        return { apiBase: s.apiBase, dialect: s.dialect, model: s.model, maxTokens: s.maxTokens };
      })()`);

      const expectedBase = scenario.expectedBase || ANTHROPIC_BASE;
      const expectedDialect = scenario.expectedDialect || 'anthropic';
      const expectedModel = scenario.expectedModel || ANTHROPIC_MODEL;
      const expectedUrl = scenario.expectedUrl || (ANTHROPIC_BASE + '/v1/messages');
      check(scenario.id + ' selects the expected preset identity',
        selection?.apiBase === expectedBase && selection?.dialect === expectedDialect
          && selection?.model === expectedModel, JSON.stringify(selection));
      check(scenario.id + ' retains or clears the setting only for the full identity tuple',
        selection?.maxTokens === scenario.expectedSetting,
        JSON.stringify({ expected: scenario.expectedSetting, actual: selection?.maxTokens }));

      const response = { content: [{ type: 'text', text: scenario.id }], stop_reason: 'end_turn' };
      await evaluate(cdp, `(async () => {
        window.__locusWire.responses = [${literal(response)}];
        window.__locus.actions.newTask();
        window.__locus.actions.submit(${literal(title)});
      })()`);
      await waitForRuntimeCondition(cdp, `(() => {
        const c = window.__locus.store.conversations.find(x => x.title === ${literal(title)});
        return !!c && c.status === 'completed';
      })()`, { process: chrome, phase: scenario.id, timeoutMs: 20000 });

      const wire = await evaluate(cdp, `(() => {
        const call = window.__locusWire.calls.at(-1);
        return { url: call?.url, model: call?.body?.model, maxTokens: call?.body?.max_tokens,
          ownsMaxTokens: Object.prototype.hasOwnProperty.call(call?.body || {}, 'max_tokens') };
      })()`);
      check(scenario.id + ' actual browser request uses expected endpoint, model, and max_tokens',
        wire?.url === expectedUrl && wire?.model === expectedModel
          && wire?.ownsMaxTokens === true && wire?.maxTokens === scenario.expectedWire,
        JSON.stringify({ expectedUrl, expectedModel, expectedMaxTokens: scenario.expectedWire, wire }));
    }

    check('settings model-identity browser run had no unhandled errors',
      (await evaluate(cdp, '(window.__e2eErrors || []).length')) === 0);
    console.log('---');
    console.log('e2e-settings-model-identity-wire: ' + passed + ' passed, ' + failed + ' failed');
    process.exitCode = failed ? 1 : 0;
  } catch (error) {
    console.error('SETTINGS MODEL IDENTITY WIRE E2E FAIL: ' + (error && error.stack || error));
    process.exitCode = 1;
  } finally {
    try { cdp?.close(); } catch (e) {}
    if (chrome) await closeChrome(chrome);
    if (profileDir) { try { await fs.rm(profileDir, { recursive: true, force: true }); } catch (e) {} }
  }
}

run().catch((error) => { console.error(error && error.stack || error); process.exitCode = 1; });
