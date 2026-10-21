const { test, expect } = require('@playwright/test');
const { mount, MANUAL_CONFIG, DEFINITION, dialog, selectText, close, openLauncherMenu, requestCount } = require('./helpers');

const SAVED_KEY = 'xenglish.saved.v1';
const IPA_KEY = 'xenglish.pronunciation.v1';
const saved = page => page.evaluate(key => window.__gm.store()[key]?.entries || [], SAVED_KEY);
const action = (page, name) => dialog(page).getByRole('button', { name, exact: true });
const definition = { ...DEFINITION, definition: 'To say something as a short joke.', partOfSpeech: 'verb' };
const context = 'The writer quipped while her friends listened.';

async function dictionaryFixture(page, { redirect = false, fail = false } = {}) {
  await page.evaluate(({ redirect, fail, savedKey }) => {
    const original = GM.xmlHttpRequest.bind(GM);
    GM.xmlHttpRequest = options => {
      if (options.method !== 'GET') return original(options);
      const word = decodeURIComponent(new URL(options.url).pathname.split('/').at(-1));
      if (word === 'quip') window.__headwordAfterSave = window.__gm.store()[savedKey]?.entries.some(entry => entry.term === 'quipped');
      const cambridge = options.url.startsWith('https://dictionary.cambridge.org/');
      let response;
      if (fail && word === 'quipped') response = { status: 503, responseText: '' };
      else if (cambridge && (word === 'quip' || (redirect && word === 'quipped'))) response = { status: 200, responseText:
        '<div class="dictionary" data-id="cald4"><div class="entry-body__el"><div class="pos-header dpos-h">'
        + '<span class="hw dhw">quip</span><span class="pos dpos">verb</span>'
        + '<span class="us dpron-i"><span class="ipa">kwɪp</span></span></div>'
        + '<div class="def ddef_d">to say something as a short joke</div></div></div>' };
      return original(response ? { ...options, onload: () => options.onload?.(response) } : options);
    };
  }, { redirect, fail, savedKey: SAVED_KEY });
}

async function library(page) {
  await openLauncherMenu(page);
  await page.getByRole('menuitem', { name: '收藏', exact: true }).tap();
  await expect(dialog(page).locator('.saved-library')).toBeVisible();
}

for (const hasProposal of [true, false]) {
  test(`explicit dictionary senses use the base form ${hasProposal ? 'from a checked proposal' : 'after bounded recovery'} and restore without new requests`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await mount(page, { config: { ...MANUAL_CONFIG, showPhonetic: false }, responses: {
      define: { ...definition, ...(hasProposal ? { lemma: 'quip' } : {}) },
    }, beforeInject: async current => {
      await current.locator('#tweet-a [data-testid="tweetText"]').evaluate((node, text) => { node.textContent = text; }, context);
      await dictionaryFixture(current);
    } });
    await selectText(page, 'quipped');
    await page.getByRole('button', { name: '查询选中的 quipped', exact: true }).tap();
    await expect(dialog(page).locator('.entry-definition')).toBeVisible();
    expect(await page.evaluate(() => window.__gm.dictionaryRequests.some(call => call.url.endsWith('/quip')))).toBe(false);
    const reference = dialog(page).locator('.dictionary-reference');
    await reference.locator('summary').tap();
    await expect(reference.locator('.dictionary-origin strong')).toHaveText('quip');
    await expect(reference.locator('.dictionary-senses')).toContainText('to say something as a short joke');
    await expect(reference.getByRole('link', { name: 'Cambridge Dictionary', exact: true })).toHaveAttribute('href', 'https://dictionary.cambridge.org/dictionary/english/quip');
    await expect(dialog(page).getByRole('heading', { name: 'quipped', exact: true })).toBeVisible();
    const calls = await page.evaluate(() => window.__gm.dictionaryRequests.length);
    await action(page, '设置').tap();
    await action(page, '取消').tap();
    await expect(reference.locator('.dictionary-origin strong')).toHaveText('quip');
    await expect(reference).toHaveAttribute('open', '');
    expect(await page.evaluate(() => window.__gm.dictionaryRequests.length)).toBe(calls);
    expect(await requestCount(page)).toBe(1);
    expect(await saved(page)).toHaveLength(0);
  });
}

for (const origin of ['page', 'gloss']) {
  test(`a deliberate ${origin} save recovers a missing base form with IPA off and no extra AI`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await mount(page, { config: { ...MANUAL_CONFIG, showPhonetic: false }, responses: {
      define: origin === 'page' ? definition : { ...DEFINITION, definition: context },
      gloss: { certainty: 'clear', definition: definition.definition, chinese: '说俏皮话', partOfSpeech: 'verb' },
    }, beforeInject: async current => {
      if (origin === 'page') await current.locator('#tweet-a [data-testid="tweetText"]').evaluate((node, text) => { node.textContent = text; }, context);
      await dictionaryFixture(current);
    } });
    const term = origin === 'page' ? 'quipped' : 'contrition';
    await selectText(page, term);
    await page.getByRole('button', { name: `查询选中的 ${term}`, exact: true }).tap();
    await expect(dialog(page).locator('.entry-definition')).toBeVisible();
    if (origin === 'gloss') await action(page, '查看 quipped 的词义提示').tap();
    await action(page, origin === 'page' ? '收藏这个用法' : '收藏词内查询的 quipped').tap();
    await expect.poll(async () => (await saved(page))[0]?.lemma).toBe('quip');
    const record = (await saved(page))[0];
    expect(record.term).toBe('quipped');
    expect(record.context.slice(record.start, record.end)).toBe('quipped');
    expect(await page.evaluate(() => window.__headwordAfterSave)).toBe(true);
    expect(await requestCount(page)).toBe(origin === 'page' ? 1 : 2);
    const calls = await page.evaluate(() => window.__gm.dictionaryRequests.length);
    await close(page); await library(page);
    const row = dialog(page).getByRole('button', { name: '查看收藏 quipped', exact: true });
    await expect(row.locator('strong')).toHaveText('quip');
    await expect(row.locator('.saved-original-term')).toHaveText('原文：quipped');
    expect(await page.evaluate(() => window.__gm.dictionaryRequests.length)).toBe(calls);
  });
}

for (const fail of [false, true]) {
  test(`explicit legacy repair ${fail ? 'keeps verified IPA and backs off on failure' : 'rechecks surface-equal lemmas without replacing original data'}`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const now = Date.now();
    const start = context.indexOf('quipped');
    const record = { id: 'saved-legacy-quipped', term: 'quipped', lemma: 'quipped', context, start, end: start + 7,
      source: { site: 'x', url: 'https://x.com/reader/status/42', title: 'A reading context' },
      definition: { ...definition, chineseNote: '', phonetic: '' }, example: null,
      note: 'Keep my note.', mastered: true, createdAt: now - 1000, updatedAt: now - 1000 };
    const reading = { word: 'quipped', status: 'found', provider: 'cambridge', checkedAt: now - 1000, expiresAt: now + 86400000,
      variants: [{ phonetic: '/kwɪpt/', dialect: 'US', partsOfSpeech: ['verb'] }] };
    await mount(page, { beforeInject: async current => {
      await current.evaluate(async ({ record, reading, savedKey, ipaKey }) => {
        await GM.setValue(savedKey, { version: 1, entries: [record] });
        await GM.setValue(ipaKey, { version: 1, entries: [reading] });
      }, { record, reading, savedKey: SAVED_KEY, ipaKey: IPA_KEY });
      await dictionaryFixture(current, { redirect: true, fail });
    } });
    await library(page);
    expect(await page.evaluate(() => window.__gm.dictionaryRequests.length)).toBe(0);
    await dialog(page).getByRole('button', { name: '查看收藏 quipped', exact: true }).tap();
    await action(page, '补全词形与音标').tap();
    if (!fail) {
      await expect(dialog(page).getByRole('heading', { name: 'quip', exact: true })).toBeVisible();
      await expect(dialog(page).locator('.word-phonetic')).toHaveText('/kwɪp/');
    } else {
      await expect.poll(() => page.evaluate(key => window.__gm.store()[key]?.entries.find(entry => entry.word === 'quipped')?.lemmaRetryAt || 0, IPA_KEY)).toBeGreaterThan(now);
      await expect(dialog(page).getByRole('heading', { name: 'quipped', exact: true })).toBeVisible();
      await expect(dialog(page).locator('.word-phonetic')).toHaveText('/kwɪpt/');
    }
    const updated = (await saved(page))[0];
    expect(updated.lemma).toBe(fail ? 'quipped' : 'quip');
    for (const key of ['id', 'term', 'context', 'start', 'end', 'note', 'mastered', 'createdAt']) expect(updated[key]).toEqual(record[key]);
    const preserved = await page.evaluate(key => window.__gm.store()[key].entries.find(entry => entry.word === 'quipped'), IPA_KEY);
    for (const key of ['checkedAt', 'expiresAt', 'provider', 'variants']) expect(preserved[key]).toEqual(reading[key]);
    expect(await requestCount(page)).toBe(0);
    if (fail) {
      const calls = await page.evaluate(() => window.__gm.dictionaryRequests.length);
      await action(page, '返回收藏').tap();
      await dialog(page).getByRole('button', { name: '查看收藏 quipped', exact: true }).tap();
      expect(await page.evaluate(() => window.__gm.dictionaryRequests.length)).toBe(calls);
    }
  });
}
