const { test, expect } = require('@playwright/test');
const { mount, dialog, openHome, openSettings, close, requestCount, CONFIG_KEY } = require('./helpers');

const action = (page, name) => dialog(page).getByRole('button', { name, exact: true });

test('settings actions stay reachable through a long form and errors stay with the save control', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await mount(page); await openHome(page); await openSettings(page);
  await expect(action(page, '保存并返回')).toBeInViewport();
  await expect(action(page, '取消')).toBeInViewport();
  const before = await action(page, '保存并返回').boundingBox();
  await dialog(page).locator('.body').evaluate(node => { node.scrollTop = node.scrollHeight; });
  const after = await action(page, '保存并返回').boundingBox();
  expect(Math.abs(before.y - after.y)).toBeLessThan(1);
  await page.getByLabel('API Key', { exact: true }).fill('');
  await page.setViewportSize({ width: 320, height: 450 });
  await expect(action(page, '保存并返回')).toBeInViewport();
  await action(page, '保存并返回').click();
  const error = dialog(page).locator('.settings-actions [role="alert"]');
  await expect(error).toContainText('API Key');
  await expect(error).toBeInViewport();
  expect(await page.evaluate(key => window.__gm.store()[key].apiKey, CONFIG_KEY)).toBe('test-key');
  await page.getByLabel('API Key', { exact: true }).fill('test-key');
  await action(page, '保存并返回').click();
  await expect(dialog(page).getByRole('heading', { name: '英文助读', exact: true })).toBeVisible();
  await expect(action(page, '保存并返回')).toHaveCount(0);
  await openSettings(page); await action(page, '取消').click();
  await expect(action(page, '保存并返回')).toHaveCount(0);
  expect(await requestCount(page)).toBe(0);
});

test('slow settings reads explain the wait without trapping close or reviving a dismissed panel', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await mount(page, { beforeInject: async page => {
    const now = new Date('2026-10-27T00:00:00Z');
    await page.clock.install({ time: new Date(now.getTime() - 60_000) });
    await page.clock.pauseAt(now);
    await page.evaluate(() => {
      const read = GM.getValue.bind(GM);
      GM.getValue = (name, fallback) => name === 'xenglish.free-models.v1'
        ? new Promise(resolve => { window.__releaseSettingsCatalog = () => resolve(read(name, fallback)); })
        : read(name, fallback);
    });
  } });
  await openHome(page); await openSettings(page);
  // Show the pending-read feedback while keeping the controlled read below
  // its separate 2.5-second failure timeout, regardless of CI scheduling.
  await page.clock.runFor(140);
  await expect(dialog(page).locator('.panel-progress')).toContainText('正在读取设置');
  await expect(dialog(page).locator('.panel-progress')).toBeVisible();
  expect(await dialog(page).locator('.body').evaluate(node => node.inert)).toBe(true);
  await expect(action(page, '关闭')).toBeEnabled();
  await close(page);
  await page.evaluate(() => window.__releaseSettingsCatalog());
  await expect(dialog(page)).toBeHidden();
  await expect(page.locator('#xenglish-root .settings-actions')).toBeHidden();
  await openHome(page); await openSettings(page);
  await expect(action(page, '保存并返回')).toBeVisible();
  await expect(dialog(page).locator('.panel-progress')).toBeHidden();
  expect(await requestCount(page)).toBe(0);
});
