const { test, expect } = require('@playwright/test');
const { mount, selectText, dialog, DEFINITION, scrollPage } = require('./helpers');

async function openWord(page, options = {}) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await mount(page, options);
  await selectText(page, 'apology');
  await page.getByRole('button', { name: '查询选中的 apology', exact: true }).tap();
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

async function geometry(page) {
  return page.evaluate(() => {
    const sheet = document.querySelector('#xenglish-root').shadowRoot.querySelector('.sheet');
    const source = document.querySelector('#tweet-a [data-testid="tweetText"]');
    const text = source.firstChild;
    const start = text.textContent.indexOf('apology');
    const range = document.createRange();
    range.setStart(text, start); range.setEnd(text, start + 7);
    const anchor = range.getBoundingClientRect();
    const card = sheet.getBoundingClientRect();
    return { anchorTop: anchor.top, anchorBottom: anchor.bottom, cardTop: card.top, cardBottom: card.bottom,
      height: card.height, side: sheet.getAttribute('data-placement'), maxHeight: sheet.style.maxHeight,
      top: sheet.style.top, bottom: sheet.style.bottom, position: getComputedStyle(sheet).position };
  });
}

test('the source and popup scroll together even when positioning frames cannot run', async ({ page }) => {
  await openWord(page);
  const before = await geometry(page);
  expect(before.position).toBe('absolute');
  await page.evaluate(async () => {
    const original = window.requestAnimationFrame;
    window.requestAnimationFrame = () => 0;
    try {
      await new Promise(resolve => {
        window.addEventListener('scroll', resolve, { once: true });
        window.scrollBy(0, 70);
      });
    } finally { window.requestAnimationFrame = original; }
  });
  const after = await geometry(page);
  expect(before.anchorTop - after.anchorTop).toBeCloseTo(70, 1);
  expect(before.cardTop - after.cardTop).toBeCloseTo(70, 1);
  expect(after.anchorTop - after.cardBottom).toBeCloseTo(10, 1);
  expect(after.bottom).toBe(before.bottom);
});

test('crossing the old available-space threshold never flips or resizes the card', async ({ page }) => {
  await openWord(page);
  const initial = await geometry(page);
  expect(initial.side).toBe('above');
  for (const y of [90, 155, 180, 150, 100, 160, 0]) {
    await scrollPage(page, y);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const sample = await geometry(page);
    expect(sample.side).toBe('above');
    expect(sample.height).toBeCloseTo(initial.height, 1);
    expect(sample.maxHeight).toBe(initial.maxHeight);
    expect(sample.anchorTop - sample.cardBottom).toBeCloseTo(10, 1);
    expect(sample.bottom).toBe(initial.bottom);
  }
});

test('a settled popup does not repeatedly rewrite size or coordinates', async ({ page }) => {
  await openWord(page);
  const writes = await page.evaluate(async () => {
    const sheet = document.querySelector('#xenglish-root').shadowRoot.querySelector('.sheet');
    let writes = 0;
    const observer = new MutationObserver(records => { writes += records.length; });
    observer.observe(sheet, { attributes: true, attributeFilter: ['style'] });
    for (let frame = 0; frame < 12; frame += 1) {
      await new Promise(resolve => requestAnimationFrame(resolve));
      window.dispatchEvent(new Event('scroll'));
    }
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    observer.disconnect();
    return writes;
  });
  expect(writes).toBe(0);
});

test('expanding Chinese grows upward without moving the bottom anchor or flipping sides', async ({ page }) => {
  const chinese = '真诚地为自己犯下的过错感到后悔，并且想要弥补伤害。'.repeat(12);
  await openWord(page, { responses: { define: { ...DEFINITION, chinese } } });
  const before = await geometry(page);
  await dialog(page).getByRole('button', { name: '查看中文', exact: true }).tap();
  await expect(dialog(page).getByText(chinese, { exact: true })).toBeVisible();
  const after = await geometry(page);
  expect(after.side).toBe(before.side);
  expect(after.height).toBeGreaterThan(before.height);
  expect(after.cardBottom).toBeCloseTo(before.cardBottom, 1);
  expect(after.maxHeight).toBe(before.maxHeight);
  expect(after.top).toBe('auto');
  expect(after.bottom).toBe(before.bottom);
  expect(await dialog(page).locator('.body').evaluate(node => node.scrollHeight > node.clientHeight)).toBe(true);
});

test('source layout changes retarget the same occurrence without changing the chosen side', async ({ page }) => {
  await openWord(page);
  const before = await geometry(page);
  await page.locator('.lead-space').evaluate(node => { node.style.height = '275px'; });
  await expect.poll(async () => (await geometry(page)).cardBottom).toBeCloseTo(before.cardBottom + 55, 1);
  const after = await geometry(page);
  expect(after.side).toBe(before.side);
  expect(after.anchorTop - after.cardBottom).toBeCloseTo(10, 1);
});

test('a short loading state reserves readable space for the eventual definition', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await mount(page, { autoRespond: false, beforeInject: page => page.locator('.lead-space').evaluate(node => { node.style.height = '30px'; }) });
  await selectText(page, 'apology');
  await page.getByRole('button', { name: '查询选中的 apology', exact: true }).tap();
  await expect(dialog(page)).toHaveAttribute('data-placement', 'below');
  const pending = await geometry(page);
  await page.evaluate(() => window.__gm.respond(0));
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  const loaded = await geometry(page);
  expect(loaded.side).toBe('below');
  expect(loaded.cardTop).toBeCloseTo(pending.cardTop, 1);
  expect(parseFloat(loaded.maxHeight)).toBeGreaterThanOrEqual(188);
});

test('an anchored popup grows upward throughout expansion with positioning frames suspended', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await mount(page, { responses: { define: { ...DEFINITION, chinese: '真诚地为自己犯下的过错感到后悔，并想弥补伤害。'.repeat(4) } } });
  await selectText(page, 'apology');
  await page.getByRole('button', { name: '查询选中的 apology', exact: true }).tap();
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  await expect(dialog(page)).toHaveAttribute('data-placement', 'above');
  const result = await dialog(page).evaluate(async sheet => {
    await Promise.allSettled(sheet.getAnimations({ subtree: true }).map(animation => animation.finished));
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const nativeFrame = window.requestAnimationFrame.bind(window);
    const frame = () => new Promise(resolve => nativeFrame(resolve));
    const read = () => {
      const bounds = sheet.getBoundingClientRect();
      return { bottom: bounds.bottom, height: bounds.height, pinnedBottom: sheet.style.bottom };
    };
    const initial = read();
    const samples = [];
    let expansion = null;
    window.requestAnimationFrame = () => 0;
    try {
      [...sheet.querySelectorAll('button')].find(node => (node.getAttribute('aria-label') || node.textContent) === '查看中文').click();
      expansion = sheet.getAnimations({ subtree: true }).find(animation => animation.id === 'xenglish-expand');
      if (!expansion) throw new Error('Chinese disclosure did not start its real expansion animation');
      // Sample the production WAAPI animation at exact progress points. CPU load
      // may skip real-time frames, but must not weaken the anchor/height checks.
      expansion.pause();
      const duration = expansion.effect.getComputedTiming().duration;
      // The viewport cap can be reached before 15% of a long disclosure.
      // Sample its initial growth too, retaining every anchor/bounds assertion.
      for (const progress of [0, .025, .05, .075, .10, .15, .30, .50, .72, .90, 1]) {
        expansion.currentTime = duration * progress;
        await frame();
        samples.push(read());
      }
    } finally {
      expansion?.finish();
      await frame();
      window.requestAnimationFrame = nativeFrame;
    }
    return { initial, samples };
  });
  expect(result.samples).toHaveLength(11);
  expect(result.samples.at(-1).height).toBeGreaterThan(result.initial.height + 30);
  expect(result.samples.some(sample => sample.height > result.initial.height + 5 && sample.height < result.samples.at(-1).height - 5)).toBe(true);
  for (const sample of [result.initial, ...result.samples]) {
    expect(Math.abs(sample.bottom - result.initial.bottom)).toBeLessThanOrEqual(1);
    expect(sample.pinnedBottom).toBe(result.initial.pinnedBottom);
  }
});
