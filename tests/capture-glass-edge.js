'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { chromium, webkit, devices, expect } = require('@playwright/test');
const { chromiumOptions } = require('../scripts/chromium-options');
const { mount, dialog, launcher, close, selectText, DEFINITION, MANUAL_CONFIG, openHome } = require('./helpers');

// Actual userscript rendering, with simulated X content and mocked responses.
// Baseline and current renders share fixtures, viewport, DPR, media and content.
// No production account, API traffic, credentials or physical-iPhone claim.
const destination = path.join(__dirname, '..', 'artifacts', 'glass-edge');
const installedScript = path.resolve(__dirname, '..', 'x-english.user.js');
const originalScriptOverride = process.env.XENGLISH_TEST_SCRIPT;
const baseline = process.env.XENGLISH_GLASS_BASELINE || path.resolve(__dirname, '..', '..', 'before.user.js');
const sha256 = value => crypto.createHash('sha256').update(value).digest('hex');
const renderers = (process.env.XENGLISH_GLASS_EDGE_RENDERERS || 'webkit,chromium').split(',').map(value => value.trim());
if (!renderers.length || renderers.some(value => !['webkit', 'chromium'].includes(value))) {
  throw new Error('XENGLISH_GLASS_EDGE_RENDERERS must contain webkit and/or chromium');
}
const safeLabel = label => {
  if (!/^[a-z0-9_-]+$/i.test(label)) throw new Error('Capture labels must use letters, digits, underscores or hyphens');
  return label;
};
const variants = originalScriptOverride ? [{ label: safeLabel(process.env.XENGLISH_GLASS_EDGE_LABEL || 'after'), path: path.resolve(originalScriptOverride) }]
  : [...(fs.existsSync(baseline) ? [{ label: 'before', path: path.resolve(baseline) }] : []), { label: 'after', path: installedScript }];
if (process.env.XENGLISH_GLASS_BASELINE && !fs.existsSync(baseline)) throw new Error(`Missing requested baseline: ${baseline}`);
for (const variant of variants) {
  variant.source = fs.readFileSync(variant.path);
  variant.sourceSHA256 = sha256(variant.source);
  variant.scriptVersion = variant.source.toString('utf8').match(/@version\s+(\S+)/)?.[1] || 'unknown';
}
const report = {
  version: require('../package.json').version,
  playwrightVersion: require('@playwright/test/package.json').version,
  source: 'Actual installation userscript on a simulated X post with a synthetic busy-color backdrop',
  fixtureSHA256: sha256(fs.readFileSync(path.join(__dirname, 'fixture.html'))),
  captureScriptSHA256: sha256(fs.readFileSync(__filename)),
  deviceCapture: false, realAPIRequests: false, responses: 'mocked',
  deviceScaleFactor: 1, reducedMotion: 'reduce',
  limitation: 'Desktop browser engines at mobile CSS sizes do not validate physical iPhone Safari compositing, native selection, or frame rate.',
  comparison: variants.length > 1 ? 'Same fixture, response, viewport, DPR and media for both source versions' : 'Single source capture; no baseline supplied',
  variants: variants.map(({ label, sourceSHA256, scriptVersion }) => ({ label, sourceSHA256, scriptVersion })),
  captures: []
};

const settle = page => dialog(page).evaluate(async panel => {
  await Promise.allSettled(panel.getAnimations({ subtree: true }).map(animation => animation.finished));
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
});

async function openComparisonHome(page) {
  // The fixed CI baseline predates the shared menu. Keep that compatibility
  // local to before/after captures; current-version tests use the real menu.
  if (await page.locator('#xenglish-root .launcher-menu').count()) await openHome(page);
  else await launcher(page).tap();
}

async function decorate(page) {
  await page.addStyleTag({ content: `
    body {
      background-color: #34618e;
      background-image:
        repeating-linear-gradient(118deg, transparent 0 19px, rgb(255 255 255 / 18%) 20px 21px, transparent 22px 44px),
        radial-gradient(ellipse at 14% 25%, #fba248 0%, rgb(251 162 72 / 0%) 38%),
        radial-gradient(ellipse at 88% 32%, #31d7d4 0%, rgb(49 215 212 / 0%) 35%),
        radial-gradient(ellipse at 50% 64%, #c157ae 0%, rgb(193 87 174 / 0%) 42%),
        linear-gradient(150deg, #263b62 0%, #674d93 37%, #236b80 66%, #172741 100%);
      background-attachment: fixed;
    }
    body > header { background: rgb(252 252 255 / 87%); color: #28314d; }
    article { background: rgb(248 250 255 / 79%); border-color: rgb(240 244 255 / 44%); }
    .lead-space { color: #fff; display: flex; align-items: flex-end; text-shadow: 0 1px 4px #14223b; }
    .filler { color: #edf3ff; }
    @media (prefers-color-scheme: dark) {
      body > header { background: rgb(18 24 42 / 86%); color: #f1f4ff; }
      article { background: rgb(20 25 44 / 79%); border-color: rgb(212 220 246 / 22%); }
      [data-testid="User-Name"], a { color: #c3cbdf; }
    }
  ` });
  await page.locator('.lead-space').evaluate(node => { node.textContent = '界面预览 · 模拟正文与释义'; });
}

async function shot(page, { variant, renderer, browserVersion, scenario, kind }) {
  await settle(page);
  const state = await dialog(page).evaluate(panel => {
    const rect = panel.getBoundingClientRect(); const body = panel.querySelector('.body');
    const surface = getComputedStyle(panel);
    const layer = pseudo => {
      const style = getComputedStyle(panel, pseudo);
      return { content: style.content, display: style.display, pointerEvents: style.pointerEvents, zIndex: style.zIndex };
    };
    return {
      bounds: { x: rect.x, y: rect.y, width: rect.width, height: rect.height, right: rect.right, bottom: rect.bottom },
      viewport: { width: innerWidth, height: innerHeight }, documentWidth: document.documentElement.scrollWidth,
      overflow: body.scrollWidth - body.clientWidth,
      backdrop: surface.backdropFilter || surface.webkitBackdropFilter || 'none',
      background: surface.backgroundColor, highlight: layer('::before'), readingPlane: layer('::after'),
      runningAnimations: panel.getAnimations({ subtree: true }).filter(animation => animation.playState === 'running').length,
      requestTasks: window.__gm.requests.map(request => request.input.task)
    };
  });
  if (state.bounds.x < -1 || state.bounds.y < -1 || state.bounds.right > state.viewport.width + 1 ||
      state.bounds.bottom > state.viewport.height + 1 || state.documentWidth > state.viewport.width || state.overflow > 1 || state.runningAnimations) {
    throw new Error(`Invalid ${variant.label}/${renderer}/${kind} review frame: ${JSON.stringify(state)}`);
  }
  if (JSON.stringify(state.requestTasks) !== JSON.stringify(['define'])) throw new Error(`Unexpected requests: ${JSON.stringify(state.requestTasks)}`);
  if (await page.getByLabel('API Key', { exact: true }).evaluateAll(nodes => nodes.some(node => node.value))) {
    throw new Error('Settings preview has a nonempty credential field');
  }
  const name = `${kind}-${scenario.width}x${scenario.height}-${scenario.colorScheme}`;
  const relativePath = `${variant.label}/${renderer}/${name}.png`;
  const target = path.join(destination, relativePath);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const screenshot = await page.screenshot({ path: target, scale: 'css' });
  report.captures.push({ file: relativePath, label: variant.label, renderer, browserVersion,
    sourceSHA256: variant.sourceSHA256, screenshotSHA256: sha256(screenshot), ...scenario, kind, ...state });
}

(async () => {
  fs.mkdirSync(destination, { recursive: true });
  const scenarios = [
    { width: 390, height: 844, colorScheme: 'light' },
    { width: 390, height: 844, colorScheme: 'dark' },
    { width: 320, height: 568, colorScheme: 'light' },
    { width: 320, height: 568, colorScheme: 'dark' }
  ];
  try {
    for (const renderer of renderers) {
      const engine = renderer === 'webkit' ? webkit : chromium;
      const browser = await engine.launch(renderer === 'chromium' ? chromiumOptions(chromium) : {});
      try {
        const browserVersion = browser.version();
        for (const variant of variants) {
          process.env.XENGLISH_TEST_SCRIPT = variant.path;
          for (const scenario of scenarios) {
            const context = await browser.newContext({ ...devices['iPhone 13'],
              viewport: { width: scenario.width, height: scenario.height }, deviceScaleFactor: 1,
              colorScheme: scenario.colorScheme, reducedMotion: 'reduce' });
            try {
              const page = await context.newPage();
              await mount(page, { config: MANUAL_CONFIG, beforeInject: decorate,
                responses: { define: { ...DEFINITION, phonetic: '/kənˈtrɪʃən/', partOfSpeech: 'noun' } } });
              await selectText(page, 'contrition');
              await page.getByRole('button', { name: '查询选中的 contrition', exact: true }).tap();
              await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
              const capture = kind => shot(page, { variant, renderer, browserVersion, scenario, kind });
              await capture('word');
              await dialog(page).getByRole('button', { name: '查看中文', exact: true }).tap();
              await expect(dialog(page).getByText(DEFINITION.chinese, { exact: true })).toBeVisible();
              await capture('word-expanded');
              await close(page);
              await expect(dialog(page)).toBeHidden();
              await openComparisonHome(page);
              await capture('home');
              await dialog(page).getByRole('button', { name: '设置', exact: true }).tap();
              await page.getByLabel('API Key', { exact: true }).fill('');
              await page.getByLabel('API Key', { exact: true }).evaluate(node => node.blur());
              await dialog(page).locator('.body').evaluate(node => { node.scrollTop = 0; });
              await capture('settings');
              await dialog(page).getByRole('button', { name: '关闭', exact: true }).tap();
              await expect(dialog(page)).toBeHidden();
              report.captures.at(-1).closeTapVerified = true;
            } finally { await context.close(); }
          }
        }
      } finally { await browser.close(); }
    }
    fs.writeFileSync(path.join(destination, 'manifest.json'), `${JSON.stringify(report, null, 2)}\n`);
    console.log(`Saved ${report.captures.length} actual-script glass-edge frames in ${destination}; all responses mocked.`);
  } finally {
    if (originalScriptOverride === undefined) delete process.env.XENGLISH_TEST_SCRIPT;
    else process.env.XENGLISH_TEST_SCRIPT = originalScriptOverride;
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
