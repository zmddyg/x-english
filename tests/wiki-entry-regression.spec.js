const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const {
  MANUAL_CONFIG, CONFIG_KEY, DEFINITION, mount, dialog, launcher,
  pickWord, scrollPage, openHome, close, requestCount, requests
} = require('./helpers');

const fixture = fs.readFileSync(path.join(__dirname, 'wikipedia-fixture.html'), 'utf8');
const url = 'https://en.wikipedia.org/wiki/Acoustic_discernment';

async function centerProse(page) {
  const y = await page.locator('#wiki-a').evaluate(node => {
    const rect = node.getBoundingClientRect();
    return Math.max(0, scrollY + rect.top + rect.height / 2 - innerHeight * .45);
  });
  await scrollPage(page, y);
}

async function setup(page, { enabled = true, beforeProse = false } = {}) {
  await mount(page, {
    fixture, url, config: { ...MANUAL_CONFIG, wikipediaEnabled: enabled },
    beforeInject: async page => {
      await page.emulateMedia({ reducedMotion: 'reduce' });
      if (beforeProse) {
        // A reader can open the entry while an article masthead/image occupies
        // the viewport. Prose exists on this page but is currently below it.
        await page.locator('main').evaluate(node => { node.style.paddingTop = '150vh'; });
      } else await centerProse(page);
    }
  });
}

test('first Wikipedia enable goes directly into original-text picking without a second trip through controls', async ({ page }) => {
  await setup(page, { enabled: false });
  await launcher(page).tap();
  await dialog(page).locator('[data-wikipedia-toggle]').tap();
  await expect(dialog(page)).toHaveClass(/inline-mode/);
  expect(await page.evaluate(key => __gm.store()[key].wikipediaEnabled, CONFIG_KEY)).toBe(true);
  expect(await requestCount(page)).toBe(0);
  await pickWord(page, 'judicious').tap();
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  expect((await requests(page)).map(call => call.input.term)).toEqual(['judicious']);
});

test('starting above Wikipedia prose keeps picking active until the reader scrolls into a paragraph', async ({ page }) => {
  await setup(page, { beforeProse: true });
  const originalScroll = await page.evaluate(() => scrollY);
  await launcher(page).tap();
  await expect(dialog(page)).toHaveClass(/inline-mode/);
  expect(await page.evaluate(() => scrollY)).toBe(originalScroll);
  expect(await requestCount(page)).toBe(0);
  await centerProse(page);
  await expect(pickWord(page, 'judicious')).toHaveCSS('pointer-events', 'auto');
  await pickWord(page, 'judicious').tap();
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  expect((await requests(page)).map(call => call.input.term)).toEqual(['judicious']);
});

test('returning from Wikipedia settings to original text still permits a different word lookup', async ({ page }) => {
  await setup(page);
  await launcher(page).tap();
  await pickWord(page, 'judicious').tap();
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  await dialog(page).getByRole('button', { name: '设置', exact: true }).tap();
  await page.getByRole('checkbox', { name: '显示音标', exact: true }).uncheck();
  await dialog(page).getByRole('button', { name: '保存并返回', exact: true }).tap();
  // Settings return to the same cached word card while original-text picking
  // remains active; its earlier dedicated return-to-picking button is gone.
  await expect(dialog(page).getByRole('heading', { name: 'judicious', exact: true })).toBeVisible();
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  expect(await requestCount(page)).toBe(1);
  await pickWord(page, 'acoustic').tap();
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  expect((await requests(page)).map(call => call.input.term)).toEqual(['judicious', 'acoustic']);
});

test('a Wikipedia page with no available prose keeps reading controls accessible without a misleading picking action', async ({ page }) => {
  await setup(page);
  await page.locator('main').evaluate(node => { node.hidden = true; });
  await expect(launcher(page)).toBeDisabled();
  await expect(launcher(page)).toHaveAccessibleName('等待正文');
  await expect(launcher(page)).toHaveAttribute('title', '等待正文 · 长按展开操作');
  expect(await requestCount(page)).toBe(0);
  await openHome(page);
  await expect(dialog(page).locator('[data-detection-count]')).toHaveText('识别到 0 条英文正文');
  await expect(dialog(page).locator('[data-wikipedia-toggle]')).toHaveText('停用维基百科试用');
  expect(await requestCount(page)).toBe(0);
  await close(page);
  await page.locator('main').evaluate(node => { node.hidden = false; });
  await expect(launcher(page)).toBeEnabled();
  await centerProse(page);
  await launcher(page).tap();
  await expect(dialog(page)).toHaveClass(/inline-mode/);
  await expect(pickWord(page, 'judicious')).toHaveCSS('pointer-events', 'auto');
  await pickWord(page, 'judicious').tap();
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  expect((await requests(page)).map(call => call.input.term)).toEqual(['judicious']);
});

test('unsupported Wikipedia special pages explain the unavailable entry while keeping controls accessible', async ({ page }) => {
  await mount(page, {
    fixture, url: 'https://en.wikipedia.org/wiki/Special:Search',
    config: { ...MANUAL_CONFIG, wikipediaEnabled: true },
    beforeInject: page => page.emulateMedia({ reducedMotion: 'reduce' })
  });
  await expect(launcher(page)).toBeDisabled();
  await expect(launcher(page)).toHaveAccessibleName('此页不支持');
  await expect(launcher(page)).toHaveAttribute('title', '此页不支持 · 长按展开操作');
  await openHome(page);
  await expect(dialog(page).locator('[data-wikipedia-toggle]')).toHaveText('停用维基百科试用');
  expect(await requestCount(page)).toBe(0);
});
