const { test, expect } = require('@playwright/test');
const { mount, enterPicking, dialog, pickWord, selectText, requestCount } = require('./helpers');

const source = '#tweet-a [data-testid="tweetText"]';

async function mountControl(page) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await mount(page, { beforeInject: page => page.locator(source).evaluate(root => {
    root.innerHTML = 'We should read this <span role="button" tabindex="0">expansion</span> before discussing contrition.';
    root.querySelector('[role="button"]').addEventListener('click', () => { window.__nativeControlClicks = (window.__nativeControlClicks || 0) + 1; });
  }) });
}

test('semantic page buttons keep their own touch target during word picking', async ({ page }) => {
  await mountControl(page);
  await enterPicking(page);
  await expect(pickWord(page, 'expansion')).toHaveCount(0);
  await page.locator(`${source} [role="button"]`).tap();
  expect(await page.evaluate(() => window.__nativeControlClicks)).toBe(1);
  expect(await requestCount(page)).toBe(0);
});

test('native selections cannot turn a semantic page control into a lookup', async ({ page }) => {
  await mountControl(page);
  await selectText(page, 'expansion');
  await expect(page.locator('[data-xenglish-selection]')).toHaveCount(0);
  await selectText(page, 'this expansion before');
  await expect(page.locator('[data-xenglish-selection]')).toHaveCount(0);
  expect(await requestCount(page)).toBe(0);
});

test('a phrase cannot cross a semantic page button or discard its existing selection', async ({ page }) => {
  await mountControl(page);
  await enterPicking(page);
  await dialog(page).getByRole('button', { name: '选词组', exact: true }).tap();
  await pickWord(page, 'read').tap();
  await pickWord(page, 'this').tap();
  await expect(dialog(page).locator('[data-picker-selection]')).toHaveText('read this');
  await pickWord(page, 'before').tap();
  await expect(dialog(page).locator('[data-picker-selection]')).toHaveText('read this');
  await expect(dialog(page).getByRole('alert')).toBeVisible();
  expect(await requestCount(page)).toBe(0);
});
