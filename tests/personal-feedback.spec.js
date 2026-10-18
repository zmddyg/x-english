const { test, expect } = require('@playwright/test');
const { mount, analyzeTweet, dialog, termButton, requestCount, close, openHome, openSettings, enterPicking, pickWord, requests, SELECTION, DEFINITION } = require('./helpers');

const action = (page, name) => dialog(page).getByRole('button', { name, exact: true });
const feedback = page => dialog(page).locator('.word-feedback');

test('explicit feedback hides only the known recommendation, keeps manual lookup, and guides a new selection request', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await mount(page, { responses: { select: { items: SELECTION.items.map((item, index) => index ? item : { ...item, sense: DEFINITION.sense }) } } }); await analyzeTweet(page);
  await termButton(page).tap();
  await feedback(page).locator('summary').click();
  const before = await requestCount(page);
  await feedback(page).getByRole('button', { name: '这个用法我会', exact: true }).click();
  await expect(feedback(page).getByRole('button', { name: '这个用法我会', exact: true })).toHaveAttribute('aria-pressed', 'true');
  expect(await requestCount(page)).toBe(before);
  await close(page);
  await expect(page.locator('[data-xenglish-mark="contrition"]')).toHaveCount(0);
  await enterPicking(page);
  await pickWord(page, 'contrition').tap();
  await expect(dialog(page).getByRole('heading', { name: 'contrition', exact: true })).toBeVisible();
  expect(await requestCount(page)).toBe(before);
  await close(page);
  await page.locator('#tweet-a [data-testid="tweetText"]').evaluate(node => { node.append(' A different observation about contrition.'); });
  await analyzeTweet(page);
  const selectionCall = (await requests(page)).filter(record => record.input.task === 'select').at(-1);
  expect(selectionCall.input.selection.readerFeedback).toEqual([{ term: 'contrition', sense: DEFINITION.sense, preference: 'known' }]);
  expect(selectionCall.input.selection.readerFeedback).toHaveLength(1);
  await close(page); await openHome(page); await openSettings(page);
  const management = dialog(page).locator('.feedback-management');
  await management.locator('summary').click();
  await expect(management).toContainText('我会这个用法');
  const afterLookup = await requestCount(page);
  await management.getByRole('checkbox', { name: '应用我的标记反馈', exact: true }).uncheck();
  await expect(management.getByRole('checkbox')).not.toBeChecked();
  await management.getByRole('button', { name: '移除 contrition 的这条反馈', exact: true }).click();
  await expect(management.locator('summary')).toContainText('0');
  expect(await requestCount(page)).toBe(afterLookup);
});

test('a failed feedback write keeps the old preference and does not report a successful save', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await mount(page); await analyzeTweet(page); await termButton(page).tap();
  await feedback(page).locator('summary').click();
  await page.evaluate(() => {
    const write = GM.setValue.bind(GM);
    GM.setValue = (name, value) => name === 'xenglish.feedback.v1' ? Promise.reject(new Error('fixture write failed')) : write(name, value);
  });
  const before = await requestCount(page);
  await feedback(page).getByRole('button', { name: '值得留意', exact: true }).click();
  await expect(feedback(page).getByRole('alert')).toContainText('未能保存');
  await expect(feedback(page).getByRole('button', { name: '值得留意', exact: true })).toHaveAttribute('aria-pressed', 'false');
  expect(await requestCount(page)).toBe(before);
  expect(await page.evaluate(() => window.__gm.store()['xenglish.feedback.v1'])).toBeUndefined();
});

test('feedback uses the displayed sense after correcting a selection hint and can be backed up independently', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await mount(page); await analyzeTweet(page); await termButton(page).tap();
  await feedback(page).locator('summary').click();
  await feedback(page).getByRole('button', { name: '这个用法我会', exact: true }).click();
  await expect(feedback(page).getByRole('button', { name: '这个用法我会', exact: true })).toHaveAttribute('aria-pressed', 'true');
  const saved = await page.evaluate(() => window.__gm.store()['xenglish.feedback.v1']);
  expect(saved.entries[0].sense).toBe(DEFINITION.sense);
  expect(saved.entries[0].sense).not.toBe(SELECTION.items[0].sense);
  await close(page); await openHome(page); await openSettings(page);
  const management = dialog(page).locator('.feedback-management');
  await management.locator('summary').click();
  const before = await requestCount(page);
  const download = page.waitForEvent('download');
  await management.getByRole('button', { name: '导出标记反馈', exact: true }).click();
  const file = await download;
  const fs = require('node:fs/promises');
  const contents = await fs.readFile(await file.path(), 'utf8');
  const data = JSON.parse(contents);
  expect(data.format).toBe('x-english-feedback');
  expect(contents).not.toContain('test-key');
  await management.getByRole('button', { name: '移除 contrition 的这条反馈', exact: true }).click();
  await management.getByLabel('导入标记反馈', { exact: true }).setInputFiles({ name: 'feedback.json', mimeType: 'application/json', buffer: Buffer.from(contents) });
  await expect(management.locator('summary')).toContainText('1');
  await expect(management).toContainText(DEFINITION.sense);
  expect(await requestCount(page)).toBe(before);
});
