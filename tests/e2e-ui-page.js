// Page-side script for the Vue presentation e2e. Injected into the real
// built app (served by vite preview, ?e2e=1) via CDP Runtime.evaluate.
// Drives the REAL UI: DOM clicks, keydown events, the composer — with the
// model/tool layer faked at the documented AgentSession injection seam
// (window.__LOCUS_HOOKS__, installed by src/main.js in e2e mode).
//
// Returns a string report; each line is "PASS name" / "FAIL name | detail".

(async () => {
  const out = [];
  const check = (name, cond, detail) =>
    out.push((cond ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + detail : ''));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const settle = (promise, label, timeoutMs) => Promise.race([
    promise,
    sleep(timeoutMs || 12000).then(() => { throw new Error('timed out at ' + label + ' state ' + JSON.stringify({ busy: L && L.store.busy, generation: L && L.session.generation, task: L && L.session.task, history: L && L.session.history, live: L && L.store.liveConversationId, active: L && L.store.activeConversationId, conversations: L && L.store.conversations.map(c => ({ title: c.title, status: c.status, runState: c.runState, items: c.items })) })); }),
  ]);
  const waitFor = async (cond, timeoutMs) => {
    const deadline = Date.now() + (timeoutMs || 8000);
    while (Date.now() < deadline) {
      if (cond()) return true;
      await sleep(60);
    }
    return false;
  };
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));
  const L = window.__locus;

  try {
    // ---------- structure ----------
    check('U01 app mounted', !!$('.app-shell'));
    check('U02 history sidebar present', !!$('.sidebar'));
    check('U03 New task entry', $$('.sidebar .new-task-btn').length === 1);
    check('U04 recents list present', !!$('.sidebar .recents'));
    check('U05 context rail sections', $$('.context-rail .rail-section').length >= 4,
      $$('.context-rail .rail-section').length + ' sections');
    check('U06 composer present', !!$('.composer .composer-input'));
    check('U07 empty state visible before first task', !!$('.empty-state'));

    // ---------- first-run catalog, consent and model setup ----------
    await L.actions.whenBooted;
    const starter = __E2E_STARTER_FIXTURE__;
    const release = 'https://github.com/boccchi2993/locus-example-capabilities/releases/download/charts%401.0.0/charts-1.0.0.locus';
    const catalogPath = '/boccchi2993/locus-example-capabilities/79ace33c7ed5916c3ea91ba4df8d0d987f76b217/catalog.json';
    const fetchOriginal = window.fetch;
    const capInstalled = () => L.store.capabilities.some((c) => c.id === 'charts');
    const dialog = '[data-testid="capability-import-dialog"]';
    let corrupt = true;
    let failAssetOnce = false;
    let assetDownloads = 0;
    window.fetch = (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input, location.href);
      if (url.origin === 'https://raw.githubusercontent.com' && url.pathname === catalogPath) {
        return Promise.resolve(Response.json([{
          id: 'charts', version: '1.0.0', name: 'Charts', summary: 'Fixture chart summary',
          downloadUrl: release, sha256: starter.sha256,
        }]));
      }
      if (url.origin === location.origin && url.pathname === '/fetch' && url.searchParams.get('url') === release) {
        assetDownloads++;
        if (init?.credentials !== 'omit') throw new Error('catalog download sent ambient credentials');
        if (failAssetOnce) {
          failAssetOnce = false;
          return Promise.reject(new TypeError('Failed to fetch'));
        }
        const bytes = Uint8Array.from(atob(starter.base64), (character) => character.charCodeAt(0));
        if (corrupt) bytes[0] ^= 1;
        return Promise.resolve(new Response(bytes));
      }
      return fetchOriginal(input, init);
    };
    try {
      check('FR01 empty state offers three starter cards', $$('.starter-card').length === 3);
      $('[data-testid="sidebar-settings"]').click();
      check('FR02 settings exposes the official catalog', await waitFor(() => $('[data-testid="official-catalog"]')));
      const rememberKey = $('[data-testid="settings-remember-api-key"]');
      const testConnection = $('[data-testid="settings-test-connection"]');
      const advancedSettings = $('[data-testid="settings-advanced"]');
      const testConnectionRect = testConnection?.getBoundingClientRect();
      check('P2 settings first screen shows Remember API key and Test connection',
        !!rememberKey && !!testConnection && !advancedSettings.open
        && !advancedSettings.contains(rememberKey) && !advancedSettings.contains(testConnection)
        && rememberKey.getBoundingClientRect().bottom <= window.innerHeight
        && testConnectionRect.bottom <= window.innerHeight);
      $('[data-testid="official-catalog"] > summary').click();
      const catalogRow = '[data-testid="official-capability-charts"]';
      check('FR03 catalog shows release summary', await waitFor(() => $(catalogRow)?.textContent.includes('Fixture chart summary')));
      $(catalogRow + ' button').click();
      check('FR04 checksum mismatch is refused before inspection', await waitFor(() => $(catalogRow + ' [role="alert"]')?.textContent.includes('SHA-256'))
        && $(catalogRow + ' button')?.textContent.trim() === 'Install'
        && $(catalogRow + ' [role="alert"]')?.textContent.includes('fresh bytes')
        && !$(dialog) && !capInstalled());
      corrupt = false;
      $(catalogRow + ' button').click();
      check('FR05 catalog install opens existing review before committing', await waitFor(() => $(dialog)) && !capInstalled());
      $('[data-testid="capability-import-cancel"]').click();
      check('FR06 cancel leaves capability uninstalled', await waitFor(() => !$(dialog)) && !capInstalled());
      failAssetOnce = true;
      $(catalogRow + ' button').click();
      const installError = catalogRow + ' [role="alert"]';
      check('P2 interrupted official download explains the network failure and offers Retry',
        await waitFor(() => $(installError)?.textContent.includes('interrupted'))
        && $(catalogRow + ' button')?.textContent.trim() === 'Retry',
        $(installError)?.textContent);
      $(catalogRow + ' button').click();
      check('P2 retry downloads the official capability and opens the existing review',
        await waitFor(() => $(dialog)) && !capInstalled() && assetDownloads === 4);
      $('[data-testid="capability-import-cancel"]').click();
      await waitFor(() => !$(dialog));
      $('[data-testid="settings-close"]').click();
      await waitFor(() => !L.store.settingsOpen);

      $('[data-testid="starter-charts"]').click();
      check('FR07 missing starter capability opens the existing review', await waitFor(() => $(dialog)) && !capInstalled());
      $('[data-testid="capability-import-confirm"]').click();
      check('FR08 confirming opens model setup with an editable example draft',
        await waitFor(() => !$(dialog) && document.activeElement?.id === 'set-api-key'
          && $('.composer-input').value.startsWith('@charts'))
        && capInstalled() && !L.store.busy && !$('.item-user'));
      $('[data-testid="settings-close"]').click();
      await waitFor(() => !L.store.settingsOpen);
    } finally {
      window.fetch = fetchOriginal;
    }

    // ---------- workspace status wording (unmounted) ----------
    const railTextUnmounted = $('.context-rail').textContent;
    check('U48 unmounted rail: No external folder mounted',
      /No external folder mounted/.test(railTextUnmounted)
      && !/File tasks need one/.test(railTextUnmounted), railTextUnmounted.slice(0, 200));

    // ---------- plus menu ----------
    // MODIFIED in feat/composer-capabilities-menu (owner task 2026-10-29):
    // the menu's Open terminal entry was REPLACED by the Capabilities
    // cascade — U10 now asserts the new cascade parent, and U11 drives the
    // untouched store action directly so the terminal drawer keeps its
    // reserved-seam coverage without the removed menu entry.
    $('.plus-btn').click();
    await sleep(60);
    const plusTexts = $$('.plus-menu .plus-item').map((b) => b.textContent);
    check('U08 plus menu: Upload files (wired, no "not wired yet" copy)',
      plusTexts.some((t) => /Upload files/.test(t))
      && !plusTexts.some((t) => /Upload files/.test(t) && /not wired/.test(t)), plusTexts.join('/'));
    check('U09 plus menu: Mount folder', plusTexts.some((t) => /Mount folder/.test(t)));
    const capItem = $$('.plus-menu .plus-item, .plus-menu [role="menuitem"]')
      .find((b) => /Capabilities/.test(b.textContent) && b.getAttribute('aria-haspopup'));
    check('U10 plus menu: Capabilities cascade parent (aria-haspopup, Open terminal gone)',
      !!capItem && !plusTexts.some((t) => /Open terminal/.test(t)), plusTexts.join('/'));
    // Terminal drawer still opens through the unchanged store action.
    L.actions.openTerminal();
    await sleep(60);
    check('U11 terminal drawer opens as reserved seam (via the store action)',
      !!$('.terminal-drawer') && /not wired/.test($('.terminal-drawer').textContent));
    $('.terminal-drawer .icon-btn').click();
    await sleep(60);

    // ---------- task flow: reasoning → tool call → tool result → assistant ----------
    window.__e2eReplies.push(
      {
        content: '```json\n{"tool":"bash","input":"ls"}\n```',
        reasoning: 'e2e reasoning: ' + 'x'.repeat(600), // long enough to start collapsed
        reasoningType: 'raw',
      },
      { content: 'e2e final answer: two files found.' }
    );
    window.__e2eToolExecutor = async (tool, input) => ({
      output: 'file-a.csv\nfile-b.csv',
      success: true,
      backend: 'browser-direct',
      operation: 'shell',
    });

    // real composer path: set textarea value, dispatch input, press Enter
    const ta = $('.composer-input');
    ta.value = 'list my files';
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    check('U12 composer submit starts task', await waitFor(() => L.store.busy || $('.item-user'), 3000));
    await waitFor(() => !L.store.busy, 8000);

    check('U13 user message rendered', ($('.item-user') || {}).textContent === undefined ? false
      : $('.item-user').textContent.includes('list my files'));
    check('U14 reasoning stored complete in projection (never truncated)',
      (() => {
        const conv = L.store.conversations.find((c) => c.id === L.store.liveConversationId);
        const r = conv.items.find((i) => i.kind === 'reasoning');
        return !!r && r.content.includes('x'.repeat(600));
      })());
    check('U15 long reasoning starts collapsed',
      !!$('.item-reasoning .disclosure') && !$('.item-reasoning .reasoning-body'));
    // expand reasoning — full content must be reachable
    $('.item-reasoning .disclosure').click();
    await sleep(60);
    check('U16 reasoning expands to full content',
      ($('.item-reasoning .reasoning-body') || { textContent: '' }).textContent.includes('x'.repeat(600)));
    check('U17 tool call rendered', $$('.item-tool').length === 1
      && $('.item-tool').textContent.includes('bash'));
    check('U18 tool result rendered', $$('.item-tool .result-output, .item-tool .result-preview').length === 1);
    const badge = $('.item-tool .backend-badge');
    check('U19 backend badge from event metadata', !!badge && badge.textContent.trim() === 'browser-direct',
      badge && badge.textContent);
    check('U20 assistant final rendered', ($('.assistant-text') || { textContent: '' }).textContent
      .includes('e2e final answer: two files found.'));
    check('U21 conversation status completed', L.store.conversations.find((c) => c.id === L.store.liveConversationId).status === 'completed');

    // ---------- native tool call flow: provider-native envelope renders as tool UI ----------
    window.__e2eReplies.push(
      {
        content: '',
        toolCalls: [{ id: 'ui_call_1', name: 'bash', input: { input: 'ls' }, argumentsError: null }],
        rawMessage: { role: 'assistant', content: null, tool_calls: [
          { id: 'ui_call_1', type: 'function', function: { name: 'bash', arguments: '{"input":"ls"}' } },
        ] },
      },
      { content: 'native flow final answer.' }
    );
    await settle(L.actions.submit('list files natively'), 'native submit');
    await waitFor(() => !L.store.busy, 8000);
    const convN = L.store.conversations.find((c) => c.id === L.store.liveConversationId);
    const seg = convN.items.slice(convN.items.map((i) => i.kind).lastIndexOf('user'));
    check('U21n native tool call rendered as tool item (not assistant JSON text)',
      seg.filter((i) => i.kind === 'tool').length === 1
      && !seg.some((i) => i.kind === 'assistant' && i.content.includes('"tool"')),
      JSON.stringify(seg.map((i) => i.kind)));
    check('U21o native tool result attached to its call, final answer rendered',
      (() => {
        const t = seg.find((i) => i.kind === 'tool');
        return !!t && !!t.result && t.result.success === true
          && t.result.output.includes('file-a.csv')
          && seg.some((i) => i.kind === 'assistant' && i.content.includes('native flow final answer'));
      })());
    check('U21p native flow completed without a manual continue',
      convN.status === 'completed');

    // ---------- bash nonzero exit is visible as an error with its code ----------
    window.__e2eToolExecutor = async () => ({
      output: 'fixture command failed', success: false, exitCode: 2,
      backend: 'browser', operation: 'shell',
    });
    window.__e2eReplies.push(
      { content: '```json\n{"tool":"bash","input":"exit 2"}\n```' },
      { content: 'reported the command failure' }
    );
    await settle(L.actions.submit('run a failing shell command'), 'failed bash submit');
    const failedConv = L.store.conversations.find((c) => c.id === L.store.liveConversationId);
    const failedTool = failedConv.items.slice().reverse().find((item) => item.kind === 'tool');
    const failedToolEl = $$('.item-tool').at(-1);
    check('P2 bash nonzero exit shows its code and no green success mark',
      failedTool?.state === 'failed' && failedTool.result?.exitCode === 2
      && failedToolEl?.textContent.includes('exit 2')
      && !failedToolEl?.querySelector('.result-mark.ok')
      && !!failedToolEl?.querySelector('.result-mark.fail'));

    // ---------- paused task displays a one-click resume action ----------
    const pausedConversation = failedConv;
    async function checkPauseAndResume(reason, label) {
      pausedConversation.pausedTask = { reason };
      pausedConversation.runState = 'paused';
      pausedConversation.status = reason;
      await sleep(60);
      const banner = $('[data-testid="timeline-paused-task"]');
      const continueButton = $('[data-testid="timeline-resume"]');
      check('P2 ' + label + ' pause reason and Continue button are visible',
        !!banner && banner.textContent.includes(label)
        && !!continueButton && /Continue/.test(continueButton.textContent));
      window.__e2eReplies.push({ content: 'resumed after ' + reason });
      continueButton.click();
      await waitFor(() => L.store.busy, 3000);
      await waitFor(() => !L.store.busy && pausedConversation.status === 'completed', 8000);
      check('P2 Continue resumes the paused task without composer input',
        pausedConversation.runState === 'idle' && pausedConversation.pausedTask === null
        && pausedConversation.items.some((item) => item.kind === 'assistant' && item.content === 'resumed after ' + reason));
    }
    await checkPauseAndResume('budget_exhausted', 'tool call limit');
    await checkPauseAndResume('consecutive_errors_paused', '20 consecutive tool errors');
    window.__e2eToolExecutor = null;

    // ---------- cancel via REAL UI button ----------
    window.__e2eReplies.push((body, opts) => new Promise((resolve, reject) => {
      opts.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    }));
    const p1 = L.actions.submit('hang for cancel-button');
    await waitFor(() => L.store.busy, 3000);
    await waitFor(() => !!L.session.task, 5000);
    const cancelBtn = $('.cancel-btn');
    check('U22 Stop generating button while busy', !!cancelBtn && /Stop generating/.test(cancelBtn.textContent));
    cancelBtn.click();
    await settle(p1, 'button cancel');
    await sleep(80);
    check('U23 button cancel ends task cancelled',
      L.store.conversations.find((c) => c.id === L.store.liveConversationId).status === 'cancelled');
    check('U24 cancel warning visible',
      $$('.item-warning').some((el) => /取消|cancel/i.test(el.textContent)));

    // ---------- cancel via REAL Escape keydown ----------
    window.__e2eReplies.push((body, opts) => new Promise((resolve, reject) => {
      opts.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    }));
    const p2 = L.actions.submit('hang for escape');
    await waitFor(() => L.store.busy, 3000);
    await waitFor(() => !!L.session.task, 5000);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle(p2, 'escape cancel');
    await sleep(80);
    check('U25 Escape cancels running task',
      L.store.conversations.find((c) => c.id === L.store.liveConversationId).status === 'cancelled');
    // A persistence-stage cancel can finish before AgentSession allocates its
    // model request, leaving the synthetic reply function unused. Do not let
    // that deliberately hanging test reply leak into the next scenario.
    await waitFor(() => !L.session.task, 5000);
    window.__e2eReplies.length = 0;

    // ---------- workspace mount (OPFS handle via test hook) + session boundary ----------
    const convCountBefore = L.store.conversations.length;
    const genBefore = L.session.generation;
    await settle(L.actions.mountFolder(), 'mount folder');
    await sleep(80);
    check('U26 mount folder sets workspace name', L.store.workspaceName === 'e2e-workspace', L.store.workspaceName);
    check('U27 workspace chip in composer', ($('.ws-chip') || { textContent: '' }).textContent.includes('e2e-workspace'));
    check('U49 mounted rail: name + mounted at /mnt/workspace',
      (() => {
        const t = $('.context-rail').textContent;
        return /e2e-workspace/.test(t) && /mounted at \/mnt\/workspace/.test(t)
          && !/No external folder mounted/.test(t);
      })(), $('.context-rail').textContent.slice(0, 200));
    check('U28 mount = session boundary (generation bumped, history cleared)',
      L.session.generation === genBefore + 1 && L.session.history.length === 0);
    check('U29 mount starts new conversation (timeline separation)',
      L.store.conversations.length === convCountBefore + 1
      && L.store.conversations[0].items.length === 0
      && L.store.conversations[1].items.length > 0);
    check('U30 sidebar recents list conversations that ran', $$('.recent-item').length === 1,
      $$('.recent-item').length + ' items');

    // ---------- real tool execution → telemetry surfaced in rail ----------
    window.__e2eToolExecutor = null; // fall back to the REAL executeTool
    window.__e2eReplies.push(
      { content: '```json\n{"tool":"bash","input":"ls"}\n```' },
      { content: 'real tool run done' }
    );
    const teleBefore = Telemetry.records.length;
    await settle(L.actions.submit('real ls on mounted folder'), 'real ls submit');
    check('U31 real tool execution recorded in telemetry', Telemetry.records.length > teleBefore,
      'records=' + Telemetry.records.length);
    $('.rail-head') && null;
    // expand telemetry section
    const teleHead = $$('.rail-head').find((b) => /Telemetry/.test(b.textContent));
    teleHead.click();
    await sleep(60);
    check('U32 telemetry rail shows record', ($$('.tele-item').length > 0), $$('.tele-item').length + ' items');
    const teleBadge = $('.tele-item .backend-badge');
    check('U33 telemetry backend badge', !!teleBadge && teleBadge.textContent.trim() === 'browser',
      teleBadge && teleBadge.textContent);

    // ---------- upload flow: real File objects land in /mnt/upload ----------
    L.actions.addUploadFiles([
      new File(['hello'], 'x.txt', { type: 'text/plain' }),
      new File(['again'], 'x.txt'),
    ]);
    check('U50 upload collision naming + VFS paths in attachments',
      L.store.attachments.length === 2
      && L.store.attachments[0].path === '/mnt/upload/x.txt'
      && L.store.attachments[1].path === '/mnt/upload/x (2).txt',
      JSON.stringify(L.store.attachments));
    check('U51 uploaded file readable via __locus.vfs',
      (await L.vfs.read('/mnt/upload/x.txt')) === 'hello'
      && (await L.vfs.read('/mnt/upload/x (2).txt')) === 'again');
    await sleep(60);
    const chip = $('.attach-chip');
    check('U51b attachment chip shows name, title is the real VFS path',
      !!chip && chip.textContent.includes('x.txt') && !/not wired/.test(chip.textContent)
      && chip.getAttribute('title') === '/mnt/upload/x.txt',
      chip && chip.getAttribute('title'));

    // ---------- artifact flow: /mnt/download listing + explicit download ----------
    await L.vfs.write('/mnt/download/result.txt', 'artifact-bytes');
    await L.actions.refreshArtifacts();
    await waitFor(() => {
      const s = $$('.context-rail .rail-section').find((el) => /Artifacts/.test(el.textContent));
      return s && /result\.txt/.test(s.textContent);
    }, 3000);
    const artifactsSection = $$('.context-rail .rail-section').find((el) => /Artifacts/.test(el.textContent));
    check('U52 artifacts section lists seeded file',
      !!artifactsSection && /result\.txt/.test(artifactsSection.textContent)
      && !!artifactsSection.querySelector('.artifact-download'),
      artifactsSection && artifactsSection.textContent.slice(0, 200));

    // capture the download without performing it; spy on network APIs
    const blobsByUrl = new Map();
    const anchorClicks = [];
    const revoked = [];
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    const origAnchorClick = HTMLAnchorElement.prototype.click;
    const origFetch = window.fetch;
    const origXhrOpen = XMLHttpRequest.prototype.open;
    let fetchCount = 0, xhrCount = 0;
    URL.createObjectURL = (blob) => {
      const u = 'blob:e2e-stub-' + blobsByUrl.size;
      blobsByUrl.set(u, blob);
      return u;
    };
    URL.revokeObjectURL = (u) => { revoked.push(u); };
    HTMLAnchorElement.prototype.click = function () {
      anchorClicks.push({ download: this.download, href: this.href });
    };
    window.fetch = (...args) => { fetchCount++; return origFetch(...args); };
    XMLHttpRequest.prototype.open = function (...args) { xhrCount++; return origXhrOpen.apply(this, args); };
    try {
      artifactsSection.querySelector('.artifact-download').click();
      await waitFor(() => anchorClicks.length > 0, 3000);
      check('U53 download click carries the artifact basename',
        anchorClicks.length === 1 && anchorClicks[0].download === 'result.txt'
        && revoked.includes(anchorClicks[0].href),
        JSON.stringify(anchorClicks));
      const blobText = blobsByUrl.has(anchorClicks[0].href)
        ? await blobsByUrl.get(anchorClicks[0].href).text() : null;
      check('U54 downloaded blob bytes match the VFS file',
        blobText === 'artifact-bytes', String(blobText));
      check('U55 download never touches the network', fetchCount === 0 && xhrCount === 0,
        'fetch=' + fetchCount + ' xhr=' + xhrCount);
    } finally {
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
      HTMLAnchorElement.prototype.click = origAnchorClick;
      window.fetch = origFetch;
      XMLHttpRequest.prototype.open = origXhrOpen;
    }

    // ---------- settings / dialect wiring ----------
    L.store.settings.dialect = 'anthropic';
    L.actions.applySettings();
    // M3c: the legacy Model singleton is deleted — dialect propagation is
    // observed through the production read path: the applied dialect picks
    // the ANTHROPIC adapter (the captured request hits /v1/messages).
    {
      let capturedUrl = null;
      L.actions.setProductModelTransport(async (url, init) => {
        capturedUrl = String(url);
        return { ok: true, status: 200, headers: { get: () => 'application/json' },
          text: async () => JSON.stringify({ content: [{ type: 'text', text: 'OK' }], stop_reason: 'end_turn' }) };
      });
      await L.actions.testConnection();
      check('U34 dialect setting reaches the model layer (anthropic adapter selected)',
        !!capturedUrl && capturedUrl.includes('/v1/messages'), capturedUrl);
      L.actions.setProductModelTransport(null);
    }
    L.store.settings.dialect = 'auto';
    L.actions.applySettings();
    L.store.settingsOpen = true;
    await sleep(60);
    check('U35 settings panel fields', !!$('#set-api-key') && !!$('#set-dialect') && !!$('#set-proxy'));
    check('U47 fresh settings model is deepseek-flash', $('#set-model').value === 'deepseek-flash',
      $('#set-model').value);
    const preset = $('#set-provider');
    const advanced = $('[data-testid="settings-advanced"]');
    check('FR09 model tuning is collapsed by default', !advanced.open
      && ['set-dialect', 'set-proxy', 'set-context-window', 'set-max-tool-calls', 'set-tool-result-max-chars']
        .every((id) => advanced.contains(document.getElementById(id))));
    const originalSettings = { ...L.store.settings };
    L.store.settings.apiKey = 'fixture-old-provider-key';
    L.store.settings.maxTokens = 32768;
    preset.value = 'openai';
    preset.dispatchEvent(new Event('change', { bubbles: true }));
    check('FR10 preset selects its endpoint, model and dialect without reusing the previous key',
      L.store.settings.apiBase === 'https://api.openai.com/v1' && L.store.settings.model === 'gpt-4.1-mini'
      && L.store.settings.dialect === 'openai' && L.store.settings.apiKey === '');
    check('P2 OpenAI preset keeps maxTokens unset instead of forcing a model cap', L.store.settings.maxTokens == null);
    L.store.settings.model = 'gpt-custom-model';
    L.store.settings.maxTokens = 32768;
    preset.value = 'openai';
    preset.dispatchEvent(new Event('change', { bubbles: true }));
    check('P2 custom model to same-provider preset clears the stale model-specific cap',
      L.store.settings.model === 'gpt-4.1-mini' && L.store.settings.maxTokens == null);
    L.store.settings.maxTokens = 777;
    preset.value = 'openai';
    preset.dispatchEvent(new Event('change', { bubbles: true }));
    check('P2 selecting the unchanged preset model preserves an explicit user cap',
      L.store.settings.maxTokens === 777);
    L.store.settings.model = 'gpt-4.1-mini ';
    L.store.settings.maxTokens = 555;
    preset.value = 'openai';
    preset.dispatchEvent(new Event('change', { bubbles: true }));
    check('P2 formatting whitespace around the unchanged model does not discard its manual cap',
      L.store.settings.model === 'gpt-4.1-mini' && L.store.settings.maxTokens === 555);
    L.store.settings.maxTokens = 32768;
    preset.value = 'anthropic';
    preset.dispatchEvent(new Event('change', { bubbles: true }));
    check('P2 Anthropic preset keeps maxTokens unset for the protocol safe default',
      L.store.settings.model === 'claude-haiku-4-5-20251001' && L.store.settings.maxTokens == null);
    preset.value = 'custom';
    preset.dispatchEvent(new Event('change', { bubbles: true }));
    check('FR11 custom opens its endpoint field', await waitFor(() => advanced.open
      && document.activeElement?.id === 'set-api-base'));
    const dialectSelect = $('#set-dialect');
    check('P2 openai-responses dialect can be selected',
      !!dialectSelect?.querySelector('option[value="openai-responses"]'));
    dialectSelect.value = 'openai-responses';
    dialectSelect.dispatchEvent(new Event('change', { bubbles: true }));
    check('P2 dialect selection reaches the settings state', L.store.settings.dialect === 'openai-responses');
    const maxTokensInput = $('#set-max-tokens');
    check('P2 max output token limit is optional and blank by default',
      !!maxTokensInput && !maxTokensInput.required && maxTokensInput.value === ''
      && maxTokensInput.placeholder === 'Model default'
      && maxTokensInput.closest('.field')?.textContent.includes('Anthropic 协议留空自动使用安全默认值'));
    const renewalToggle = $('[data-testid="set-limit-renewals"]');
    check('P2 renewal cap is off by default and hides its number field',
      !!renewalToggle && !renewalToggle.checked && !$('[data-testid="set-max-renewals"]'));
    renewalToggle.click();
    await sleep(30);
    const renewalCount = $('[data-testid="set-max-renewals"]');
    check('P2 enabling the renewal cap reveals the default of two',
      L.store.settings.limitRenewals === true && renewalCount?.value === '2');
    renewalCount.value = '4';
    renewalCount.dispatchEvent(new Event('input', { bubbles: true }));
    check('P2 renewal cap accepts a positive integer', L.store.settings.maxRenewals === 4);
    renewalToggle.click();
    await sleep(30);
    check('P2 disabling the renewal cap hides its number field',
      L.store.settings.limitRenewals === false && !$('[data-testid="set-max-renewals"]'));
    Object.assign(L.store.settings, originalSettings);
    $('.modal-head .icon-btn').click();
    await sleep(60);

    // ---------- new task: presentation vs provider history separation ----------
    const liveBefore = L.store.conversations.find((c) => c.id === L.store.liveConversationId);
    const itemsBefore = liveBefore.items.length;
    $('.new-task-btn').click();
    await sleep(80);
    check('U36 new task resets provider history', L.session.history.length === 0);
    check('U37 new task keeps old timeline intact', liveBefore.items.length === itemsBefore);
    check('U38 new task opens fresh empty conversation',
      L.store.conversations[0].items.length === 0 && !!$('.empty-state'));

    // ---------- cross-conversation event isolation (P3.1 race) ----------
    // Old task's tail events must follow the OLD conversation even after
    // New task made a new conversation live/active.
    window.__e2eReplies.push((body, opts) => new Promise((resolve, reject) => {
      opts.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    }));
    const convA = L.store.conversations.find((c) => c.id === L.store.liveConversationId);
    const pA2 = L.actions.submit('isolation task A');
    await waitFor(() => L.store.busy, 3000);
    // real UI event: New task button click
    $('.new-task-btn').click();
    await sleep(80);
    const convB = L.store.conversations.find((c) => c.id === L.store.liveConversationId);
    check('U40 new task creates B while A settles', convB && convB.id !== convA.id
      && L.store.activeConversationId === convB.id);
    await settle(pA2, 'isolation task A');
    await sleep(80);
    check('U41 A tail events (session_changed) stay in A',
      convA.status === 'session_changed'
      && convA.items.some((i) => i.kind === 'warning' && i.code === 'session_changed'));
    check('U42 B untouched by A tail events',
      convB.items.length === 0 && convB.status === 'idle');
    check('U43 busy released only after A settled', L.store.busy === false);

    // B runs its own task; A must receive none of it — and viewing A
    // mid-task must not reroute B's events.
    await waitFor(() => !L.session.task, 5000);
    window.__e2eReplies.length = 0;
    window.__e2eReplies.push(
      { content: '```json\n{"tool":"bash","input":"ls"}\n```', reasoning: 'B reasoning', reasoningType: 'raw' },
      (body, opts) => new Promise((resolve) => { window.__e2eGate = () => resolve({ content: 'B final answer', reasoning: null, reasoningType: 'raw', rawMessage: { role: 'assistant', content: 'B final answer' }, stopReason: 'end_turn', usage: null, providerMetadata: null, truncated: false }); }),
    );
    window.__e2eToolExecutor = async () => ({ output: 'b-file', success: true, backend: 'browser', operation: 'shell' });
    const aItemCount = convA.items.length;
    const pB2 = L.actions.submit('isolation task B');
    await waitFor(() => convB.items.some((i) => i.kind === 'tool'), 15000);
    await waitFor(() => typeof window.__e2eGate === 'function', 15000);
    // user browses history (real recents click) while B's task is mid-flight
    $$('.recent-item').find((el) => el.textContent.includes('isolation task A')).click();
    await sleep(60);
    check('U44 viewing A while B runs', L.store.activeConversationId === convA.id
      && L.store.liveConversationId === convB.id);
    if (typeof window.__e2eGate !== 'function') {
      throw new Error('gate unavailable');
    }
    window.__e2eGate();
    await settle(pB2, 'isolation task B');
    await sleep(80);
    check('U45 B events all landed in B despite view switch',
      convB.status === 'completed'
      && convB.items.some((i) => i.kind === 'assistant' && i.content === 'B final answer')
      && convB.items.some((i) => i.kind === 'reasoning' && i.content === 'B reasoning'));
    check('U46 A received none of B events', convA.items.length === aItemCount
      && !convA.items.some((i) => i.content === 'B final answer'));

    // ---------- delete a single task through the sidebar ----------
    const actionFor = (title) => $$('.recent-row').find((row) => row.querySelector('.recent-title').textContent === title)
      ?.querySelector('.recent-delete');
    const persistence = L.persistence();
    actionFor(convA.title).click();
    await waitFor(() => $('[data-testid="recent-delete-confirm"]'));
    check('FR12 arming delete retains the durable conversation', !!(await persistence.get('conversations', convA.id)));
    $('.recent-confirm button').click();
    check('FR13 cancel dismisses the delete confirmation without removing the task',
      await waitFor(() => !$('.recent-confirm')) && !!actionFor(convA.title));
    actionFor(convA.title).click();
    await waitFor(() => $('[data-testid="recent-delete-confirm"]'));
    $('[data-testid="recent-delete-confirm"]').click();
    check('FR14 confirmed deletion removes only the selected conversation',
      await waitFor(() => !actionFor(convA.title)) && L.store.activeConversationId !== convA.id
      && !(await persistence.get('conversations', convA.id))
      && !(await persistence.loadProviderSession(convA.id))
      && (await persistence.loadNormalizedMessages(convA.id)).length === 0
      && !!(await persistence.get('conversations', convB.id)));
    actionFor(convB.title).click();
    await waitFor(() => $('[data-testid="recent-delete-confirm"]'));
    $('[data-testid="recent-delete-confirm"]').click();
    check('FR15 deleting the live task resets model history',
      await waitFor(() => !actionFor(convB.title)) && L.session.history.length === 0
      && !(await persistence.get('conversations', convB.id)));

    // ---------- hygiene ----------
    check('U39 no console errors / unhandled rejections',
      (window.__e2eErrors || []).length === 0, (window.__e2eErrors || []).join(' ; '));
  } catch (e) {
    out.push('FAIL e2e-ui threw | ' + (e && e.stack || e));
  }
  out.push(out.some((l) => l.startsWith('FAIL')) ? 'E2E-UI-FAIL' : 'E2E-UI-DONE');
  return out.join('\n');
})()
