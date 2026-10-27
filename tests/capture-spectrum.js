const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { webkit, devices, expect } = require('@playwright/test');
const { MANUAL_CONFIG, mount, dialog, launcher, openHome, close, pickWord, selectText, scrollPage, requestCount } = require('./helpers');

const DEFINITION = {
  certainty: 'clear', sense: 'showing careful and sensible judgment',
  definition: 'Showing good judgment, especially when making a careful choice.',
  chinese: '判断审慎而明智的。', phonetic: '/dʒuːˈdɪʃəs/', partOfSpeech: 'adjective'
};

// Actual userscript on invented prose and a structure-only Spectrum fixture.
// These mock WebKit captures are not a live-site or physical-iPhone validation.
(async () => {
  const browser = await webkit.launch();
  const destination = path.join(__dirname, '..', 'artifacts', 'spectrum-pilot');
  const fixture = fs.readFileSync(path.join(__dirname, 'spectrum-fixture.html'), 'utf8');
  const source = fs.readFileSync(process.env.XENGLISH_TEST_SCRIPT || path.join(__dirname, '..', 'x-english.user.js'), 'utf8');
  fs.mkdirSync(destination, { recursive: true });
  const metadata = {
    renderer: 'WebKit', fixture: 'spectrum-fixture.html', responses: 'GM mocks only',
    externalNetwork: 'blocked; fixture origin fulfilled locally',
    sourceSHA256: crypto.createHash('sha256').update(source).digest('hex'),
    version: source.match(/^\/\/\s*@version\s+(\S+)/m)?.[1] || 'unknown',
    generatedAt: new Date().toISOString(), captures: []
  };
  try {
    for (const width of [390, 320]) {
      const context = await browser.newContext({ ...devices['iPhone 13'], viewport: { width, height: 844 }, reducedMotion: 'reduce' });
      // Page-specific fixture routing takes precedence; all other resources
      // remain blocked so this review cannot contact Spectrum or a provider.
      await context.route('**/*', route => route.abort());
      const page = await context.newPage();
      let baselineWidth = width;
      await mount(page, {
        fixture, url: 'https://spectrum.ieee.org/reading-pilot', config: MANUAL_CONFIG,
        responses: { define: DEFINITION },
        beforeInject: async page => {
          await page.locator('main').evaluate(node => { node.style.paddingTop = '240px'; });
          const y = await page.locator('#prose-a').evaluate(node => {
            const box = node.getBoundingClientRect();
            return Math.max(0, Math.round(scrollY + box.top + box.height / 2 - innerHeight * .45));
          });
          await scrollPage(page, y);
          baselineWidth = await page.evaluate(() => document.documentElement.scrollWidth);
        }
      });
      const capture = async name => {
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        const bounds = await dialog(page).boundingBox();
        if (!bounds || bounds.x < -1 || bounds.x + bounds.width > width + 1 || bounds.y < -1 || bounds.y + bounds.height > 845) {
          throw new Error(`${name}: dialog is outside the viewport: ${JSON.stringify(bounds)}`);
        }
        const overflow = await page.evaluate(() => ({
          documentWidth: document.documentElement.scrollWidth, viewportWidth: innerWidth,
          dialogWidth: document.querySelector('#xenglish-root').shadowRoot.querySelector('.sheet').scrollWidth,
          dialogClientWidth: document.querySelector('#xenglish-root').shadowRoot.querySelector('.sheet').clientWidth
        }));
        if (overflow.documentWidth > Math.max(overflow.viewportWidth, baselineWidth) + 1 || overflow.dialogWidth > overflow.dialogClientWidth + 1) {
          await page.screenshot({ path: path.join(destination, `${name}-failure.png`) });
          throw new Error(`${name}: added horizontal overflow: ${JSON.stringify({ ...overflow, baselineWidth })}`);
        }
        await page.screenshot({ path: path.join(destination, `${name}.png`) });
        metadata.captures.push({ name, viewport: { width, height: 844 }, dialog: bounds, overflow, baselineDocumentWidth: baselineWidth });
      };
      await launcher(page).tap();
      await expect(dialog(page).getByRole('button', { name: '启用 Spectrum 试用', exact: true })).toBeVisible();
      await capture(`spectrum-consent-${width}-light`);
      await page.emulateMedia({ colorScheme: 'dark' });
      await capture(`spectrum-consent-${width}-dark`);
      expect(await requestCount(page)).toBe(0);
      await page.emulateMedia({ colorScheme: 'light' });
      await dialog(page).getByRole('button', { name: '启用 Spectrum 试用', exact: true }).tap();
      // Enabling the pilot enters original-text picking. Reading controls are
      // reached explicitly through the launcher menu, rather than shown here.
      await expect(dialog(page)).toHaveClass(/inline-mode/);
      await expect(pickWord(page, 'judicious')).toBeVisible();
      expect(await requestCount(page)).toBe(0);
      await close(page);
      await openHome(page);
      await expect(dialog(page).getByRole('button', { name: '停用 Spectrum 试用', exact: true })).toBeVisible();
      await close(page);
      await selectText(page, 'judicious', { selector: '#prose-a' });
      await page.getByRole('button', { name: '查询选中的 judicious', exact: true }).tap();
      await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
      await capture(`spectrum-word-${width}-light`);
      await page.emulateMedia({ colorScheme: 'dark' });
      await capture(`spectrum-word-${width}-dark`);
      expect(await requestCount(page)).toBe(1);
      await context.close();
    }
    fs.writeFileSync(path.join(destination, 'preview-info.json'), `${JSON.stringify(metadata, null, 2)}\n`);
    console.log(`Saved ${metadata.captures.length} mock Spectrum WebKit captures to ${destination}`);
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
