const { test, expect } = require('@playwright/test');
const { mount, dialog, openLauncherMenu, DEFINITION } = require('./helpers');

function usage(id, term, partOfSpeech, extra = {}) {
  const context = `Readers ${term} the original report carefully in passage ${id}.`;
  const start = context.indexOf(term);
  return { id, term, lemma: 'read', context, start, end: start + term.length,
    source: { url: 'https://x.com/example/status/123', title: `Source ${id}`, site: 'x' },
    definition: { ...DEFINITION, definition: `English meaning ${id}`, chinese: `中文释义 ${id}`, partOfSpeech, chineseNote: '', phonetic: '' },
    example: null, note: `Private answer ${id}`, mastered: false, createdAt: 1700000000000 - Number(id),
    updatedAt: 1700000000000, ...extra };
}
async function open(page, entries) {
  await mount(page, { beforeInject: current => current.evaluate(entries =>
    window.GM.setValue('xenglish.saved.v1', { version: 1, entries }), entries) });
  await openLauncherMenu(page);
  await page.getByRole('menuitem', { name: '收藏', exact: true }).tap();
  await expect(dialog(page).getByLabel('搜索收藏', { exact: true })).toBeVisible();
}
const action = (page, name) => dialog(page).getByRole('button', { name, exact: true });
const requests = page => page.evaluate(() => [window.__gm.requests.length, window.__gm.dictionaryRequests.length]);

test('groups confirmed headwords by contextual POS while keeping occurrences and filters', async ({ page }) => {
  await open(page, [usage('1', 'reads', 'verb'), usage('2', 'reading', 'verb'),
    usage('3', 'read', 'noun'), usage('4', 'reads', '', { lemma: undefined })]);
  const before = await requests(page);
  await action(page, '按词归组').tap();
  await expect(dialog(page).locator('.saved-group-heading')).toHaveCount(3);
  await expect(dialog(page).locator('.saved-row-main')).toHaveCount(4);
  await expect(dialog(page).locator('.saved-group-heading').first()).toContainText('2 个用法');
  await dialog(page).getByLabel('搜索收藏', { exact: true }).fill('English meaning 2');
  await expect(dialog(page).locator('.saved-row-main')).toHaveCount(1);
  await action(page, '查看收藏 reading').tap();
  await action(page, '返回收藏').tap();
  await expect(dialog(page).getByLabel('搜索收藏', { exact: true })).toHaveValue('English meaning 2');
  await expect(action(page, '按词归组')).toHaveAttribute('aria-pressed', 'true');
  expect(await requests(page)).toEqual(before);
});

test('comparison preserves marked generated contexts and certainty behind recall reveal', async ({ page }) => {
  await open(page, [usage('1', 'reads', 'verb'), usage('2', 'reading', 'verb', {
    source: { url: 'https://x.com/example/status/123', title: 'Original source', site: 'x', kind: 'example', parentTerm: 'report' },
    definition: { ...DEFINITION, definition: 'Related English use', chinese: '关联中文', partOfSpeech: 'verb', certainty: 'tentative', chineseNote: '', phonetic: '' },
  })]);
  const before = await requests(page);
  await action(page, '回想模式').tap();
  await action(page, '查看收藏 reads').tap();
  await expect(dialog(page).getByText('Private answer 1', { exact: true })).toBeHidden();
  await expect(dialog(page).locator('.saved-comparison')).toBeHidden();
  await action(page, '显示释义').tap();
  await dialog(page).locator('.saved-comparison summary').tap();
  const comparison = dialog(page).locator('.saved-comparison');
  await expect(comparison.locator('mark')).toHaveText('reading');
  await expect(comparison).toContainText('AI 例句语境 · report');
  await expect(comparison).toContainText('语境推测');
  await expect(comparison.getByText('Related English use', { exact: true })).toBeVisible();
  await expect(comparison.getByText('关联中文', { exact: true })).toBeHidden();
  await comparison.getByRole('button', { name: '查看中文', exact: true }).tap();
  await expect(comparison.getByText('关联中文', { exact: true })).toBeVisible();
  expect(await requests(page)).toEqual(before);
});
