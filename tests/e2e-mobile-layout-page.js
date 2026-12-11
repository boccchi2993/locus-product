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
    if (scene === 'settings') return !store.settingsOpen;
    if (scene === 'import') return !store.capabilityImport;
    if (scene === 'approval') return !store.pendingApproval && (await approvalDecision).outcome === 'deny';
    return false;
  };
})()
