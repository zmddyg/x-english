const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { webkit, devices, expect } = require('@playwright/test');
const { mount, dialog, launcher, close, enterPicking, pickWord, selectText, MANUAL_CONFIG, DEFINITION, openHome } = require('./helpers');

// Render the installation script itself, on local mock content. No credentials,
// production X data, traces, or service traffic belong in these review assets.
const destination = path.join(__dirname, '..', 'artifacts', 'visual-review');
const source = fs.readFileSync(path.join(__dirname, '..', 'x-english.user.js'));
const report = { version: require('../package.json').version, renderer: 'WebKit',
  sourceSHA256: crypto.createHash('sha256').update(source).digest('hex'),
  source: 'Simulated post and responses; actual installation script',
  realAPIRequests: false, deviceCapture: false, captures: [] };
const settle = page => dialog(page).evaluate(async panel => {
  await Promise.allSettled(panel.getAnimations({ subtree: true }).map(animation => animation.finished));
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
});
async function shot(page, name) {
  await settle(page);
  const state = await dialog(page).evaluate(panel => {
    const rect = panel.getBoundingClientRect(); const body = panel.querySelector('.body');
    return { bounds: { x: rect.x, y: rect.y, right: rect.right, bottom: rect.bottom },
      viewport: { width: innerWidth, height: innerHeight },
      overflow: body.scrollWidth - body.clientWidth,
      activeAnimations: panel.getAnimations({ subtree: true }).filter(a => a.playState === 'running').length,
      requestTasks: window.__gm.requests.map(r => r.input.task) };
  });
  if (state.bounds.x < -1 || state.bounds.y < -1 || state.bounds.right > state.viewport.width + 1 ||
    state.bounds.bottom > state.viewport.height + 1 || state.overflow > 1 || state.activeAnimations) {
    throw new Error(`Invalid review frame ${name}: ${JSON.stringify(state)}`);
  }
  if (await page.locator('input[name="apiKey"]').evaluateAll(nodes => nodes.some(n => n.value))) {
    throw new Error('Settings preview has a nonempty credential field');
  }
  await page.screenshot({ path: path.join(destination, `${name}.png`) });
  report.captures.push({ name, ...state });
}
(async () => {
  fs.mkdirSync(destination, { recursive: true });
  const browser = await webkit.launch();
  try {
    for (const [width, height, colorScheme] of [[390, 844, 'light'], [390, 844, 'dark'], [320, 568, 'light'], [320, 568, 'dark'], [430, 844, 'light']]) {
      const context = await browser.newContext({ ...devices['iPhone 13'], viewport: { width, height }, deviceScaleFactor: 1,
        colorScheme, reducedMotion: 'no-preference' });
      const page = await context.newPage();
      const suffix = `${width}-${colorScheme}`;
      await mount(page, { config: MANUAL_CONFIG, responses: { define: { ...DEFINITION, phonetic: '/kənˈtrɪʃən/', partOfSpeech: 'noun' } },
        beforeInject: async page => {
          await page.locator('.lead-space').evaluate(node => { node.textContent = '界面预览 · 模拟正文与释义'; node.style.height = '72px'; });
        } });
      await enterPicking(page);
      await shot(page, `picker-${suffix}`);
      await pickWord(page, 'contrition').tap();
      await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
      await shot(page, `word-${suffix}`);
      await dialog(page).getByRole('button', { name: '查看中文', exact: true }).tap();
      await shot(page, `word-expanded-${suffix}`);
      await close(page);
      await openHome(page);
      await shot(page, `home-${suffix}`);
      await dialog(page).getByRole('button', { name: '设置', exact: true }).tap();
      await page.getByLabel('API Key', { exact: true }).fill('');
      await page.getByLabel('API Key', { exact: true }).evaluate(node => node.blur());
      await dialog(page).locator('.body').evaluate(node => { node.scrollTop = 0; });
      await shot(page, `settings-${suffix}`);
      await page.getByLabel('显示音标', { exact: true }).scrollIntoViewIfNeeded();
      await shot(page, `settings-display-${suffix}`);
      await close(page);
      await expect(dialog(page)).toBeHidden();
      await context.close();
    }
    for (const width of [320, 390]) {
      for (const colorScheme of ['light', 'dark']) {
        const context = await browser.newContext({ ...devices['iPhone 13'], viewport: { width, height: 844 }, deviceScaleFactor: 1, colorScheme, reducedMotion: 'reduce' });
        const page = await context.newPage();
        await mount(page, { config: MANUAL_CONFIG, responses: { define: { certainty: 'clear', sense: 'a small concession to appease criticism',
          definition: 'A small concession intended to make critics less dissatisfied.', chinese: '安抚批评者的小让步', partOfSpeech: 'phrase' } } });
        await selectText(page, 'a sop to his critics');
        await page.getByRole('button', { name: '查询选中的 a sop to his critics', exact: true }).tap();
        await expect(dialog(page).locator('.entry-definition')).toBeVisible();
        await shot(page, `phrase-${width}-${colorScheme}`);
        await context.close();
      }
    }
    fs.writeFileSync(path.join(destination, 'review-info.json'), `${JSON.stringify(report, null, 2)}\n`);
    console.log(`Saved ${report.captures.length} verified-bounds WebKit review frames.`);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
