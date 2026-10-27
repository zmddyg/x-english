const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const { mount, MANUAL_CONFIG, launcher, dialog, requestCount, scrollPage } = require('./helpers');

// Original fixtures plus deliberately fixed native controls. In particular the
// Wiki footer here simulates an edge obstruction; this is not a live-site claim.
const sites = [
  { name: 'Wikipedia', fixture: 'wikipedia-fixture.html', url: 'https://en.wikipedia.org/wiki/Acoustic_discernment', config: 'wikipediaEnabled', paragraph: '#wiki-a', word: 'acoustic', top: 'header', topClass: 'header-container', bottom: 'footer', bottomClass: '', bottomId: 'footer' },
  { name: 'IEEE Spectrum', fixture: 'spectrum-fixture.html', url: 'https://spectrum.ieee.org/fixture', config: 'spectrumEnabled', paragraph: '#prose-a', word: 'comparison', top: 'div', topClass: 'rebelbar-wrapper_static', bottom: 'div', bottomClass: 'osano-cm-window__dialog', bottomId: 'fixture-cookie' }
];

async function wordPoint(page, site, word) {
  return page.locator(site.paragraph).evaluate((root, word) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const offset = node.data.indexOf(word);
      if (offset < 0) continue;
      const range = document.createRange(); range.setStart(node, offset); range.setEnd(node, offset + word.length);
      const rect = range.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    }
    throw new Error(`Missing fixture word: ${word}`);
  }, word);
}
async function placeWord(page, site, word, y) {
  const point = await wordPoint(page, site, word);
  const offset = await page.evaluate(() => scrollY);
  await scrollPage(page, offset + point.y - y);
  await page.waitForTimeout(250);
  return wordPoint(page, site, word);
}

for (const site of sites) test(`${site.name} clips picking at native edges and recovers after native dismissal`, async ({ page }) => {
  const fixture = fs.readFileSync(path.join(__dirname, site.fixture), 'utf8');
  await mount(page, { fixture, url: site.url, config: { ...MANUAL_CONFIG, [site.config]: true }, beforeInject: async page => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.evaluate(site => {
      document.querySelector(site.paragraph).style.marginTop = '1100px';
      document.body.style.paddingBottom = '1100px';
      window.__edgeClicks = { top: 0, bottom: 0 };
      for (const edge of ['top', 'bottom']) {
        const node = document.createElement(site[edge]);
        node.className = site[`${edge}Class`];
        if (edge === 'bottom') node.id = site.bottomId;
        node.style.cssText = `position:fixed;${edge}:0;left:0;width:100%;height:${edge === 'top' ? 55 : 273}px;z-index:1000;padding:0;border:0;background:#ddd`;
        const button = document.createElement('button'); button.id = `native-${edge}`;
        button.textContent = `Native ${edge}`;
        button.style.cssText = 'width:100%;height:100%;border:0;padding:0';
        button.addEventListener('click', () => { window.__edgeClicks[edge]++; if (edge === 'bottom') node.remove(); });
        node.append(button); document.body.append(node);
      }
    }, site);
    await placeWord(page, site, 'judicious', 260);
  } });
  const bottomEdge = await page.locator('#native-bottom').evaluate(node => node.getBoundingClientRect().top);
  expect((await launcher(page).boundingBox()).y + (await launcher(page).boundingBox()).height).toBeLessThanOrEqual(bottomEdge);
  await launcher(page).tap();
  expect(await requestCount(page)).toBe(0);
  const toolbar = dialog(page);
  const toolbarBox = await toolbar.boundingBox();
  expect(toolbarBox.y + toolbarBox.height).toBeLessThanOrEqual(bottomEdge);

  const visible = await wordPoint(page, site, 'judicious');
  await page.touchscreen.tap(visible.x, visible.y);
  await expect(dialog(page).locator('.entry-definition')).toBeVisible();
  const card = await dialog(page).boundingBox();
  expect(card.y).toBeGreaterThanOrEqual(55);
  expect(card.y + card.height).toBeLessThanOrEqual(bottomEdge);
  expect(await requestCount(page)).toBe(1);

  const top = await placeWord(page, site, site.word, 27);
  await page.touchscreen.tap(top.x, top.y);
  expect(await page.evaluate(() => window.__edgeClicks.top)).toBe(1);
  expect(await requestCount(page)).toBe(1);
  const bottom = await placeWord(page, site, site.word, bottomEdge + 125);
  await page.touchscreen.tap(bottom.x, bottom.y);
  expect(await page.evaluate(() => window.__edgeClicks.bottom)).toBe(1);
  expect(await requestCount(page)).toBe(1);
  await expect(page.locator('#native-bottom')).toHaveCount(0);
  await page.waitForTimeout(350);
  // Move the recovered word slightly if the inline toolbar occupies its old
  // coordinate; the native dismissal itself above always used the actual point.
  await placeWord(page, site, site.word, bottomEdge + 30);
  const recovered = await wordPoint(page, site, site.word);
  await page.touchscreen.tap(recovered.x, recovered.y);
  await expect(dialog(page).getByRole('heading', { name: site.word, exact: true })).toBeVisible();
  await expect.poll(() => requestCount(page)).toBe(2);
});
