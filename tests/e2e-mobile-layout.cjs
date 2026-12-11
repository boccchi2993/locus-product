const fs = require('node:fs/promises');
const path = require('node:path');
const {
  closeChrome, connectToTarget, launchChrome, waitForCdp, waitForPageTarget,
  waitForRuntimeCondition,
} = require('./helpers/chrome.cjs');

const APP_URL = process.env.E2E_APP_URL || 'http://127.0.0.1:4173/?e2e=1';
const SHOT_DIR = process.env.LOCUS_MOBILE_SCREENSHOTS;
const VIEWPORTS = [[360, 800], [390, 844], [412, 915], [375, 667], [1440, 900]];
const MOBILE_SCENES = ['home', 'settings', 'settings-done', 'official-catalog', 'import', 'import-confirm',
  'timeline', 'send', 'stop', 'approval', 'sidebar', 'artifacts'];
const BRANCH_SCENES = ['disclosures', 'import-branches', 'file-delivery'];
const TOUCH_TARGETS = {
  home: '.nav-toggle',
  settings: '[data-testid="settings-close"]',
  'settings-done': '[data-testid="settings-done"]',
  import: '[data-testid="capability-import-cancel"]',
  'import-confirm': '[data-testid="capability-import-confirm"]',
  timeline: '[data-testid="timeline-resume"]',
  send: '.send-btn',
  stop: '.cancel-btn',
  approval: '.approval-btn.deny',
  artifacts: '.artifact-download',
};

async function evaluate(cdp, expression) {
  const result = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  }
  return result.result.value;
}

async function downloadMatches(file) {
  for (let i = 0; i < 60; i++) {
    try {
      return await fs.readFile(file, 'utf8') === 'Demo layout fixture';
    } catch (error) {
      if (error.code !== 'ENOENT' && error.code !== 'EPERM') throw error;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
  return false;
}

async function main() {
  const { buildFixturePackage } = await import('./helpers/locus-fixtures.mjs');
  const packageBytes = await buildFixturePackage({
    id: 'layout-word-demo', version: '1.0.0', displayName: 'Layout Word Demo',
    skills: [{ id: 'layout-word-skill', displayName: 'Word Report Outline', body: '# Word report\n\nDraft an outline.\n' }],
  });
  const package64 = Buffer.from(packageBytes).toString('base64');
  const pageScript = await fs.readFile(path.join(__dirname, 'e2e-mobile-layout-page.js'), 'utf8');
  if (SHOT_DIR) await fs.mkdir(SHOT_DIR, { recursive: true });
  let failures = 0;
  for (const [width, height] of VIEWPORTS) {
    const viewport = width + "x" + height;
    const mobile = width < 700;
    const chrome = await launchChrome('about:blank', { label: 'layout Chrome ' + viewport });
    let cdp;
    let downloadPath;
    try {
      await waitForCdp(chrome);
      cdp = await connectToTarget(await waitForPageTarget(chrome, "about:blank"));
      await cdp.send("Page.enable");
      const version = await cdp.send("Browser.getVersion");
      console.log(viewport + " " + version.product);
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width, height, mobile, deviceScaleFactor: 1,
        screenOrientation: { type: 'portraitPrimary', angle: 0 },
      });
      await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
      await cdp.send('Page.navigate', { url: APP_URL });
      await waitForPageTarget(chrome, APP_URL);
      await waitForRuntimeCondition(cdp, '!!(window.__locus && document.querySelector(".starter-grid"))', {
        process: chrome, phase: 'mobile-layout-' + viewport, timeoutMs: 15000,
      });
      const actual = await evaluate(cdp, '[innerWidth, innerHeight, navigator.maxTouchPoints]');
      if (actual[0] !== width || actual[1] !== height || actual[2] < 1) {
        throw new Error('Wrong viewport or touch metrics for ' + viewport + ': ' + JSON.stringify(actual));
      }
      console.log('PASS ' + viewport + ' emulated viewport and touch ' + JSON.stringify(actual));
      downloadPath = path.join(chrome.profileDir, 'layout-downloads');
      await fs.mkdir(downloadPath);
      await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath });
      await evaluate(cdp, 'window.__layoutPackage64 = ' + JSON.stringify(package64));
      await evaluate(cdp, pageScript);
      const scenes = mobile ? [...MOBILE_SCENES] : ['import-confirm'];
      if (width === 375 || !mobile) scenes.push(...BRANCH_SCENES);
      if (width === 390) scenes.push('model-errors');
      for (const scene of scenes) {
        try {
          const checks = await evaluate(cdp, 'window.__mobileLayoutAudit(' + JSON.stringify(scene) + ')');
          for (const { name, ok, detail } of checks) {
            console.log((ok ? 'PASS ' : 'FAIL ') + viewport + ' ' + scene + ' ' + name + ' ' + JSON.stringify(detail ?? ''));
            if (!ok) failures++;
          }
          if (SHOT_DIR) {
            const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
            await fs.writeFile(path.join(SHOT_DIR, viewport + '-' + scene + '.png'), Buffer.from(data, 'base64'));
          }
          const target = TOUCH_TARGETS[scene];
          if (target) {
            const point = await evaluate(cdp, `(() => {
              const r = document.querySelector(${JSON.stringify(target)}).getBoundingClientRect();
              return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
            })()`);
            await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
            await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
            let changed = await evaluate(cdp, 'window.__mobileLayoutAfterTap(' + JSON.stringify(scene) + ')');
            if (scene === 'artifacts') {
              const name = await evaluate(cdp, 'window.__layoutReportName');
              changed = changed && await downloadMatches(path.join(downloadPath, name));
            }
            console.log((changed ? 'PASS ' : 'FAIL ') + viewport + ' ' + scene + ' real tap ' + target);
            if (!changed) failures++;
          }
        } catch (error) {
          console.error('FAIL ' + viewport + ' ' + scene + ' ' + (error.stack || error));
          failures++;
        }
      }
    } finally {
      cdp?.close();
      const cleanup = await closeChrome(chrome);
      if (!cleanup.exited || !cleanup.profileRemoved) throw new Error("Isolated Chrome cleanup failed: " + JSON.stringify(cleanup));
    }
  }
  console.log('Mobile layout: ' + failures + ' failure(s)');
  process.exitCode = failures ? 1 : 0;
}

main().catch((error) => {
  console.error(error.stack || error);
  process.exitCode = 1;
});
