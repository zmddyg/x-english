const { test, expect } = require('@playwright/test');
const { mount, inject, dialog, openSettings, selectText, DEFINITION, CONFIG_KEY, requestCount } = require('./helpers');

const slider = page => page.getByRole('slider', { name: '词卡透明度', exact: true });
const alpha = css => {
  const channels = css.match(/[\d.]+/g).map(Number);
  return channels.length === 4 ? channels[3] : 1;
};
const backgroundAlpha = node => node.evaluate(el => getComputedStyle(el).backgroundColor).then(alpha);
async function setTransparency(page, value) {
  await slider(page).fill(String(value));
  await expect(dialog(page).locator('.word-transparency-value')).toHaveText(`${value}%`);
}
async function openWord(page) {
  await selectText(page, 'contrition');
  await page.getByRole('button', { name: '查询选中的 contrition', exact: true }).tap();
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
}

test('word transparency previews without saving, then applies only to the background and persists', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await mount(page);
  await openWord(page);
  expect(await backgroundAlpha(dialog(page))).toBeCloseTo(.88);
  const initialRequests = await requestCount(page);
  await openSettings(page);
  await expect(slider(page)).toHaveValue('12');
  const panelAlpha = await backgroundAlpha(dialog(page));
  await setTransparency(page, 60);
  expect(await backgroundAlpha(dialog(page).locator('.word-opacity-sample'))).toBeCloseTo(.4);
  expect(await backgroundAlpha(dialog(page))).toBe(panelAlpha);
  const size = await slider(page).boundingBox();
  expect(size.height).toBeGreaterThanOrEqual(44);
  expect(size.x).toBeGreaterThanOrEqual(0);
  expect(size.x + size.width).toBeLessThanOrEqual(320);
  await dialog(page).getByRole('button', { name: '取消', exact: true }).click();
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  expect(await backgroundAlpha(dialog(page))).toBeCloseTo(.88);
  await openSettings(page);
  await expect(slider(page)).toHaveValue('12');
  await setTransparency(page, 0);
  await dialog(page).getByRole('button', { name: '保存并返回', exact: true }).click();
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  expect(await backgroundAlpha(dialog(page))).toBe(1);
  expect(await page.evaluate(key => window.__gm.store()[key].wordCardTransparency, CONFIG_KEY)).toBe(0);
  await page.reload(); await inject(page); await openWord(page);
  expect(await backgroundAlpha(dialog(page))).toBe(1);
  await openSettings(page); await setTransparency(page, 60);
  await dialog(page).getByRole('button', { name: '保存并返回', exact: true }).click();
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme });
    expect(await backgroundAlpha(dialog(page))).toBeCloseTo(.4);
    expect(await dialog(page).locator('.entry-definition').evaluate(el => getComputedStyle(el).opacity)).toBe('1');
  }
  await page.emulateMedia({ contrast: 'more' });
  expect(await backgroundAlpha(dialog(page))).toBe(1);
  await page.emulateMedia({ contrast: 'no-preference' });
  await openSettings(page);
  await dialog(page).getByRole('button', { name: '恢复默认透明度', exact: true }).click();
  await expect(slider(page)).toHaveValue('12');
  await dialog(page).getByRole('button', { name: '保存并返回', exact: true }).click();
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  expect(await backgroundAlpha(dialog(page))).toBeCloseTo(.88);
  expect(await requestCount(page)).toBeLessThanOrEqual(initialRequests);
  expect(await page.evaluate(key => window.__gm.store()[key].apiKey, CONFIG_KEY)).toBe('test-key');
});
