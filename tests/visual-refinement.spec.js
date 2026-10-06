const { test, expect, chromium, devices } = require('@playwright/test');
const { chromiumOptions } = require('../scripts/chromium-options');
const {
  CONFIG_KEY, MANUAL_CONFIG, DEFINITION, EXAMPLE, mount, inject, dialog,
  launcher, openSettings, close, selectText, requestCount
} = require('./helpers');

const displayConfig = { ...MANUAL_CONFIG, showPhonetic: true, showPartOfSpeech: true };
const checkbox = (page, name) => page.getByRole('checkbox', { name, exact: true });
const displayRow = (page, name) => dialog(page).locator('label.display-option').filter({ has: checkbox(page, name) });

async function openDefinition(page, term = 'apology') {
  await selectText(page, term);
  await page.getByRole('button', { name: `查询选中的 ${term}`, exact: true }).tap();
  await expect(dialog(page).locator('.entry-definition')).toBeVisible();
}

async function assertActionTargets(page, count) {
  const result = await dialog(page).locator('.word-tools').evaluate(group => {
    const rect = group.getBoundingClientRect();
    return {
      left: rect.left, right: rect.right,
      width: group.clientWidth, scrollWidth: group.scrollWidth,
      buttons: [...group.querySelectorAll('button')]
        .filter(button => button.getBoundingClientRect().width > 0)
        .map(button => {
          const box = button.getBoundingClientRect();
          return { label: button.textContent, left: box.left, right: box.right,
            top: box.top, bottom: box.bottom, width: box.width, height: box.height,
            clientWidth: button.clientWidth, scrollWidth: button.scrollWidth };
        })
    };
  });
  expect(result.buttons).toHaveLength(count);
  expect(result.scrollWidth).toBeLessThanOrEqual(result.width + 1);
  expect(result.left).toBeGreaterThanOrEqual(0);
  expect(result.right).toBeLessThanOrEqual(320);
  for (const [index, button] of result.buttons.entries()) {
    expect(button.width, button.label).toBeGreaterThanOrEqual(44);
    expect(button.height, button.label).toBeGreaterThanOrEqual(44);
    expect(button.scrollWidth, button.label).toBeLessThanOrEqual(button.clientWidth + 1);
    expect(button.left, button.label).toBeGreaterThanOrEqual(result.left);
    expect(button.right, button.label).toBeLessThanOrEqual(result.right);
    if (index) expect(button.left).toBeGreaterThanOrEqual(result.buttons[index - 1].right);
  }
}

// Scroll the card body only. Locator scrolling may also move the source post,
// which changes the document-anchored card's position rather than testing it.
async function tapInCard(page, name) {
  const button = dialog(page).getByRole('button', { name, exact: true });
  await button.evaluate(async node => {
    const body = node.closest('.body');
    const target = node.getBoundingClientRect();
    const viewport = body.getBoundingClientRect();
    body.scrollTop += target.top - viewport.top - (body.clientHeight - target.height) / 2;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  const box = await button.boundingBox();
  const body = await dialog(page).locator('.body').boundingBox();
  expect(box.y).toBeGreaterThanOrEqual(body.y - 1);
  expect(box.y + box.height).toBeLessThanOrEqual(body.y + body.height + 1);
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
}

async function readSwitch(input) {
  return input.evaluate(node => {
    const style = getComputedStyle(node);
    const thumb = getComputedStyle(node, '::before');
    const translate = thumb.transform === 'none' ? 0 : new DOMMatrix(thumb.transform).m41;
    return {
      checked: node.checked, width: node.clientWidth,
      left: parseFloat(thumb.left) + translate, thumbWidth: parseFloat(thumb.width),
      thumbContent: thumb.content, track: style.backgroundColor, thumb: thumb.backgroundColor,
      animations: node.getAnimations({ subtree: true }).length
    };
  });
}

function assertSwitchPosition(state) {
  expect(state.thumbContent).not.toBe('none');
  expect(state.thumbWidth).toBeGreaterThan(0);
  expect(state.left).toBeGreaterThanOrEqual(0);
  expect(state.left + state.thumbWidth).toBeLessThanOrEqual(state.width + 1);
  const center = state.left + state.thumbWidth / 2;
  if (state.checked) expect(center).toBeGreaterThan(state.width / 2);
  else expect(center).toBeLessThan(state.width / 2);
}

function contrastRatio(first, second) {
  const luminance = color => color.match(/[\d.]+/g).slice(0, 3).map(Number)
    .reduce((sum, value, index) => {
      const channel = value / 255;
      return sum + (channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4) * [.2126, .7152, .0722][index];
    }, 0);
  const values = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return (values[0] + .05) / (values[1] + .05);
}

for (const certainty of ['clear', 'tentative']) {
  test(`the ${certainty} 320px action group keeps distinct touch targets as content changes`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 844 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await mount(page, { responses: { define: { ...DEFINITION, certainty } } });
    await openDefinition(page);
    await assertActionTargets(page, certainty === 'clear' ? 3 : 2);
    await tapInCard(page, '查看中文');
    await expect(dialog(page).locator('.gloss-meaning')).toHaveText(DEFINITION.chinese);
    await assertActionTargets(page, certainty === 'clear' ? 3 : 2);
    await tapInCard(page, '收起中文');
    await tapInCard(page, '更多');
    await expect(dialog(page).getByRole('button', { name: '更多', exact: true })).toHaveAttribute('aria-expanded', 'true');
    await tapInCard(page, '更多');
    await expect(dialog(page).locator('.word-more')).toBeHidden();
    expect(await requestCount(page)).toBe(1);
    if (certainty === 'clear') {
      await tapInCard(page, '换个语境');
      await expect(dialog(page).locator('.example-text')).toHaveText(EXAMPLE.example);
      await assertActionTargets(page, 2);
      expect(await requestCount(page)).toBe(2);
    } else {
      await expect(dialog(page).getByRole('button', { name: '换个语境', exact: true })).toHaveCount(0);
    }
  });
}

test('display switch rows support touch and keyboard and save independent preferences', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await mount(page, { config: displayConfig });
  await launcher(page).tap();
  await openSettings(page);
  const phonetic = checkbox(page, '显示音标');
  const partOfSpeech = checkbox(page, '显示词性');
  const row = displayRow(page, '显示音标');
  await row.scrollIntoViewIfNeeded();
  const bounds = await row.boundingBox();
  expect(bounds.height).toBeGreaterThanOrEqual(44);
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(320);
  // Tap the label's blank top-left area, outside the drawn switch.
  await row.tap({ position: { x: 8, y: 4 } });
  await expect(phonetic).not.toBeChecked();
  await expect(partOfSpeech).toBeChecked();
  await phonetic.focus();
  await page.keyboard.press('Space');
  await expect(phonetic).toBeChecked();
  await expect(phonetic).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(partOfSpeech).toBeFocused();
  await page.keyboard.press('Space');
  await expect(partOfSpeech).not.toBeChecked();
  await dialog(page).getByRole('button', { name: '保存并返回', exact: true }).tap();
  await expect(dialog(page).getByRole('button', { name: '返回阅读', exact: true })).toBeVisible();
  expect(await page.evaluate(key => window.__gm.store()[key], CONFIG_KEY)).toMatchObject({ showPhonetic: true, showPartOfSpeech: false });
  await page.reload();
  await inject(page);
  await launcher(page).tap();
  await openSettings(page);
  await expect(checkbox(page, '显示音标')).toBeChecked();
  await expect(checkbox(page, '显示词性')).not.toBeChecked();
  expect(await requestCount(page)).toBe(0);
});

test('reduced-motion switch reversals settle immediately and cancelling discards the draft', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await mount(page, { config: displayConfig });
  await launcher(page).tap();
  await openSettings(page);
  const original = await page.evaluate(key => window.__gm.store()[key], CONFIG_KEY);
  const phonetic = checkbox(page, '显示音标');
  await phonetic.scrollIntoViewIfNeeded();
  await phonetic.focus();
  for (const checked of [false, true, false]) {
    await page.keyboard.press('Space');
    if (checked) await expect(phonetic).toBeChecked();
    else await expect(phonetic).not.toBeChecked();
    const state = await readSwitch(phonetic);
    assertSwitchPosition(state);
    expect(state.animations).toBe(0);
  }
  await dialog(page).getByRole('button', { name: '取消', exact: true }).tap();
  await expect(dialog(page).getByRole('button', { name: '返回阅读', exact: true })).toBeVisible();
  expect(await page.evaluate(key => window.__gm.store()[key], CONFIG_KEY)).toEqual(original);
  await openSettings(page);
  await expect(checkbox(page, '显示音标')).toBeChecked();
  await expect(checkbox(page, '显示词性')).toBeChecked();
  await close(page);
  await expect(page.locator('.motion-exit')).toHaveCount(0);
  expect(await page.evaluate(() => document.body.inert)).toBe(false);
  expect(await requestCount(page)).toBe(0);
});

for (const colorScheme of ['light', 'dark']) {
  test(`${colorScheme} display switches keep visible thumb contrast in both states`, async ({ page }) => {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await mount(page, { config: displayConfig });
    await launcher(page).tap();
    await openSettings(page);
    const phonetic = checkbox(page, '显示音标');
    await phonetic.scrollIntoViewIfNeeded();
    await phonetic.focus();
    for (const checked of [true, false]) {
      if (!checked) await page.keyboard.press('Space');
      const state = await readSwitch(phonetic);
      expect(state.checked).toBe(checked);
      assertSwitchPosition(state);
      expect(contrastRatio(state.track, state.thumb)).toBeGreaterThanOrEqual(3);
      expect(state.animations).toBe(0);
      await expect(phonetic).toBeFocused();
    }
    expect(await requestCount(page)).toBe(0);
  });
}

test('forced colors keeps both switch states visible and keyboard operable without glass', async () => {
  // Forced colors are a Chromium accessibility check, not an iOS emulation claim.
  const browser = await chromium.launch(chromiumOptions(chromium));
  try {
    const context = await browser.newContext({ ...devices['iPhone 13'], viewport: { width: 320, height: 568 }, forcedColors: 'active', reducedMotion: 'reduce' });
    const page = await context.newPage();
    await mount(page, { config: displayConfig });
    expect(await page.evaluate(() => matchMedia('(forced-colors: active)').matches)).toBe(true);
    await launcher(page).tap();
    await openSettings(page);
    const phonetic = checkbox(page, '显示音标');
    await phonetic.scrollIntoViewIfNeeded();
    await phonetic.focus();
    const states = [await readSwitch(phonetic)];
    await page.keyboard.press('Space');
    await expect(phonetic).not.toBeChecked();
    states.push(await readSwitch(phonetic));
    for (const state of states) {
      assertSwitchPosition(state);
      expect(contrastRatio(state.track, state.thumb)).toBeGreaterThanOrEqual(3);
      expect(state.animations).toBe(0);
    }
    await expect(phonetic).toBeFocused();
    const surface = await dialog(page).evaluate(node => {
      const style = getComputedStyle(node);
      return { backdrop: style.backdropFilter || style.webkitBackdropFilter || 'none', image: style.backgroundImage };
    });
    expect(surface).toEqual({ backdrop: 'none', image: 'none' });
    expect(await requestCount(page)).toBe(0);
  } finally { await browser.close(); }
});

test('a wrapped phrase stays readable and closable in a 320px short visual viewport', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const chinese = '为平息批评而作出的小让步。'.repeat(12);
  await mount(page, {
    responses: { define: { ...DEFINITION, chinese } },
    beforeInject: async page => {
      await page.locator('.lead-space').evaluate(node => { node.style.height = '30px'; });
      await page.evaluate(() => {
        Object.defineProperty(window.visualViewport, 'height', { configurable: true, value: 400 });
        Object.defineProperty(window.visualViewport, 'offsetTop', { configurable: true, value: 24 });
      });
    }
  });
  const originalText = await page.locator('#tweet-a [data-testid="tweetText"]').textContent();
  await openDefinition(page, 'less like contrition than a sop to his critics');
  await tapInCard(page, '查看中文');
  await expect(dialog(page).locator('.gloss-meaning')).toHaveText(chinese);
  const geometry = await dialog(page).evaluate(node => {
    const box = node.getBoundingClientRect();
    const heading = node.querySelector('h2');
    const body = node.querySelector('.body');
    return { left: box.left, right: box.right, top: box.top, bottom: box.bottom,
      width: node.clientWidth, scrollWidth: node.scrollWidth,
      headingHeight: heading.getBoundingClientRect().height,
      headingLineHeight: parseFloat(getComputedStyle(heading).lineHeight),
      bodyHeight: body.clientHeight, bodyScrollHeight: body.scrollHeight };
  });
  expect(geometry.left).toBeGreaterThanOrEqual(0);
  expect(geometry.right).toBeLessThanOrEqual(320);
  expect(geometry.top).toBeGreaterThanOrEqual(24);
  expect(geometry.bottom).toBeLessThanOrEqual(424);
  expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.width + 1);
  expect(geometry.headingHeight).toBeGreaterThan(geometry.headingLineHeight * 1.5);
  expect(geometry.bodyHeight).toBeGreaterThanOrEqual(44);
  expect(geometry.bodyScrollHeight).toBeGreaterThan(geometry.bodyHeight);
  await tapInCard(page, '收起中文');
  const closeButton = dialog(page).getByRole('button', { name: '关闭', exact: true });
  const closeBounds = await closeButton.boundingBox();
  expect(closeBounds.y).toBeGreaterThanOrEqual(24);
  expect(closeBounds.y + closeBounds.height).toBeLessThanOrEqual(424);
  await closeButton.tap();
  await expect(dialog(page)).toBeHidden();
  expect(await page.locator('#tweet-a [data-testid="tweetText"]').textContent()).toBe(originalText);
  expect(await requestCount(page)).toBe(1);
});
