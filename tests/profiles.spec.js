const { test, expect } = require('@playwright/test');
const { CONFIG_KEY, SELECTION, recommendationTerms, mount, openSettings, analyzeTweet, dialog, termButton, requests, requestCount, close } = require('./helpers');

const richText = 'Her perspicacious rejoinder exposed his equivocation and punctured the prevailing complacency.';
const richItems = ['perspicacious', 'rejoinder', 'equivocation', 'complacency'].map((term, index) => ({
  term, sense: `contextual meaning of ${term}`, kind: 'rare', scope: 'general', confidence: 0.96 + index * .005,
  value: 3, reason: `${term} 是这句中值得扩充的较少见表达。`
}));
const replaceText = text => page => page.locator('#tweet-a [data-testid="tweetText"]').evaluate((el, text) => { el.textContent = text; }, text);

async function changeProfile(page, value) {
  await openSettings(page);
  await page.getByLabel('标记偏好', { exact: true }).selectOption(value);
  await page.getByRole('button', { name: '保存并返回', exact: true }).click();
  // Settings opened from original-text picking returns to that same picker.
  await expect(dialog(page)).toHaveClass(/inline-mode/);
  await expect(dialog(page).getByRole('button', { name: '检查词汇', exact: true })).toBeVisible();
  await close(page);
}

test('a rich short tweet can retain more than two worthwhile expressions', async ({ page }) => {
  await mount(page, { beforeInject: replaceText(richText), responses: { select: { items: richItems } } });
  await analyzeTweet(page);
  await expect.poll(async () => (await recommendationTerms(page)).length).toBe(4);
  for (const item of richItems) await expect(termButton(page, item.term)).toBeVisible();
  expect(await requestCount(page)).toBe(1);
});

test('longer substantive text can retain more worthwhile candidates than a short tweet', async ({ page }) => {
  const terms = ['perspicacious', 'rejoinder', 'equivocation', 'complacency', 'intransigence', 'circumspection'];
  const introduction = `${richText} His intransigence called for circumspection.`;
  const context = `${introduction} ${'The argument continued as the committee examined every point in the report. '.repeat(12)}`;
  const items = terms.map(term => ({ term, sense: `meaning of ${term}`, kind: 'rare', scope: 'general', confidence: .97, value: 3, reason: `${term} 有助于读懂这一论述。` }));
  await mount(page, { beforeInject: replaceText(context), responses: { select: { items } } });
  await analyzeTweet(page);
  await expect(dialog(page).locator('[data-picker-selection]')).toHaveText('标出 6 处值得留意的表达');
  // Analysis starts from the text's center. Return to its opening lines before
  // inspecting overlays, which intentionally only cover visible words.
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect.poll(async () => (await recommendationTerms(page)).length).toBe(6);
  expect(await requestCount(page)).toBe(1);
});

test('a marking reason is available without filling the initial English word card', async ({ page }) => {
  await mount(page);
  await analyzeTweet(page);
  await termButton(page).click();
  await expect(dialog(page).getByText(SELECTION.items[0].reason, { exact: false })).toHaveCount(1);
  await expect(dialog(page).getByText(SELECTION.items[0].reason, { exact: false })).toBeHidden();
  await dialog(page).getByRole('button', { name: '更多学习操作', exact: true }).click();
  await expect(dialog(page).getByText(SELECTION.items[0].reason, { exact: false })).toBeVisible();
  expect((await requests(page)).map(request => request.input.task)).toEqual(['select', 'define']);
});

test('changing marking preference re-evaluates the same text and persists its threshold', async ({ page }) => {
  // This checks three analyses across two complete settings/save round trips.
  // The baseline CI trace reached the second save with <400ms of its total
  // budget left; do not bypass real controls or relax the result assertions.
  test.slow();
  const items = [...SELECTION.items, { term: 'apology', sense: 'a statement expressing regret', kind: 'rare', scope: 'general', confidence: .99, value: 1, reason: '比较常见，拓展模式下供自行判断。' }];
  await mount(page, { responses: { select: { items } } });
  await analyzeTweet(page);
  await expect.poll(async () => (await recommendationTerms(page)).length).toBe(2);
  await changeProfile(page, 'focused');
  await analyzeTweet(page);
  await expect.poll(async () => (await recommendationTerms(page)).length).toBe(1);
  await expect(termButton(page)).toBeVisible();
  await changeProfile(page, 'explore');
  await analyzeTweet(page);
  await expect.poll(async () => (await recommendationTerms(page)).length).toBe(3);
  expect((await requests(page)).map(request => request.input.task)).toEqual(['select', 'select', 'select']);
  expect(await page.evaluate(key => window.__gm.store()[key].selectionProfile, CONFIG_KEY)).toBe('explore');
});

test('a late result from the old preference cannot refill the new preference cache', async ({ page }) => {
  await mount(page, { autoRespond: false });
  await analyzeTweet(page);
  await expect.poll(() => requestCount(page)).toBe(1);
  await changeProfile(page, 'focused');
  await page.evaluate(() => window.__gm.respond(0));
  await analyzeTweet(page);
  await expect.poll(() => requestCount(page)).toBe(2);
  await page.evaluate(() => window.__gm.respond(1));
  await expect.poll(async () => (await recommendationTerms(page)).length).toBe(1);
  await expect(termButton(page, 'a sop to his critics')).toHaveCount(0);
});
