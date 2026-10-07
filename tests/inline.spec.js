const { test, expect } = require('@playwright/test');
const { SENTENCE, DEFINITION, mount, enterPicking, dialog, launcher, pickWord, requestCount, requests, close, gestureScroll, scrollPage } = require('./helpers');

const selection = page => dialog(page).locator('[data-picker-selection]');
const confirm = page => dialog(page).getByRole('button', { name: '查看词义', exact: true });
const sourceSelector = '#tweet-a [data-testid="tweetText"]';
const phraseMode = page => dialog(page).getByRole('button', { name: '选词组', exact: true }).tap();

for (const width of [390, 320]) {
  test(`original-text picking at ${width}px uses aligned touch targets and a compact unlocked toolbar`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await mount(page, { beforeInject: page => page.locator(sourceSelector).evaluate(el => {
      window.__originalInlineText = el.innerHTML;
      window.__originalInlineSpan = el.querySelector('span');
    }) });
    await enterPicking(page);
    await expect(dialog(page)).toHaveClass(/inline-mode/);
    await expect(dialog(page)).toHaveAttribute('aria-modal', 'false');
    await expect(dialog(page).locator('.picker-copy, .source')).toHaveCount(0);
    await expect(dialog(page).getByText(SENTENCE, { exact: true })).toHaveCount(0);
    const toolbar = await dialog(page).boundingBox();
    expect(toolbar.x).toBeGreaterThanOrEqual(8);
    expect(toolbar.x + toolbar.width).toBeLessThanOrEqual(width - 8);
    expect(toolbar.y).toBeGreaterThanOrEqual(8);
    expect(toolbar.y + toolbar.height).toBeLessThanOrEqual(836);
    expect(toolbar.height).toBeLessThanOrEqual(220);
    expect(await page.evaluate(() => [document.documentElement.style.overflow, document.body.style.overflow])).not.toContain('hidden');
    const hit = pickWord(page, 'contrition');
    await expect(hit).toBeVisible();
    let target;
    await expect.poll(async () => { target = await hit.boundingBox(); return Boolean(target); }).toBe(true);
    const word = await page.locator(sourceSelector).evaluate(el => {
      const range = document.createRange();
      range.setStart(el.querySelectorAll('span')[0].firstChild, 0);
      range.setEnd(el.querySelectorAll('span')[1].firstChild, 7);
      const rect = range.getBoundingClientRect();
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    });
    expect(Math.abs(target.x - word.x)).toBeLessThanOrEqual(3);
    expect(Math.abs(target.y - word.y)).toBeLessThanOrEqual(3);
    expect(target.width).toBeGreaterThanOrEqual(word.width - 3);
    expect(target.x + target.width / 2).toBeGreaterThanOrEqual(word.x);
    expect(target.x + target.width / 2).toBeLessThanOrEqual(word.x + word.width);
    expect(target.y + target.height / 2).toBeGreaterThanOrEqual(word.y);
    expect(target.y + target.height / 2).toBeLessThanOrEqual(word.y + word.height);
    await hit.tap();
    await expect(dialog(page).getByRole('heading', { name: 'contrition', exact: true })).toBeVisible();
    expect(await page.locator(sourceSelector).evaluate(el => el.innerHTML === window.__originalInlineText && el.querySelector('span') === window.__originalInlineSpan)).toBe(true);
    await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
    await expect(dialog(page)).toHaveClass(/word-mode/);
    expect((await requests(page)).map(call => call.input.task)).toEqual(['define']);
  });
}

test('scroll keeps the selected original words visible and aligned without replacing touch targets', async ({ page }) => {
  await mount(page);
  await enterPicking(page);
  await phraseMode(page);
  await pickWord(page, 'sop').tap();
  await pickWord(page, 'critics').tap();
  await expect(selection(page)).toHaveText('sop to his critics');
  const selector = `[data-xenglish-pick-start="${SENTENCE.indexOf('sop')}"][aria-label="选择 sop"]`;
  await expect(page.locator(selector)).toBeVisible();
  const { before, samples } = await gestureScroll(page, selector, 50, true);
  for (const sample of samples) {
    expect(sample).toMatchObject({ same: true, connected: true, visible: true, pressed: 'true', pageReceivesInput: true });
  }
  expect(before.y - samples.at(-1).y).toBeCloseTo(50, 0);
  await expect(selection(page)).toHaveText('sop to his critics');
  await scrollPage(page, 950);
  await expect(page.locator(`${selector}:visible`)).toHaveCount(0);
  await expect(selection(page)).toHaveText('sop to his critics');
  await scrollPage(page, 0);
  await expect(page.locator(selector)).toBeVisible();
  await expect(page.locator(selector)).toHaveAttribute('aria-pressed', 'true');
  expect(await requestCount(page)).toBe(0);
  await confirm(page).tap();
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  expect((await requests(page))[0].input).toMatchObject({ task: 'define', term: 'sop to his critics', start: SENTENCE.indexOf('sop') });
});

test('reselecting ignores a late recommendation and closing clears the quick lookup session', async ({ page }) => {
  await mount(page, { autoRespond: false });
  await enterPicking(page);
  await dialog(page).getByRole('button', { name: '检查词汇', exact: true }).tap();
  await expect.poll(() => requestCount(page)).toBe(1);
  await dialog(page).getByRole('button', { name: '重选', exact: true }).tap();
  await pickWord(page, 'apology').tap();
  await expect(dialog(page).getByRole('heading', { name: 'apology', exact: true })).toBeVisible();
  expect(await requestCount(page)).toBe(1);
  await page.evaluate(() => window.__gm.respond(0));
  await expect.poll(() => requestCount(page)).toBe(2);
  await expect(dialog(page).getByRole('heading', { name: 'apology', exact: true })).toBeVisible();
  await expect(dialog(page).locator('.body')).toHaveAttribute('aria-busy', 'true');
  await expect(page.locator('[data-xenglish-mark]')).toHaveCount(0);
  await close(page);
  await page.evaluate(() => window.__gm.respond(1));
  await expect(page.locator('.inline-hit')).toHaveCount(0);
  await expect(dialog(page)).toBeHidden();
  await enterPicking(page);
  await expect(confirm(page)).toHaveCount(0);
  await expect(dialog(page).getByRole('heading', { name: 'apology', exact: true })).toHaveCount(0);
  await phraseMode(page);
  await expect(confirm(page)).toBeDisabled();
  await expect(selection(page)).not.toContainText('apology');
  expect((await requests(page)).map(call => call.input.task)).toEqual(['select', 'define']);
});

test('recycling the original text retires its recommendation while feed picking continues', async ({ page }) => {
  await mount(page, { autoRespond: false });
  await enterPicking(page);
  await dialog(page).getByRole('button', { name: '检查词汇', exact: true }).tap();
  await expect.poll(() => requestCount(page)).toBe(1);
  await page.locator(sourceSelector).evaluate(el => { el.textContent = 'The morning was quiet and the coffee was warm.'; });
  await expect(dialog(page)).toHaveClass(/inline-mode/);
  await expect(pickWord(page, 'contrition')).toHaveCount(0);
  await expect(pickWord(page, 'morning')).toBeVisible();
  await page.evaluate(() => window.__gm.respond(0));
  await expect(dialog(page)).toHaveClass(/inline-mode/);
  await expect(page.locator('[data-xenglish-mark]')).toHaveCount(0);
  expect((await requests(page)).map(call => call.input.task)).toEqual(['select']);
});

test('replacing a tweet text node with identical text retires its pending quick lookup', async ({ page }) => {
  await mount(page, { autoRespond: false });
  await enterPicking(page);
  await pickWord(page, 'apology').tap();
  await expect.poll(() => requestCount(page)).toBe(1);
  await page.locator(sourceSelector).evaluate(el => { el.replaceWith(el.cloneNode(true)); });
  await expect(dialog(page)).toHaveClass(/inline-mode/);
  await expect(page.locator('[data-xenglish-active-word="apology"]')).toHaveCount(0);
  await expect(pickWord(page, 'apology')).toBeVisible();
  await page.evaluate(() => window.__gm.respond(0));
  await expect(dialog(page)).toHaveClass(/inline-mode/);
  expect(await requestCount(page)).toBe(1);
});

test('picking the second occurrence of a repeated word sends its actual source offsets', async ({ page }) => {
  const text = 'The bank approved the loan, then we rested on the river bank.';
  await mount(page, { beforeInject: page => page.locator(sourceSelector).evaluate((el, text) => { el.textContent = text; }, text) });
  await enterPicking(page);
  const second = page.locator(`[data-xenglish-pick-start="${text.lastIndexOf('bank')}"]`).first();
  await second.tap();
  await expect(dialog(page).getByRole('heading', { name: 'bank', exact: true })).toBeVisible();
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  expect((await requests(page))[0].input).toMatchObject({ task: 'define', term: 'bank', start: text.lastIndexOf('bank'), end: text.lastIndexOf('bank') + 4, occurrence: { before: text.slice(0, text.lastIndexOf('bank')), selected: 'bank', after: '.' } });
});

test('original links remain directly tappable and never receive picking hit targets', async ({ page }) => {
  await mount(page, { beforeInject: page => page.locator(sourceSelector).evaluate(el => {
    el.innerHTML = 'We should read this <a href="/source">source</a> before discussing contrition.';
    window.__inlineSourceLink = el.querySelector('a');
    window.__inlineSourceLink.addEventListener('click', event => { event.preventDefault(); window.__inlineLinkClicks = (window.__inlineLinkClicks || 0) + 1; });
  }) });
  await enterPicking(page);
  await expect(page.getByRole('button', { name: '选择 source', exact: true })).toHaveCount(0);
  await page.locator(`${sourceSelector} a`).tap();
  expect(await page.evaluate(() => window.__inlineLinkClicks)).toBe(1);
  expect(await page.locator(`${sourceSelector} a`).evaluate(el => el === window.__inlineSourceLink)).toBe(true);
  expect(await requestCount(page)).toBe(0);
});


test('a phrase crossing a link keeps its valid range and can still be adjusted in the source', async ({ page }) => {
  await mount(page, { beforeInject: page => page.locator(sourceSelector).evaluate(el => {
    el.innerHTML = 'We should read this <a href="/source">source</a> before discussing contrition.';
  }) });
  await enterPicking(page);
  await phraseMode(page);
  await pickWord(page, 'should').tap();
  await pickWord(page, 'this').tap();
  await expect(selection(page)).toHaveText('should read this');
  await pickWord(page, 'contrition').tap();
  await expect(selection(page)).toHaveText('should read this');
  await expect(dialog(page)).toContainText('不跨过链接');
  expect(await requestCount(page)).toBe(0);
  await pickWord(page, 'read').tap();
  await expect(selection(page)).toHaveText('should read');
  await expect(dialog(page).getByRole('alert')).toBeHidden();
  await expect(confirm(page)).toBeEnabled();
  await confirm(page).tap();
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  expect((await requests(page)).map(call => [call.input.task, call.input.term])).toEqual([['define', 'should read']]);
});

test('phrase selection expands and shrinks both ends directly in the original text', async ({ page }) => {
  await mount(page, { beforeInject: page => page.locator(sourceSelector).evaluate(el => {
    window.__sourceMarkup = el.innerHTML;
    window.__sourceNodes = [...el.childNodes];
  }) });
  await enterPicking(page);
  await phraseMode(page);
  await expect(confirm(page)).toBeDisabled();
  await expect(dialog(page).getByRole('button', { name: /^改[起终]点$/ })).toHaveCount(0);
  await pickWord(page, 'like').tap();
  await pickWord(page, 'his').tap();
  await expect(selection(page)).toHaveText('like contrition than a sop to his');
  await pickWord(page, 'critics').tap();
  await expect(selection(page)).toHaveText('like contrition than a sop to his critics');
  await expect(dialog(page)).toContainText('点外侧扩选，点选区内缩选。');
  // Repeating either existing boundary must not unexpectedly collapse the phrase.
  await pickWord(page, 'like').tap();
  await pickWord(page, 'critics').tap();
  await expect(selection(page)).toHaveText('like contrition than a sop to his critics');
  await pickWord(page, 'sop').tap();
  await expect(selection(page)).toHaveText('like contrition than a sop');
  await pickWord(page, 'contrition').tap();
  await expect(selection(page)).toHaveText('contrition than a sop');
  await pickWord(page, 'less').tap();
  await expect(selection(page)).toHaveText('less like contrition than a sop');
  await pickWord(page, 'critics').tap();
  await expect(selection(page)).toHaveText('less like contrition than a sop to his critics');
  await pickWord(page, 'contrition').tap();
  await expect(selection(page)).toHaveText('contrition than a sop to his critics');
  expect(await page.locator(sourceSelector).evaluate(el => el.innerHTML === window.__sourceMarkup && [...el.childNodes].every((node, index) => node === window.__sourceNodes[index]))).toBe(true);
  expect(await requestCount(page)).toBe(0);
  await confirm(page).tap();
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  const term = 'contrition than a sop to his critics';
  expect((await requests(page))[0].input).toMatchObject({ task: 'define', term, start: SENTENCE.indexOf(term), end: SENTENCE.indexOf(term) + term.length });
});

test('right-to-left picking keeps later edits attached to the nearest phrase boundary', async ({ page }) => {
  await mount(page);
  await enterPicking(page);
  await phraseMode(page);
  await pickWord(page, 'sop').tap();
  await pickWord(page, 'less').tap();
  await expect(selection(page)).toHaveText('less like contrition than a sop');
  await pickWord(page, 'apology').tap();
  await expect(selection(page)).toHaveText('apology sounded less like contrition than a sop');
  await pickWord(page, 'like').tap();
  await expect(selection(page)).toHaveText('like contrition than a sop');
  await pickWord(page, 'than').tap();
  await expect(selection(page)).toHaveText('than a sop');
  await pickWord(page, 'critics').tap();
  await expect(selection(page)).toHaveText('than a sop to his critics');
  await pickWord(page, 'to').tap();
  await expect(selection(page)).toHaveText('than a sop to');
  expect(await requestCount(page)).toBe(0);
});

test('overlong phrases preserve the last useful range and can still be shortened', async ({ page }) => {
  const text = 'Beginning middle further ' + 'longword '.repeat(16) + 'ending';
  await mount(page, { beforeInject: page => page.locator(sourceSelector).evaluate((el, text) => { el.textContent = text; }, text) });
  await enterPicking(page);
  await phraseMode(page);
  await pickWord(page, 'Beginning').tap();
  await pickWord(page, 'further').tap();
  await expect(selection(page)).toHaveText('Beginning middle further');
  await pickWord(page, 'ending').tap();
  await expect(selection(page)).toHaveText('Beginning middle further');
  await expect(dialog(page)).toContainText('120');
  expect(await requestCount(page)).toBe(0);
  await pickWord(page, 'middle').tap();
  await expect(selection(page)).toHaveText('Beginning middle');
  await confirm(page).tap();
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  expect((await requests(page))[0].input.term).toBe('Beginning middle');
});
