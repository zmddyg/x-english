const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const {
  MANUAL_CONFIG, SENTENCE, DEFINITION, EXAMPLE, mount, inject, dialog,
  openLauncherMenu, openHome, selectText, scrollPage, requestCount, requests, close
} = require('./helpers');

const SAVED_KEY = 'xenglish.saved.v1';
const CACHE_KEY = 'xenglish.cache.v1';
const saved = page => page.evaluate(key => window.__gm.store()[key], SAVED_KEY);
const bookmark = (page, pressed = false) => dialog(page).getByRole('button', {
  name: pressed ? '取消收藏这个用法' : '收藏这个用法', exact: true
});
const row = (page, term = 'contrition') => dialog(page).getByRole('button', {
  name: `查看收藏 ${term}`, exact: true
});

function entry(overrides = {}) {
  const context = overrides.context || SENTENCE;
  const term = overrides.term || 'contrition';
  const start = overrides.start ?? context.indexOf(term);
  const time = Date.now() - 5000;
  return {
    id: 'test-record-1', term, context, start, end: start + term.length,
    source: { url: 'https://x.com/alex/status/1001', title: 'A reading context', site: 'x' },
    definition: { ...DEFINITION, chineseNote: '', phonetic: '', partOfSpeech: 'noun' },
    example: null, note: '', mastered: false, createdAt: time, updatedAt: time,
    ...overrides
  };
}

function backup(entries) {
  return { format: 'x-english-saved', version: 1, exportedAt: new Date().toISOString(), entries };
}

async function mountSaved(page, entries = [], options = {}) {
  const { beforeInject, ...rest } = options;
  await mount(page, { ...rest, beforeInject: async currentPage => {
    await currentPage.evaluate(async ({ key, entries }) => {
      await window.GM.setValue(key, { version: 1, entries });
    }, { key: SAVED_KEY, entries });
    if (beforeInject) await beforeInject(currentPage);
  } });
}

async function library(page) {
  if (await dialog(page).isVisible()) await close(page);
  await openLauncherMenu(page);
  // Complete the keyboard path that opened the menu, without a pointer
  // stability wait while the reloaded page's launcher geometry settles.
  const savedMenuItem = page.getByRole('menuitem', { name: '收藏', exact: true });
  await savedMenuItem.focus();
  await expect(savedMenuItem).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog(page).getByRole('heading', { name: '收藏', exact: true })).toBeVisible();
}

async function detail(page, term = 'contrition') {
  await row(page, term).first().tap();
  await expect(dialog(page).getByRole('heading', { name: term, exact: true })).toBeVisible();
}

async function lookup(page, term = 'contrition', options = {}) {
  const selection = await selectText(page, term, options);
  await page.getByRole('button', { name: `查询选中的 ${term}`, exact: true }).tap();
  await expect(dialog(page).locator('.entry-definition')).toBeVisible();
  return selection;
}

async function saveWord(page) {
  await bookmark(page).tap();
  await expect(bookmark(page, true)).toHaveAttribute('aria-pressed', 'true');
}

async function importBackup(page, value, name = 'reading-backup.json') {
  await dialog(page).getByLabel('导入收藏备份', { exact: true }).setInputFiles({
    name, mimeType: 'application/json', buffer: Buffer.from(typeof value === 'string' ? value : JSON.stringify(value))
  });
}

test.beforeEach(async ({ page }) => { await page.emulateMedia({ reducedMotion: 'reduce' }); });

test('querying does not auto-save; deliberate bookmark stores this occurrence without an extra request', async ({ page }) => {
  await mountSaved(page);
  const selection = await lookup(page);
  await expect(bookmark(page)).toHaveAttribute('aria-pressed', 'false');
  expect((await saved(page)).entries).toHaveLength(0);
  await saveWord(page);
  const value = await saved(page);
  expect(value.version).toBe(1);
  expect(value.entries).toHaveLength(1);
  expect(value.entries[0]).toMatchObject({ term: 'contrition', context: SENTENCE,
    start: selection.start, end: selection.end, definition: DEFINITION, mastered: false, note: '' });
  expect(value.entries[0].source.url).toBe('https://x.com/alex/status/1001');
  expect(value.entries[0].source.site).toBe('x');
  expect(JSON.stringify(value)).not.toContain(MANUAL_CONFIG.apiKey);
  expect((await requests(page)).map(call => call.input.task)).toEqual(['define']);
});

test('bookmarking changes its state without resizing the word card or moving its bottom anchor', async ({ page }) => {
  await mountSaved(page);
  await lookup(page);
  await expect(bookmark(page)).toBeEnabled();
  const settle = () => page.evaluate(() => new Promise(resolve => {
    requestAnimationFrame(() => requestAnimationFrame(resolve));
  }));
  await settle();
  const initial = await dialog(page).boundingBox();
  const unchanged = async () => {
    await settle();
    const current = await dialog(page).boundingBox();
    expect(Math.abs(current.width - initial.width)).toBeLessThanOrEqual(2);
    expect(Math.abs(current.height - initial.height)).toBeLessThanOrEqual(2);
    expect(Math.abs(current.y + current.height - initial.y - initial.height)).toBeLessThanOrEqual(2);
  };
  await saveWord(page);
  await unchanged();
  await bookmark(page, true).tap();
  await expect(bookmark(page)).toHaveAttribute('aria-pressed', 'false');
  await unchanged();
  expect((await requests(page)).map(call => call.input.task)).toEqual(['define']);
});

test('saving is offered only after a definition has arrived, never while its request is pending', async ({ page }) => {
  await mountSaved(page, [], { autoRespond: false });
  await selectText(page, 'contrition');
  await page.getByRole('button', { name: '查询选中的 contrition', exact: true }).tap();
  await expect.poll(() => requestCount(page)).toBe(1);
  await expect(bookmark(page)).toBeHidden();
  expect((await saved(page)).entries).toHaveLength(0);
  await page.evaluate(result => window.__gm.respond(0, result), DEFINITION);
  await expect(bookmark(page)).toBeVisible();
  await saveWord(page);
  expect(await requestCount(page)).toBe(1);
});

test('the same occurrence reopens as saved and a deliberate second tap removes it', async ({ page }) => {
  await mountSaved(page);
  await lookup(page);
  await saveWord(page);
  await close(page);
  await lookup(page);
  await expect(bookmark(page, true)).toHaveAttribute('aria-pressed', 'true');
  expect((await saved(page)).entries).toHaveLength(1);
  await bookmark(page, true).tap();
  await expect(bookmark(page)).toHaveAttribute('aria-pressed', 'false');
  expect((await saved(page)).entries).toHaveLength(0);
  expect(await requestCount(page)).toBe(1);
});

test('immediately restoring a word-card bookmark preserves its notes, example and saved identity', async ({ page }) => {
  const original = entry({ id: 'already-learned-word', note: 'A sincere admission rather than a polished apology.',
    mastered: true, example: EXAMPLE, createdAt: 1700000000000, updatedAt: 1700000001000 });
  await mountSaved(page, [original]);
  await lookup(page);
  await expect(bookmark(page, true)).toHaveAttribute('aria-pressed', 'true');
  await bookmark(page, true).tap();
  await expect(bookmark(page)).toHaveAttribute('aria-pressed', 'false');
  expect((await saved(page)).entries).toHaveLength(0);
  await saveWord(page);
  expect((await saved(page)).entries).toEqual([original]);
  expect((await requests(page)).map(call => call.input.task)).toEqual(['define']);
});

test('word-card bookmark removal and restore preserve notes and mastery updated by another tab', async ({ page }) => {
  const original = entry({ note: 'An earlier note.', mastered: false, example: EXAMPLE });
  await mountSaved(page, [original]);
  await lookup(page);
  await expect(bookmark(page, true)).toHaveAttribute('aria-pressed', 'true');
  const latest = { ...original, note: 'A newer note from another reading tab.', mastered: true,
    updatedAt: original.updatedAt + 1000 };
  await page.evaluate(({ key, record }) => GM.setValue(key, { version: 1, entries: [record] }),
    { key: SAVED_KEY, record: latest });
  await bookmark(page, true).tap();
  await expect(bookmark(page)).toHaveAttribute('aria-pressed', 'false');
  expect((await saved(page)).entries).toHaveLength(0);
  await saveWord(page);
  expect((await saved(page)).entries).toEqual([latest]);
  expect((await requests(page)).map(call => call.input.task)).toEqual(['define']);
});

test('two occurrences of the same word keep their own surrounding context and offsets', async ({ page }) => {
  const text = 'His contrition seemed sincere. Her contrition seemed staged.';
  await mountSaved(page, [], { beforeInject: currentPage => currentPage.locator('#tweet-a [data-testid="tweetText"]')
    .evaluate((node, value) => { node.textContent = value; }, text) });
  await lookup(page);
  await saveWord(page);
  await close(page);
  await lookup(page, 'contrition', { last: true });
  await saveWord(page);
  const entries = (await saved(page)).entries;
  expect(entries).toHaveLength(2);
  expect(new Set(entries.map(value => value.id)).size).toBe(2);
  expect(entries.map(value => value.start).sort((a, b) => a - b)).toEqual([text.indexOf('contrition'), text.lastIndexOf('contrition')]);
  expect(entries.every(value => value.context === text)).toBe(true);
  expect(await requestCount(page)).toBe(2);
});

test('saving rereads the latest collection so a word added by another tab is preserved', async ({ page }) => {
  await mountSaved(page);
  await lookup(page);
  const other = entry({ id: 'other-tab-record', term: 'apology', note: 'Added in another reading tab.' });
  await page.evaluate(async ({ key, value }) => {
    await window.GM.setValue(key, { version: 1, entries: [value] });
  }, { key: SAVED_KEY, value: other });
  await saveWord(page);
  const entries = (await saved(page)).entries;
  expect(entries).toHaveLength(2);
  expect(entries.find(record => record.id === other.id)).toEqual(other);
  expect(entries.some(record => record.term === 'contrition')).toBe(true);
  expect(await requestCount(page)).toBe(1);
});

test('an uncertain word can be saved for later with its uncertainty intact rather than an invented meaning', async ({ page }) => {
  await mountSaved(page, [], { responses: { define: { ...DEFINITION, certainty: 'unknown',
    phonetic: '/wrong/', partOfSpeech: 'noun', chineseNote: 'An unsupported guess.' } } });
  await lookup(page);
  await saveWord(page);
  const record = (await saved(page)).entries[0];
  expect(record.definition).toMatchObject({ certainty: 'unknown', sense: '', phonetic: '', partOfSpeech: '', chineseNote: '' });
  await library(page);
  await detail(page);
  await expect(dialog(page).getByText('The meaning is unclear from this context.', { exact: true })).toBeVisible();
  await expect(dialog(page).getByText('An unsupported guess.', { exact: true })).toHaveCount(0);
  expect(await requestCount(page)).toBe(1);
});

for (const [site, fixtureName, url, selector, option] of [
  ['spectrum', 'spectrum-fixture.html', 'https://spectrum.ieee.org/reading-pilot?itm_source=homepage', '#prose-a', 'spectrumEnabled'],
  ['wikipedia', 'wikipedia-fixture.html', 'https://en.wikipedia.org/wiki/Acoustic_discernment#Evidence', '#wiki-a', 'wikipediaEnabled']
]) {
  test(`${site} original-text selection saves its exact paragraph and a clean source link`, async ({ page }) => {
    await mountSaved(page, [], { fixture: fs.readFileSync(path.join(__dirname, fixtureName), 'utf8'), url,
      config: { ...MANUAL_CONFIG, [option]: true } });
    const y = await page.locator(selector).evaluate(node => {
      const box = node.getBoundingClientRect();
      return Math.max(0, Math.round(scrollY + box.top + box.height / 2 - innerHeight * .45));
    });
    await scrollPage(page, y);
    await lookup(page, 'judicious', { selector });
    await saveWord(page);
    const record = (await saved(page)).entries[0];
    expect(record.source).toMatchObject({ site, url: url.split(/[?#]/)[0] });
    expect(record.context.slice(record.start, record.end)).toBe('judicious');
    expect(record.context).toContain('A judicious');
    expect(record.context).not.toContain('[1]');
    await library(page);
    await detail(page, 'judicious');
    await expect(dialog(page).getByRole('link', { name: '打开原文', exact: true })).toHaveAttribute('href', url.split(/[?#]/)[0]);
    expect(await requestCount(page)).toBe(1);
  });
}

test('an already requested example is captured; bookmarking alone does not request an example', async ({ page }) => {
  await mountSaved(page);
  await lookup(page);
  await dialog(page).getByRole('button', { name: '换个语境', exact: true }).tap();
  await expect(dialog(page).locator('.example-text')).toHaveText(EXAMPLE.example);
  await saveWord(page);
  expect((await saved(page)).entries[0].example).toEqual(EXAMPLE);
  expect((await requests(page)).map(call => call.input.task)).toEqual(['define', 'example']);
});

test('saved snapshots remain readable after cache expiry and refresh without contacting any service', async ({ page }) => {
  await mountSaved(page);
  await lookup(page);
  await saveWord(page);
  const first = (await saved(page)).entries[0];
  await page.evaluate(async key => {
    const cache = window.__gm.store()[key];
    cache.entries.forEach(value => { value.savedAt = Date.now() - 9 * 86400000; });
    await window.GM.setValue(key, cache);
  }, CACHE_KEY);
  await page.reload();
  await inject(page);
  await library(page);
  await detail(page);
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  await dialog(page).getByRole('button', { name: '查看中文', exact: true }).tap();
  await expect(dialog(page).getByText(DEFINITION.chinese, { exact: true })).toBeVisible();
  expect((await saved(page)).entries[0]).toEqual(first);
  expect(await requestCount(page)).toBe(0);
});

test('bookmarked meanings are independent snapshots of the result cache', async ({ page }) => {
  await mountSaved(page);
  await lookup(page);
  await saveWord(page);
  await page.evaluate(async key => {
    const cache = window.__gm.store()[key];
    cache.entries.forEach(value => { value.value.definition = 'A different cached response.'; });
    await window.GM.setValue(key, cache);
  }, CACHE_KEY);
  await library(page);
  await detail(page);
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  await expect(dialog(page).getByText('A different cached response.', { exact: true })).toHaveCount(0);
  expect(await requestCount(page)).toBe(1);
});

test('the control-page collection entry works with no configured AI service', async ({ page }) => {
  await mountSaved(page, [entry()], { config: { ...MANUAL_CONFIG, apiKey: '' } });
  await openHome(page);
  await dialog(page).getByRole('button', { name: '查看收藏', exact: true }).tap();
  await expect(dialog(page).getByRole('heading', { name: '收藏', exact: true })).toBeVisible();
  await detail(page);
  await dialog(page).getByRole('button', { name: '查看中文', exact: true }).tap();
  await expect(dialog(page).getByText(DEFINITION.chinese, { exact: true })).toBeVisible();
  expect(await requestCount(page)).toBe(0);
});

test('a rejected bookmark write does not invent success or overwrite unrelated saved words', async ({ page }) => {
  const existing = entry({ id: 'other-word', term: 'apology' });
  await mountSaved(page, [existing], { beforeInject: currentPage => currentPage.evaluate(key => {
    const write = window.GM.setValue;
    window.__allowSavedWrite = false;
    window.GM.setValue = (name, value) => name === key && !window.__allowSavedWrite
      ? Promise.reject(new Error('mock saved write failure')) : write(name, value);
  }, SAVED_KEY) });
  await lookup(page);
  await bookmark(page).tap();
  await expect(bookmark(page)).toHaveAttribute('aria-pressed', 'false');
  await expect(bookmark(page)).toBeEnabled();
  expect((await saved(page)).entries).toEqual([existing]);
  await page.evaluate(() => { window.__allowSavedWrite = true; });
  await saveWord(page);
  expect((await saved(page)).entries).toHaveLength(2);
  expect(await requestCount(page)).toBe(1);
});

test('bookmark success waits for persistence, and closing its card does not cancel the requested save', async ({ page }) => {
  await mountSaved(page, [], { beforeInject: currentPage => currentPage.evaluate(key => {
    const write = window.GM.setValue;
    window.__finishBookmark = null;
    window.GM.setValue = (name, value) => name === key ? new Promise((resolve, reject) => {
      window.__finishBookmark = async () => { try { await write(name, value); resolve(); } catch (error) { reject(error); } };
    }) : write(name, value);
  }, SAVED_KEY) });
  await lookup(page);
  await bookmark(page).tap();
  await expect(bookmark(page)).toHaveAttribute('aria-pressed', 'false');
  await expect(bookmark(page)).toBeDisabled();
  expect((await saved(page)).entries).toHaveLength(0);
  await close(page);
  await page.evaluate(async () => window.__finishBookmark());
  await library(page);
  await expect(row(page)).toHaveCount(1);
  expect((await saved(page)).entries).toHaveLength(1);
  expect(await requestCount(page)).toBe(1);
});

test('a delayed save finishing after the next lookup does not mark the next word as saved', async ({ page }) => {
  await mountSaved(page, [], { beforeInject: currentPage => currentPage.evaluate(key => {
    const write = window.GM.setValue;
    window.GM.setValue = (name, value) => name === key ? new Promise((resolve, reject) => {
      window.__finishEarlierSave = async () => { try { await write(name, value); resolve(); } catch (error) { reject(error); } };
    }) : write(name, value);
  }, SAVED_KEY) });
  await lookup(page);
  await bookmark(page).tap();
  await expect(bookmark(page)).toBeDisabled();
  await close(page);
  await lookup(page, 'apology');
  await page.evaluate(async () => window.__finishEarlierSave());
  await expect(dialog(page).getByRole('heading', { name: 'apology', exact: true })).toBeVisible();
  await expect(bookmark(page)).toHaveAttribute('aria-pressed', 'false');
  await expect(bookmark(page, true)).toHaveCount(0);
  expect((await saved(page)).entries.map(record => record.term)).toEqual(['contrition']);
  expect(await requestCount(page)).toBe(2);
});

test('a failed initial collection read cannot erase previously saved data during a new bookmark', async ({ page }) => {
  const existing = entry({ id: 'prior-record', term: 'apology' });
  await mountSaved(page, [existing], { beforeInject: currentPage => currentPage.evaluate(key => {
    const read = window.GM.getValue;
    window.GM.getValue = (name, fallback) => name === key ? Promise.reject(new Error('mock saved read failure')) : read(name, fallback);
  }, SAVED_KEY) });
  await lookup(page);
  await bookmark(page).tap();
  await expect(bookmark(page)).toHaveAttribute('aria-pressed', 'false');
  await expect(bookmark(page)).toBeEnabled();
  expect((await saved(page)).entries).toEqual([existing]);
  expect(await requestCount(page)).toBe(1);
});

test('a collection read can be retried without resetting the original data or asking AI', async ({ page }) => {
  const original = entry({ note: 'Preserve me during a temporary storage error.' });
  await mountSaved(page, [original], { beforeInject: currentPage => currentPage.evaluate(key => {
    const read = window.GM.getValue;
    window.__allowSavedRead = false;
    window.GM.getValue = (name, fallback) => name === key && !window.__allowSavedRead
      ? Promise.reject(new Error('mock saved read failure')) : read(name, fallback);
  }, SAVED_KEY) });
  await library(page);
  await expect(dialog(page).getByRole('button', { name: '重新读取收藏', exact: true })).toBeVisible();
  expect((await saved(page)).entries).toEqual([original]);
  await page.evaluate(() => { window.__allowSavedRead = true; });
  await dialog(page).getByRole('button', { name: '重新读取收藏', exact: true }).tap();
  await expect(row(page)).toHaveCount(1);
  await detail(page);
  await expect(dialog(page).getByLabel('我的笔记', { exact: true })).toHaveValue(original.note);
  expect(await requestCount(page)).toBe(0);
});

test('search covers meanings and notes, and learning status filters without a model request', async ({ page }) => {
  const first = entry({ note: 'Remember sincere remorse' });
  const second = entry({ id: 'test-record-2', term: 'apology', mastered: true,
    definition: { ...entry().definition, chinese: '道歉', definition: 'An expression of regret.' } });
  await mountSaved(page, [first, second]);
  await library(page);
  await expect(row(page)).toHaveCount(1);
  await expect(row(page, 'apology')).toHaveCount(1);
  await dialog(page).getByLabel('搜索收藏', { exact: true }).fill('SINCERE REMORSE');
  await expect(row(page)).toHaveCount(1);
  await expect(row(page, 'apology')).toHaveCount(0);
  await dialog(page).getByLabel('搜索收藏', { exact: true }).fill('道歉');
  await expect(row(page, 'apology')).toHaveCount(1);
  await dialog(page).getByLabel('搜索收藏', { exact: true }).fill('');
  await dialog(page).getByLabel('收藏状态', { exact: true }).selectOption('learning');
  await expect(row(page)).toHaveCount(1);
  await expect(row(page, 'apology')).toHaveCount(0);
  await dialog(page).getByLabel('收藏状态', { exact: true }).selectOption('mastered');
  await expect(row(page)).toHaveCount(0);
  await expect(row(page, 'apology')).toHaveCount(1);
  expect(await requestCount(page)).toBe(0);
});

test('notes save explicitly and persist through reopening and refresh', async ({ page }) => {
  await mountSaved(page, [entry()]);
  await library(page);
  await detail(page);
  const notes = dialog(page).getByLabel('我的笔记', { exact: true });
  await notes.fill('真诚认错；想起那封道歉信。');
  expect((await saved(page)).entries[0].note).toBe('');
  await dialog(page).getByRole('button', { name: '保存笔记', exact: true }).tap();
  await expect.poll(async () => (await saved(page)).entries[0].note).toBe('真诚认错；想起那封道歉信。');
  await page.reload();
  await inject(page);
  await library(page);
  await detail(page);
  await expect(dialog(page).getByLabel('我的笔记', { exact: true })).toHaveValue('真诚认错；想起那封道歉信。');
  expect(await requestCount(page)).toBe(0);
});

test('familiarity changes the local learning filter and can be reversed without AI', async ({ page }) => {
  await mountSaved(page, [entry()]);
  await library(page);
  await detail(page);
  await dialog(page).getByRole('button', { name: '标记熟悉', exact: true }).tap();
  await expect.poll(async () => (await saved(page)).entries[0].mastered).toBe(true);
  await expect(dialog(page).getByRole('button', { name: '继续巩固', exact: true })).toBeVisible();
  await library(page);
  await dialog(page).getByLabel('收藏状态', { exact: true }).selectOption('learning');
  await expect(row(page)).toHaveCount(0);
  await dialog(page).getByLabel('收藏状态', { exact: true }).selectOption('mastered');
  await detail(page);
  await dialog(page).getByRole('button', { name: '继续巩固', exact: true }).tap();
  await expect.poll(async () => (await saved(page)).entries[0].mastered).toBe(false);
  expect(await requestCount(page)).toBe(0);
});

test('recall mode preserves the original context but conceals meanings until deliberate reveal', async ({ page }) => {
  await mountSaved(page, [entry()]);
  await library(page);
  await dialog(page).getByRole('button', { name: '回想模式', exact: true }).tap();
  await detail(page);
  await expect(dialog(page).getByText(SENTENCE, { exact: true })).toBeVisible();
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeHidden();
  await expect(dialog(page).getByText(DEFINITION.chinese, { exact: true })).toBeHidden();
  await dialog(page).getByRole('button', { name: '显示释义', exact: true }).tap();
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  await expect(dialog(page).getByText(DEFINITION.chinese, { exact: true })).toBeHidden();
  await dialog(page).getByRole('button', { name: '查看中文', exact: true }).tap();
  await expect(dialog(page).getByText(DEFINITION.chinese, { exact: true })).toBeVisible();
  expect(await requestCount(page)).toBe(0);
});

test('saved browsing keeps English visible and reveals each Chinese aid deliberately', async ({ page }) => {
  const legacy = entry({ id: 'legacy-gloss', term: 'legacy', context: 'A legacy use.', start: 2,
    source: { ...entry().source, kind: 'definition', parentTerm: 'contrition' },
    definition: { ...entry().definition, definition: '', chinese: '保留的旧释义' } });
  await mountSaved(page, [entry({ example: EXAMPLE }), legacy]);
  await library(page);
  await expect(dialog(page).locator('.saved-row-meaning')).toHaveText(DEFINITION.definition);
  await expect(dialog(page).getByText(DEFINITION.chinese, { exact: true })).toHaveCount(0);
  await detail(page);
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  await expect(dialog(page).getByText(EXAMPLE.example, { exact: true })).toBeVisible();
  await expect(dialog(page).getByText(DEFINITION.chinese, { exact: true })).toBeHidden();
  await expect(dialog(page).getByText(EXAMPLE.chinese, { exact: true })).toBeHidden();
  await dialog(page).getByRole('button', { name: '查看例句中文', exact: true }).tap();
  await expect(dialog(page).getByText(EXAMPLE.chinese, { exact: true })).toBeVisible();
  await expect(dialog(page).getByText(DEFINITION.chinese, { exact: true })).toBeHidden();
  await dialog(page).getByRole('button', { name: '返回收藏', exact: true }).tap();
  await expect(row(page, 'legacy').locator('.saved-row-meaning')).toHaveCount(0);
  await expect(row(page, 'legacy').locator('.saved-context')).toContainText(legacy.context);
  await detail(page, 'legacy');
  await expect(dialog(page).getByText(legacy.definition.chinese, { exact: true })).toBeHidden();
  await dialog(page).getByRole('button', { name: '查看中文', exact: true }).tap();
  await expect(dialog(page).getByText(legacy.definition.chinese, { exact: true })).toBeVisible();
  expect(await requestCount(page)).toBe(0);
});

test('continuous recall saves notes before advancing, stays on write failure, and ends beyond the first page', async ({ page }) => {
  const entries = Array.from({ length: 53 }, (_, index) => entry({
    id: `recall-${index}`, term: `word${index}`, context: `Use word${index} here.`, start: 4,
    createdAt: 100000 - index, updatedAt: 100000 - index,
  }));
  await mountSaved(page, entries, { beforeInject: async currentPage => {
    await currentPage.evaluate(key => {
      const write = window.GM.setValue;
      window.__allowRecallWrite = false;
      window.GM.setValue = (name, value) => name === key && !window.__allowRecallWrite
        ? Promise.reject(new Error('mock failure')) : write(name, value);
    }, SAVED_KEY);
  } });
  await library(page);
  await dialog(page).getByLabel('收藏状态', { exact: true }).selectOption('learning');
  await dialog(page).getByRole('button', { name: '回想模式', exact: true }).tap();
  await detail(page, 'word49');
  await dialog(page).getByRole('button', { name: '显示释义', exact: true }).tap();
  await dialog(page).getByLabel('我的笔记', { exact: true }).fill('Keep this distinction.');
  await dialog(page).getByRole('button', { name: '保存笔记并继续', exact: true }).tap();
  await expect(dialog(page).getByRole('alert')).toBeVisible();
  await expect(dialog(page).getByRole('heading', { name: 'word49', exact: true })).toBeVisible();
  await expect(dialog(page).getByLabel('我的笔记', { exact: true })).toHaveValue('Keep this distinction.');
  await page.evaluate(async key => {
    window.__allowRecallWrite = true;
    const store = window.__gm.store()[key];
    store.entries = store.entries.filter(item => item.id !== 'recall-50');
    store.entries.find(item => item.id === 'recall-51').mastered = true;
    await window.GM.setValue(key, store);
  }, SAVED_KEY);
  await dialog(page).getByRole('button', { name: '保存笔记并继续', exact: true }).tap();
  await expect(dialog(page).getByRole('heading', { name: 'word52', exact: true })).toBeVisible();
  expect((await saved(page)).entries.find(item => item.id === 'recall-49').note).toBe('Keep this distinction.');
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeHidden();
  await dialog(page).getByRole('button', { name: '下一条', exact: true }).tap();
  await expect(dialog(page).getByText('这一轮已看完。', { exact: true })).toBeVisible();
  await dialog(page).getByRole('button', { name: '显示释义', exact: true }).tap();
  const finalNote = dialog(page).getByLabel('我的笔记', { exact: true });
  await finalNote.fill('Remember the final context.');
  await page.evaluate(() => { window.__allowRecallWrite = false; });
  const finishReturn = dialog(page).getByRole('button', { name: '保存笔记并返回收藏', exact: true });
  await finishReturn.tap();
  await expect(dialog(page).getByRole('heading', { name: 'word52', exact: true })).toBeVisible();
  await expect(finalNote).toHaveValue('Remember the final context.');
  await expect(finalNote).toBeEnabled();
  await expect(finishReturn).toBeEnabled();
  await page.evaluate(() => { window.__allowRecallWrite = true; });
  await finishReturn.tap();
  expect((await saved(page)).entries.find(item => item.id === 'recall-52').note).toBe('Remember the final context.');
  await expect(dialog(page).getByRole('heading', { name: '收藏', exact: true })).toBeVisible();
  await expect(row(page, 'word52')).toBeFocused();
  await expect(row(page, 'word52')).toBeInViewport();
  expect(await requestCount(page)).toBe(0);
});

test('removing a collection entry can be undone with its notes and original timestamps intact', async ({ page }) => {
  const original = entry({ note: 'Keep this personal note.', mastered: true, example: EXAMPLE });
  await mountSaved(page, [original]);
  await library(page);
  await detail(page);
  const latest = { ...original, note: 'Updated in another reading tab.', mastered: false,
    updatedAt: original.updatedAt + 1000 };
  await page.evaluate(async ({ key, latest }) => {
    await window.GM.setValue(key, { version: 1, entries: [latest] });
  }, { key: SAVED_KEY, latest });
  await dialog(page).getByRole('button', { name: '移除收藏', exact: true }).tap();
  await expect.poll(async () => (await saved(page)).entries.length).toBe(0);
  await dialog(page).getByRole('button', { name: '撤销移除', exact: true }).tap();
  await expect.poll(async () => (await saved(page)).entries.length).toBe(1);
  const restored = (await saved(page)).entries[0];
  expect(restored).toMatchObject({ id: latest.id, term: latest.term, note: latest.note,
    mastered: latest.mastered, createdAt: latest.createdAt, updatedAt: latest.updatedAt, example: EXAMPLE });
  expect(await requestCount(page)).toBe(0);
});

test('backup exports the complete collection and no credentials, not only the visible search result', async ({ page }) => {
  const entries = [entry(), entry({ id: 'second', term: 'apology', note: 'Keep me too.' })];
  await mountSaved(page, entries);
  await library(page);
  await dialog(page).getByLabel('搜索收藏', { exact: true }).fill('contrition');
  const downloadEvent = page.waitForEvent('download');
  await dialog(page).getByRole('button', { name: '导出备份', exact: true }).tap();
  const download = await downloadEvent;
  expect(download.suggestedFilename()).toMatch(/\.json$/);
  const text = fs.readFileSync(await download.path(), 'utf8');
  const value = JSON.parse(text);
  expect(value).toMatchObject({ format: 'x-english-saved', version: 1 });
  expect(value.entries).toHaveLength(2);
  expect(value.entries.map(record => record.term).sort()).toEqual(['apology', 'contrition']);
  expect(Number.isFinite(Date.parse(value.exportedAt))).toBe(true);
  expect(text).not.toContain(MANUAL_CONFIG.apiKey);
  expect(text).not.toContain(MANUAL_CONFIG.endpoint);
  expect(await requestCount(page)).toBe(0);
});

test('import merges distinct entries and repeated imports remain deduplicated', async ({ page }) => {
  const first = entry();
  const second = entry({ id: 'import-record', term: 'apology', note: 'Imported note.' });
  await mountSaved(page, [first]);
  await library(page);
  await importBackup(page, backup([first, second]));
  await expect(row(page, 'apology')).toHaveCount(1);
  await importBackup(page, backup([first, second]));
  await expect.poll(async () => (await saved(page)).entries.length).toBe(2);
  await expect(row(page)).toHaveCount(1);
  await expect(row(page, 'apology')).toHaveCount(1);
  expect((await saved(page)).entries.find(value => value.id === 'import-record').note).toBe('Imported note.');
  expect(await requestCount(page)).toBe(0);
});

for (const [label, payload] of [
  ['invalid JSON', '{this is not JSON}'],
  ['another file format', { ...backup([entry()]), format: 'unrelated-backup' }],
  ['one malformed record among valid entries', backup([entry({ id: 'could-import', term: 'apology' }), entry({ id: 'bad-record', end: 999999 })])]
]) {
  test(`${label} is rejected atomically and leaves the existing collection unchanged`, async ({ page }) => {
    const original = entry();
    await mountSaved(page, [original]);
    await library(page);
    await importBackup(page, payload);
    await expect(dialog(page).getByRole('alert')).toBeVisible();
    expect((await saved(page)).entries).toEqual([original]);
    await expect(row(page)).toHaveCount(1);
    await expect(row(page, 'apology')).toHaveCount(0);
    expect(await requestCount(page)).toBe(0);
  });
}

test('a too-large backup cannot consume the collection storage or replace existing words', async ({ page }) => {
  const original = entry();
  await mountSaved(page, [original]);
  await library(page);
  await importBackup(page, ' '.repeat(4 * 1024 * 1024 + 1));
  await expect(dialog(page).getByRole('alert')).toBeVisible();
  expect((await saved(page)).entries).toEqual([original]);
  expect(await requestCount(page)).toBe(0);
});

test('imported text remains plain text and invalid source links cannot execute navigation', async ({ page }) => {
  const hostile = '<img src=x onerror="window.__savedExecuted=true">';
  const record = entry({ source: { ...entry().source, title: hostile }, note: hostile,
    definition: { ...entry().definition, definition: hostile } });
  await mountSaved(page);
  await library(page);
  await importBackup(page, backup([record]));
  await detail(page);
  await expect(dialog(page).getByText(hostile, { exact: true }).first()).toBeVisible();
  await expect(dialog(page).locator('img, script, iframe')).toHaveCount(0);
  expect(await page.evaluate(() => Boolean(window.__savedExecuted))).toBe(false);
  const link = dialog(page).getByRole('link', { name: '打开原文', exact: true });
  await expect(link).toHaveAttribute('href', 'https://x.com/alex/status/1001');
  await expect(link).toHaveAttribute('rel', /noopener/);
  await library(page);
  await importBackup(page, backup([entry({ id: 'unsafe-source', term: 'apology',
    source: { ...entry().source, url: 'javascript:window.__savedExecuted=true' } })]));
  await expect(dialog(page).getByRole('alert')).toBeVisible();
  expect((await saved(page)).entries).toHaveLength(1);
  expect(await requestCount(page)).toBe(0);
});

test('saved reading remains usable in a short 320px dark viewport with long content', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 480 });
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  const context = `${SENTENCE} ${'A much longer context preserves its source meaning. '.repeat(60)}`;
  await mountSaved(page, [entry({ context, note: 'A useful note. '.repeat(20) })]);
  await library(page);
  await detail(page);
  const dimensions = await dialog(page).evaluate(node => {
    const box = node.getBoundingClientRect();
    return { left: box.left, right: box.right, width: box.width,
      contentWidth: node.scrollWidth, clientWidth: node.clientWidth };
  });
  expect(dimensions.left).toBeGreaterThanOrEqual(0);
  expect(dimensions.right).toBeLessThanOrEqual(320);
  expect(dimensions.contentWidth).toBeLessThanOrEqual(dimensions.clientWidth + 1);
  await expect(dialog(page).getByLabel('我的笔记', { exact: true })).toBeVisible();
  await expect(dialog(page).getByRole('button', { name: '关闭', exact: true })).toBeVisible();
  expect(await requestCount(page)).toBe(0);
});
