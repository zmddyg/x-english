const { test, expect } = require('@playwright/test');
const { mount, MANUAL_CONFIG, analyzeTweet, termButton, dialog, requestCount, DEFINITION, EXAMPLE } = require('./helpers');

const action = (page, name) => dialog(page).getByRole('button', { name, exact: true });
async function settle(page) {
  await dialog(page).evaluate(async node => {
    await Promise.allSettled(node.getAnimations({ subtree: true })
      .filter(animation => animation.effect.getComputedTiming().iterations !== Infinity)
      .map(animation => animation.finished));
  });
}

test('compact word actions keep secondary tools local and restore independent disclosures', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await mount(page, { config: { ...MANUAL_CONFIG, showPhonetic: false } });
  await analyzeTweet(page);
  await termButton(page).tap();
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  await settle(page);
  const options = dialog(page).locator('.word-options');
  await expect(options).toBeHidden();
  await expect(action(page, '读原句')).toBeHidden();
  const layout = await dialog(page).locator('.word-tools').evaluate(row => {
    const bounds = row.getBoundingClientRect();
    return { left: bounds.left, right: bounds.right, buttons: [...row.children].map(node => {
      const rect = node.getBoundingClientRect();
      return { left: rect.left, right: rect.right, top: rect.top, width: rect.width, height: rect.height,
        clipped: node.scrollWidth > node.clientWidth + 1 };
    }) };
  });
  expect(layout.left).toBeGreaterThanOrEqual(0);
  expect(layout.right).toBeLessThanOrEqual(320);
  expect(layout.buttons).toHaveLength(4);
  for (const [index, box] of layout.buttons.entries()) {
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.clipped).toBe(false);
    expect(box.top).toBeCloseTo(layout.buttons[0].top, 0);
    if (index) expect(box.left).toBeGreaterThanOrEqual(layout.buttons[index - 1].right);
  }
  const calls = await requestCount(page);
  const dictionaryCalls = await page.evaluate(() => window.__gm.dictionaryRequests.length);
  await action(page, '更多学习操作').tap();
  await expect(options).toBeVisible();
  await expect(options.locator('.word-reason')).toBeVisible();
  await expect(options.getByRole('button', { name: '这个用法我会', exact: true })).toBeVisible();
  await action(page, '设置').tap();
  await action(page, '取消').tap();
  await expect(action(page, '更多学习操作')).toHaveAttribute('aria-expanded', 'true');
  await expect(action(page, '查看中文')).toHaveAttribute('aria-expanded', 'false');
  await expect(options).toBeVisible();
  await action(page, '更多学习操作').tap();
  await expect(options).toBeHidden();
  expect(await requestCount(page)).toBe(calls);
  expect(await page.evaluate(() => window.__gm.dictionaryRequests.length)).toBe(dictionaryCalls);

  await action(page, '换个语境').tap();
  await expect(dialog(page).locator('.example-text')).toHaveText(EXAMPLE.example);
  await action(page, '收起例句').tap();
  await expect(dialog(page).locator('.example')).toBeHidden();
  await action(page, '设置').tap();
  await action(page, '取消').tap();
  await expect(action(page, '查看例句')).toHaveAttribute('aria-expanded', 'false');
  await expect(dialog(page).locator('.example')).toBeHidden();
  await action(page, '查看例句').tap();
  await expect(dialog(page).locator('.example')).toBeVisible();
  expect(await requestCount(page)).toBe(calls + 1);
  expect(await page.evaluate(() => window.__gm.dictionaryRequests.length)).toBe(dictionaryCalls);
});
