const { test, expect } = require('@playwright/test');
const { DEFAULT_CONFIG, SENTENCE, DEFINITION, mount, enterPicking, dialog, pickWord, requestCount, requests, close, launcher, scrollPage } = require('./helpers');

const sourceSelector = '#tweet-a [data-testid="tweetText"]';

async function sourceBox(page, term) {
  return page.locator(sourceSelector).evaluate((root, term) => {
    const start = root.textContent.indexOf(term);
    if (start < 0) throw new Error(`Missing source term: ${term}`);
    const end = start + term.length;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    let node; let offset = 0; let started = false;
    while ((node = walker.nextNode())) {
      const next = offset + node.data.length;
      if (!started && start >= offset && start < next) { range.setStart(node, start - offset); started = true; }
      if (started && end > offset && end <= next) { range.setEnd(node, end - offset); break; }
      offset = next;
    }
    const rect = range.getBoundingClientRect();
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
  }, term);
}

// Holding script animation frames models a delayed main-thread repaint. Native
// layout still scrolls normally. This checks the document-coordinate guarantee;
// it does not emulate an iPhone compositor or measure physical touch latency.
async function holdAnimationFrames(page) {
  await page.evaluate(async () => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const request = window.requestAnimationFrame;
    const cancel = window.cancelAnimationFrame;
    const queued = new Map(); let sequence = -1;
    window.__scrollSyncFrames = { request, cancel, queued };
    window.requestAnimationFrame = callback => { const id = sequence--; queued.set(id, callback); return id; };
    window.cancelAnimationFrame = id => { if (queued.has(id)) queued.delete(id); else cancel.call(window, id); };
  });
}

async function releaseAnimationFrames(page) {
  await page.evaluate(() => {
    const frames = window.__scrollSyncFrames;
    if (!frames) return;
    window.requestAnimationFrame = frames.request;
    window.cancelAnimationFrame = frames.cancel;
    delete window.__scrollSyncFrames;
    for (const callback of frames.queued.values()) frames.request.call(window, callback);
  });
}

async function expectNativeScrollAlignment(page, selector, term) {
  const target = page.locator(selector).first();
  await expect(target).toBeVisible();
  await target.evaluate(node => { window.__scrollSyncTarget = node; });
  await holdAnimationFrames(page);
  try {
    const before = await target.boundingBox();
    const sourceBefore = await sourceBox(page, term);
    const origin = await page.evaluate(() => scrollY);
    for (const distance of [18, 39, 64]) {
      await scrollPage(page, origin + distance);
      const current = await target.boundingBox();
      const source = await sourceBox(page, term);
      expect(current).not.toBeNull();
      expect(sourceBefore.y - source.y).toBeCloseTo(distance, 0);
      expect(before.y - current.y).toBeCloseTo(distance, 0);
      expect(current.x - source.x).toBeCloseTo(before.x - sourceBefore.x, 1);
      expect(current.y - source.y).toBeCloseTo(before.y - sourceBefore.y, 1);
      expect(current.width).toBeCloseTo(before.width, 1);
      expect(current.height).toBeCloseTo(before.height, 1);
      expect(await target.evaluate(node => node === window.__scrollSyncTarget && node.isConnected)).toBe(true);
    }
    expect(await page.evaluate(() => window.__scrollSyncFrames.queued.size)).toBeGreaterThan(0);
  } finally {
    await releaseAnimationFrames(page);
  }
}

for (const disableHighlightAPI of [false, true]) {
  test(`automatic marks scroll with their source before any script animation frame runs (${disableHighlightAPI ? 'fallback' : 'native highlight'})`, async ({ page }) => {
    await mount(page, { config: DEFAULT_CONFIG, beforeInject: disableHighlightAPI ? page => page.evaluate(() => {
      Object.defineProperty(window, 'Highlight', { configurable: true, value: undefined });
    }) : null });
    const mark = page.locator('[data-xenglish-mark="contrition"]').first();
    await expect(mark).toBeVisible();
    if (disableHighlightAPI) {
      // The fallback must visibly mark the word, not just retain a clear target.
      const color = await mark.evaluate(node => getComputedStyle(node).backgroundColor);
      expect(color).not.toMatch(/^(transparent|rgba\(0, 0, 0, 0\))$/);
    } else {
      expect(await page.evaluate(() => [...CSS.highlights.get('xenglish-recommended')].map(range => range.toString()))).toContain('contrition');
    }
    expect(await requestCount(page)).toBe(1);
    await expectNativeScrollAlignment(page, '[data-xenglish-mark="contrition"]', 'contrition');
    await expect(dialog(page)).toBeHidden();
    expect(await requestCount(page)).toBe(1);
  });
}

test('a manually selected phrase stays attached while script repaint is delayed', async ({ page }) => {
  await mount(page);
  await enterPicking(page);
  await dialog(page).getByRole('button', { name: '选词组', exact: true }).tap();
  await pickWord(page, 'sop').tap();
  await pickWord(page, 'critics').tap();
  await expect(dialog(page).locator('[data-picker-selection]')).toHaveText('sop to his critics');
  const selector = `[data-xenglish-pick-start="${SENTENCE.indexOf('sop')}"][aria-label="选择 sop"]`;
  await expectNativeScrollAlignment(page, selector, 'sop');
  await expect(page.locator(selector)).toHaveAttribute('aria-pressed', 'true');
  await expect(dialog(page).locator('[data-picker-selection]')).toHaveText('sop to his critics');
  expect(await requestCount(page)).toBe(0);
});

test('the active lookup highlight follows native page scroll without losing its result or querying again', async ({ page }) => {
  await mount(page);
  await enterPicking(page);
  await pickWord(page, 'apology').tap();
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  await expectNativeScrollAlignment(page, '[data-xenglish-active-word="apology"]', 'apology');
  await expect(dialog(page).getByRole('heading', { name: 'apology', exact: true })).toBeVisible();
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  expect((await requests(page)).map(call => [call.input.task, call.input.term])).toEqual([['define', 'apology']]);
});

test('starting below the top, resizing, then tapping source coordinates looks up that occurrence', async ({ page }) => {
  await mount(page);
  await scrollPage(page, 130);
  await enterPicking(page);
  await page.setViewportSize({ width: 320, height: 844 });
  await scrollPage(page, 180);
  const target = pickWord(page, 'contrition');
  await expect.poll(async () => {
    const box = await target.boundingBox();
    const source = await sourceBox(page, 'contrition');
    return box ? Math.max(Math.abs(box.x - source.x), Math.abs(box.y + 2 - source.y)) : 1000;
  }).toBeLessThan(2);
  // The intentional swipe guard releases targets once scrolling has settled.
  await expect(target).toHaveCSS('pointer-events', 'auto');
  const source = await sourceBox(page, 'contrition');
  await page.touchscreen.tap(source.x + source.width / 2, source.y + source.height / 2);
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  expect((await requests(page)).map(call => call.input)).toEqual([expect.objectContaining({
    task: 'define', term: 'contrition', start: SENTENCE.indexOf('contrition'), end: SENTENCE.indexOf('contrition') + 'contrition'.length
  })]);
});

for (const detail of [0, 1]) {
  test(`a stale target cannot query a different word after reflow, including detail=${detail} coordinate clicks`, async ({ page }) => {
    await mount(page);
    await enterPicking(page);
    const target = pickWord(page, 'apology');
    await expect(target).toBeVisible();
    await holdAnimationFrames(page);
    try {
      const result = await target.evaluate((node, detail) => {
        const old = node.getBoundingClientRect();
        document.querySelector('.lead-space').style.height = '310px';
        const current = document.querySelector('#tweet-a [data-testid="tweetText"]').getBoundingClientRect();
        const click = new MouseEvent('click', { bubbles: true, composed: true, cancelable: true,
          detail, clientX: old.x + old.width / 2, clientY: old.y + old.height / 2 });
        node.dispatchEvent(click);
        return { oldY: old.y, newY: current.y, requests: window.__gm.requests.length };
      }, detail);
      expect(result.newY - result.oldY).toBeGreaterThan(70);
      expect(result.requests).toBe(0);
    } finally {
      await releaseAnimationFrames(page);
    }
    await expect(dialog(page)).toHaveClass(/inline-mode/);
    // A real tap at the source's new position still works after the repaint.
    await expect.poll(async () => {
      const current = await target.boundingBox();
      const source = await sourceBox(page, 'apology');
      return current ? Math.abs(current.y + 2 - source.y) : 1000;
    }).toBeLessThan(2);
    const source = await sourceBox(page, 'apology');
    await page.touchscreen.tap(source.x + source.width / 2, source.y + source.height / 2);
    await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
    expect((await requests(page)).map(call => [call.input.task, call.input.term])).toEqual([['define', 'apology']]);
  });
}

test('recycled source text clears selected ranges and old hit targets', async ({ page }) => {
  await mount(page);
  await enterPicking(page);
  await pickWord(page, 'apology').tap();
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  await expect(page.locator('[data-xenglish-active-word="apology"]')).toHaveCount(1);
  const nativeHighlights = await page.evaluate(() => Boolean(window.CSS?.highlights && typeof Highlight === 'function'));
  if (nativeHighlights) {
    expect(await page.evaluate(() => [...CSS.highlights.get('xenglish-selected')].map(range => range.toString()))).toEqual(['apology']);
  }
  await page.locator(sourceSelector).evaluate(el => { el.textContent = 'This replacement post has completely different wording.'; });
  await expect(dialog(page)).toHaveClass(/inline-mode/);
  await expect(page.locator('[data-xenglish-active-word]')).toHaveCount(0);
  await expect(pickWord(page, 'apology')).toHaveCount(0);
  await expect(pickWord(page, 'replacement')).toBeVisible();
  await expect.poll(() => page.evaluate(() => ['xenglish-recommended', 'xenglish-selected'].reduce((total, key) =>
    total + (window.CSS?.highlights?.get(key)?.size || 0), 0))).toBe(0);
  expect(await requestCount(page)).toBe(1);
});

test('document-relative markers do not enlarge the page and the overlay controls remain fixed', async ({ page }) => {
  await mount(page);
  const settledLauncher = async () => {
    // The launcher now springs in on first display and after closing a panel.
    // Compare its settled viewport position, not two different spring phases.
    await launcher(page).evaluate(async node => {
      await Promise.allSettled(node.getAnimations().map(animation => animation.finished));
      await new Promise(resolve => requestAnimationFrame(resolve));
    });
    await expect(launcher(page)).toHaveCSS('transform', 'none');
    return launcher(page).boundingBox();
  };
  const dimensions = () => page.evaluate(() => ({ width: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight }));
  const before = await dimensions();
  const launcherBefore = await settledLauncher();
  await enterPicking(page);
  await dialog(page).getByRole('button', { name: '选词组', exact: true }).tap();
  await pickWord(page, 'sop').tap();
  await pickWord(page, 'critics').tap();
  await scrollPage(page, 64);
  expect(await dimensions()).toEqual(before);
  const positions = await page.locator('#xenglish-root').evaluate(host => ({
    overlay: getComputedStyle(host.shadowRoot.querySelector('.overlay')).position,
    dock: getComputedStyle(host.shadowRoot.querySelector('.article-dock')).position
  }));
  expect(positions).toEqual({ overlay: 'fixed', dock: 'fixed' });
  await close(page);
  const launcherAfter = await settledLauncher();
  expect(launcherAfter.x).toBeCloseTo(launcherBefore.x, 1);
  expect(launcherAfter.y).toBeCloseTo(launcherBefore.y, 1);
  await scrollPage(page, 950);
  expect(await dimensions()).toEqual(before);
  expect(before.width).toBeLessThanOrEqual(390);
});
