const { test, expect } = require('@playwright/test');
const { DEFAULT_CONFIG, SENTENCE, DEFINITION, EXAMPLE, mount, enterPicking, dialog, launcher, selectText, pickWord, requests, requestCount, close, openSettings, gestureScroll, scrollPage } = require('./helpers');

const lookup = (page, term) => page.getByRole('button', { name: `查询选中的 ${term}`, exact: true });
async function openFromSelection(page, term = 'apology') {
  await selectText(page, term);
  const anchor = await page.evaluate(() => {
    const rect = window.getSelection().getRangeAt(0).getBoundingClientRect();
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
  });
  await lookup(page, term).tap();
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  return anchor;
}
async function unlocked(page) {
  const overflow = await page.evaluate(() => [document.documentElement.style.overflow, document.body.style.overflow]);
  expect(overflow).not.toContain('hidden');
}
async function hasNoProtrudingTail(page) {
  const decoration = await dialog(page).evaluate(node => {
    const style = getComputedStyle(node, '::after');
    const bounds = node.getBoundingClientRect();
    return { visible: style.display !== 'none' && !['none', 'normal'].includes(style.content),
      top: parseFloat(style.top), left: parseFloat(style.left), width: parseFloat(style.width), height: parseFloat(style.height),
      cardWidth: bounds.width, cardHeight: bounds.height, pointerEvents: style.pointerEvents,
      clipPath: style.clipPath, transform: style.transform };
  });
  // The inset reading plane uses ::after. It must stay inside the card and
  // cannot intercept input; a protruding/rotated pointer still fails this check.
  if (decoration.visible) {
    expect(decoration.top).toBeGreaterThanOrEqual(0);
    expect(decoration.left).toBeGreaterThanOrEqual(0);
    expect(decoration.left + decoration.width).toBeLessThanOrEqual(decoration.cardWidth);
    expect(decoration.top + decoration.height).toBeLessThanOrEqual(decoration.cardHeight);
    expect(decoration.pointerEvents).toBe('none');
    expect(decoration.clipPath).toBe('none');
    expect(decoration.transform).toBe('none');
  }
}
async function fitsViewport(page, width) {
  const bounds = await dialog(page).boundingBox();
  expect(bounds.x).toBeGreaterThanOrEqual(8);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(width - 8);
  expect(bounds.y).toBeGreaterThanOrEqual(8);
  expect(bounds.y + bounds.height).toBeLessThanOrEqual(836);
  expect(bounds.width).toBeLessThanOrEqual(320);
  expect(bounds.height).toBeLessThanOrEqual(380);
  return bounds;
}

for (const width of [390, 320]) {
  test(`a ${width}px viewport shows a compact nonmodal definition above the selected word`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await mount(page);
    const anchor = await openFromSelection(page);
    await expect(dialog(page)).toHaveAttribute('aria-modal', 'false');
    await expect(dialog(page)).toHaveAttribute('data-placement', 'above');
    await hasNoProtrudingTail(page);
    const bounds = await fitsViewport(page, width);
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(anchor.y - 4);
    await expect(dialog(page).getByText(SENTENCE, { exact: true })).toHaveCount(0);
    await expect(dialog(page).locator('.source')).toHaveCount(0);
    const overlay = await page.locator('#xenglish-root').evaluate(el => {
      const style = getComputedStyle(el.shadowRoot.querySelector('.overlay'));
      return { background: style.backgroundColor, events: style.pointerEvents };
    });
    expect(overlay.background).toBe('rgba(0, 0, 0, 0)');
    expect(overlay.events).toBe('none');
    await unlocked(page);
  });
}

test('a word near the top gets a popup below it without covering the word', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await mount(page, { beforeInject: page => page.locator('.lead-space').evaluate(el => { el.style.height = '0px'; }) });
  const anchor = await openFromSelection(page);
  await expect(dialog(page)).toHaveAttribute('data-placement', 'below');
  await hasNoProtrudingTail(page);
  const bounds = await fitsViewport(page, 390);
  expect(bounds.y).toBeGreaterThanOrEqual(anchor.y + anchor.height + 4);
});

test('scrolling keeps the word popup attached and restores it after its source returns onscreen', async ({ page }) => {
  await mount(page);
  await openFromSelection(page);
  await unlocked(page);
  // Measure steady scroll following after entry has finished. Interrupting the
  // scale/translation mid-entry is covered separately in motion.spec.js.
  await dialog(page).evaluate(async node => {
    await Promise.allSettled(node.getAnimations().map(animation => animation.finished));
    await new Promise(resolve => requestAnimationFrame(resolve));
  });
  const { before, samples } = await gestureScroll(page, '.sheet.word-mode', 80);
  for (const sample of samples) expect(sample).toMatchObject({ same: true, connected: true, visible: true });
  expect(before.y - samples.at(-1).y).toBeCloseTo(80, 0);
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  const sheet = page.locator('.sheet.word-mode');
  await scrollPage(page, 950);
  await expect(sheet).toBeHidden();
  await expect(sheet).toHaveAttribute('aria-hidden', 'true');
  await scrollPage(page, 0);
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  await expect(sheet).not.toHaveAttribute('aria-hidden', 'true');
  expect(await requestCount(page)).toBe(1);
  await page.locator('#tweet-a [data-testid="tweetText"]').evaluate(el => { el.textContent = 'The source post was replaced while the card was open.'; });
  await expect(dialog(page)).toBeHidden();
  await expect(launcher(page)).toBeVisible();
});


test('a temporarily offscreen popup allows native lookup in another tweet without restoring the old word', async ({ page }) => {
  await mount(page);
  await openFromSelection(page, 'apology');
  await scrollPage(page, 430);
  await expect(page.locator('.sheet.word-mode')).toBeHidden();
  await expect(launcher(page)).toBeVisible();
  await selectText(page, 'coffee', { selector: '#tweet-b [data-testid="tweetText"]' });
  await expect(lookup(page, 'coffee')).toBeVisible();
  await lookup(page, 'coffee').tap();
  await expect(dialog(page).getByRole('heading', { name: 'coffee', exact: true })).toBeVisible();
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  await scrollPage(page, 0);
  await expect(dialog(page).getByRole('heading', { name: 'coffee', exact: true })).toBeVisible();
  expect((await requests(page)).map(call => [call.input.task, call.input.term])).toEqual([['define', 'apology'], ['define', 'coffee']]);
});

test('an outside touch dismisses the popup and reaches the original page', async ({ page }) => {
  await mount(page);
  await page.locator('body > header').evaluate(el => { el.addEventListener('click', () => { window.__outsideClicks = (window.__outsideClicks || 0) + 1; }); });
  await openFromSelection(page);
  await page.locator('body > header').tap();
  await expect(dialog(page)).toBeHidden();
  expect(await page.evaluate(() => window.__outsideClicks)).toBe(1);
  await unlocked(page);
});

test('expansion and scrolling inside the word popup keep it open and inside the screen', async ({ page }) => {
  const verbose = {
    ...DEFINITION,
    definition: 'A feeling of sincere regret about an action that has caused another person harm. '.repeat(6).trim(),
    chinese: '对自己造成的伤害感到真诚后悔。'.repeat(6)
  };
  await mount(page, { responses: { define: verbose } });
  await selectText(page, 'apology');
  await lookup(page, 'apology').tap();
  await expect(dialog(page).getByText(verbose.definition, { exact: true })).toBeVisible();
  const pageY = await page.evaluate(() => scrollY);
  const settleCard = () => dialog(page).evaluate(async node => {
    await Promise.allSettled(node.getAnimations({ subtree: true }).map(animation => animation.finished));
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  const tapInsideCard = async name => {
    await settleCard();
    const target = dialog(page).getByRole('button', { name, exact: true });
    // Locator.tap scrolls every scrollable ancestor before tapping. On this
    // document-anchored card WebKit also scrolls the outer page by 218px, even
    // with the 0.10.0 script, taking the source and card offscreen. Model a user
    // scrolling only the card's content, then tapping its visible button.
    await target.evaluate(async node => {
      const scroller = node.closest('.body');
      const bounds = node.getBoundingClientRect();
      const inside = scroller.getBoundingClientRect();
      scroller.scrollTop += bounds.top - inside.top - (scroller.clientHeight - bounds.height) / 2;
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    const bounds = await target.boundingBox();
    const inside = await dialog(page).locator('.body').boundingBox();
    expect(bounds.y).toBeGreaterThanOrEqual(inside.y);
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(inside.y + inside.height);
    expect(bounds.y).toBeGreaterThanOrEqual(8);
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(836);
    await page.touchscreen.tap(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
    expect(await page.evaluate(() => scrollY)).toBe(pageY);
  };
  await tapInsideCard('查看中文');
  await expect(dialog(page).getByText(verbose.chinese, { exact: true })).toBeVisible();
  await tapInsideCard('换个语境');
  await expect(dialog(page).getByText(EXAMPLE.example, { exact: true })).toBeVisible();
  await expect(dialog(page)).toHaveAttribute('aria-modal', 'false');
  await settleCard();
  const scroller = dialog(page).locator('.body');
  expect(await scroller.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
  await scroller.evaluate(el => new Promise(resolve => {
    el.addEventListener('scroll', () => resolve(), { once: true });
    el.scrollTop = el.scrollTop > 0 ? 0 : el.scrollHeight;
  }));
  await expect(dialog(page)).toBeVisible();
  await fitsViewport(page, 390);
  await unlocked(page);
  expect(await page.evaluate(() => scrollY)).toBe(pageY);
});

test('tapping a second marked word replaces a pending popup and ignores the first late response', async ({ page }) => {
  await mount(page, { config: DEFAULT_CONFIG, autoRespond: false });
  await expect.poll(() => requestCount(page)).toBe(1);
  await page.evaluate(() => window.__gm.respond(0));
  await page.getByRole('button', { name: '查看 contrition', exact: true }).first().tap();
  await expect.poll(() => requestCount(page)).toBe(2);
  await page.getByRole('button', { name: '查看 a sop to his critics', exact: true }).first().tap();
  await expect(dialog(page).getByRole('heading', { name: 'a sop to his critics', exact: true })).toBeVisible();
  expect(await requestCount(page)).toBe(2);
  await page.evaluate(() => window.__gm.respond(1));
  await expect.poll(() => requestCount(page)).toBe(3);
  await expect(dialog(page).getByRole('heading', { name: 'a sop to his critics', exact: true })).toBeVisible();
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toHaveCount(0);
  const nextDefinition = 'A small concession intended to quiet criticism without making a substantial change.';
  await page.evaluate(definition => window.__gm.respond(2, { certainty: 'clear', definition, chinese: '为平息批评作出的小让步。', sense: 'a concession to appease critics' }), nextDefinition);
  await expect(dialog(page).getByText(nextDefinition, { exact: true })).toBeVisible();
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toHaveCount(0);
  expect((await requests(page)).map(request => request.input.task)).toEqual(['select', 'define', 'define']);
});

test('direct popover settings use a modal sheet while phrase selection returns to original text', async ({ page }) => {
  await mount(page);
  const phrase = 'a sop to his critics';
  await openFromSelection(page, phrase);
  await openSettings(page);
  await expect(dialog(page)).toHaveAttribute('aria-modal', 'true');
  await expect(page.getByLabel('API Key', { exact: true })).toBeVisible();
  await dialog(page).getByRole('button', { name: '取消', exact: true }).click();
  await expect(dialog(page).getByRole('heading', { name: phrase, exact: true })).toBeVisible();
  await unlocked(page);
  await dialog(page).getByRole('button', { name: '选词组', exact: true }).tap();
  await expect(dialog(page)).toHaveAttribute('aria-modal', 'false');
  await expect(dialog(page)).toHaveClass(/inline-mode/);
  await unlocked(page);
  await expect(dialog(page).getByRole('button', { name: '点词即查', exact: true })).toBeVisible();
  await expect(dialog(page).locator('[data-picker-selection]')).toHaveText(phrase);
  await expect(dialog(page).getByRole('button', { name: '查看词义', exact: true })).toBeEnabled();
  expect(await requestCount(page)).toBe(1);
  await close(page);
  await unlocked(page);
});

test('settings cancel and save return to the same completed word without new requests', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await mount(page);
  await enterPicking(page);
  const readingScroll = await page.evaluate(() => scrollY);
  await dialog(page).getByRole('button', { name: '选词组', exact: true }).tap();
  await pickWord(page, 'contrition').tap();
  await dialog(page).getByRole('button', { name: '查看词义', exact: true }).tap();
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  await dialog(page).getByRole('button', { name: '查看中文', exact: true }).tap();
  await dialog(page).getByRole('button', { name: '换个语境', exact: true }).tap();
  await expect(dialog(page).getByText(EXAMPLE.example, { exact: true })).toBeVisible();
  await dialog(page).getByRole('button', { name: '查看例句中文', exact: true }).tap();
  await expect(dialog(page).locator('.word-pronunciation')).toBeVisible();
  const traffic = () => page.evaluate(() => ({ ai: window.__gm.requests.length, dictionary: window.__gm.dictionaryRequests.length }));
  const before = await traffic();
  for (const action of ['取消', '保存并返回']) {
    const sourceScroll = await page.evaluate(() => scrollY);
    await openSettings(page);
    await dialog(page).getByRole('button', { name: action, exact: true }).click();
    await expect(dialog(page)).toHaveClass(/word-mode/);
    await expect(dialog(page).getByRole('heading', { name: 'contrition', exact: true })).toBeVisible();
    await expect(dialog(page).getByText(DEFINITION.chinese, { exact: true })).toBeVisible();
    await expect(dialog(page).getByText(EXAMPLE.example, { exact: true })).toBeVisible();
    await expect(dialog(page).getByText(EXAMPLE.chinese, { exact: true })).toBeVisible();
    await unlocked(page);
    // Modal unlock has a guarded next-frame scroll repair. Settle that repair
    // before the next programmatic scroll, which is not deliberate user input.
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    expect(await page.evaluate(() => scrollY)).toBe(sourceScroll);
    expect(await traffic()).toEqual(before);
  }
  await scrollPage(page, 950);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  expect(await page.evaluate(() => scrollY)).toBe(950);
  await expect(launcher(page)).toBeVisible();
  await launcher(page).tap();
  await expect(dialog(page).getByRole('button', { name: '点词即查', exact: true })).toBeVisible();
  await scrollPage(page, readingScroll);
  await pickWord(page, 'contrition').tap();
  await expect(dialog(page).locator('[data-picker-selection]')).toHaveText('contrition');
  await openSettings(page);
  await dialog(page).getByRole('button', { name: '取消', exact: true }).click();
  await expect(dialog(page)).toHaveClass(/inline-mode/);
  await expect(dialog(page).getByRole('button', { name: '点词即查', exact: true })).toBeVisible();
  await expect(dialog(page).locator('[data-picker-selection]')).toHaveText('contrition');
  expect(await traffic()).toEqual(before);
});

test('tapping a word on the original text replaces its toolbar with an anchored popup', async ({ page }) => {
  await mount(page);
  await enterPicking(page);
  await expect(dialog(page)).toHaveAttribute('aria-modal', 'false');
  await page.getByRole('button', { name: '选择 apology', exact: true }).tap();
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  await expect(dialog(page)).toHaveAttribute('aria-modal', 'false');
  await expect(dialog(page)).toHaveAttribute('data-placement', 'above');
  await unlocked(page);
  expect((await requests(page)).map(request => request.input.task)).toEqual(['define']);
});
