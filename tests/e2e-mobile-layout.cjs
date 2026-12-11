const fs = require('node:fs/promises');
const path = require('node:path');
const {
  closeChrome, connectToTarget, launchChrome, waitForCdp, waitForPageTarget,
  waitForRuntimeCondition,
} = require('./helpers/chrome.cjs');

const APP_URL = process.env.E2E_APP_URL || 'http://127.0.0.1:4173/?e2e=1';
const SHOT_DIR = process.env.LOCUS_MOBILE_SCREENSHOTS;
const VIEWPORTS = [[360, 800], [390, 844], [412, 915], [375, 667]];
const SCENES = ['home', 'settings', 'official-catalog', 'import', 'timeline', 'approval', 'sidebar', 'artifacts'];

async function evaluate(cdp, expression) {
  const result = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  }
  return result.result.value;
}

async function main() {
  const pageScript = await fs.readFile(path.join(__dirname, 'e2e-mobile-layout-page.js'), 'utf8');
  if (SHOT_DIR) await fs.mkdir(SHOT_DIR, { recursive: true });
  let failures = 0;
  for (const [width, height] of VIEWPORTS) {
    const viewport = width + "x" + height;
    const chrome = await launchChrome("about:blank", { label: "mobile layout Chrome " + viewport });
    let cdp;
    try {
      await waitForCdp(chrome);
      cdp = await connectToTarget(await waitForPageTarget(chrome, "about:blank"));
      await cdp.send("Page.enable");
      const version = await cdp.send("Browser.getVersion");
      console.log(viewport + " " + version.product);
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width, height, mobile: true, deviceScaleFactor: 1,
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
      await evaluate(cdp, pageScript);
      for (const scene of SCENES) {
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
          const target = { home: '.nav-toggle', settings: '[data-testid="settings-close"]',
            import: '[data-testid="capability-import-cancel"]', approval: '.approval-btn.deny' }[scene];
          if (target) {
            const point = await evaluate(cdp, `(() => {
              const r = document.querySelector(${JSON.stringify(target)}).getBoundingClientRect();
              return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
            })()`);
            await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
            await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
            const changed = await evaluate(cdp, 'window.__mobileLayoutAfterTap(' + JSON.stringify(scene) + ')');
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
