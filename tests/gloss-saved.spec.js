const { test, expect } = require('@playwright/test');
const { MANUAL_CONFIG, DEFINITION, EXAMPLE, SENTENCE, mount, dialog, openLauncherMenu, selectText, requestCount, requests, close } = require('./helpers');

const SAVED_KEY = 'xenglish.saved.v1';
const config = { ...MANUAL_CONFIG, showPhonetic: false };
const help = page => dialog(page).locator('.gloss-help');
const word = (page, term) => dialog(page).getByRole('button', { name: `查看 ${term} 的词义提示`, exact: true });
const bookmark = (page, term, pressed = false) => help(page).getByRole('button', {
  name: `${pressed ? '取消收藏' : '收藏'}词内查询的 ${term}`, exact: true
});
const saved = page => page.evaluate(key => window.__gm.store()[key]?.entries || [], SAVED_KEY);
const result = { certainty: 'clear', chinese: '方法', definition: 'a particular way of doing something', partOfSpeech: 'noun' };

async function open(page) {
  await selectText(page, 'contrition');
  await page.getByRole('button', { name: '查询选中的 contrition', exact: true }).tap();
  await expect(dialog(page).locator('.entry-definition')).toBeVisible();
}

async function save(page, term) {
  await bookmark(page, term).tap();
  await expect(bookmark(page, term, true)).toHaveAttribute('aria-pressed', 'true');
}

test.beforeEach(async ({ page }) => { await page.emulateMedia({ reducedMotion: 'reduce' }); });

test('saving a repeated word captures the clicked definition occurrence and adds no inference or dictionary request', async ({ page }) => {
  const definition = 'A method can be refined without replacing the entire method.';
  await mount(page, { config: { ...config, showPhonetic: true }, responses: {
    define: { ...DEFINITION, definition }, gloss: { ...result, phonetic: '/invented/' }
  } });
  await open(page);
  await word(page, 'method').last().tap();
  await expect(bookmark(page, 'method')).toBeEnabled();
  await expect(help(page).locator('.gloss-help-meaning')).toHaveText('method · ' + result.definition);
  await expect(help(page).locator('.gloss-help-chinese')).toBeHidden();
  await expect(help(page).locator('.word-phonetic')).toContainText('/ˈmeθəd/');
  await expect(help(page).locator('.word-pos')).toHaveText('n.');
  const dictionaryBefore = await page.evaluate(() => window.__gm.dictionaryRequests.length);
  expect(await saved(page)).toEqual([]);
  await save(page, 'method');
  const [record] = await saved(page);
  expect(record).toMatchObject({ term: 'method', context: definition,
    start: definition.lastIndexOf('method'), end: definition.lastIndexOf('method') + 6,
    source: { kind: 'definition', parentTerm: 'contrition', site: 'x', url: 'https://x.com/alex/status/1001' },
    definition: { ...result, phonetic: '' }, note: '', mastered: false });
  expect(record.context).not.toBe(SENTENCE);
  expect((await requests(page)).map(call => call.input.task)).toEqual(['define', 'gloss']);
  expect(await page.evaluate(() => window.__gm.dictionaryRequests.length)).toBe(dictionaryBefore);
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await expect(help(page).locator('.gloss-word')).toHaveCount(0);
});

test('example word favorites retain the generated example as their context and stay independent of the parent bookmark', async ({ page }) => {
  await mount(page, { config, responses: { gloss: { ...result, chinese: '精心安排的', partOfSpeech: 'adjective' } } });
  await open(page);
  await dialog(page).getByRole('button', { name: '换个语境', exact: true }).tap();
  await expect(dialog(page).locator('.example-text')).toHaveText(EXAMPLE.example);
  await word(page, 'elaborate').tap();
  await save(page, 'elaborate');
  const entries = await saved(page);
  expect(entries).toHaveLength(1);
  expect(entries[0]).toMatchObject({ term: 'elaborate', context: EXAMPLE.example,
    start: EXAMPLE.example.indexOf('elaborate'), source: { kind: 'example', parentTerm: 'contrition' },
    definition: { partOfSpeech: 'adjective' } });
  await expect(dialog(page).getByRole('button', { name: '收藏这个用法', exact: true })).toHaveAttribute('aria-pressed', 'false');
  expect((await requests(page)).map(call => call.input.task)).toEqual(['define', 'example', 'gloss']);
});

test('legacy Chinese-only hints can be saved and reopened from cache without inventing English or POS', async ({ page }) => {
  await mount(page, { config, responses: { gloss: { certainty: 'clear', chinese: '真诚的' } } });
  await open(page);
  await word(page, 'Sincere').tap();
  await save(page, 'Sincere');
  expect((await saved(page))[0].definition).toMatchObject({ chinese: '真诚的', definition: '', partOfSpeech: '', phonetic: '' });
  await help(page).getByRole('button', { name: '收起词内提示', exact: true }).tap();
  await word(page, 'Sincere').tap();
  await expect(bookmark(page, 'Sincere', true)).toBeEnabled();
  expect(await requestCount(page)).toBe(2);
  await expect(help(page).locator('.word-metadata')).toHaveCount(0);
});

test('pending or failed hints cannot be saved, and a late old answer never exposes an old bookmark', async ({ page }) => {
  await mount(page, { config, autoRespond: false });
  await selectText(page, 'contrition');
  await page.getByRole('button', { name: '查询选中的 contrition', exact: true }).tap();
  await expect.poll(() => requestCount(page)).toBe(1);
  await page.evaluate(value => window.__gm.respond(0, value), DEFINITION);
  await expect(word(page, 'Sincere')).toBeVisible();
  await word(page, 'Sincere').tap();
  await expect.poll(() => requestCount(page)).toBe(2);
  await expect(help(page).locator('.gloss-bookmark')).toHaveCount(0);
  await word(page, 'regret').tap();
  await page.evaluate(value => window.__gm.respond(1, value), result);
  await expect.poll(() => requestCount(page)).toBe(3);
  await expect(help(page)).toContainText('regret · 查询中');
  await expect(help(page).locator('.gloss-bookmark')).toHaveCount(0);
  await page.evaluate(() => window.__gm.fail(2));
  await expect(help(page)).toContainText('连接失败');
  await expect(help(page).locator('.gloss-bookmark')).toHaveCount(0);
  expect(await saved(page)).toEqual([]);
});

test('storage failure keeps a gloss unsaved and reports a retryable error beside that hint', async ({ page }) => {
  await mount(page, { config, responses: { gloss: result }, beforeInject: async currentPage => {
    await currentPage.evaluate(key => {
      const original = window.GM.setValue;
      window.GM.setValue = (name, value) => name === key ? Promise.reject(new Error('fixture disk full')) : original(name, value);
    }, SAVED_KEY);
  } });
  await open(page);
  await word(page, 'Sincere').tap();
  await bookmark(page, 'Sincere').tap();
  await expect(help(page).locator('.gloss-bookmark-feedback.error')).toBeVisible();
  await expect(bookmark(page, 'Sincere')).toHaveAttribute('aria-pressed', 'false');
  expect(await saved(page)).toEqual([]);
  expect(await requestCount(page)).toBe(2);
});

test('a captured gloss save can finish after switching words without changing the new aid', async ({ page }) => {
  await mount(page, { config, responses: { gloss: result }, beforeInject: async currentPage => {
    await currentPage.evaluate(key => {
      const original = window.GM.setValue;
      window.GM.setValue = (name, value) => name === key ? new Promise(resolve => {
        window.__finishGlossSave = async () => { await original(name, value); resolve(); };
      }) : original(name, value);
    }, SAVED_KEY);
  } });
  await open(page);
  await word(page, 'Sincere').tap();
  await bookmark(page, 'Sincere').tap();
  await expect.poll(() => page.evaluate(() => typeof window.__finishGlossSave)).toBe('function');
  await word(page, 'regret').tap();
  await expect(bookmark(page, 'regret')).toBeEnabled();
  await page.evaluate(() => window.__finishGlossSave());
  await expect.poll(async () => (await saved(page)).length).toBe(1);
  expect((await saved(page))[0].term).toBe('Sincere');
  await expect(bookmark(page, 'regret')).toHaveAttribute('aria-pressed', 'false');
  await expect(help(page)).not.toContainText('已收藏');
});

test('removing and restoring a gloss bookmark preserves notes, mastery and original identity', async ({ page }) => {
  const time = 1700000000000;
  const record = { id: 'gloss-kept-record', term: 'Sincere', context: DEFINITION.definition, start: 0, end: 7,
    source: { site: 'x', url: 'https://x.com/alex/status/1001', title: 'Saved AI context', kind: 'definition', parentTerm: 'contrition' },
    definition: { certainty: 'clear', sense: '', definition: '', chinese: '真诚的', chineseNote: '', phonetic: '', partOfSpeech: 'adjective' },
    example: null, note: 'A personal learning note.', mastered: true, createdAt: time, updatedAt: time };
  await mount(page, { config, responses: { gloss: result }, beforeInject: currentPage => currentPage.evaluate(async ({ key, record }) => {
    await window.GM.setValue(key, { version: 1, entries: [record] });
  }, { key: SAVED_KEY, record }) });
  await open(page);
  await word(page, 'Sincere').tap();
  await expect(bookmark(page, 'Sincere', true)).toBeEnabled();
  record.note = 'A note updated from another reading tab.';
  record.mastered = false;
  await page.evaluate(async ({ key, record }) => {
    await window.GM.setValue(key, { version: 1, entries: [record] });
  }, { key: SAVED_KEY, record });
  await bookmark(page, 'Sincere', true).tap();
  await expect(bookmark(page, 'Sincere')).toBeEnabled();
  expect(await saved(page)).toEqual([]);
  await save(page, 'Sincere');
  expect(await saved(page)).toEqual([record]);
  expect(await requestCount(page)).toBe(2);
});

test('unknown hints discard invented meanings and POS when favorited', async ({ page }) => {
  await mount(page, { config, responses: { gloss: { certainty: 'unknown', chinese: '虚构词义', definition: 'invented', partOfSpeech: 'noun' } } });
  await open(page);
  await word(page, 'Sincere').tap();
  await save(page, 'Sincere');
  expect((await saved(page))[0].definition).toMatchObject({ certainty: 'unknown', partOfSpeech: '', phonetic: '', sense: '' });
  expect(JSON.stringify(await saved(page))).not.toMatch(/虚构词义|invented/);
});

test('an inflected gloss stores a checked headword while retaining the selected form and exact sentence', async ({ page }) => {
  const definition = 'A method that refines methods without replacing them.';
  await mount(page, { config, responses: { define: { ...DEFINITION, definition }, gloss: { ...result, lemma: 'method' } } });
  await open(page);
  await word(page, 'methods').tap();
  await save(page, 'methods');
  expect((await saved(page))[0]).toMatchObject({ term: 'methods', lemma: 'method', context: definition,
    start: definition.indexOf('methods'), end: definition.indexOf('methods') + 7,
    source: { kind: 'definition', parentTerm: 'contrition' }, definition: { partOfSpeech: 'noun' } });
  expect(await requestCount(page)).toBe(2);
});

test('saving an inflected gloss prepares exact headword IPA while library browsing adds no requests', async ({ page }) => {
  const definition = 'A method that refines methods without replacing them.';
  await mount(page, { config: { ...config, showPhonetic: true }, responses: {
    define: { ...DEFINITION, definition }, gloss: { ...result, lemma: 'method' }
  } });
  await open(page);
  await word(page, 'methods').tap();
  await expect(bookmark(page, 'methods')).toBeEnabled();
  await expect.poll(() => page.evaluate(() => window.__gm.store()['xenglish.pronunciation.v1']?.entries
    .find(value => value.word === 'methods')?.status)).toBe('missing');
  expect(await page.evaluate(() => window.__gm.dictionaryRequests.some(value => value.url.endsWith('/method')))).toBe(false);
  await save(page, 'methods');
  await expect.poll(() => page.evaluate(() => window.__gm.store()['xenglish.pronunciation.v1']?.entries
    .find(value => value.word === 'method')?.status)).toBe('found');
  expect((await saved(page))[0]).toMatchObject({ term: 'methods', lemma: 'method', definition: { phonetic: '' } });
  const dictionaryBefore = await page.evaluate(() => window.__gm.dictionaryRequests.length);
  expect(await requestCount(page)).toBe(2);
  await close(page);
  await openLauncherMenu(page);
  await page.getByRole('menuitem', { name: '收藏', exact: true }).tap();
  const savedRow = dialog(page).getByRole('button', { name: '查看收藏 methods', exact: true });
  await expect(savedRow.locator('.saved-row-head strong')).toHaveText('method');
  await expect(savedRow.locator('.word-phonetic')).toHaveText('/ˈmeθəd/');
  await expect(savedRow.locator('.saved-original-term')).toHaveText('原文：methods');
  expect(await page.evaluate(() => window.__gm.dictionaryRequests.length)).toBe(dictionaryBefore);
  expect(await requestCount(page)).toBe(2);
});

test('the one-line gloss and its bookmark remain reachable at 320 pixels without a nested card', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await mount(page, { config, responses: { gloss: { ...result, chinese: '与这个上下文相符的、简短而精确的解释' } } });
  await open(page);
  await word(page, 'something').tap();
  await expect(bookmark(page, 'something')).toBeEnabled();
  const box = await bookmark(page, 'something').boundingBox();
  expect(box.width).toBeGreaterThanOrEqual(44);
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(320);
  expect(await help(page).evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
  await save(page, 'something');
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await expect(dialog(page).getByRole('heading', { name: 'contrition', exact: true })).toBeVisible();
  await close(page);
});
