const { test, expect } = require('@playwright/test');
const {
  CONFIG_KEY, MANUAL_CONFIG, SENTENCE, DEFINITION, EXAMPLE, ZERO,
  mount, inject, dialog, selectText, requestCount, requests, close, analyzeTweet, termButton
} = require('./helpers');

const CACHE_KEY = 'xenglish.cache.v1';
const REVISION = 'v0.11';
const store = page => page.evaluate(key => window.__gm.store()[key], CACHE_KEY);
const glossWord = (page, term) => dialog(page).getByRole('button', { name: `查看 ${term} 的简短中文提示`, exact: true });
async function lookup(page, term = 'contrition', options = {}) {
  await selectText(page, term, options);
  await page.getByRole('button', { name: `查询选中的 ${term}`, exact: true }).tap();
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
}
async function reload(page) {
  await page.reload();
  await inject(page);
}
function savedDefinition(text, savedAt = Date.now() - 10000) {
  return {
    key: JSON.stringify([REVISION, MANUAL_CONFIG.endpoint, MANUAL_CONFIG.model, null, 'define', { tweet: text, term: 'contrition' }]),
    savedAt, value: DEFINITION
  };
}

test.beforeEach(async ({ page }) => { await page.emulateMedia({ reducedMotion: 'reduce' }); });

test('definitions, examples and inline glosses survive immediate refresh without another request or stored API key', async ({ page }) => {
  await mount(page, { responses: { gloss: { certainty: 'clear', chinese: '真诚的' } } });
  await lookup(page);
  await glossWord(page, 'Sincere').tap();
  await expect(dialog(page).locator('.gloss-help')).toContainText('真诚的');
  await dialog(page).getByRole('button', { name: '换个语境', exact: true }).tap();
  await expect(dialog(page).locator('.example-text')).toHaveText(EXAMPLE.example);
  const saved = await store(page);
  expect(saved.version).toBe(REVISION);
  expect(saved.entries).toHaveLength(3);
  expect(JSON.stringify(saved)).not.toContain(MANUAL_CONFIG.apiKey);
  expect((await requests(page)).map(call => call.input.task)).toEqual(['define', 'gloss', 'example']);

  await reload(page);
  await lookup(page);
  await glossWord(page, 'Sincere').tap();
  await expect(dialog(page).locator('.gloss-help')).toContainText('真诚的');
  await dialog(page).getByRole('button', { name: '换个语境', exact: true }).tap();
  await expect(dialog(page).locator('.example-text')).toHaveText(EXAMPLE.example);
  expect(await requestCount(page)).toBe(0);
});

test('a recommendation and manual lookup reuse the same checked occurrence despite different sense hints', async ({ page }) => {
  await mount(page);
  await analyzeTweet(page);
  await termButton(page).tap();
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  expect((await requests(page)).map(call => call.input.task)).toEqual(['select', 'define']);
  await reload(page);
  await lookup(page);
  expect(await requestCount(page)).toBe(0);
  const definitionKey = (await store(page)).entries.map(entry => JSON.parse(entry.key)).find(parts => parts[4] === 'define');
  expect(definitionKey[5]).not.toHaveProperty('sense');
  expect(definitionKey[5]).toMatchObject({ tweet: SENTENCE, term: 'contrition', start: SENTENCE.indexOf('contrition') });
});

test('a successful empty selection is persisted and a refreshed check spends no request', async ({ page }) => {
  await mount(page, { responses: { select: { items: [] } } });
  await analyzeTweet(page);
  await expect(dialog(page).getByText(ZERO, { exact: true })).toBeVisible();
  expect((await store(page)).entries[0].value).toEqual({ items: [] });
  await reload(page);
  await analyzeTweet(page);
  await expect(dialog(page).getByText(ZERO, { exact: true })).toBeVisible();
  expect(await requestCount(page)).toBe(0);
});

test('different occurrences in one paragraph remain separate after refresh', async ({ page }) => {
  const text = 'His contrition seemed sincere. Her contrition seemed staged.';
  const replace = () => page.locator('#tweet-a [data-testid="tweetText"]').evaluate((node, text) => { node.textContent = text; }, text);
  await mount(page, { beforeInject: replace });
  await lookup(page);
  await close(page);
  await lookup(page, 'contrition', { last: true });
  expect(await requestCount(page)).toBe(2);
  expect((await store(page)).entries).toHaveLength(2);
  await page.reload();
  await replace();
  await inject(page);
  await lookup(page);
  await close(page);
  await lookup(page, 'contrition', { last: true });
  expect(await requestCount(page)).toBe(0);
});

for (const damage of ['expired', 'future', 'malformed result', 'old schema']) {
  test(`${damage} cache entries cannot bypass a fresh lookup`, async ({ page }) => {
    await mount(page);
    await lookup(page);
    await page.evaluate(async ({ key, damage }) => {
      const saved = window.__gm.store()[key];
      if (damage === 'expired') saved.entries[0].savedAt = Date.now() - 8 * 24 * 60 * 60 * 1000;
      if (damage === 'future') saved.entries[0].savedAt = Date.now() + 60 * 60 * 1000;
      if (damage === 'malformed result') saved.entries[0].value = { definition: 'MALFORMED CACHED ANSWER' };
      if (damage === 'old schema') saved.version = 'old-prompt';
      await window.GM.setValue(key, saved);
    }, { key: CACHE_KEY, damage });
    await reload(page);
    await lookup(page);
    expect(await requestCount(page)).toBe(1);
  });
}

test('the cache stays bounded and preserves valid unrelated entries during writes', async ({ page }) => {
  const entries = Array.from({ length: 400 }, (_, index) => savedDefinition(`${SENTENCE} Context ${index}.`, Date.now() - 100000 + index));
  await mount(page, { beforeInject: page => page.evaluate(async ({ key, entries, version }) => {
    await window.GM.setValue(key, { version, entries });
  }, { key: CACHE_KEY, entries, version: REVISION }) });
  await lookup(page);
  const saved = await store(page);
  expect(saved.entries).toHaveLength(400);
  expect(JSON.stringify(saved).length * 2).toBeLessThanOrEqual(2 * 1024 * 1024);
  expect(saved.entries.some(entry => entry.key.includes('Context 399.'))).toBe(true);
  expect(saved.entries.some(entry => entry.key.includes('Context 0.'))).toBe(false);
});

test('large contexts stay within the storage byte limit before the entry count is reached', async ({ page }) => {
  const text = `${SENTENCE} ${'A detailed discussion of the surrounding topic. '.repeat(180)}`;
  const entries = [];
  while (true) {
    const entry = savedDefinition(`${text} Source ${entries.length}.`, Date.now() - 100000 + entries.length);
    entry.value = { ...DEFINITION, chineseNote: '', phonetic: '', partOfSpeech: '' };
    entries.push(entry);
    if (JSON.stringify({ version: REVISION, entries }).length * 2 > 2 * 1024 * 1024) { entries.pop(); break; }
  }
  await mount(page, { beforeInject: async page => {
    await page.evaluate(async ({ key, entries, version }) => {
      await window.GM.setValue(key, { version, entries });
    }, { key: CACHE_KEY, entries, version: REVISION });
    await page.locator('#tweet-a [data-testid="tweetText"]').evaluate((node, text) => { node.textContent = text; }, text);
  } });
  await lookup(page);
  const saved = await store(page);
  expect(entries.length).toBeLessThan(400);
  expect(saved.entries.length).toBeLessThanOrEqual(entries.length);
  expect(JSON.stringify(saved).length * 2).toBeLessThanOrEqual(2 * 1024 * 1024);
  expect(saved.entries.some(entry => entry.key === entries[0].key)).toBe(false);
});

test('a write merges entries saved by another tab after this page loaded', async ({ page }) => {
  await mount(page);
  const other = savedDefinition(`${SENTENCE} Another tab.`);
  await page.evaluate(async ({ key, version, other }) => {
    await window.GM.setValue(key, { version, entries: [other] });
  }, { key: CACHE_KEY, version: REVISION, other });
  await lookup(page);
  const saved = await store(page);
  expect(saved.entries).toHaveLength(2);
  expect(saved.entries.some(entry => entry.key === other.key)).toBe(true);
});

test('changing service isolates cached answers and switching back reuses them', async ({ page }) => {
  await mount(page);
  await lookup(page);
  const switchModel = model => page.evaluate(async ({ key, model }) => {
    const config = window.__gm.store()[key];
    await window.GM.setValue(key, { ...config, model });
  }, { key: CONFIG_KEY, model });
  await switchModel('different-model');
  await reload(page);
  await lookup(page);
  expect(await requestCount(page)).toBe(1);
  await switchModel(MANUAL_CONFIG.model);
  await reload(page);
  await lookup(page);
  expect(await requestCount(page)).toBe(0);
  expect((await store(page)).entries).toHaveLength(2);
});

test('failed writes leave the lookup usable and retain its in-memory answer', async ({ page }) => {
  await mount(page, { beforeInject: page => page.evaluate(key => {
    const save = window.GM.setValue;
    window.GM.setValue = (name, value) => name === key ? Promise.reject(new Error('storage unavailable')) : save(name, value);
  }, CACHE_KEY) });
  await lookup(page);
  await close(page);
  await lookup(page);
  expect(await requestCount(page)).toBe(1);
  await expect(dialog(page).getByRole('alert')).toHaveCount(0);
});

test('an unresponsive cache read times out without blocking manual lookup indefinitely', async ({ page }) => {
  await mount(page, { beforeInject: page => page.evaluate(key => {
    const read = window.GM.getValue;
    window.GM.getValue = (name, fallback) => name === key ? new Promise(() => {}) : read(name, fallback);
  }, CACHE_KEY) });
  await selectText(page, 'contrition');
  await page.getByRole('button', { name: '查询选中的 contrition', exact: true }).tap();
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition, { timeout: 9000 });
  expect(await requestCount(page)).toBe(1);
  await expect(dialog(page).getByRole('alert')).toHaveCount(0);
});

test('failed provider requests are not persisted as successful answers', async ({ page }) => {
  await mount(page, { autoRespond: false });
  await selectText(page, 'contrition');
  await page.getByRole('button', { name: '查询选中的 contrition', exact: true }).tap();
  await expect.poll(() => requestCount(page)).toBe(1);
  await page.evaluate(() => window.__gm.respondRaw(0, { status: 429, responseText: '{}' }));
  await expect(dialog(page).getByRole('alert')).toContainText('上限');
  expect(await store(page)).toBeUndefined();
});
