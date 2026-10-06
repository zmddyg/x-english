const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const { mount, dialog, MANUAL_CONFIG, CONFIG_KEY, requestCount } = require('./helpers');
const fixture = fs.readFileSync(path.join(__dirname, 'spectrum-fixture.html'), 'utf8');
const url = 'https://spectrum.ieee.org/reading-pilot';
const entry = page => page.getByRole('button', { name: '在文章原文中选词', exact: true });

test('failed config reads cannot overwrite saved credentials through the pilot toggle', async ({ page }) => {
  const saved = { ...MANUAL_CONFIG, spectrumEnabled: true, apiKey: 'test-existing-key', serviceProfiles: {} };
  await mount(page, { fixture, url, config: saved, beforeInject: page => page.evaluate(key => {
    const read = GM.getValue.bind(GM);
    GM.getValue = async (name, ...args) => { if (name === key) throw new Error('mock config read failure'); return read(name, ...args); };
  }, CONFIG_KEY) });
  await entry(page).tap();
  const toggle = dialog(page).locator('[data-spectrum-toggle]');
  await expect(toggle).toBeDisabled();
  await expect(toggle).toHaveText('请先在设置中修复读取问题');
  await toggle.evaluate(node => node.click());
  expect(await page.evaluate(key => window.__gm.store()[key], CONFIG_KEY)).toEqual(saved);
  expect(await requestCount(page)).toBe(0);
});

test('a delayed config read refreshes the pilot label before it can be changed', async ({ page }) => {
  await mount(page, { fixture, url, config: { ...MANUAL_CONFIG, spectrumEnabled: true }, beforeInject: page => page.evaluate(key => {
    const read = GM.getValue.bind(GM);
    GM.getValue = async (name, ...args) => {
      if (name === key) await new Promise(resolve => { window.__releaseConfig = resolve; });
      return read(name, ...args);
    };
  }, CONFIG_KEY) });
  await entry(page).tap();
  const toggle = dialog(page).locator('[data-spectrum-toggle]');
  await expect(toggle).toBeDisabled();
  await page.evaluate(() => window.__releaseConfig());
  await expect(toggle).toBeEnabled();
  await expect(toggle).toHaveText('停用 Spectrum 试用');
  expect(await page.evaluate(key => window.__gm.store()[key].spectrumEnabled, CONFIG_KEY)).toBe(true);
  expect(await requestCount(page)).toBe(0);
});
