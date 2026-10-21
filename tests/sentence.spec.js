const { test, expect } = require('@playwright/test');
const { mount, inject, enterPicking, dialog, requestCount, requests, DEFINITION, close, scrollPage } = require('./helpers');

const FIRST = 'The researchers, who had spent several years carefully comparing observations from distant stations around the world, finally published their findings after the independent reviewers approved the revised report.';
const SECOND = 'The editors welcomed the report.';
const PARAGRAPH = `An introduction. ${FIRST} ${SECOND}`;
const RESULT = { certainty: 'clear', main: [{ text: 'The researchers' }, { text: 'finally published their findings' }], modifiers: [{ text: 'who had spent several years carefully comparing observations from distant stations around the world', relation: 'Describes the researchers.' }, { text: 'after the independent reviewers approved the revised report', relation: 'States when they published their findings.' }] };
const action = (page, name) => dialog(page).getByRole('button', { name, exact: true });
const pick = (page, word) => page.getByRole('button', { name: `选择 ${word}`, exact: true }).first();
const sentenceMarks = page => page.locator('#xenglish-root .mark[data-xenglish-sentence]');
async function setup(page, options = {}) {
  await mount(page, { responses: { sentence: RESULT }, ...options, beforeInject: current => current.locator('#tweet-a [data-testid="tweetText"]').evaluate((node, text) => { node.textContent = text; }, PARAGRAPH) });
}
async function sentenceMode(page) {
  await enterPicking(page);
  await action(page, '读长句').tap();
}
async function ready(page) {
  await expect(action(page, '继续选句')).toBeVisible();
  await expect(dialog(page).locator('.sentence-main')).toHaveText(RESULT.main.map(part => part.text));
  await expect(dialog(page).locator('.sentence-modifier')).toHaveCount(2);
}
async function noDictionary(page) {
  expect(await page.evaluate(() => window.__gm.dictionaryRequests.length)).toBe(0);
}

test('sentence picking is on demand, preserves a complete long source range and reuses its cache after reload', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await setup(page);
  await sentenceMode(page);
  const toolbar = await dialog(page).boundingBox();
  expect(toolbar.x).toBeGreaterThanOrEqual(0);
  expect(toolbar.x + toolbar.width).toBeLessThanOrEqual(320);
  expect(await requestCount(page)).toBe(0);
  await pick(page, 'researchers').tap();
  await ready(page);
  const card = await dialog(page).boundingBox();
  expect(card.x).toBeGreaterThanOrEqual(0);
  expect(card.x + card.width).toBeLessThanOrEqual(320);
  for (const name of ['继续选句', '查词']) {
    const button = action(page, name);
    await button.scrollIntoViewIfNeeded();
    const bounds = await button.boundingBox();
    expect(bounds.height).toBeGreaterThanOrEqual(44);
    expect(bounds.width).toBeGreaterThanOrEqual(44);
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(320);
    expect(bounds.y).toBeGreaterThanOrEqual(0);
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(640);
    await button.tap({ trial: true });
  }
  const calls = await requests(page);
  expect(calls).toHaveLength(1);
  await expect.poll(() => page.evaluate(() => window.__gm.store()['xenglish.usage.v1']?.tasks.sentence)).toBe(1);
  expect(calls[0].input).toMatchObject({ task: 'sentence', sentence: FIRST, start: PARAGRAPH.indexOf(FIRST), end: PARAGRAPH.indexOf(FIRST) + FIRST.length });
  expect(FIRST.length).toBeGreaterThan(120);
  await noDictionary(page);
  await expect(dialog(page).getByRole('button', { name: /收藏/ })).toHaveCount(0);
  await expect(sentenceMarks(page).first()).toBeVisible();
  const sourceGeometry = () => page.locator('#tweet-a [data-testid="tweetText"]').evaluate(node => {
    const range = document.createRange();
    range.setStart(node.firstChild, node.textContent.indexOf('The researchers'));
    range.setEnd(node.firstChild, node.textContent.indexOf('The researchers') + 'The researchers'.length);
    const rect = range.getClientRects()[0];
    return { top: rect.top, left: rect.left };
  });
  const before = await sentenceMarks(page).first().boundingBox();
  const original = await sourceGeometry();
  expect(Math.abs(before.y - original.top)).toBeLessThan(4);
  await scrollPage(page, await page.evaluate(() => scrollY + 40));
  await expect.poll(async () => Math.abs((await sentenceMarks(page).first().boundingBox()).y - (await sourceGeometry()).top)).toBeLessThan(4);
  await action(page, '继续选句').tap();
  await pick(page, 'published').tap();
  await ready(page);
  expect(await requestCount(page)).toBe(1);
  await action(page, '查词').tap();
  expect(await requestCount(page)).toBe(1);
  await expect(action(page, '读长句')).toBeVisible();
  await close(page);
  await page.reload();
  await page.locator('#tweet-a [data-testid="tweetText"]').evaluate((node, text) => { node.textContent = text; }, PARAGRAPH);
  await inject(page);
  await sentenceMode(page);
  await pick(page, 'researchers').tap();
  await ready(page);
  expect(await requestCount(page)).toBe(0);
  await noDictionary(page);
});

test('a word card reads its sentence in the same shell and restores ready meaning and sentence through settings', async ({ page }) => {
  await setup(page);
  await enterPicking(page);
  await pick(page, 'researchers').tap();
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  await dialog(page).evaluate(node => { window.__sentenceShell = node; });
  await action(page, '更多学习操作').tap();
  await action(page, '读原句').tap();
  await expect(dialog(page).getByRole('heading', { name: '句子主干', exact: true })).toBeVisible();
  await expect(dialog(page).locator('.sentence-main')).toHaveCount(2);
  expect(await dialog(page).evaluate(node => node === window.__sentenceShell)).toBe(true);
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toHaveCount(0);
  await action(page, '设置').tap();
  await page.getByRole('button', { name: '取消', exact: true }).tap();
  await expect(dialog(page).locator('.sentence-main')).toHaveCount(2);
  await action(page, '返回词义').tap();
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  await action(page, '读原句').tap();
  await expect(dialog(page).locator('.sentence-main')).toHaveCount(2);
  expect((await requests(page)).map(call => call.input.task)).toEqual(['define', 'sentence']);
  await action(page, '返回词义').tap();
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  await pick(page, 'editors').tap();
  await expect(dialog(page).getByRole('heading', { name: 'editors', exact: true })).toBeVisible();
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  await expect(dialog(page).locator('.sentence-main')).toHaveCount(0);
  expect((await requests(page)).map(call => call.input.task)).toEqual(['define', 'sentence', 'define']);
});

test('pending sentence switches and closing reject stale output while unknown structure stays cached without retries', async ({ page }) => {
  await setup(page, { autoRespond: false });
  await sentenceMode(page);
  await pick(page, 'researchers').tap();
  await expect.poll(() => requestCount(page)).toBe(1);
  await pick(page, 'editors').tap();
  await page.evaluate(value => window.__gm.respond(0, value), RESULT);
  await expect.poll(() => requestCount(page)).toBe(2);
  await expect(dialog(page).locator('.sentence-main')).toHaveCount(0);
  // A plausible-looking fragment outside the source is a structural unknown.
  await page.evaluate(() => window.__gm.respond(1, { certainty: 'clear', main: [{ text: 'invented main clause' }], modifiers: [] }));
  await expect(dialog(page).locator('.sentence-unknown')).toBeVisible();
  await expect(action(page, '继续选句')).toBeVisible();
  await expect(dialog(page).locator('.sentence-main')).toHaveCount(0);
  await action(page, '继续选句').tap();
  await pick(page, 'editors').tap();
  await expect(dialog(page).locator('.sentence-unknown')).toBeVisible();
  await expect(action(page, '继续选句')).toBeVisible();
  expect(await requestCount(page)).toBe(2);
  await action(page, '继续选句').tap();
  await scrollPage(page, await page.locator('#tweet-a [data-testid="tweetText"]').evaluate(node => scrollY + node.getBoundingClientRect().top - 140));
  await pick(page, 'introduction').tap();
  await expect.poll(() => requestCount(page)).toBe(3);
  await close(page);
  await page.evaluate(() => window.__gm.respond(2, { certainty: 'clear', main: [{ text: 'An introduction.' }], modifiers: [] }));
  await expect(dialog(page)).toBeHidden();
  await sentenceMode(page);
  await pick(page, 'editors').tap();
  await expect(dialog(page).locator('.sentence-unknown')).toBeVisible();
  await expect(action(page, '继续选句')).toBeVisible();
  await expect(dialog(page).locator('.sentence-main')).toHaveCount(0);
  expect(await requestCount(page)).toBe(3);
  await noDictionary(page);
});
