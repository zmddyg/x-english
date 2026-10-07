const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const { mount, DEFAULT_CONFIG, MANUAL_CONFIG, launcher, dialog, close, pickWord, selectText, scrollPage, requests, requestCount, DEFINITION } = require('./helpers');

const fixture = fs.readFileSync(path.join(__dirname, 'wikipedia-main-fixture.html'), 'utf8');
const URL = 'https://en.wikipedia.org/wiki/Main_Page';
const CONFIG = { ...MANUAL_CONFIG, wikipediaEnabled: true };
const advance = (page, ms = 350) => page.clock.runFor(ms);
async function center(page, id) {
  const y = await page.locator(`#${id}`).evaluate(node => {
    const rect = node.getBoundingClientRect();
    return Math.max(0, scrollY + rect.top + rect.height / 2 - innerHeight * .4);
  });
  await scrollPage(page, y); await advance(page);
}
async function setup(page, options = {}) {
  const { config = CONFIG, beforeInject, ...rest } = options;
  await mount(page, { fixture, url: URL, ...rest, config, beforeInject: async page => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    if (beforeInject) await beforeInject(page);
    const now = new Date('2026-10-07T12:00:00Z');
    await page.clock.install({ time: new Date(now.getTime() - 60_000) });
    await page.clock.pauseAt(now);
  } });
  await center(page, 'home-featured');
}

for (const [skin, url] of [['Minerva', URL], ['Vector', URL], ['mobile hostname', URL.replace('en.wikipedia.org', 'en.m.wikipedia.org')]]) {
  test(`Main Page ${skin} can start picking and query a word in its original summary`, async ({ page }) => {
    await setup(page, { url, beforeInject: page => page.locator('body').evaluate((node, skin) => {
      if (skin === 'Vector') node.className = 'skin-vector ns-0 action-view page-Main_Page';
    }, skin) });
    const original = await page.locator('#home-featured').innerHTML();
    await launcher(page).tap(); await advance(page);
    await expect(dialog(page).locator('[data-wikipedia-toggle]')).toHaveCount(0);
    await pickWord(page, 'judicious').tap(); await advance(page);
    await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
    expect((await requests(page))[0].input).toMatchObject({ task: 'define', term: 'judicious', tweet: await page.locator('#home-featured').textContent() });
    expect(await page.locator('#home-featured').innerHTML()).toBe(original);
  });
}

test('Main Page editorial modules remain selectable while moving between summaries', async ({ page }) => {
  await setup(page);
  await launcher(page).tap(); await advance(page);
  for (const [id, word] of [['home-featured', 'judicious'], ['home-dyk', 'assiduous'], ['home-news', 'corroborating'], ['home-history', 'audacious'], ['home-list', 'disparate']]) {
    await center(page, id); await advance(page);
    await pickWord(page, word).tap(); await advance(page);
    await expect(dialog(page).getByRole('heading', { name: word, exact: true })).toBeVisible();
  }
  expect((await requests(page)).map(call => call.input.term)).toEqual(['judicious', 'assiduous', 'corroborating', 'audacious', 'disparate']);
});

test('Main Page prose links query in picking and navigate again after explicit exit', async ({ page }) => {
  await setup(page, { beforeInject: page => page.evaluate(() => {
    window.__homeLinkClicks = 0;
    document.querySelector('#home-prose-link').addEventListener('click', event => { event.preventDefault(); window.__homeLinkClicks += 1; });
  }) });
  await page.locator('#home-prose-link').click();
  expect(await page.evaluate(() => window.__homeLinkClicks)).toBe(1);
  await launcher(page).tap(); await advance(page);
  await pickWord(page, 'acoustic').tap(); await advance(page);
  expect((await requests(page))[0].input.term).toBe('acoustic');
  expect(await page.evaluate(() => window.__homeLinkClicks)).toBe(1);
  await close(page); await advance(page);
  await page.locator('#home-prose-link').click();
  expect(await page.evaluate(() => window.__homeLinkClicks)).toBe(2);
});

test('Main Page navigation, images, footers and tables never become reading text', async ({ page }) => {
  await setup(page);
  const ids = ['home-navigation', 'home-welcome', 'home-caption', 'home-recent', 'home-featured-footer', 'home-dyk-footer', 'home-news-footer', 'home-birthdays', 'home-list-footer', 'home-table', 'home-hidden', 'home-picture', 'home-other', 'home-sister'];
  for (const id of ids) {
    const term = (await page.locator(`#${id}`).textContent()).trim().split(/\s+/)[0];
    await selectText(page, term, { selector: `#${id}` });
    await expect(page.getByRole('button', { name: /^查询选中的 / }), id).toHaveCount(0);
  }
  expect(await requestCount(page)).toBe(0);
});

test('Main Page never automatically screens its summaries but deliberate lookup still works', async ({ page }) => {
  await setup(page, { config: { ...DEFAULT_CONFIG, wikipediaEnabled: true } });
  for (const id of ['home-featured', 'home-dyk', 'home-news']) {
    await center(page, id); await advance(page, 20_000);
  }
  expect(await requestCount(page)).toBe(0);
  await launcher(page).tap(); await advance(page);
  await pickWord(page, 'corroborating').tap(); await advance(page);
  expect((await requests(page)).map(call => call.input.task)).toEqual(['define']);
});

test('Main Page remains opt-in and enabling it does not automatically spend API requests', async ({ page }) => {
  await setup(page, { config: DEFAULT_CONFIG });
  await launcher(page).tap(); await advance(page);
  await dialog(page).locator('[data-wikipedia-toggle]').tap(); await advance(page, 20_000);
  expect(await requestCount(page)).toBe(0);
});
