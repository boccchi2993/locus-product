(() => {
  const { actions, approvals, store, vfs } = window.__locus;
  const $ = (selector) => document.querySelector(selector);
  const $$ = (selector) => [...document.querySelectorAll(selector)];
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  async function until(condition) {
    for (let i = 0; i < 100; i++) {
      if (condition()) return;
      await wait(40);
    }
    throw new Error('Timed out: ' + condition);
  }

  const digest = 'a1b2c3d4'.repeat(8);
  const url = 'https://example.com/demo/' + 'project-status-'.repeat(22) + '/report.docx';
  const reportName = 'project-status-' + 'draft-'.repeat(12) + '.docx';
  const fixtureTitle = 'Demo: Draft a Word report for the quarterly planning meeting '.repeat(3);
  let approvalDecision;
  let sendRequest;
  const packageBytes = Uint8Array.from(atob(window.__layoutPackage64), (char) => char.charCodeAt(0));
  window.__layoutReportName = reportName;

  const catalogUrl = 'https://raw.githubusercontent.com/boccchi2993/locus-example-capabilities/main/catalog.json';
  const releaseBase = 'https://github.com/boccchi2993/locus-example-capabilities/releases/download/';
  const catalog = [
    ['word-docx', 'Word Documents', 'Draft a project update with headings, a milestone table, and next steps.'],
    ['charts', 'Charts', 'Turn monthly sales figures into a chart.'],
    ['excel-openpyxl', 'Excel Workbooks and Reporting Tools', 'Create a filterable workbook with a totals row.'],
  ].map(([id, name, summary]) => ({
    id, name, summary, version: '1.0.0', sha256: digest,
    downloadUrl: releaseBase + id + '%401.0.0/' + id + '-1.0.0.locus',
  }));
  const fetch = window.fetch.bind(window);
  window.fetch = (resource, options) =>
    resource === catalogUrl ? Promise.resolve(Response.json(catalog)) : fetch(resource, options);

  async function verifyDisclosure(details, body, label, check, ready = () => true) {
    const summary = details.querySelector('summary');
    const closedHeight = details.getBoundingClientRect().height;
    check(label + ' starts folded', !details.open && !body.checkVisibility());
    summary.click();
    await until(() => details.open && ready());
    const openHeight = details.getBoundingClientRect().height;
    check(label + ' expands its painted content', body.checkVisibility() && openHeight > closedHeight,
      { openHeight, closedHeight });
    summary.click();
    await until(() => !details.open);
    const foldedHeight = details.getBoundingClientRect().height;
    check(label + ' folds closed again', foldedHeight <= closedHeight + 1,
      { foldedHeight, closedHeight });
  }

  async function verifyModelErrors({ actions, store, check, until }) {
    const hooks = window.__LOCUS_HOOKS__;
    const previous = hooks.modelClient;
    delete hooks.modelClient;
    actions.closeDrawers();
    Object.assign(store.settings, {
      apiKey: 'TEST-ONLY-HTTP-COPY', remember: false, apiBase: 'https://models.example.test/v1',
      model: 'fixture', dialect: 'openai', maxTokens: 123,
    });
    actions.applySettings();
    let requests = 0;
    try {
      const cases = [
        ['request JSON', '\u004aSON \u8bf7\u6c42\u683c\u5f0f\u9519\u8bef'],
        ['unsupported max_tokens', '\u4e0d\u652f\u6301 max_tokens \u53c2\u6570'],
      ];
      for (const [label, message] of cases) {
        actions.setProductModelTransport(async () => {
          requests++;
          return Response.json({ error: { message, type: 'invalid_request_error' } }, { status: 400 });
        });
        store.settingsOpen = true;
        await until(() => $('[data-testid="settings-test-connection"]'));
        $('[data-testid="settings-test-connection"]').click();
        await until(() => !store.settingsTesting && $('.settings-result'));
        check(label + ' Settings preserves HTTP 400', $('.settings-result').textContent.trim() ===
          'Connection failed: The provider returned HTTP 400.', $('.settings-result').textContent.trim());
        store.settingsOpen = false;
        actions.newTask();
        await actions.submit('Check the report model');
        await until(() => $('.item-error'));
        const error = actions.activeConversation.value.items.find((item) => item.code === 'model_call_failed');
        check(label + ' Timeline preserves structured HTTP 400',
          error?.modelFailure?.status === 400 && $('.item-error').textContent.includes('Model request failed. The provider returned HTTP 400.'),
          { status: error?.modelFailure?.status, text: $('.item-error').textContent.trim() });
      }
      check('Settings and Timeline used only the deterministic fixture transport', requests === 4, requests);
    } finally {
      hooks.modelClient = previous;
      actions.setProductModelTransport(null);
      store.settingsOpen = false;
    }
  }

  function rect(el) {
    const { x, y, width, height } = el.getBoundingClientRect();
    return { x, y, width, height };
  }

  window.__mobileLayoutAudit = async (scene) => {
    const checks = [];
    function check(name, ok, detail) {
      checks.push({ name, ok: Boolean(ok), detail });
    }
    function hit(name, el, min = 0) {
      if (!el) {
        check(name, false, 'missing');
        return;
      }
      const { x, y, width, height } = rect(el);
      const target = document.elementFromPoint(x + width / 2, y + height / 2);
      const inViewport = x >= 0 && y >= 0 && x + width <= innerWidth + 0.5 && y + height <= innerHeight + 0.5;
      check(name, inViewport && width >= min && height >= min && width > 0 && height > 0
        && !el.disabled && (el === target || el.contains(target)),
      { x, y, width, height, hit: target?.className?.baseVal ?? target?.className });
    }
    async function show(el, name, min) {
      if (el) el.scrollIntoView({ block: 'center', inline: 'nearest' });
      await wait(50);
      hit(name, el, min);
    }
    function composer(button) {
      const plus = $('.plus-btn');
      const action = $(button);
      hit('composer add', plus, 44);
      hit('composer action ' + button, action, 44);
      if (plus && action) check('composer actions do not overlap',
        plus.getBoundingClientRect().right < action.getBoundingClientRect().left,
        { plus: rect(plus), action: rect(action) });
    }

    if (scene === 'home') {
      const cards = $$('.starter-card');
      const positions = cards.map(rect);
      check('three vertically stacked starter cards', positions.length === 3 && positions.every((r, i) =>
        r.x >= 0 && r.x + r.width <= innerWidth && (!i || r.y >= positions[i - 1].y + positions[i - 1].height)),
      positions);
      cards.forEach((card, i) => {
        hit('starter ' + i, card, 40);
        check('starter text fits ' + i, card.scrollWidth <= card.clientWidth,
          { scrollWidth: card.scrollWidth, clientWidth: card.clientWidth });
      });
      hit('mobile navigation', $('.nav-toggle'), 44);
      hit('mobile context toggle', $('.rail-toggle'), 44);
      hit('home add button', $('.plus-btn'), 44);
    } else if (scene === 'settings') {
      if (!store.sidebarDrawerOpen) actions.openSidebarDrawer();
      await wait(280);
      $('[data-testid="sidebar-settings"]').click();
      await until(() => $('.settings-body'));
      const body = $('.settings-body');
      const provider = $('#set-provider');
      await show(provider, 'provider picker', 36);
      check('all provider presets are selectable', provider.options.length > 2, provider.options.length);
      await show($('#set-api-key'), 'API key field', 36);
      await show($('[data-testid="settings-remember-api-key"]').parentElement, 'remember API key', 36);
      const remember = $('[data-testid="settings-remember-api-key"]');
      check('checkbox keeps its natural width', remember.offsetWidth <= 22,
        { remember: rect(remember), label: rect(remember.parentElement) });
      await show($('[data-testid="settings-test-connection"]'), 'test connection', 40);
      const advanced = $('.settings-advanced');
      advanced.open = true;
      await show(advanced.querySelector('summary'), 'Advanced disclosure', 36);
      const renewal = $('[data-testid="set-limit-renewals"]');
      await show(renewal.parentElement, 'renewal cap switch', 36);
      check('renewal checkbox keeps its natural width', renewal.offsetWidth <= 22, rect(renewal));
      body.scrollTop = body.scrollHeight;
      await wait(50);
      check('settings body scrolls vertically without internal horizontal overflow',
        body.scrollTop > 0 && body.scrollWidth <= body.clientWidth,
        { scrollTop: body.scrollTop, scrollWidth: body.scrollWidth, clientWidth: body.clientWidth });
      hit('settings close stays pinned', $('[data-testid="settings-close"]'), 44);
      hit('settings Done stays pinned', $('[data-testid="settings-done"]'), 44);
      body.scrollTop = 0;
    } else if (scene === 'settings-done') {
      store.settingsOpen = true;
      await until(() => $('.settings-body'));
      store.settings.maxTokens = 128;
      $('.settings-body').scrollTop = $('.settings-body').scrollHeight;
      await wait(75);
      hit('Settings Done is reachable at the end of the scroll', $('[data-testid="settings-done"]'), 44);
    } else if (scene === 'official-catalog') {
      store.settingsOpen = true;
      await until(() => $('.official-catalog'));
      $('.official-catalog').open = true;
      await until(() => $$('.official-catalog .capability-item').length === catalog.length);
      for (const item of $$('.official-catalog .capability-item')) {
        const name = item.querySelector('.capability-name');
        const install = item.querySelector('button');
        await show(install, name.textContent + ' Install', 40);
        const textBox = rect(name);
        const buttonBox = rect(install);
        check('catalog title and Install do not compete for width',
          textBox.width >= 160 && (textBox.x + textBox.width <= buttonBox.x
            || textBox.y + textBox.height <= buttonBox.y), { title: textBox, install: buttonBox });
      }
      $('.official-catalog').scrollIntoView({ block: 'start' });
      await wait(75);
    } else if (scene === 'import') {
      store.settingsOpen = false;
      store.capabilityImport = { source: 'file', label: 'word-report.locus', summary: {
        kind: 'new', id: 'word-docx', version: '1.0.0', author: 'Demo author',
        purpose: 'Create a formatted Word report with a status table.',
        components: { plugins: [], skills: [{ id: 'word-report', displayName: 'Draft a Word report' }],
          mcps: [
            { id: 'demo', displayName: 'Demo document service', url },
            { id: 'preview', displayName: 'Demo preview service', url: url + '?format=preview' },
          ] },
        fileCount: 3, totalBytes: 4096, needsMismatchAcceptance: true,
        mismatched: ['files/word-report.docx (SHA-256 ' + digest + ')'],
        body: '# Word Reports\n\n' + ('SHA-256 ' + digest + '\n' + url + '\n').repeat(16),
      } };
      await until(() => $('.capability-import-dialog'));
      const dialog = $('.capability-import-dialog');
      $('.capability-import-body-wrap').open = true;
      await wait(75);
      const endpoint = $('[data-testid="capability-import-mcp-endpoint-demo"]');
      const mismatch = $('[data-testid="capability-import-mismatch"]');
      check('import URL and SHA-256 wrap inside the dialog',
        endpoint.scrollWidth <= endpoint.clientWidth && mismatch.scrollWidth <= mismatch.clientWidth,
        { endpoint: [endpoint.scrollWidth, endpoint.clientWidth], sha256: [mismatch.scrollWidth, mismatch.clientWidth] });
      const box = rect(dialog);
      check('import dialog has viewport gutters', box.x >= 12 && box.x + box.width <= innerWidth - 12, box);
      const body = $('.capability-import-content');
      if (body) body.scrollTop = body.scrollHeight;
      check('import details scroll internally', body && body.scrollTop > 0,
        body ? { scrollTop: body.scrollTop, scrollHeight: body.scrollHeight, clientHeight: body.clientHeight } : 'missing');
      hit('import Cancel stays pinned', $('[data-testid="capability-import-cancel"]'), 40);
      hit('import Confirm stays pinned', $('[data-testid="capability-import-confirm"]'), 40);
      if (body) body.scrollTop = 0;
    } else if (scene === 'import-confirm') {
      store.settingsOpen = false;
      await actions.beginCapabilityImportFromBytes(packageBytes, 'layout-word-demo.locus');
      await until(() => $('[data-testid="capability-import-confirm"]'));
      check('real package inspection reached confirmation',
        store.capabilityImport?.summary?.id === 'layout-word-demo' && store.capabilityImport.summary.kind === 'new');
      if (innerWidth === 375 || innerWidth >= 700) {
        await verifyDisclosure($('.capability-import-body-wrap'), $('.capability-import-body'), 'package content', check);
      }
      hit('valid archive Confirm', $('[data-testid="capability-import-confirm"]'), innerWidth < 700 ? 40 : 0);
    } else if (scene === 'timeline') {
      if (store.capabilityImport) actions.cancelCapabilityImport();
      window.__e2eReplies.push(
        { content: '\x60\x60\x60json\n{"tool":"bash","input":"printf demo"}\n\x60\x60\x60' },
        { content: 'The Word report draft is ready.\n\n\x60\x60\x60text\n' + url + '\n\x60\x60\x60' },
      );
      window.__e2eToolExecutor = async () => ({
        output: 'Layout sample only\n' + url, success: false, exitCode: 7, backend: 'browser', operation: 'shell',
      });
      await actions.submit(fixtureTitle);
      await until(() => !store.busy && $('.tool-head') && $('.assistant-text pre'));
      if (!$('.tool-result')) $('.tool-head').click();
      await until(() => $('.tool-result .tool-exit-code'));
      const result = $('.tool-result');
      const disclosure = result.querySelector('.result-toggle');
      if (disclosure) disclosure.click();
      await wait(75);
      const badge = $('.tool-exit-code');
      check('nonzero exit badge uses failure color', badge.textContent === 'exit 7'
        && result.classList.contains('failed')
        && getComputedStyle(badge).color === getComputedStyle($('.result-mark.fail')).color,
      { badge: rect(badge), text: badge.textContent, color: getComputedStyle(badge).color });
      for (const [name, selector] of [['code block', '.assistant-text pre'], ['Bash output', '.result-output']]) {
        const pre = $(selector);
        check(name + ' scrolls inside its card', pre && pre.scrollWidth > pre.clientWidth
          && getComputedStyle(pre).overflowX === 'auto',
        pre ? { scrollWidth: pre.scrollWidth, clientWidth: pre.clientWidth, overflowX: getComputedStyle(pre).overflowX } : 'missing');
      }
      const conversation = actions.activeConversation.value;
      conversation.runState = 'paused';
      conversation.pausedTask = { reason: 'budget_exhausted' };
      await until(() => $('[data-testid="timeline-resume"]'));
      await show($('[data-testid="timeline-resume"]'), 'Continue', 40);
      window.__e2eReplies.push({ content: 'The paused report review continued.' });
      const input = $('.composer-input');
      input.value = 'Review the Word report';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await wait(75);
      composer('.send-btn');
      $('.plus-btn').click();
      await until(() => $('.plus-menu'));
      const menu = $('.plus-menu');
      const menuRect = rect(menu);
      check('upload and folder menu fits the viewport', menuRect.x >= 0 && menuRect.y >= 0
        && menuRect.x + menuRect.width <= innerWidth, menuRect);
      for (const item of $$('.plus-menu .plus-item').slice(0, 2)) hit(item.textContent.trim(), item, 40);
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await vfs.write('/mnt/download/' + reportName, 'Demo layout fixture');
      await actions.refreshArtifacts();
    } else if (scene === 'send') {
      const input = $('.composer-input');
      input.value = 'Review the report outline';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      window.__e2eReplies.push((body, options) => new Promise((resolve, reject) => {
        sendRequest = body;
        options.signal.addEventListener('abort', () => reject(Object.assign(new Error('Stopped'), { name: 'AbortError' })), { once: true });
      }));
      await wait(75);
      composer('.send-btn');
    } else if (scene === 'stop') {
      await until(() => store.busy && sendRequest && $('.cancel-btn'));
      composer('.cancel-btn');
    } else if (scene === 'approval') {
      const conversation = actions.activeConversation.value;
      conversation.runState = 'idle';
      conversation.pausedTask = null;
      window.__e2eReplies.push((body, options) => new Promise((resolve, reject) => {
        options.signal.addEventListener('abort', () => reject(Object.assign(new Error('Stopped'), { name: 'AbortError' })));
      }));
      void actions.submit('Preview the report');
      await until(() => store.busy && $('.cancel-btn'));
      approvalDecision = approvals.requestTestPermission({
        policyKey: 'e2e:mobile-layout:preview',
        summary: ('Preview the Word report at ' + url + ' before saving.\n').repeat(16),
        detail: 'Document SHA-256: ' + digest,
      });
      await until(() => $('.approval-card'));
      const body = $('.approval-body');
      body.scrollTop = body.scrollHeight;
      check('approval details scroll internally', body.scrollTop > 0 && body.scrollWidth <= body.clientWidth,
        { scrollTop: body.scrollTop, scrollWidth: body.scrollWidth, clientWidth: body.clientWidth });
      composer('.cancel-btn');
      for (const button of $$('.approval-btn')) hit(button.textContent, button, 40);
    } else if (scene === 'sidebar') {
      if (store.pendingApproval) actions.denyApproval();
      if (store.busy) actions.cancelTask();
      await until(() => !store.busy && !store.cancelling);
      $('.nav-toggle').click();
      await wait(280);
      const title = $$('.recent-title').find((el) => el.textContent.startsWith('Demo:'));
      check('long recent title ellipsizes', title && title.scrollWidth > title.clientWidth
        && getComputedStyle(title).textOverflow === 'ellipsis',
      title ? { scrollWidth: title.scrollWidth, clientWidth: title.clientWidth } : 'missing');
      if (title) {
        const row = title.closest('.recent-row');
        const select = row.querySelector('.recent-item');
        const remove = row.querySelector('.recent-delete');
        hit('recent task Delete', remove, 44);
        check('recent task and Delete do not overlap', select.getBoundingClientRect().right < remove.getBoundingClientRect().left,
          { task: rect(select), remove: rect(remove) });
      }
    } else if (scene === 'artifacts') {
      actions.closeDrawers();
      await wait(280);
      $('.rail-toggle').click();
      await wait(280);
      const artifact = $$('.artifact-row').find((el) => el.textContent.includes(reportName));
      if (artifact) await show(artifact.querySelector('.artifact-download'), 'artifact Download', 40);
      else check('artifact Download', false, 'missing');
    } else if (scene === 'disclosures') {
      store.settingsOpen = true;
      await until(() => $('.settings-advanced'));
      const advanced = $('.settings-advanced');
      const field = $('#set-max-tokens');
      await show(advanced.querySelector('summary'), 'Advanced summary', innerWidth < 700 ? 36 : 0);
      await verifyDisclosure(advanced, field, 'Advanced', check);
      const catalogDetails = $('.official-catalog');
      await verifyDisclosure(catalogDetails, $('.official-catalog-body'), 'official catalog', check,
        () => !!$('.official-catalog .capability-item'));
      $('.settings-body').scrollTop = 0;
    } else if (scene === 'import-branches') {
      store.settingsOpen = false;
      const cancel = '[data-testid="capability-import-cancel"]';
      await actions.beginCapabilityImportFromBytes(new TextEncoder().encode('Plain text report note'), 'report-note.locus');
      await until(() => $('[data-testid="capability-import-diagnostics"]'));
      hit('unrecognized file Close', $(cancel));
      check('diagnostic does not offer Confirm', !$('[data-testid="capability-import-confirm"]'));
      $(cancel).click();
      await until(() => !store.capabilityImport);

      await actions.beginCapabilityImportFromBytes(packageBytes, 'layout-word-demo.locus');
      await until(() => $('.capability-import-dialog'));
      check('same version closes without offering Confirm', store.capabilityImport?.summary?.kind === 'same'
        && !$('[data-testid="capability-import-confirm"]'));
      hit('already installed Close', $(cancel));
      $(cancel).click();
      await until(() => !store.capabilityImport);

      store.capabilityImport = { commit: { id: 'layout-word-demo' }, connectStep: true };
      await until(() => $('[data-testid="capability-import-skip"]'));
      hit('connection step Skip', $('[data-testid="capability-import-skip"]'));
      hit('connection step Connect', $('[data-testid="capability-import-connect"]'));
      $('[data-testid="capability-import-skip"]').click();
      await until(() => !store.capabilityImport);

      store.capabilityImport = { commit: { id: 'layout-word-demo',
        enableError: ('The report outline could not be enabled. ' + digest + '\n').repeat(30) } };
      await until(() => $('[data-testid="capability-import-enable-error"]'));
      const body = $('.capability-import-content');
      body.scrollTop = body.scrollHeight;
      check('enable failure wraps and scrolls within the dialog', body.scrollTop > 0 && body.scrollWidth <= body.clientWidth,
        { scrollTop: body.scrollTop, scrollWidth: body.scrollWidth, clientWidth: body.clientWidth });
      hit('enable failure Close remains visible', $(cancel));
      body.scrollTop = 0;
    } else if (scene === 'file-delivery') {
      actions.closeDrawers();
      store.settingsOpen = false;
      if (store.capabilityImport) actions.cancelCapabilityImport();
      actions.newTask();
      const linked = '/mnt/download/report-outline.txt';
      const extra = '/mnt/download/report-notes.txt';
      const missing = '/mnt/download/report-review.txt';
      window.__e2eToolExecutor = async () => {
        await vfs.write(linked, 'A sample report outline');
        await vfs.write(extra, 'A sample note');
        return { success: true, exitCode: 0, output: 'Wrote the outline and notes.' };
      };
      window.__e2eReplies.push(
        { content: '\x60\x60\x60json\n{"tool":"bash","input":"printf demo"}\n\x60\x60\x60' },
        { content: 'Open the [outline](sandbox:' + linked + ') or the [review](sandbox:' + missing + ').' },
      );
      await actions.submit('Prepare a sample outline and notes');
      const missingCard = () => $('.file-card-missing');
      const files = () => $('[data-testid="task-output-files"]');
      await until(() => missingCard() && files() && $('.file-card[data-state="ok"]'));
      const card = $$('[data-state="ok"].file-card').find((el) => el.textContent.includes('report-outline.txt'));
      await show(card?.querySelector('button'), 'existing sandbox file card Download is reachable');
      check('missing sandbox link shows English copy without an action',
        missingCard().textContent.trim() === 'File not found: ' + missing && !missingCard().querySelector('button'));
      check('task output row lists new files once and uses English copy',
        files().querySelector('.task-files-label').textContent === 'Files created in this task'
        && files().textContent.includes('report-notes.txt') && !files().textContent.includes('report-outline.txt'));
    } else if (scene === 'model-errors') {
      await verifyModelErrors({ actions, store, check, until });
    }
    check('page has no horizontal overflow',
      document.documentElement.scrollWidth <= innerWidth && document.body.scrollWidth <= innerWidth,
      { document: document.documentElement.scrollWidth, body: document.body.scrollWidth, viewport: [innerWidth, innerHeight] });
    check('English display copy', !/\p{Script=Han}/u.test(document.body.innerText));
    return checks;
  };

  window.__mobileLayoutAfterTap = async (scene) => {
    await wait(280);
    if (scene === 'home') return store.sidebarDrawerOpen;
    if (scene === 'settings') {
      await until(() => !store.settingsOpen);
      return true;
    }
    if (scene === 'settings-done') {
      await until(() => !store.settingsOpen);
      const saved = await window.__locus.persistence().loadSettings();
      return saved.maxTokens === '128';
    }
    if (scene === 'import') return !store.capabilityImport;
    if (scene === 'import-confirm') {
      await until(() => !store.capabilityImport && store.capabilityPackages.packages.some(({ id }) => id === 'layout-word-demo'));
      return true;
    }
    if (scene === 'timeline') {
      await until(() => !store.busy && actions.activeConversation.value.items.some(({ content }) => content === 'The paused report review continued.'));
      const conversation = actions.activeConversation.value;
      return conversation.runState === 'idle' && !conversation.pausedTask;
    }
    if (scene === 'send') {
      await until(() => !!sendRequest);
      return store.busy && actions.activeConversation.value.items.some(({ kind, content }) => kind === 'user' && content === 'Review the report outline');
    }
    if (scene === 'stop') {
      await until(() => !store.busy && !store.cancelling);
      return actions.activeConversation.value.status === 'cancelled';
    }
    if (scene === 'artifacts') return true;
    if (scene === 'approval') return !store.pendingApproval && (await approvalDecision).outcome === 'deny';
    return false;
  };
})()
