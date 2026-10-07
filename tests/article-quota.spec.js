const { test, expect } = require('@playwright/test');
const { DEFAULT_CONFIG, DEFINITION, dialog, pickWord, requestCount, requests, close } = require('./helpers');
const { articleEntry, mountArticle, centerArticleParagraph } = require('./article-helpers');

async function meteredArticle(page, options = {}) {
  const beforeInject = options.beforeInject;
  await mountArticle(page, { ...options, config: DEFAULT_CONFIG, beforeInject: async page => {
    if (beforeInject) await beforeInject(page);
    await centerArticleParagraph(page, 'p-contrition');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const now = new Date('2026-10-05T12:00:00Z');
    // install() starts a running clock. Give pauseAt() a future target so CI
    // transport latency cannot make that target lie in the past. The production
    // userscript is injected only after this setup, at the intended frozen time.
    await page.clock.install({ time: new Date(now.getTime() - 60_000) });
    await page.clock.pauseAt(now);
  } });
}

const advance = (page, duration = 1800) => page.clock.runFor(duration);
const tasks = async page => (await requests(page)).map(call => call.input.task);

// Tap the actual text position so both a native touch handler and any generated
// click get exercised. A programmatic click on an extension button misses that
// double-dispatch path on touch devices.
async function touchWord(page, selector, term) {
  const point = await page.locator(selector).evaluate((root, term) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const chunks = []; let text = '';
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      chunks.push({ node, start: text.length }); text += node.data;
    }
    const start = text.indexOf(term); const end = start + term.length;
    if (start < 0) throw new Error(`Fixture word is missing: ${term}`);
    const first = chunks.find(chunk => chunk.start + chunk.node.length > start);
    const last = chunks.find(chunk => chunk.start + chunk.node.length >= end);
    const range = document.createRange();
    range.setStart(first.node, start - first.start); range.setEnd(last.node, end - last.start);
    const rect = [...range.getClientRects()].find(rect => rect.width > 0 && rect.height > 0);
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  }, term);
  expect(point.y).toBeGreaterThan(60);
  expect(point.y).toBeLessThan(650);
  await page.touchscreen.tap(point.x, point.y);
  await advance(page, 100);
}

test('article picking, phrase adjustments, and scrolling consume no requests even with automatic marking enabled', async ({ page }) => {
  await meteredArticle(page);
  await articleEntry(page).tap();
  await advance(page, 100);
  await dialog(page).getByRole('button', { name: '选词组', exact: true }).tap();
  await advance(page, 100);
  await pickWord(page, 'sop').tap();
  await pickWord(page, 'critics').tap();
  await expect(dialog(page).locator('[data-picker-selection]')).toHaveText('sop to his critics');
  await pickWord(page, 'his').tap();
  await expect(dialog(page).locator('[data-picker-selection]')).toHaveText('sop to his');
  await centerArticleParagraph(page, 'p-obdurate');
  await advance(page, 2400);
  await expect(dialog(page)).toHaveClass(/inline-mode/);
  await expect(dialog(page).locator('[data-picker-selection]')).toHaveText('sop to his');
  await dialog(page).getByRole('button', { name: '点词即查', exact: true }).tap();
  await advance(page, 100);
  await centerArticleParagraph(page, 'article-after');
  await advance(page, 2400);
  await centerArticleParagraph(page, 'p-obdurate');
  await advance(page, 2400);
  await expect(dialog(page)).toHaveClass(/inline-mode/);
  expect(await tasks(page)).toEqual([]);
});

test('an offscreen article definition does not resume background analysis and returning to the same word uses its cache', async ({ page }) => {
  await meteredArticle(page);
  await articleEntry(page).tap();
  await advance(page, 100);
  await touchWord(page, '#p-contrition', 'contrition');
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  expect(await tasks(page)).toEqual(['define']);
  await centerArticleParagraph(page, 'p-obdurate');
  await advance(page, 2500);
  expect(await tasks(page)).toEqual(['define']);
  await touchWord(page, '#p-obdurate', 'obdurate');
  await expect(dialog(page).getByRole('heading', { name: 'obdurate', exact: true })).toBeVisible();
  expect(await tasks(page)).toEqual(['define', 'define']);
  await centerArticleParagraph(page, 'p-contrition');
  await advance(page, 2000);
  await touchWord(page, '#p-contrition', 'contrition');
  await expect(dialog(page).getByRole('heading', { name: 'contrition', exact: true })).toBeVisible();
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  expect(await tasks(page)).toEqual(['define', 'define']);
});

test('an automatic request started before article picking may finish but cannot start analysis for the next paragraph', async ({ page }) => {
  await meteredArticle(page, { autoRespond: false });
  await advance(page, 1500);
  expect(await tasks(page)).toEqual(['select']);
  await articleEntry(page).tap();
  await advance(page, 100);
  await centerArticleParagraph(page, 'p-obdurate');
  await advance(page, 2500);
  expect(await tasks(page)).toEqual(['select']);
  await page.evaluate(() => window.__gm.respond(0));
  await advance(page, 2500);
  expect(await tasks(page)).toEqual(['select']);
  await touchWord(page, '#p-obdurate', 'obdurate');
  expect(await tasks(page)).toEqual(['select', 'define']);
  await page.evaluate(() => window.__gm.respond(1));
  await advance(page, 100);
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  await centerArticleParagraph(page, 'p-epilogue');
  await advance(page, 2500);
  expect(await tasks(page)).toEqual(['select', 'define']);
});

test('an empty automatic article result remains cached after opening and explicitly leaving picking', async ({ page }) => {
  await meteredArticle(page, { responses: { select: { items: [] } } });
  await advance(page);
  expect(await requestCount(page)).toBe(1);
  await articleEntry(page).tap();
  await advance(page, 100);
  await close(page);
  await advance(page, 3000);
  expect(await requestCount(page)).toBe(1);
  await centerArticleParagraph(page, 'p-obdurate');
  await advance(page);
  expect(await requestCount(page)).toBe(2);
  await centerArticleParagraph(page, 'p-contrition');
  await advance(page, 3000);
  expect(await requestCount(page)).toBe(2);
  expect(await tasks(page)).toEqual(['select', 'select']);
});

test('backgrounding and returning to an article preserves phrase picking without restarting automatic requests', async ({ page }) => {
  await meteredArticle(page);
  await articleEntry(page).tap();
  await advance(page, 100);
  await dialog(page).getByRole('button', { name: '选词组', exact: true }).tap();
  await advance(page, 100);
  await pickWord(page, 'sop').tap();
  await expect(dialog(page).locator('[data-picker-selection]')).toHaveText('sop');
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await advance(page, 5000);
  expect(await requestCount(page)).toBe(0);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await advance(page, 3000);
  await expect(dialog(page)).toHaveClass(/inline-mode/);
  await expect(dialog(page).locator('[data-picker-selection]')).toHaveText('sop');
  await expect(dialog(page).getByRole('button', { name: '点词即查', exact: true })).toBeVisible();
  await centerArticleParagraph(page, 'p-obdurate');
  await advance(page, 3000);
  await touchWord(page, '#p-obdurate', 'obdurate');
  await expect(dialog(page).locator('[data-picker-selection]')).toHaveText('obdurate');
  await expect(dialog(page).getByRole('button', { name: '点词即查', exact: true })).toBeVisible();
  expect(await tasks(page)).toEqual([]);
});
