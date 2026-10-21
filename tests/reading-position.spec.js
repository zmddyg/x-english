const { test, expect } = require('@playwright/test');
const { mount, MANUAL_CONFIG, DEFINITION, dialog, selectText, requests } = require('./helpers');

const action = (page, name) => dialog(page).getByRole('button', { name, exact: true });
const position = page => dialog(page).locator('.body').evaluate(node => node.scrollTop);
async function settle(page) {
  await dialog(page).evaluate(async node => {
    await Promise.allSettled(node.getAnimations({ subtree: true })
      .filter(animation => animation.effect.getComputedTiming().iterations !== Infinity)
      .map(animation => animation.finished));
  });
}

test('returning from a sentence and settings preserves the word-card reading position and ready example', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const definition = 'Sincere regret for something wrong you have done. '.repeat(6).trim();
  const example = 'Her contrition was clear when she admitted the mistake and offered to repair it. '.repeat(4).trim();
  await mount(page, { config: { ...MANUAL_CONFIG, showPhonetic: false }, responses: {
    define: { ...DEFINITION, definition },
    example: { example, chinese: '她认错并主动弥补，表现出了悔意。' }, sentence: { certainty: 'unknown' },
  } });
  await selectText(page, 'contrition');
  await page.getByRole('button', { name: '查询选中的 contrition', exact: true }).tap();
  await expect(dialog(page).locator('.entry-definition')).toHaveText(definition);
  await action(page, '换个语境').tap();
  await expect(dialog(page).locator('.example-text')).toHaveText(example);
  await settle(page);
  await action(page, '更多学习操作').tap();
  await settle(page);
  await action(page, '读原句').scrollIntoViewIfNeeded();
  const beforeSentence = await position(page);
  const documentPosition = await page.evaluate(() => scrollY);
  expect(beforeSentence).toBeGreaterThan(50);
  await action(page, '读原句').tap();
  await expect(dialog(page).locator('.sentence-unknown')).toBeVisible();
  await action(page, '返回词义').tap();
  await expect(dialog(page).locator('.example-text')).toHaveText(example);
  await expect(action(page, '更多学习操作')).toHaveAttribute('aria-expanded', 'true');
  await expect(action(page, '查看中文')).toHaveAttribute('aria-expanded', 'false');
  await settle(page);
  await expect.poll(async () => Math.abs(await position(page) - beforeSentence)).toBeLessThan(2);
  expect(await page.evaluate(() => scrollY)).toBe(documentPosition);
  const beforeSettings = await position(page);
  await action(page, '设置').tap();
  await action(page, '取消').tap();
  await expect(dialog(page).locator('.example-text')).toHaveText(example);
  await settle(page);
  await expect.poll(async () => Math.abs(await position(page) - beforeSettings)).toBeLessThan(2);
  expect((await requests(page)).map(request => request.input.task)).toEqual(['define', 'example', 'sentence']);
});
