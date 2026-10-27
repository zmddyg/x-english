const { test, expect } = require('@playwright/test');
const {
  CONFIG_KEY, DEFAULT_CONFIG, mount, inject, dialog, openHome, openSettings,
  close, requestCount, requests, scrollPage
} = require('./helpers');

const NOW = new Date('2026-10-07T12:00:00Z');
const USAGE_KEY = 'xenglish.usage.v1';
const ZHIPU = {
  ...DEFAULT_CONFIG, endpoint: 'https://open.bigmodel.cn/api/paas/v4/chat/completions',
  model: 'glm-4.7-flash', autoPace: 'saving'
};
const fastToggle = page => dialog(page).getByRole('checkbox', { name: 'GLM 高频模式', exact: true });
const retryDuration = page => dialog(page).getByLabel('连续重试时长', { exact: true });
const storedConfig = page => page.evaluate(key => window.__gm.store()[key], CONFIG_KEY);
const advance = (page, duration) => page.clock.runFor(duration);

async function controlled(page, { config = { ...ZHIPU, automatic: false }, automaticUsage, beforeInject } = {}) {
  await mount(page, { config, beforeInject: async page => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.clock.install({ time: new Date(NOW.getTime() - 60_000) });
    await page.clock.pauseAt(NOW);
    if (automaticUsage !== undefined) await page.evaluate(({ key, automatic }) => GM.setValue(key, {
      day: '2026-10-07', tasks: { automatic, manualSelect: 0, define: 0, example: 0, gloss: 0 },
      tokens: { input: 0, output: 0, total: 0 }, reported: 0
    }), { key: USAGE_KEY, automatic: automaticUsage });
    if (beforeInject) await beforeInject(page);
  } });
}

test('GLM fast mode starts off, persists through settings and reload, and toggling sends no request', async ({ page }) => {
  await controlled(page);
  await openHome(page);
  await expect(fastToggle(page)).not.toBeChecked();
  await expect(fastToggle(page)).toBeEnabled();
  await expect(retryDuration(page)).toBeHidden();
  await fastToggle(page).check();
  await expect.poll(() => storedConfig(page)).toMatchObject({ glmFastMode: true, automatic: false });
  await expect(retryDuration(page)).toHaveValue('60');
  await retryDuration(page).selectOption('30');
  await expect.poll(() => storedConfig(page)).toMatchObject({ glmRetrySeconds: 30 });
  await retryDuration(page).selectOption('120');
  await expect.poll(() => storedConfig(page)).toMatchObject({ glmRetrySeconds: 120 });
  await retryDuration(page).selectOption({ label: '持续尝试' });
  await expect.poll(() => storedConfig(page)).toMatchObject({ glmRetrySeconds: 0 });
  await advance(page, 30_000);
  expect(await requestCount(page)).toBe(0);
  await openSettings(page);
  await page.getByLabel('每日自动标记上限', { exact: true }).selectOption('50');
  await dialog(page).getByRole('button', { name: '保存并返回', exact: true }).click();
  await expect(fastToggle(page)).toBeChecked();
  await expect(retryDuration(page)).toHaveValue('0');
  expect(await storedConfig(page)).toMatchObject({ glmFastMode: true, glmRetrySeconds: 0, automatic: false, autoDailyLimit: 50 });
  expect(await requestCount(page)).toBe(0);
  await page.reload();
  await inject(page);
  await openHome(page);
  await expect(fastToggle(page)).toBeChecked();
  await expect(retryDuration(page)).toHaveValue('0');
  await fastToggle(page).uncheck();
  await expect.poll(() => storedConfig(page)).toMatchObject({ glmFastMode: false });
  await expect(retryDuration(page)).toBeHidden();
  expect((await storedConfig(page)).glmRetrySeconds).toBe(0);
  await close(page);
  await advance(page, 30_000);
  expect(await requestCount(page)).toBe(0);
});

test('an unsupported provider cannot enable the control or inherit its faster automatic pace', async ({ page }) => {
  await controlled(page, { config: { ...DEFAULT_CONFIG, autoPace: 'saving', glmFastMode: true } });
  await openHome(page);
  await expect(fastToggle(page)).toBeDisabled();
  await expect(retryDuration(page)).toBeHidden();
  await expect(dialog(page).locator('[data-glm-fast-hint]')).toContainText('切换到智谱 API 后可用');
  await close(page);
  await advance(page, 2100);
  expect(await requestCount(page)).toBe(0);
  await advance(page, 800);
  expect(await requestCount(page)).toBe(1);
  await scrollPage(page, 220);
  await advance(page, 3000);
  expect(await requestCount(page)).toBe(1);
  await advance(page, 13_000);
  expect(await requestCount(page)).toBe(2);
});

test('GLM fast mode shortens the dwell and removes the saving interval without repeating a processed source', async ({ page }) => {
  await controlled(page, { config: { ...ZHIPU, glmFastMode: true } });
  await advance(page, 1000);
  expect(await requestCount(page)).toBe(0);
  await advance(page, 700);
  expect(await requestCount(page)).toBe(1);
  await scrollPage(page, 220);
  await advance(page, 1800);
  expect(await requestCount(page)).toBe(2);
  expect((await requests(page)).map(call => call.input.task)).toEqual(['select', 'select']);
  await scrollPage(page, 0);
  await advance(page, 20_000);
  expect(await requestCount(page)).toBe(2);
});

test('turning fast mode off restores saving pace for the next unread source', async ({ page }) => {
  await controlled(page, { config: { ...ZHIPU, glmFastMode: true } });
  await advance(page, 1700);
  expect(await requestCount(page)).toBe(1);
  await openHome(page);
  await fastToggle(page).uncheck();
  await expect.poll(() => storedConfig(page)).toMatchObject({ glmFastMode: false });
  await close(page);
  // Let the modal's guarded next-frame position restoration finish before
  // this programmatic scroll; a paused rAF is not deliberate user input.
  await advance(page, 16);
  await scrollPage(page, 220);
  await advance(page, 3000);
  expect(await requestCount(page)).toBe(1);
  await advance(page, 13_000);
  expect(await requestCount(page)).toBe(2);
});

test('enabling GLM fast mode keeps paused automatic marking paused', async ({ page }) => {
  await controlled(page);
  await openHome(page);
  await fastToggle(page).check();
  await expect.poll(() => storedConfig(page)).toMatchObject({ glmFastMode: true, automatic: false });
  await expect(dialog(page).getByRole('button', { name: '恢复自动标记', exact: true })).toBeVisible();
  await close(page);
  await advance(page, 20_000);
  await scrollPage(page, 220);
  await advance(page, 20_000);
  expect(await requestCount(page)).toBe(0);
});

test('a failed retry-duration save restores the saved choice without sending a request', async ({ page }) => {
  await controlled(page, {
    config: { ...ZHIPU, automatic: false, glmFastMode: true, glmRetrySeconds: 30 },
    beforeInject: page => page.evaluate(key => {
      const save = GM.setValue.bind(GM);
      GM.setValue = async (name, value) => {
        if (name === key) throw new Error('Mocked preference storage failure');
        return save(name, value);
      };
    }, CONFIG_KEY)
  });
  await openHome(page);
  await expect(retryDuration(page)).toHaveValue('30');
  await retryDuration(page).selectOption('120');
  await expect(retryDuration(page)).toHaveValue('30');
  await expect(retryDuration(page)).toBeEnabled();
  await expect(dialog(page).getByRole('alert')).toContainText('未能保存');
  expect(await storedConfig(page)).toMatchObject({ glmFastMode: true, glmRetrySeconds: 30 });
  expect(await requestCount(page)).toBe(0);
});

test('GLM fast mode honors the final automatic request in the daily budget', async ({ page }) => {
  await controlled(page, { config: { ...ZHIPU, glmFastMode: true }, automaticUsage: 99 });
  await advance(page, 1700);
  expect(await requestCount(page)).toBe(1);
  expect(await page.evaluate(key => window.__gm.store()[key].tasks.automatic, USAGE_KEY)).toBe(100);
  await scrollPage(page, 220);
  await advance(page, 30_000);
  expect(await requestCount(page)).toBe(1);
  await openHome(page);
  await expect(fastToggle(page)).toBeChecked();
  await expect(dialog(page).locator('[data-auto-state]')).toContainText('今日自动标记已达 100 次');
});

test('a failed fast-mode preference save restores the actual checkbox state and explains the failure', async ({ page }) => {
  await controlled(page, { beforeInject: page => page.evaluate(key => {
    const save = GM.setValue.bind(GM);
    GM.setValue = async (name, value) => {
      if (name === key) throw new Error('Mocked preference storage failure');
      return save(name, value);
    };
  }, CONFIG_KEY) });
  await openHome(page);
  // A rejected save deliberately restores the old state in the same turn.
  await fastToggle(page).tap();
  await expect(fastToggle(page)).not.toBeChecked();
  await expect(fastToggle(page)).toBeEnabled();
  await expect(dialog(page).getByRole('alert')).toContainText('高频模式未能保存');
  expect((await storedConfig(page)).glmFastMode).not.toBe(true);
  expect(await requestCount(page)).toBe(0);
});
