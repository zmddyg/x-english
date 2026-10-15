const { test, expect } = require('@playwright/test');
const { SENTENCE, DEFINITION, EXAMPLE, mount, openSettings, enterPicking, dialog, launcher, requestCount, requests, close, selectText, gestureScroll } = require('./helpers');

const lookup = (page, term) => page.getByRole('button', { name: `查询选中的 ${term}`, exact: true });
const pick = (page, word) => page.getByRole('button', { name: `选择 ${word}`, exact: true }).first();

async function openPicker(page) {
  await enterPicking(page);
  await expect(dialog(page).getByRole('button', { name: '选词组', exact: true })).toBeVisible();
  await expect(dialog(page).getByRole('button', { name: '查看词义', exact: true })).toHaveCount(0);
}

test('an unmarked native selection opens its definition directly on a touch', async ({ page }) => {
  await mount(page);
  const selection = await selectText(page, 'apology');
  await expect(lookup(page, 'apology')).toBeVisible();
  expect(await requestCount(page)).toBe(0);
  await lookup(page, 'apology').tap();
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  const calls = await requests(page);
  expect(calls).toHaveLength(1);
  expect(calls[0].input).toMatchObject({ task: 'define', tweet: SENTENCE, term: 'apology', start: selection.start, end: selection.end });
  await expect(dialog(page).getByText(SENTENCE, { exact: true })).toHaveCount(0);
  await expect(dialog(page).getByText('为什么标记', { exact: true })).toHaveCount(0);
});

test('a manually selected phrase may cross inline spans and retains its selected sense in a new example', async ({ page }) => {
  await mount(page);
  const term = 'like contrition than a sop';
  const selected = await selectText(page, term);
  await lookup(page, term).tap();
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '换个语境', exact: true }).tap();
  await expect(dialog(page).getByText(EXAMPLE.example, { exact: true })).toBeVisible();
  const calls = await requests(page);
  expect(calls.map(call => call.input.task)).toEqual(['define', 'example']);
  expect(calls[0].input).toMatchObject({ term, start: selected.start, end: selected.end });
  expect(calls[1].input).toMatchObject({ term, sense: DEFINITION.sense, definition: DEFINITION.definition });
});

test('two occurrences of the same word use distinct offsets and definition caches', async ({ page }) => {
  const text = 'The bank approved the loan, then we rested on the river bank.';
  await mount(page, { autoRespond: false, beforeInject: page => page.locator('#tweet-a [data-testid="tweetText"]').evaluate((el, text) => { el.textContent = text; }, text) });
  const first = await selectText(page, 'bank');
  await lookup(page, 'bank').tap();
  await expect.poll(() => requestCount(page)).toBe(1);
  await page.evaluate(() => window.__gm.respond(0, { certainty: 'clear', definition: 'A financial institution that holds and lends money.', chinese: '银行', sense: 'financial institution' }));
  await expect(dialog(page).getByText('A financial institution that holds and lends money.', { exact: true })).toBeVisible();
  await expect(dialog(page).getByText(text, { exact: true })).toHaveCount(0);
  await close(page);
  const second = await selectText(page, 'bank', { last: true });
  const sourceBounds = await page.evaluate(() => { const r = window.getSelection().getRangeAt(0).getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; });
  await lookup(page, 'bank').tap();
  await expect.poll(() => requestCount(page)).toBe(2);
  await page.evaluate(() => window.__gm.respond(1, { certainty: 'clear', definition: 'The land along the edge of a river.', chinese: '河岸', sense: 'land beside a river' }));
  await expect(dialog(page).getByText('The land along the edge of a river.', { exact: true })).toBeVisible();
  const calls = await requests(page);
  expect(calls[0].input).toMatchObject({ task: 'define', term: 'bank', start: first.start, end: first.end });
  expect(calls[1].input).toMatchObject({ task: 'define', term: 'bank', start: second.start, end: second.end });
  expect(second.start).toBeGreaterThan(first.start);
  expect(calls[0].input.occurrence).toMatchObject({ before: 'The ', selected: 'bank' });
  expect(calls[1].input.occurrence.before).toMatch(/river $/);
  expect(calls[1].input.occurrence.after).toBe('.');
  const active = page.locator('[data-xenglish-active-word="bank"]');
  await expect(active).toHaveCount(1);
  await expect(active).toBeVisible();
  const selectedBounds = await active.boundingBox();
  expect(Math.abs(selectedBounds.x - sourceBounds.x)).toBeLessThanOrEqual(2);
  expect(Math.abs(selectedBounds.y - sourceBounds.y)).toBeLessThanOrEqual(2);
  expect(selectedBounds.width).toBeCloseTo(sourceBounds.width, 0);
  const gesture = await gestureScroll(page, '[data-xenglish-active-word="bank"]', 40);
  for (const sample of gesture.samples) expect(sample).toMatchObject({ same: true, connected: true, visible: true, pageReceivesInput: true });
  expect(gesture.before.y - gesture.samples.at(-1).y).toBeCloseTo(40, 0);
  expect(await requestCount(page)).toBe(2);
});

test('cleared, outside, and cross-tweet selections cannot leave a stale lookup target', async ({ page }) => {
  await mount(page);
  await selectText(page, 'apology');
  await expect(lookup(page, 'apology')).toBeVisible();
  await page.evaluate(() => { window.getSelection().removeAllRanges(); document.dispatchEvent(new Event('selectionchange')); });
  await expect(launcher(page)).toBeVisible();
  await selectText(page, 'For you', { selector: 'body > header' });
  await expect(launcher(page)).toBeVisible();
  await expect(page.locator('[data-xenglish-selection]')).toHaveCount(0);
  await page.evaluate(() => {
    const first = document.querySelector('#tweet-a [data-testid="tweetText"]').firstChild;
    const second = document.querySelector('#tweet-b [data-testid="tweetText"]').firstChild;
    const range = document.createRange(); range.setStart(first, 0); range.setEnd(second, 8);
    window.getSelection().removeAllRanges(); window.getSelection().addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
  });
  await expect(launcher(page)).toBeVisible();
  await expect(page.locator('[data-xenglish-selection]')).toHaveCount(0);
  expect(await requestCount(page)).toBe(0);
});

test('recycling a selected tweet clears the lookup rather than querying old text', async ({ page }) => {
  await mount(page);
  await selectText(page, 'apology');
  await expect(lookup(page, 'apology')).toBeVisible();
  await page.locator('#tweet-a [data-testid="tweetText"]').evaluate(el => { el.textContent = 'The morning was quiet and the coffee was warm.'; });
  await expect(launcher(page)).toBeVisible();
  await expect(page.locator('[data-xenglish-selection]')).toHaveCount(0);
  expect(await requestCount(page)).toBe(0);
});

test('explicit phrase mode waits for confirmation and can query a range of original words', async ({ page }) => {
  await mount(page);
  await openPicker(page);
  await dialog(page).getByRole('button', { name: '选词组', exact: true }).tap();
  await pick(page, 'sop').tap();
  await expect(dialog(page).locator('[data-picker-selection]')).toHaveText('sop');
  await pick(page, 'critics').tap();
  await expect(dialog(page).locator('[data-picker-selection]')).toHaveText('sop to his critics');
  expect(await requestCount(page)).toBe(0);
  await dialog(page).getByRole('button', { name: '查看词义', exact: true }).tap();
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  const calls = await requests(page);
  expect(calls).toHaveLength(1);
  expect(calls[0].input).toMatchObject({ task: 'define', tweet: SENTENCE, term: 'sop to his critics', start: SENTENCE.indexOf('sop'), end: SENTENCE.indexOf('critics') + 'critics'.length });
  await expect(dialog(page).getByText(SENTENCE, { exact: true })).toHaveCount(0);
});

test('closing a phrase selection resets its range when opening another tweet', async ({ page }) => {
  await mount(page);
  await openPicker(page);
  await dialog(page).getByRole('button', { name: '选词组', exact: true }).tap();
  await pick(page, 'apology').tap();
  await expect(dialog(page).getByRole('button', { name: '查看词义', exact: true })).toBeEnabled();
  await close(page);
  await enterPicking(page, 'tweet-b');
  await expect(dialog(page).getByRole('button', { name: '查看词义', exact: true })).toHaveCount(0);
  await dialog(page).getByRole('button', { name: '选词组', exact: true }).tap();
  await expect(dialog(page).getByRole('button', { name: '查看词义', exact: true })).toBeDisabled();
  await expect(dialog(page).locator('[data-picker-selection]')).not.toContainText('apology');
  expect((await requests(page)).some(call => call.input.task === 'define')).toBe(false);
});

test('a first-run lookup keeps the selected word and opens settings only by explicit action', async ({ page }) => {
  await mount(page, { config: null });
  await openPicker(page);
  expect(await requestCount(page)).toBe(0);
  await pick(page, 'apology').tap();
  await expect(dialog(page).getByRole('heading', { name: 'apology', exact: true })).toBeVisible();
  await expect(page.getByLabel('API Key', { exact: true })).toHaveCount(0);
  await expect(dialog(page)).toContainText('请填写 API Key');
  await dialog(page).getByRole('button', { name: '检查设置', exact: true }).click();
  await expect(page.getByLabel('API Key', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '取消', exact: true }).click();
  await expect(dialog(page).getByRole('heading', { name: 'apology', exact: true })).toBeVisible();
  expect(await requestCount(page)).toBe(0);
  await expect(page.getByLabel('API Key', { exact: true })).toHaveCount(0);
  await expect(dialog(page).getByRole('button', { name: '重试', exact: true })).toHaveCount(0);
  await expect(dialog(page).getByRole('button', { name: '检查设置', exact: true })).toBeVisible();
  await expect(dialog(page)).toContainText('请填写 API Key');
  await expect(page.getByLabel('API Key', { exact: true })).toHaveCount(0);
  expect(await requestCount(page)).toBe(0);
});

test('quick lookup switches words in one popup and ignores the previous delayed meaning', async ({ page }) => {
  await mount(page, { autoRespond: false });
  await openPicker(page);
  await pick(page, 'apology').tap();
  await expect.poll(() => requestCount(page)).toBe(1);
  await expect(dialog(page).getByRole('heading', { name: 'apology', exact: true })).toBeVisible();
  await dialog(page).evaluate(el => { window.__lookupDialog = el; });
  await pick(page, 'contrition').tap();
  expect(await requestCount(page)).toBe(1);
  await expect(dialog(page).getByRole('heading', { name: 'contrition', exact: true })).toBeVisible();
  await page.evaluate(() => window.__gm.respond(0));
  await expect.poll(() => requestCount(page)).toBe(2);
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toHaveCount(0);
  const latest = { ...DEFINITION, definition: 'The latest word remains selected.' };
  await page.evaluate(value => window.__gm.respond(1, value), latest);
  await expect(dialog(page).getByText(latest.definition, { exact: true })).toBeVisible();
  await page.evaluate(() => window.__gm.respond(0));
  await expect(dialog(page).getByText(latest.definition, { exact: true })).toBeVisible();
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toHaveCount(0);
  expect(await dialog(page).evaluate(el => el === window.__lookupDialog)).toBe(true);
  await expect(page.getByRole('dialog')).toHaveCount(1);
  expect((await requests(page)).map(call => call.input.term)).toEqual(['apology', 'contrition']);
});

test('a word card expands its current word into a phrase and returns to immediate word lookup', async ({ page }) => {
  await mount(page);
  await openPicker(page);
  await pick(page, 'contrition').tap();
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  await dialog(page).getByRole('button', { name: '选词组', exact: true }).tap();
  await expect(dialog(page)).toHaveClass(/inline-mode/);
  await expect(dialog(page).locator('[data-picker-selection]')).toHaveText('contrition');
  await pick(page, 'sop').tap();
  await expect(dialog(page).locator('[data-picker-selection]')).toHaveText('contrition than a sop');
  await pick(page, 'less').tap();
  await expect(dialog(page).locator('[data-picker-selection]')).toHaveText('less like contrition than a sop');
  await pick(page, 'like').tap();
  await expect(dialog(page).locator('[data-picker-selection]')).toHaveText('like contrition than a sop');
  await pick(page, 'a').tap();
  await expect(dialog(page).locator('[data-picker-selection]')).toHaveText('like contrition than a');
  await expect(dialog(page).getByRole('button', { name: /^改[起终]点$/ })).toHaveCount(0);
  expect(await requestCount(page)).toBe(1);
  await dialog(page).getByRole('button', { name: '点词即查', exact: true }).tap();
  await expect(dialog(page).getByRole('button', { name: '查看词义', exact: true })).toHaveCount(0);
  await pick(page, 'apology').tap();
  await expect(dialog(page).getByRole('heading', { name: 'apology', exact: true })).toBeVisible();
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  expect((await requests(page)).map(call => call.input.term)).toEqual(['contrition', 'apology']);
});
