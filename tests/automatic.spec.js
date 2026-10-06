const { test, expect } = require('@playwright/test');
const { CONFIG_KEY, DEFAULT_CONFIG, SENTENCE, DEFINITION, mount, trigger, analyzeTweet, dialog, launcher, marks, requestCount, requests, close, gestureScroll, selectText, scrollPage } = require('./helpers');

async function automatic(page, extra = {}) {
  const customBefore = extra.beforeInject;
  await mount(page, { ...extra, config: DEFAULT_CONFIG, beforeInject: async page => {
    if (customBefore) await customBefore(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const now = new Date('2026-10-04T12:00:00Z');
    // Start before the freeze target so transport latency cannot overtake it.
    await page.clock.install({ time: new Date(now.getTime() - 60_000) });
    await page.clock.pauseAt(now);
  } });
}
const advance = (page, milliseconds = 1600) => page.clock.runFor(milliseconds);
// Wait for WebKit's native compositor event before advancing a paused timer.
// Otherwise a real scroll event can arrive after a virtual 1.2-second jump.
const scroll = (page, y) => page.evaluate(nextY => new Promise(resolve => {
  if (scrollY === nextY) { window.dispatchEvent(new Event('scroll')); resolve(); return; }
  window.addEventListener('scroll', () => resolve(), { once: true });
  window.scrollTo(0, nextY);
}), y);

test('a stable central text waits for dwell then gets sparse marks without opening or focusing a panel', async ({ page }) => {
  await automatic(page);
  await advance(page, 1000);
  expect(await requestCount(page)).toBe(0);
  await advance(page, 650);
  expect((await requests(page)).map(request => request.input.task)).toEqual(['select']);
  expect((await requests(page))[0].input.tweet).toBe(SENTENCE);
  await expect(page.getByRole('button', { name: '查看 contrition', exact: true }).first()).toBeVisible();
  await expect(dialog(page)).toBeHidden();
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
  await advance(page, 5000);
  expect(await requestCount(page)).toBe(1); // No sweep through every visible post.
  await page.getByRole('button', { name: '查看 contrition', exact: true }).first().tap();
  await advance(page, 100);
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  expect((await requests(page)).map(request => request.input.task)).toEqual(['select', 'define']);
});

test('scrolling restarts the dwell window and a cached re-entry needs no new request', async ({ page }) => {
  await automatic(page);
  await advance(page, 800);
  await scroll(page, 30);
  await advance(page, 900);
  expect(await requestCount(page)).toBe(0);
  await advance(page, 800);
  expect(await requestCount(page)).toBe(1);
  await scroll(page, 1050);
  await advance(page, 1600);
  expect(await requestCount(page)).toBe(1);
  await expect(page.locator('[data-xenglish-mark]:visible')).toHaveCount(0);
  await scroll(page, 0);
  await advance(page, 1600);
  await expect(page.getByRole('button', { name: '查看 contrition', exact: true }).first()).toBeVisible();
  expect(await requestCount(page)).toBe(1);
});

test('empty selections are cached and never generate a definition or popup', async ({ page }) => {
  await automatic(page, { responses: { select: { items: [] } } });
  await advance(page, 1600);
  expect(await requestCount(page)).toBe(1);
  await expect(marks(page)).toHaveCount(0);
  await expect(dialog(page)).toBeHidden();
  await scroll(page, 1000);
  await advance(page, 1600);
  await scroll(page, 0);
  await advance(page, 3000);
  expect((await requests(page)).map(request => request.input.task)).toEqual(['select']);
});

test('in-flight auto work is singular and cannot mark recycled text with a stale result', async ({ page }) => {
  await automatic(page, { autoRespond: false });
  await advance(page, 1600);
  expect(await requestCount(page)).toBe(1);
  await scroll(page, 220);
  await advance(page, 3000);
  expect(await requestCount(page)).toBe(1);
  await page.locator('#tweet-a [data-testid="tweetText"]').evaluate(el => { el.textContent = 'The morning was quiet and I made breakfast at home.'; });
  await page.evaluate(() => window.__gm.respond(0));
  await advance(page, 100);
  await expect(page.getByRole('button', { name: '查看 contrition', exact: true })).toHaveCount(0);
  await expect(dialog(page)).toBeHidden();
});

test('mark overlays preserve text nodes and links, including a word split across spans', async ({ page }) => {
  await automatic(page, { beforeInject: page => page.evaluate(() => {
    const source = document.querySelector('#tweet-a [data-testid="tweetText"]');
    const link = document.createElement('a');
    link.href = '/original'; link.textContent = ' Source'; source.append(link);
    window.__originalTweetHTML = source.innerHTML;
    window.__originalWordNode = source.querySelector('span').firstChild;
    window.__originalSourceLink = link;
  }) });
  await advance(page, 1700);
  await expect(page.getByRole('button', { name: '查看 contrition', exact: true }).first()).toBeVisible();
  const unchanged = await page.evaluate(() => {
    const source = document.querySelector('#tweet-a [data-testid="tweetText"]');
    return { html: source.innerHTML === window.__originalTweetHTML, word: source.querySelector('span').firstChild === window.__originalWordNode, link: source.querySelector('a') === window.__originalSourceLink };
  });
  expect(unchanged).toEqual({ html: true, word: true, link: true });
});

test('page visibility, a touch, text selection, and an open panel all suspend new analysis', async ({ page }) => {
  await automatic(page);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await advance(page, 2000);
  expect(await requestCount(page)).toBe(0);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
    document.dispatchEvent(new Event('touchstart', { bubbles: true }));
  });
  await advance(page, 2000);
  expect(await requestCount(page)).toBe(0);
  await page.evaluate(() => {
    document.dispatchEvent(new Event('touchend', { bubbles: true }));
    const range = document.createRange();
    range.selectNodeContents(document.querySelector('#tweet-a [data-testid="tweetText"]'));
    window.getSelection().removeAllRanges(); window.getSelection().addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
  });
  await advance(page, 2000);
  expect(await requestCount(page)).toBe(0);
  await page.evaluate(() => { window.getSelection().removeAllRanges(); document.dispatchEvent(new Event('selectionchange')); });
  await launcher(page).click();
  await advance(page, 2000);
  expect(await requestCount(page)).toBe(0);
  await close(page);
  await advance(page, 1700);
  expect(await requestCount(page)).toBe(1);
});

test('429 suspends automatic requests for the page, with manual checking still available', async ({ page }) => {
  await automatic(page, { autoRespond: false });
  await advance(page, 1600);
  expect(await requestCount(page)).toBe(1);
  await page.evaluate(() => window.__gm.respondRaw(0, { status: 429, responseText: '{"error":{"message":"rate limit"}}' }));
  await advance(page, 60_000);
  expect(await requestCount(page)).toBe(1);
  await expect(dialog(page)).toBeHidden();
  await scroll(page, 220);
  await advance(page, 3000);
  expect(await requestCount(page)).toBe(1);
  await analyzeTweet(page, 'tweet-b');
  expect(await requestCount(page)).toBe(2);
  await page.evaluate(() => window.__gm.respond(1));
  await advance(page, 100);
  await expect(dialog(page)).toBeVisible();
  await close(page);
  await advance(page, 3000);
  expect(await requestCount(page)).toBe(2);
});

test('home pause/resume persists the preference and does not prefetch while paused', async ({ page }) => {
  await automatic(page);
  await launcher(page).click();
  await page.getByRole('button', { name: '暂停自动标记', exact: true }).click();
  expect(await page.evaluate(key => window.__gm.store()[key].automatic, CONFIG_KEY)).toBe(false);
  await close(page);
  await advance(page, 3000);
  expect(await requestCount(page)).toBe(0);
  await launcher(page).click();
  await page.getByRole('button', { name: '恢复自动标记', exact: true }).click();
  expect(await page.evaluate(key => window.__gm.store()[key].automatic, CONFIG_KEY)).toBe(true);
  await close(page);
  await advance(page, 1700);
  expect(await requestCount(page)).toBe(1);
});

test('a layout shift moves or clears hit targets before they can cover unrelated text', async ({ page }) => {
  await automatic(page);
  await advance(page, 1700);
  const mark = page.locator('[data-xenglish-mark="contrition"]').first();
  await expect(mark).toBeVisible();
  const original = await mark.boundingBox();
  await page.locator('.lead-space').evaluate(el => { el.style.height = '320px'; });
  await advance(page, 500);
  // A layout correction may briefly remove targets, but must never leave an
  // old button floating over another line. Repaint may then reuse cached data.
  if (await mark.count()) {
    const shifted = await mark.boundingBox();
    expect(shifted.y - original.y).toBeCloseTo(100, 0);
  }
  await advance(page, 1600);
  await expect(mark).toBeVisible();
  expect((await mark.boundingBox()).y - original.y).toBeCloseTo(100, 0);
  expect(await requestCount(page)).toBe(1);
  await mark.tap();
  await advance(page, 100);
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
});

test('a focused reply field suppresses analysis until the reader leaves it', async ({ page }) => {
  await automatic(page, { beforeInject: page => page.evaluate(() => {
    const input = document.createElement('textarea');
    input.setAttribute('aria-label', 'Reply');
    document.querySelector('header').append(input);
    input.focus();
  }) });
  await advance(page, 2500);
  expect(await requestCount(page)).toBe(0);
  await page.getByLabel('Reply', { exact: true }).evaluate(el => el.blur());
  // A new reading gesture restarts the candidate scan after editing.
  await page.evaluate(() => window.dispatchEvent(new Event('scroll')));
  await advance(page, 1700);
  expect(await requestCount(page)).toBe(1);
});

test('malformed legacy candidates are an error, not a successful empty lesson, and pause automatic calls', async ({ page }) => {
  await automatic(page, { responses: { select: { items: [{ term: 'contrition', sense: 'remorse', kind: 'rare', confidence: .98 }] } } });
  await advance(page, 1700);
  expect(await requestCount(page)).toBe(1);
  await expect(marks(page)).toHaveCount(0);
  await expect(dialog(page)).toBeHidden();
  await advance(page, 10_000);
  expect(await requestCount(page)).toBe(1);
  await analyzeTweet(page);
  await advance(page, 100);
  await expect(dialog(page).getByRole('alert')).toContainText('缺少');
  await expect(dialog(page).getByText('这条没有需要特意标记的表达。', { exact: true })).toHaveCount(0);
  expect(await requestCount(page)).toBe(2);
});


test('existing automatic marks follow an active swipe without flicker or intercepting native selection', async ({ page }) => {
  await mount(page, { config: DEFAULT_CONFIG });
  const mark = page.locator('[data-xenglish-mark="contrition"]').first();
  await expect(mark).toBeVisible();
  expect(await requestCount(page)).toBe(1);
  const { before, samples } = await gestureScroll(page, '[data-xenglish-mark="contrition"]', 60, true);
  for (const sample of samples) expect(sample).toMatchObject({ same: true, connected: true, visible: true, pageReceivesInput: true });
  expect(before.y - samples.at(-1).y).toBeCloseTo(60, 0);
  expect(await requestCount(page)).toBe(1);
  await selectText(page, 'apology');
  await expect(page.locator('[data-xenglish-mark]:visible')).toHaveCount(0);
  expect(await page.evaluate(() => window.getSelection().toString())).toBe('apology');
  await page.evaluate(() => { window.getSelection().removeAllRanges(); document.dispatchEvent(new Event('selectionchange')); });
  await expect(mark).toBeVisible();
  await mark.tap();
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  expect((await requests(page)).map(call => call.input.task)).toEqual(['select', 'define']);
  await scrollPage(page, 430);
  await expect(page.locator('.sheet.word-mode')).toBeHidden();
  await expect(launcher(page)).toBeVisible();
  await expect.poll(() => requestCount(page)).toBe(3);
  expect((await requests(page))[2].input.tweet).toContain('I took a walk');
  await scrollPage(page, 0);
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  await expect(launcher(page)).toBeHidden();
  expect((await requests(page)).map(call => call.input.task)).toEqual(['select', 'define', 'select']);
});
