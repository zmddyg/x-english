const { test, expect } = require('@playwright/test');
const { mount, launcher, dialog, trigger, pickWord, openSettings, close, requestCount } = require('./helpers');

test('opening settings keeps keyboard focus in the modal without opening the software keyboard', async ({ page }) => {
  // The first WebKit worker can spend ~9s creating its page on CI. Keep
  // the normal assertion limits; allow cold startup within the total budget.
  test.setTimeout(45_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await mount(page);
  await launcher(page).click();
  const settings = dialog(page).getByRole('button', { name: '设置', exact: true });
  await settings.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('API Key', { exact: true })).toBeVisible();
  const closeButton = dialog(page).getByRole('button', { name: '关闭', exact: true });
  await expect(closeButton).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(dialog(page).getByRole('button', { name: '取消', exact: true })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(closeButton).toBeFocused();
  await page.getByRole('button', { name: '保存并返回', exact: true }).click();
  await expect(dialog(page).getByRole('button', { name: '返回阅读', exact: true })).toBeVisible();
  await expect(closeButton).toBeFocused();
  expect(await requestCount(page)).toBe(0);
});

test('the control modal isolates the page and restores page focus on close', async ({ page }) => {
  // The first WebKit worker can spend ~9s creating its page on CI. Keep
  // the normal assertion limits; allow cold startup within the total budget.
  test.setTimeout(45_000);
  await mount(page);
  await launcher(page).click();
  expect(await page.evaluate(() => document.body.inert)).toBe(true);
  const focusedPageLink = await page.locator('#tweet-a a').evaluate(link => {
    link.focus();
    return document.activeElement === link;
  });
  expect(focusedPageLink).toBe(false);
  await close(page);
  expect(await page.evaluate(() => document.body.inert)).toBe(false);
  await expect(launcher(page)).toBeFocused();
  await page.locator('#tweet-a a').focus();
  await expect(page.locator('#tweet-a a')).toBeFocused();
});

test('returning from settings to original-text selection removes modal isolation', async ({ page }) => {
  await mount(page);
  await trigger(page).click();
  await pickWord(page, 'apology').click();
  await expect(dialog(page).locator('.entry-definition')).toBeVisible();
  await openSettings(page);
  expect(await page.evaluate(() => document.body.inert)).toBe(true);
  await page.getByRole('button', { name: '取消', exact: true }).click();
  await expect(dialog(page)).toHaveAttribute('aria-modal', 'false');
  expect(await page.evaluate(() => document.body.inert)).toBe(false);
  await pickWord(page, 'sounded').click();
  await expect(dialog(page).getByRole('heading', { name: 'sounded', exact: true })).toBeVisible();
});

test('closing a modal preserves a page inert state that already existed', async ({ page }) => {
  await mount(page, { beforeInject: page => page.evaluate(() => { document.body.inert = true; }) });
  await launcher(page).click();
  await close(page);
  expect(await page.evaluate(() => document.body.inert)).toBe(true);
  await expect(launcher(page)).toBeFocused();
});

for (const replacementInert of [false, true]) {
  test(`replacing the page body under settings restores each body's own state (${replacementInert ? 'initially inert' : 'interactive'} replacement)`, async ({ page }) => {
    await mount(page, { beforeInject: page => page.evaluate(inert => {
      document.body.inert = inert;
      document.body.style.overflow = 'auto';
    }, !replacementInert) });
    await launcher(page).click();
    await openSettings(page);
    await page.getByLabel('API Key', { exact: true }).fill('draft-survives-body-replacement');
    await page.evaluate(inert => {
      window.__previousBody = document.body;
      const replacement = document.createElement('body');
      replacement.inert = inert;
      replacement.style.overflow = 'scroll';
      replacement.innerHTML = '<main><button>New page action</button></main>';
      document.body.replaceWith(replacement);
    }, replacementInert);
    await expect.poll(() => page.evaluate(() => ({ inert: document.body.inert, overflow: document.body.style.overflow }))).toEqual({ inert: true, overflow: 'hidden' });
    await expect(page.getByLabel('API Key', { exact: true })).toHaveValue('draft-survives-body-replacement');
    await close(page);
    expect(await page.evaluate(() => ({ inert: document.body.inert, overflow: document.body.style.overflow }))).toEqual({ inert: replacementInert, overflow: 'scroll' });
    expect(await page.evaluate(() => ({ inert: window.__previousBody.inert, overflow: window.__previousBody.style.overflow }))).toEqual({ inert: !replacementInert, overflow: 'auto' });
    expect(await requestCount(page)).toBe(0);
  });
}
