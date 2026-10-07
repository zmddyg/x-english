const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const { MANUAL_CONFIG, DEFINITION, mount, launcher, dialog, close, pickWord, selectText, scrollPage, requests, requestCount } = require('./helpers');

const URL = 'https://spectrum.ieee.org/linked-prose';
const fixture = fs.readFileSync(path.join(__dirname, 'spectrum-fixture.html'), 'utf8');
const PROSE = 'Since the 1980s, cochlear implants have offered patients a different approach to hearing loss.';

async function setup(page, { automatic = false } = {}) {
  await mount(page, {
    fixture, url: URL, config: { ...MANUAL_CONFIG, automatic, spectrumEnabled: true },
    responses: { select: { items: [{ term: 'cochlear implants', sense: 'devices that support hearing', kind: 'phrase', scope: 'general', confidence: .98, value: 3, reason: 'A useful expression.' }] } },
    beforeInject: async page => {
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.locator('#prose-a').evaluate(paragraph => {
        paragraph.innerHTML = 'Since the 1980s, <a id="prose-link" href="/reference"><em>cochlear</em> implants</a> have offered patients a different approach to hearing loss.';
        paragraph.style.marginTop = '260px';
        // Observe page handlers without navigating our isolated mock away.
        window.__linkClicks = 0;
        paragraph.querySelector('a').addEventListener('click', event => { event.preventDefault(); window.__linkClicks += 1; });
        window.__linkNode = paragraph.querySelector('a');
        window.__proseHTML = paragraph.innerHTML;
      });
      const y = await page.locator('#prose-a').evaluate(node => scrollY + node.getBoundingClientRect().top - 260);
      await scrollPage(page, y);
    }
  });
}

async function pointFor(page, term) {
  // Native Range gives the true glyph location, including text split by <em>.
  await selectText(page, term, { selector: '#prose-a' });
  return page.evaluate(() => {
    const selection = getSelection();
    const rect = [...selection.getRangeAt(0).getClientRects()].find(rect => rect.width && rect.height);
    selection.removeAllRanges();
    document.dispatchEvent(new Event('selectionchange'));
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  });
}

async function disableHits(page) {
  await page.evaluate(() => {
    const style = document.createElement('style');
    style.textContent = '.inline-hit,.mark { pointer-events:none!important; }';
    document.querySelector('#xenglish-root').shadowRoot.append(style);
  });
}

test('Spectrum editorial link words become exact lookup targets only during picking and retain the original DOM', async ({ page }) => {
  await setup(page);
  await expect(pickWord(page, 'cochlear')).toHaveCount(0);
  await page.locator('#prose-link').click();
  expect(await page.evaluate(() => window.__linkClicks)).toBe(1);
  expect(await requestCount(page)).toBe(0);

  await launcher(page).tap();
  await pickWord(page, 'cochlear').tap();
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  expect((await requests(page))[0].input).toMatchObject({ task: 'define', tweet: PROSE, term: 'cochlear', start: 17, end: 25 });
  expect(await page.evaluate(() => ({ same: document.querySelector('#prose-link') === window.__linkNode,
    html: document.querySelector('#prose-a').innerHTML === window.__proseHTML, clicks: window.__linkClicks }))).toEqual({ same: true, html: true, clicks: 1 });
  await close(page);
  await page.locator('#prose-link').click();
  expect(await page.evaluate(() => window.__linkClicks)).toBe(2);
  expect(await requestCount(page)).toBe(1);
});

test('direct touch on an inline link looks up the touched occurrence and consumes its compatibility click', async ({ page }) => {
  await setup(page);
  await launcher(page).tap();
  await disableHits(page);
  await page.waitForTimeout(180);
  const point = await pointFor(page, 'cochlear');
  await page.touchscreen.tap(point.x, point.y);
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  await page.locator('#prose-link em').dispatchEvent('click', { detail: 1, clientX: point.x, clientY: point.y });
  expect((await requests(page)).map(call => call.input.term)).toEqual(['cochlear']);
  expect(await page.evaluate(() => window.__linkClicks)).toBe(0);
  expect(page.url()).toBe(URL);
});

test('a Spectrum phrase can span normal text, the complete editorial link, and normal text again', async ({ page }) => {
  await setup(page);
  await launcher(page).tap();
  await dialog(page).getByRole('button', { name: '选词组', exact: true }).tap();
  await pickWord(page, '1980s').tap();
  await pickWord(page, 'have').tap();
  await expect(dialog(page).locator('[data-picker-selection]')).toHaveText('1980s, cochlear implants have');
  expect(await requestCount(page)).toBe(0);
  await dialog(page).getByRole('button', { name: '查看词义', exact: true }).tap();
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  expect((await requests(page))[0].input).toMatchObject({ task: 'define', tweet: PROSE, term: '1980s, cochlear implants have', start: 10, end: 39 });
  expect(await page.evaluate(() => window.__linkClicks)).toBe(0);
});

for (const term of ['cochlear', '1980s, cochlear implants have']) {
  test(`native selection can query Spectrum ${term} with exact paragraph offsets`, async ({ page }) => {
    await setup(page);
    const occurrence = await selectText(page, term, { selector: '#prose-a' });
    await page.getByRole('button', { name: `查询选中的 ${term}`, exact: true }).tap();
    await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
    expect((await requests(page))[0].input).toMatchObject({ task: 'define', term, tweet: PROSE, start: occurrence.start, end: occurrence.end });
    expect(await page.evaluate(() => window.__linkClicks)).toBe(0);
  });
}

test('downloads, actions, URL text and controls inside a paragraph stay out of lookup selection', async ({ page }) => {
  await setup(page);
  await page.locator('#prose-a').evaluate(paragraph => {
    paragraph.innerHTML = 'Read <a href="/file.pdf" download>DownloadLabel</a> <a href="mailto:test@example.invalid">EmailLabel</a> <a href="/control" role="button">ActionLabel</a> <a href="/plain">https://example.invalid/path</a> <button>ButtonLabel</button> carefully.';
    paragraph.querySelector('[role="button"]').addEventListener('click', event => { event.preventDefault(); window.__actionClicks = 1; });
  });
  await page.waitForTimeout(250);
  for (const term of ['DownloadLabel', 'EmailLabel', 'ActionLabel', 'https://example.invalid/path', 'carefully']) {
    await selectText(page, term, { selector: '#prose-a' });
    await expect(page.getByRole('button', { name: /^查询选中的 / })).toHaveCount(term === 'carefully' ? 1 : 0);
  }
  // A skipped control inside a selected phrase must not silently change it.
  await selectText(page, 'ButtonLabel carefully', { selector: '#prose-a' });
  await expect(page.getByRole('button', { name: /^查询选中的 / })).toHaveCount(0);
  await page.evaluate(() => { getSelection().removeAllRanges(); document.dispatchEvent(new Event('selectionchange')); });
  await launcher(page).tap();
  for (const term of ['DownloadLabel', 'EmailLabel', 'ActionLabel', 'ButtonLabel']) await expect(pickWord(page, term)).toHaveCount(0);
  await expect(pickWord(page, 'carefully')).toBeVisible();
  await page.locator('#prose-a [role="button"]').click();
  expect(await page.evaluate(() => window.__actionClicks)).toBe(1);
  expect(await requestCount(page)).toBe(0);
});

test('automatic recommendations do not cover native links before a reading session begins', async ({ page }) => {
  await setup(page, { automatic: true });
  await expect.poll(() => requestCount(page)).toBe(1);
  expect((await requests(page))[0].input.task).toBe('select');
  await expect(page.locator('[data-xenglish-mark="cochlear implants"]')).toHaveCount(0);
  await page.locator('#prose-link').click();
  expect(await page.evaluate(() => window.__linkClicks)).toBe(1);
  expect(await requestCount(page)).toBe(1);
});
