// Safe model-wire regression for the provider-native output budget:
// OpenAI omits max_tokens entirely; Anthropic sends its native 16384 cap,
// and Product reserves that same cap from the context window in Harness.
// The only fake is the model transport. No tools or permission boundaries
// are exercised by this suite.
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const {
  closeChrome, connectToTarget, launchChrome, waitForCdp,
  waitForPageTarget, waitForRuntimeCondition,
} = require('./helpers/chrome.cjs');

const BASE_URL = process.env.E2E_APP_URL || 'http://127.0.0.1:4173/';
const APP_URL = BASE_URL.replace(/\/$/, '') + '/?e2e=1&wire=1';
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
    profileDir = await fs.mkdtemp(path.join(os.tmpdir(), 'locus-output-budget-wire-'));
    chrome = await launchChrome(APP_URL, {
      chromePath: process.env.CHROME, label: 'provider output-budget Chrome', profileDir,
      extraArgs: ['--window-size=1440,900'],
    });
    await waitForCdp(chrome);
    const target = await waitForPageTarget(chrome, APP_URL, { timeoutMs: 15000 });
    cdp = await connectToTarget(target);
    await waitForRuntimeCondition(cdp,
      '!!(window.__locus && window.__locusWire && document.querySelector(".app-shell"))',
      { process: chrome, phase: 'output-budget-wire-boot', timeoutMs: 20000 });
    await evaluate(cdp, 'window.__locus.actions.whenBooted');
    await evaluate(cdp, 'window.__locus.actions.resetAllData()');

    const openAiResponse = { choices: [{ message: { role: 'assistant', content: 'OpenAI native cap' }, finish_reason: 'stop' }] };
    await evaluate(cdp, `(async () => {
      const s = window.__locus.store.settings;
      s.apiBase = 'https://output-budget.example/v1'; s.dialect = 'openai';
      s.model = 'output-budget-fixture'; s.apiKey = 'TEST-ONLY-OUTPUT-BUDGET';
      s.maxTokens = null; s.contextWindow = null; s.remember = false;
      window.__locus.actions.applySettings();
      await window.__locus.actions.persistSettingsIfNeeded();
      window.__locusWire.responses = [${literal(openAiResponse)}];
      window.__locus.actions.newTask();
      window.__locus.actions.submit('OpenAI native output limit');
    })()`);
    await waitForRuntimeCondition(cdp,
      `(() => { const c = window.__locus.store.conversations.find(x => x.title === 'OpenAI native output limit'); return c && c.status === 'completed'; })()`,
      { process: chrome, phase: 'openai-output-budget', timeoutMs: 20000 });
    const openAi = await evaluate(cdp, `(() => ({
      body: window.__locusWire.calls[0]?.body,
      setting: window.__locus.store.settings.maxTokens,
    }))()`);
    check('OpenAI request has no max_tokens key when the setting is blank',
      !!openAi.body && !Object.prototype.hasOwnProperty.call(openAi.body, 'max_tokens') && openAi.setting === null,
      JSON.stringify({ ownMaxTokens: Object.hasOwn(openAi.body || {}, 'max_tokens'), setting: openAi.setting }));

    const anthropicResponse = { content: [{ type: 'text', text: 'Anthropic native cap' }], stop_reason: 'end_turn' };
    await evaluate(cdp, `(async () => {
      const s = window.__locus.store.settings;
      s.apiBase = 'https://output-budget.example/anthropic-tenant'; s.dialect = 'anthropic';
      s.model = 'output-budget-anthropic'; s.maxTokens = null; s.contextWindow = null;
      window.__locus.actions.applySettings();
      await window.__locus.actions.persistSettingsIfNeeded();
      window.__locusWire.responses = [${literal(anthropicResponse)}];
      window.__locus.actions.newTask();
      window.__locus.actions.submit('Anthropic native output limit');
    })()`);
    await waitForRuntimeCondition(cdp,
      `(() => { const c = window.__locus.store.conversations.find(x => x.title === 'Anthropic native output limit'); return c && c.status === 'completed'; })()`,
      { process: chrome, phase: 'anthropic-output-budget', timeoutMs: 20000 });
    const anthropic = await evaluate(cdp, `(() => ({
      body: window.__locusWire.calls[1]?.body,
      setting: window.__locus.store.settings.maxTokens,
    }))()`);
    check('Anthropic blank setting serializes the protocol-native max_tokens 16384',
      anthropic.body?.max_tokens === 16384 && anthropic.setting === null,
      JSON.stringify({ max_tokens: anthropic.body?.max_tokens, setting: anthropic.setting }));
    await evaluate(cdp, `(() => { const s = window.__locus.store.settings; s.contextWindow = 20000; window.__locus.actions.applySettings(); })()`);
    const requestBudget = await evaluate(cdp, 'window.__locus.session.effectiveRequestBudgetBytes()');
    check('Harness context budget reserves the same Anthropic output cap',
      Number.isFinite(requestBudget) && requestBudget < 20000,
      JSON.stringify({ requestBudget }));
    check('output-budget wire browser reported no unhandled errors',
      (await evaluate(cdp, '(window.__e2eErrors || []).length')) === 0);
    console.log('---');
    console.log('e2e-output-budget-wire: ' + passed + ' passed, ' + failed + ' failed');
    process.exitCode = failed ? 1 : 0;
  } catch (error) {
    console.error('OUTPUT BUDGET WIRE E2E FAIL: ' + (error && error.stack || error));
    process.exitCode = 1;
  } finally {
    try { cdp?.close(); } catch (e) {}
    if (chrome) await closeChrome(chrome);
    if (profileDir) { try { await fs.rm(profileDir, { recursive: true, force: true }); } catch (e) {} }
  }
}

run().catch((error) => { console.error(error && error.stack || error); process.exitCode = 1; });
