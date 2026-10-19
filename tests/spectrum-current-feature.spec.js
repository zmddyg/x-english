const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const { mount, MANUAL_CONFIG, DEFINITION, launcher, dialog, close, pickWord, selectText, requests, requestCount } = require('./helpers');

const fixture = fs.readFileSync(path.join(__dirname, 'spectrum-current-feature-fixture.html'), 'utf8');
const url = 'https://spectrum.ieee.org/monazite-rare-earth?itm_source=homepage&itm_medium=hero&itm_campaign=hero-2026-10-19&itm_content=hero1';

test('the current feature article enters picking, keeps original link words and restores native links on exit', async ({ page }) => {
  await mount(page, { fixture, url, config: { ...MANUAL_CONFIG, spectrumEnabled: true }, beforeInject: async page => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.evaluate(() => {
      window.__featureClicks = 0;
      window.__featureLink = document.querySelector('#feature-link');
      window.__featureLink.addEventListener('click', event => { event.preventDefault(); window.__featureClicks += 1; });
    });
  } });
  const original = await page.locator('#feature-body').innerHTML();
  await launcher(page).tap();
  await expect(pickWord(page, 'published')).toBeVisible();
  expect(await requestCount(page)).toBe(0);
  await pickWord(page, 'published').tap();
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  expect((await requests(page))[0].input).toMatchObject({ task: 'define', term: 'published', tweet: 'A circumspect engineer compares the published evidence before choosing a practical design.', start: 36, end: 45 });
  expect(await page.evaluate(() => window.__featureClicks)).toBe(0);
  expect(await page.locator('#feature-body').innerHTML()).toBe(original);
  expect(await page.evaluate(() => document.querySelector('#feature-link') === window.__featureLink)).toBe(true);
  await close(page);
  await page.locator('#feature-link').click();
  expect(await page.evaluate(() => window.__featureClicks)).toBe(1);

  for (const [id, term] of [['feature-caption', 'CaptionExcluded'], ['feature-ad', 'AdvertisementExcluded'], ['feature-other-title', 'RecommendationExcluded'], ['feature-other-prose', 'PreviewExcluded']]) {
    await selectText(page, term, { selector: `#${id}` });
    await expect(page.getByRole('button', { name: /^查询选中的 / })).toHaveCount(0);
  }
  await page.locator('#feature-hidden').evaluate(node => {
    const range = document.createRange(); range.selectNodeContents(node);
    const selection = getSelection(); selection.removeAllRanges(); selection.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
  });
  await expect(page.getByRole('button', { name: /^查询选中的 / })).toHaveCount(0);
  expect(await requestCount(page)).toBe(1);
  await selectText(page, 'judicious', { selector: '#feature-title' });
  await page.getByRole('button', { name: '查询选中的 judicious', exact: true }).tap();
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  expect((await requests(page))[1].input).toMatchObject({ task: 'define', term: 'judicious', tweet: 'A judicious approach to mineral research' });
});
