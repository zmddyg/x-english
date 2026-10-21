const { test, expect } = require('@playwright/test');
const { mount, inject, MANUAL_CONFIG, DEFINITION, CONFIG_KEY, dialog, selectText, close, requests } = require('./helpers');
const action = (page, name) => dialog(page).getByRole('button', { name, exact: true });
const counts = page => page.evaluate(() => [window.__gm.requests.length, window.__gm.dictionaryRequests.length]);
async function lookup(page, term = 'contrition') {
  await selectText(page, term);
  await page.getByRole('button', { name: `查询选中的 ${term}`, exact: true }).tap();
}

test('clearing the Key leaves exact cached word, gloss and sentence readable without any requests, while misses remain guarded', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await mount(page, { config: { ...MANUAL_CONFIG, showPhonetic: true }, responses: {
    gloss: { certainty: 'clear', definition: 'Honest and genuinely felt.', chinese: '真诚的', partOfSpeech: 'adjective' },
    sentence: { certainty: 'unknown' },
  } });
  await lookup(page);
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  await dialog(page).getByRole('button', { name: '查看 Sincere 的词义提示', exact: true }).tap();
  await expect(dialog(page).locator('.gloss-help-meaning')).toContainText('Honest and genuinely felt.');
  await action(page, '更多学习操作').tap();
  await action(page, '读原句').tap();
  await expect(dialog(page).locator('.sentence-unknown')).toBeVisible();
  expect((await requests(page)).map(request => request.input.task)).toEqual(['define', 'gloss', 'sentence']);
  // Preserve real results and route identity, but remove credentials and all
  // dictionary evidence so an accidental metadata fetch cannot hide in a cache hit.
  await page.evaluate(async key => {
    const config = window.__gm.store()[key];
    await GM.setValue(key, { ...config, apiKey: '' });
    await GM.setValue('xenglish.pronunciation.v1', null);
    await GM.setValue('xenglish.dictionary.v1', null);
  }, CONFIG_KEY);
  await page.reload(); await inject(page);
  await lookup(page);
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  await expect(dialog(page).locator('.word-phonetic')).toHaveCount(0);
  await dialog(page).getByRole('button', { name: '查看 Sincere 的词义提示', exact: true }).tap();
  await expect(dialog(page).locator('.gloss-help-meaning')).toContainText('Honest and genuinely felt.');
  await dialog(page).getByRole('button', { name: '查看 regret 的词义提示', exact: true }).tap();
  await expect(dialog(page).locator('.gloss-help')).toContainText('API Key');
  await action(page, '更多学习操作').tap();
  await action(page, '读原句').tap();
  await expect(dialog(page).locator('.sentence-unknown')).toBeVisible();
  expect(await counts(page)).toEqual([0, 0]);
  await close(page); await lookup(page, 'apology');
  await expect(dialog(page)).toContainText('API Key');
  await expect(dialog(page).locator('.entry-definition')).toHaveCount(0);
  expect(await counts(page)).toEqual([0, 0]);
  // Same context under another model is a miss, never a borrowed old answer.
  await page.evaluate(async key => {
    const config = window.__gm.store()[key];
    await GM.setValue(key, { ...config, model: 'llama-3.3-70b-versatile' });
  }, CONFIG_KEY);
  await page.reload(); await inject(page); await lookup(page);
  await expect(dialog(page)).toContainText('API Key');
  await expect(dialog(page).locator('.entry-definition')).toHaveCount(0);
  expect(await counts(page)).toEqual([0, 0]);
});

test('a cached explicit lookup with valid configuration keeps its independent pronunciation lookup', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await mount(page, { config: { ...MANUAL_CONFIG, showPhonetic: true } });
  await lookup(page);
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  await expect(dialog(page).locator('.word-phonetic')).toBeVisible();
  await page.evaluate(async () => {
    await GM.setValue('xenglish.pronunciation.v1', null);
    await GM.setValue('xenglish.dictionary.v1', null);
  });
  await page.reload(); await inject(page); await lookup(page);
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  await expect(dialog(page).locator('.word-phonetic')).toBeVisible();
  expect((await requests(page))).toHaveLength(0);
  expect((await counts(page))[1]).toBeGreaterThan(0);
});
