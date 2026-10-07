const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { webkit, devices, expect } = require('@playwright/test');
const { MANUAL_CONFIG, mount, dialog, launcher, close, pickWord, openHome, scrollPage, requestCount } = require('./helpers');

const destination = path.join(__dirname, '..', 'artifacts', 'wikipedia-pilot');
const fixture = fs.readFileSync(path.join(__dirname, 'wikipedia-fixture.html'), 'utf8');
const sourcePath = process.env.XENGLISH_TEST_SCRIPT || path.join(__dirname, '..', 'x-english.user.js');
const source = fs.readFileSync(sourcePath, 'utf8');
const DEFINITION = { certainty: 'clear', sense: 'relating to sound', definition: 'Relating to sound or the way sound travels.',
  chinese: '声音的；声学的。', phonetic: '/əˈkuːstɪk/', partOfSpeech: 'adjective' };

// The production script, original fixture prose and GM mocks only. Shortened
// viewports reserve browser-chrome space; no iOS browser chrome is simulated.
(async () => {
  fs.mkdirSync(destination, { recursive: true });
  const snapshotPath = path.join(destination, '.userscript-snapshot.js');
  fs.writeFileSync(snapshotPath, source);
  process.env.XENGLISH_TEST_SCRIPT = snapshotPath;
  const metadata = {
    renderer: 'desktop WebKit', fixture: 'wikipedia-fixture.html', responses: 'GM mocks only',
    externalNetwork: 'blocked; fixture origin fulfilled locally', realDevice: false,
    sourceSHA256: crypto.createHash('sha256').update(source).digest('hex'),
    version: source.match(/^\/\/\s*@version\s+(\S+)/m)?.[1] || 'unknown',
    generatedAt: new Date().toISOString(),
    limitations: 'Static screenshots do not establish iPhone frame rate, system selection or actual Safari toolbar geometry. The height-560 cases test a shortened content viewport.',
    captures: []
  };
  const browser = await webkit.launch();
  try {
    for (const width of [390, 320]) for (const height of [700, 560]) for (const colorScheme of ['light', 'dark']) {
      const context = await browser.newContext({ ...devices['iPhone 13'], viewport: { width, height }, colorScheme, reducedMotion: 'reduce' });
      await context.route('**/*', route => route.abort());
      const page = await context.newPage();
      let baselineWidth;
      await mount(page, {
        fixture, url: 'https://en.wikipedia.org/wiki/Acoustic_discernment',
        config: { ...MANUAL_CONFIG, endpoint: 'https://open.bigmodel.cn/api/paas/v4/chat/completions', model: 'glm-4.7-flash', glmFastMode: true, glmRetrySeconds: 0 },
        responses: { define: DEFINITION },
        beforeInject: async page => {
          await page.locator('body > header').evaluate(node => { node.textContent = 'Wikipedia · 交互预览'; });
          // Hide diagnostic exclusion probes only for the picture; tests retain
          // every excluded element to check the actual discovery boundaries.
          await page.addStyleTag({ content: '.shortdescription,.hatnote,.infobox,.toc,figure,.thumb,.ambox,pre,.auxiliary,.navbox{display:none}' });
          const y = await page.locator('#wiki-a').evaluate(node => { const r = node.getBoundingClientRect(); return Math.max(0, Math.round(scrollY + r.top + r.height / 2 - innerHeight * .53)); });
          await scrollPage(page, y);
          baselineWidth = await page.evaluate(() => document.documentElement.scrollWidth);
        }
      });
      const capture = async (scene, sourceWord = false) => {
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        const state = await page.evaluate(() => {
          const root = document.querySelector('#xenglish-root').shadowRoot;
          const sheet = root.querySelector('.sheet');
          const rect = node => { const r = node.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom }; };
          const range = document.createRange(); const text = document.querySelector('#wiki-prose-link em').firstChild;
          range.selectNodeContents(text); const r = range.getBoundingClientRect();
          const dock = root.querySelector('.article-dock');
          return { viewport: { width: innerWidth, height: innerHeight }, visualViewport: { width: visualViewport.width, height: visualViewport.height },
            material: { background: getComputedStyle(sheet).backgroundColor, backdropFilter: getComputedStyle(sheet).backdropFilter || getComputedStyle(sheet).webkitBackdropFilter, supported: CSS.supports('backdrop-filter', 'blur(1px)') || CSS.supports('-webkit-backdrop-filter', 'blur(1px)') },
            dialog: rect(sheet), originalWord: { x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom },
            dock: rect(dock), documentWidth: document.documentElement.scrollWidth, dialogWidth: sheet.scrollWidth,
            dialogClientWidth: sheet.clientWidth, requests: window.__gm.requests.map(request => request.input.task) };
        });
        const name = `${scene}-${width}x${height}-${colorScheme}`;
        const box = state.dialog;
        expect(box.x, name).toBeGreaterThanOrEqual(-1); expect(box.y, name).toBeGreaterThanOrEqual(-1);
        expect(box.right, name).toBeLessThanOrEqual(width + 1); expect(box.bottom, name).toBeLessThanOrEqual(height + 1);
        expect(state.documentWidth, name).toBeLessThanOrEqual(Math.max(width, baselineWidth) + 1);
        expect(state.dialogWidth, name).toBeLessThanOrEqual(state.dialogClientWidth + 1);
        if (sourceWord) {
          const word = state.originalWord;
          expect(word.y, name).toBeGreaterThanOrEqual(0); expect(word.bottom, name).toBeLessThanOrEqual(height);
          expect(box.bottom <= word.y || box.y >= word.bottom, `${name}: card covers original word`).toBe(true);
          expect(state.dock.bottom, `${name}: dock leaves the content viewport`).toBeLessThanOrEqual(height + 1);
          expect(state.dock.y, `${name}: dock starts outside the viewport`).toBeGreaterThanOrEqual(0);
        }
        await page.screenshot({ path: path.join(destination, `${name}.png`) });
        metadata.captures.push({ name, baselineDocumentWidth: baselineWidth, ...state });
      };
      await launcher(page).tap();
      await expect(dialog(page).locator('[data-wikipedia-toggle]')).toHaveText('启用维基百科试用');
      await capture('wikipedia-enable');
      expect(await requestCount(page)).toBe(0);
      await dialog(page).locator('[data-wikipedia-toggle]').tap();
      await expect(dialog(page).locator('[data-wikipedia-toggle]')).toHaveText('停用维基百科试用');
      await close(page); await launcher(page).tap(); await pickWord(page, 'acoustic').tap();
      await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
      await capture('wikipedia-linked-word', true);
      expect(await requestCount(page)).toBe(1);
      await close(page); await openHome(page);
      const duration = page.getByLabel('连续重试时长', { exact: true });
      await expect(duration).toHaveValue('0'); await duration.scrollIntoViewIfNeeded();
      await capture('wikipedia-glm-continuous');
      expect(await requestCount(page)).toBe(1);
      await context.close();
    }
    fs.writeFileSync(path.join(destination, 'preview-info.json'), `${JSON.stringify(metadata, null, 2)}\n`);
    console.log(`Saved ${metadata.captures.length} mock Wikipedia WebKit captures to ${destination}`);
  } finally { await browser.close(); fs.rmSync(snapshotPath, { force: true }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
