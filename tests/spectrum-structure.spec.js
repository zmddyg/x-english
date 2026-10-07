const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const { mount, MANUAL_CONFIG, DEFAULT_CONFIG, DEFINITION, dialog, close, selectText, scrollPage, requests, requestCount } = require('./helpers');

const fixture = fs.readFileSync(path.join(__dirname, 'spectrum-split-fixture.html'), 'utf8');
const url = 'https://spectrum.ieee.org/fully-implantable-cochlear-implant?itm_source=homepage';
const advance = (page, milliseconds = 250) => page.clock.runFor(milliseconds);

async function center(page, id) {
  const y = await page.locator(`#${id}`).evaluate(node => {
    const rect = node.getBoundingClientRect();
    return Math.max(0, Math.round(scrollY + rect.top + rect.height / 2 - innerHeight * .45));
  });
  await scrollPage(page, y);
}

async function mountSplit(page, options = {}) {
  const { config = { ...MANUAL_CONFIG, spectrumEnabled: true }, beforeInject, ...rest } = options;
  await mount(page, { ...rest, fixture, url, config, beforeInject: async page => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    if (beforeInject) await beforeInject(page);
    await center(page, 'split-a');
    const now = new Date('2026-10-07T12:00:00Z');
    await page.clock.install({ time: new Date(now.getTime() - 60_000) });
    await page.clock.pauseAt(now);
  } });
}

async function lookup(page, term, id) {
  await center(page, id);
  await advance(page);
  const occurrence = await selectText(page, term, { selector: `#${id}` });
  await page.getByRole('button', { name: `查询选中的 ${term}`, exact: true }).tap();
  await advance(page);
  return occurrence;
}

test('split Spectrum SSR article without outer layout wrappers supports a paragraph lookup at the reported URL', async ({ page }) => {
  await mountSplit(page);
  await expect(page.locator('main,.current_post_content,.article_post--body-and-tags')).toHaveCount(0);
  const before = await page.locator('#split-body').innerHTML();
  const occurrence = await lookup(page, 'subcutaneous', 'split-a');
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  const calls = await requests(page);
  expect(calls).toHaveLength(1);
  expect(calls[0].input).toMatchObject({ task: 'define', term: 'subcutaneous', tweet: occurrence.text, start: occurrence.start, end: occurrence.end });
  expect(calls[0].input.tweet).not.toMatch(/circumspect|Excluded|judicious/);
  expect(await page.locator('#split-body').innerHTML()).toBe(before);
  await close(page);
  const linked = await lookup(page, 'published evidence', 'split-b');
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  expect((await requests(page))[1].input).toMatchObject({ task: 'define', term: 'published evidence', tweet: linked.text, start: linked.start, end: linked.end });
  await expect(page.locator('#split-b a')).toHaveAttribute('href', '/reference');
  expect(await page.locator('#split-body').innerHTML()).toBe(before);
});

test('the matching elid headline is manually readable while captions, advertisements and recommendations stay excluded', async ({ page }) => {
  await mountSplit(page);
  for (const id of ['split-caption', 'split-ad', 'split-ad-variant', 'split-related', 'split-other-title', 'split-other-body', 'split-author']) {
    const term = (await page.locator(`#${id}`).textContent()).trim().split(/\s+/)[0];
    await selectText(page, term, { selector: `#${id}` });
    await expect(page.getByRole('button', { name: /^查询选中的 / })).toHaveCount(0);
  }
  expect(await requestCount(page)).toBe(0);
  const occurrence = await lookup(page, 'judicious', 'split-title');
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  expect((await requests(page))[0].input).toMatchObject({ task: 'define', term: 'judicious', tweet: occurrence.text });
});

test('a Spectrum headline never triggers automatic screening on its own', async ({ page }) => {
  await mountSplit(page, { config: { ...DEFAULT_CONFIG, spectrumEnabled: true }, beforeInject: page => page.locator('.reading-content').evaluate(node => { node.style.marginTop = '150vh'; }) });
  await center(page, 'split-title');
  await advance(page, 10_000);
  expect(await requestCount(page)).toBe(0);
  await lookup(page, 'judicious', 'split-title');
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  expect((await requests(page)).map(call => call.input.task)).toEqual(['define']);
});

test('delayed visible Spectrum prose becomes readable without exposing the hidden container', async ({ page }) => {
  await mountSplit(page, { beforeInject: page => page.locator('.reading-content').evaluate(node => { node.style.visibility = 'hidden'; }) });
  await selectText(page, 'subcutaneous', { selector: '#split-a' });
  await expect(page.getByRole('button', { name: /^查询选中的 / })).toHaveCount(0);
  expect(await requestCount(page)).toBe(0);
  await page.locator('.reading-content').evaluate(node => { node.style.visibility = ''; });
  await advance(page, 500);
  await lookup(page, 'subcutaneous', 'split-a');
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  expect(await requestCount(page)).toBe(1);
});

test('mobile recommendation previews inserted after load do not become article passages', async ({ page }) => {
  await mountSplit(page);
  await page.evaluate(() => {
    const previews = document.createElement('div');
    // Public mobile Spectrum hydrates more body-description roots below the
    // current article. They contain previews, not the opened article's prose.
    previews.innerHTML = '<div class="infinite_scroll"><article elid="82001"><div class="js-listicle-body js-update-url"><div class="body-description"><p id="preview-a">PreviewExcluded recommends a different story.</p></div></div></article></div>' +
      '<div class="feature_post_full"><article elid="82002"><div class="js-listicle-body"><div class="body-description"><p id="preview-b">FeaturedExcluded promotes a subscription.</p></div></div></article></div>';
    document.querySelector('.article_column').append(previews);
  });
  await advance(page, 500);
  for (const id of ['preview-a', 'preview-b']) {
    const term = (await page.locator(`#${id}`).textContent()).split(' ')[0];
    await selectText(page, term, { selector: `#${id}` });
    await expect(page.getByRole('button', { name: /^查询选中的 / })).toHaveCount(0);
  }
  expect(await requestCount(page)).toBe(0);
  await lookup(page, 'subcutaneous', 'split-a');
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  expect((await requests(page))[0].input.tweet).not.toMatch(/PreviewExcluded|FeaturedExcluded/);
});

test('an elid change invalidates a selected Spectrum headline before the next scan', async ({ page }) => {
  await mountSplit(page);
  await center(page, 'split-title');
  await advance(page);
  await selectText(page, 'judicious', { selector: '#split-title' });
  await page.evaluate(() => {
    document.querySelector('#split-title').closest('article').setAttribute('elid', '99999');
    // Deliberately run the click in the same task, before MutationObserver or
    // the debounced discovery scan can replace the source table.
    document.querySelector('#xenglish-root').shadowRoot.querySelector('.launcher').click();
  });
  await advance(page, 500);
  expect(await requestCount(page)).toBe(0);
  await expect(dialog(page).locator('.entry-definition')).toHaveCount(0);
});

test('the semantic Spectrum body fallback still requires the saved site opt-in', async ({ page }) => {
  await mountSplit(page, { config: DEFAULT_CONFIG });
  await advance(page, 10_000);
  await lookup(page, 'subcutaneous', 'split-a');
  await expect(dialog(page).getByRole('button', { name: '启用 Spectrum 试用', exact: true })).toBeVisible();
  expect(await requestCount(page)).toBe(0);
});
