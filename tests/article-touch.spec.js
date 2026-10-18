const { test, expect } = require('@playwright/test');
const { DEFINITION, SENTENCE, dialog, requestCount, requests } = require('./helpers');
const { articleEntry, mountArticle, centerArticleParagraph } = require('./article-helpers');

// These checks deliberately tap the original text at Range-derived coordinates.
// Transparent overlay targets are disabled: a missing/rebuilt target must not
// make the visible word impossible to select on mobile Safari.
async function disableHitTargets(page) {
  await page.evaluate(() => {
    const style = document.createElement('style');
    style.textContent = '.inline-hit { pointer-events:none !important; }';
    document.querySelector('#xenglish-root').shadowRoot.append(style);
  });
}

async function textPoint(page, selector, term, last = false) {
  return page.locator(selector).evaluate((root, { term, last }) => {
    const text = root.textContent;
    const start = last ? text.lastIndexOf(term) : text.indexOf(term);
    if (start < 0) throw new Error(`Missing source occurrence: ${term}`);
    const end = start + term.length;
    const range = document.createRange();
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node; let offset = 0; let started = false;
    while ((node = walker.nextNode())) {
      const next = offset + node.textContent.length;
      if (!started && start >= offset && start < next) {
        range.setStart(node, start - offset); started = true;
      }
      if (started && end > offset && end <= next) { range.setEnd(node, end - offset); break; }
      offset = next;
    }
    const rect = [...range.getClientRects()].find(rect => rect.width > 0 && rect.height > 0);
    if (!rect) throw new Error('The original text has no visible Range rectangle');
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, start, end, text };
  }, { term, last });
}

async function readyToPick(page, id = 'p-contrition', extra = {}) {
  await mountArticle(page, { ...extra, beforeInject: async page => {
    if (extra.beforeInject) await extra.beforeInject(page);
    else await centerArticleParagraph(page, id);
    await page.emulateMedia({ reducedMotion: 'reduce' });
  } });
  await articleEntry(page).tap();
  await expect(dialog(page)).toHaveClass(/inline-mode/);
  await disableHitTargets(page);
  // Let the launch tap and viewport motion finish before a second gesture.
  await page.waitForTimeout(180);
}

// Playwright exposes real touch taps, but no portable mobile drag API. This
// helper supplies browser TouchEvent lifecycle data to test the script's
// movement threshold; it does not claim to simulate an iOS native gesture.
async function gestureAtText(page, point, dx, dy, { scroll = 0, click = true, hold = 0 } = {}) {
  return page.evaluate(async ({ point, dx, dy, scroll, click, hold }) => {
    const target = document.elementFromPoint(point.x, point.y);
    if (!target) throw new Error('No original text touch target');
    const dispatch = (type, x, y, ended = false) => {
      const touch = { identifier: 42, target, clientX: x, clientY: y, pageX: x + scrollX, pageY: y + scrollY,
        screenX: x, screenY: y, radiusX: 1, radiusY: 1, rotationAngle: 0, force: .5 };
      const event = new Event(type, { bubbles: true, composed: true, cancelable: true });
      Object.defineProperties(event, { touches: { value: ended ? [] : [touch] },
        targetTouches: { value: ended ? [] : [touch] }, changedTouches: { value: [touch] } });
      target.dispatchEvent(event);
    };
    dispatch('touchstart', point.x, point.y);
    dispatch('touchmove', point.x + dx, point.y + dy);
    if (scroll) window.scrollBy(0, scroll);
    await new Promise(resolve => requestAnimationFrame(resolve));
    if (hold) await new Promise(resolve => setTimeout(resolve, hold));
    dispatch('touchend', point.x + dx, point.y + dy, true);
    if (click) target.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true, detail: 1,
      clientX: point.x + dx, clientY: point.y + dy }));
  }, { point, dx, dy, scroll, click, hold });
}

test('article original-text touch finds a word across spans without a transparent hit target', async ({ page }) => {
  await readyToPick(page);
  const before = await page.locator('#p-contrition').innerHTML();
  const point = await textPoint(page, '#p-contrition', 'contrition');
  await page.touchscreen.tap(point.x, point.y);
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  expect((await requests(page)).map(call => call.input)).toMatchObject([
    { task: 'define', tweet: SENTENCE, term: 'contrition', start: point.start, end: point.end },
  ]);
  expect(await page.locator('#p-contrition').innerHTML()).toBe(before);
});

test('two direct article taps resolve exact repeated occurrences and do not issue ghost-click requests', async ({ page }) => {
  await readyToPick(page, 'p-repeat');
  const lastBank = await textPoint(page, '#p-repeat', 'bank', true);
  await page.touchscreen.tap(lastBank.x, lastBank.y);
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  await centerArticleParagraph(page, 'p-obdurate');
  await page.waitForTimeout(200);
  const next = await textPoint(page, '#p-obdurate', 'obdurate');
  await page.touchscreen.tap(next.x, next.y);
  await expect(dialog(page).getByRole('heading', { name: 'obdurate', exact: true })).toBeVisible();
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  const calls = await requests(page);
  expect(calls.map(call => call.input.task)).toEqual(['define', 'define']);
  expect(calls[0].input).toMatchObject({ term: 'bank', start: lastBank.start, end: lastBank.end, tweet: lastBank.text });
  expect(calls[0].input.occurrence.before).toMatch(/river $/);
  expect(calls[1].input).toMatchObject({ term: 'obdurate', start: next.start, end: next.end, tweet: next.text });
  expect(calls.some(call => call.aborted)).toBe(false);
});

test('small finger jitter still queries the touched article word once', async ({ page }) => {
  await readyToPick(page);
  const point = await textPoint(page, '#p-contrition', 'contrition');
  await gestureAtText(page, point, 2, 2);
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  expect((await requests(page)).map(call => call.input.term)).toEqual(['contrition']);
  expect((await requests(page))[0].aborted).toBe(false);
});

test('dragging original article text neither queries a word nor leaves selection mode', async ({ page }) => {
  await readyToPick(page);
  const point = await textPoint(page, '#p-contrition', 'contrition');
  await gestureAtText(page, point, 0, -70, { scroll: 70 });
  await page.waitForTimeout(450);
  expect(await requestCount(page)).toBe(0);
  await expect(dialog(page)).toHaveClass(/inline-mode/);
  await expect(dialog(page)).toBeVisible();
});

test('article inner-scroller movement updates word geometry and direct touch context without window scrolling', async ({ page }) => {
  await readyToPick(page, 'p-contrition', { beforeInject: async page => {
    await page.locator('#article-read').evaluate(root => {
      root.style.cssText = 'height:610px; overflow-y:auto; position:relative; padding-bottom:0';
      const text = root.querySelector('#p-contrition');
      root.scrollTop = text.getBoundingClientRect().top - root.getBoundingClientRect().top - 180;
    });
    await page.evaluate(() => window.scrollTo(0, 0));
  } });
  const hit = page.getByRole('button', { name: '选择 contrition', exact: true });
  await expect(hit).toBeVisible();
  const before = await hit.boundingBox();
  const windowY = await page.evaluate(() => window.scrollY);
  await page.locator('#article-read').evaluate(root => { root.scrollTop += 60; });
  await expect.poll(async () => Math.round((await hit.boundingBox()).y)).toBe(Math.round(before.y - 60));
  expect(await page.evaluate(() => window.scrollY)).toBe(windowY);
  await page.waitForTimeout(200);
  const point = await textPoint(page, '#p-contrition', 'contrition');
  await page.touchscreen.tap(point.x, point.y);
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  expect((await requests(page))[0].input).toMatchObject({ term: 'contrition', tweet: SENTENCE, start: point.start });
});

test('long press on original article text does not query through its compatibility click', async ({ page }) => {
  await readyToPick(page);
  const point = await textPoint(page, '#p-contrition', 'contrition');
  await gestureAtText(page, point, 0, 0, { hold: 650 });
  expect(await requestCount(page)).toBe(0);
  await expect(dialog(page)).toHaveClass(/inline-mode/);
  await gestureAtText(page, point, 0, 0);
  await expect.poll(() => requestCount(page)).toBe(1);
});
