const { test, expect } = require('@playwright/test');
const {
  CONFIG_KEY, MANUAL_CONFIG, DEFINITION, mount, inject, dialog, launcher,
  openSettings, requestCount, requests, close, selectText
} = require('./helpers');

const ZHIPU = { endpoint: 'https://open.bigmodel.cn/api/paas/v4/chat/completions', model: 'glm-4.7-flash' };
const provider = page => page.getByLabel('AI 服务', { exact: true });
const field = (page, name) => page.getByLabel(name, { exact: true });

async function settings(page, options = {}) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await mount(page, options);
  await launcher(page).tap();
  if (!await provider(page).isVisible()) await openSettings(page);
}

async function save(page) {
  await dialog(page).getByRole('button', { name: '保存并返回', exact: true }).click();
  await expect(dialog(page).getByRole('button', { name: '保存并返回', exact: true })).toHaveCount(0);
}

async function lookup(page) {
  await selectText(page, 'contrition');
  await page.getByRole('button', { name: '查询选中的 contrition', exact: true }).tap();
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
}

test('a new install offers the official Zhipu free model without sending a setup request', async ({ page }) => {
  await settings(page, { config: null });
  await expect(provider(page)).toHaveValue('zhipu');
  await expect(field(page, 'API 地址')).toHaveValue(ZHIPU.endpoint);
  await expect(field(page, '模型')).toHaveValue(ZHIPU.model);
  await expect(field(page, 'API Key')).toHaveValue('');
  await expect(page.getByLabel('自动标记节奏', { exact: true })).toHaveValue('saving');
  await expect(page.getByLabel('每日自动标记上限', { exact: true })).toHaveValue('100');
  expect(await requestCount(page)).toBe(0);
});

test('an old key without its endpoint is never attached to the new default service during migration', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await mount(page, {
    config: { apiKey: 'orphaned-old-provider-key', automatic: true },
    beforeInject: async page => {
      const now = new Date('2026-10-05T12:00:00Z');
      // Start before the freeze target so transport latency cannot overtake it.
    await page.clock.install({ time: new Date(now.getTime() - 60_000) });
      await page.clock.pauseAt(now);
    }
  });
  // Keep the feed unobstructed beyond either dwell threshold: a leaked old
  // credential would otherwise allow an automatic request to the new host.
  await page.clock.runFor(5000);
  expect(await requestCount(page)).toBe(0);
  await launcher(page).tap();
  if (!await provider(page).isVisible()) await openSettings(page);
  await expect(provider(page)).toHaveValue('zhipu');
  await expect(field(page, 'API 地址')).toHaveValue(ZHIPU.endpoint);
  await expect(field(page, 'API Key')).toHaveValue('');
  expect(await requestCount(page)).toBe(0);
});

test('existing Groq settings are preserved and a cancelled provider change sends no request', async ({ page }) => {
  await settings(page);
  await expect(provider(page)).toHaveValue('groq');
  await expect(field(page, 'API 地址')).toHaveValue(MANUAL_CONFIG.endpoint);
  await expect(field(page, '模型')).toHaveValue(MANUAL_CONFIG.model);
  await expect(field(page, 'API Key')).toHaveValue(MANUAL_CONFIG.apiKey);
  await provider(page).selectOption('zhipu');
  await expect(field(page, 'API 地址')).toHaveValue(ZHIPU.endpoint);
  await expect(field(page, 'API Key')).toHaveValue('');
  await field(page, 'API Key').fill('new-zhipu-key');
  await dialog(page).getByRole('button', { name: '取消', exact: true }).click();
  await openSettings(page);
  await expect(provider(page)).toHaveValue('groq');
  await expect(field(page, 'API Key')).toHaveValue(MANUAL_CONFIG.apiKey);
  expect(await page.evaluate(key => window.__gm.store()[key], CONFIG_KEY)).toMatchObject(MANUAL_CONFIG);
  expect(await requestCount(page)).toBe(0);
});

test('switching providers keeps separate saved keys and cannot reuse the old key on the new host', async ({ page }) => {
  await settings(page);
  await provider(page).selectOption('zhipu');
  await expect(field(page, 'API Key')).toHaveValue('');
  await field(page, 'API Key').fill('new-zhipu-key');
  await save(page);
  expect(await requestCount(page)).toBe(0);
  await close(page);
  await lookup(page);
  const zhipuCall = (await requests(page))[0];
  expect(zhipuCall.url).toBe(ZHIPU.endpoint);
  expect(zhipuCall.headers.Authorization).toBe('Bearer new-zhipu-key');
  const zhipuBody = JSON.parse(zhipuCall.data);
  expect(zhipuBody).toMatchObject({ model: ZHIPU.model, thinking: { type: 'disabled' } });
  expect(zhipuBody.max_tokens).toBeGreaterThan(0);
  expect(zhipuBody).not.toHaveProperty('max_completion_tokens');
  expect(zhipuBody).not.toHaveProperty('reasoning_effort');

  await openSettings(page);
  await provider(page).selectOption('groq');
  await expect(field(page, 'API 地址')).toHaveValue(MANUAL_CONFIG.endpoint);
  await expect(field(page, '模型')).toHaveValue(MANUAL_CONFIG.model);
  await expect(field(page, 'API Key')).toHaveValue(MANUAL_CONFIG.apiKey);
  await save(page);
  await close(page);
  await lookup(page);
  const groqCall = (await requests(page)).at(-1);
  expect(groqCall.url).toBe(MANUAL_CONFIG.endpoint);
  expect(groqCall.headers.Authorization).toBe(`Bearer ${MANUAL_CONFIG.apiKey}`);
  const groqBody = JSON.parse(groqCall.data);
  expect(groqBody.reasoning_effort).toBe('low');
  expect(groqBody.max_completion_tokens).toBeGreaterThan(0);
  expect(groqBody).not.toHaveProperty('max_tokens');
  expect(groqBody).not.toHaveProperty('thinking');
  expect(await requestCount(page)).toBe(2);

  await page.reload();
  await inject(page);
  await launcher(page).tap();
  await openSettings(page);
  await provider(page).selectOption('zhipu');
  await expect(field(page, 'API Key')).toHaveValue('new-zhipu-key');
  await expect(field(page, '模型')).toHaveValue(ZHIPU.model);
  expect(await requestCount(page)).toBe(0);
});

test('an existing custom endpoint and key survive migration and a round trip through presets', async ({ page }) => {
  const custom = { ...MANUAL_CONFIG, endpoint: 'https://english.example.test/v1/chat/completions', model: 'personal-model', apiKey: 'personal-key' };
  await settings(page, { config: custom });
  await expect(provider(page)).toHaveValue('custom');
  await expect(field(page, 'API 地址')).toHaveValue(custom.endpoint);
  await expect(field(page, '模型')).toHaveValue(custom.model);
  await expect(field(page, 'API Key')).toHaveValue(custom.apiKey);
  await provider(page).selectOption('zhipu');
  await expect(field(page, 'API Key')).toHaveValue('');
  await provider(page).selectOption('custom');
  await expect(field(page, 'API 地址')).toHaveValue(custom.endpoint);
  await expect(field(page, '模型')).toHaveValue(custom.model);
  await expect(field(page, 'API Key')).toHaveValue(custom.apiKey);
  await save(page);
  expect(await page.evaluate(key => window.__gm.store()[key], CONFIG_KEY)).toMatchObject(custom);
  expect(await requestCount(page)).toBe(0);
});

test('editing the API host clears the previous credential before any request can be sent', async ({ page }) => {
  await settings(page);
  await field(page, 'API 地址').fill('https://english.example.test/v1/chat/completions');
  await expect(field(page, 'API Key')).toHaveValue('');
  await expect(provider(page)).toHaveValue('custom');
  expect(await requestCount(page)).toBe(0);
  await field(page, '模型').fill('personal-model');
  await field(page, 'API Key').fill('personal-key');
  await save(page);
  await close(page);
  await lookup(page);
  const [call] = await requests(page);
  expect(call.url).toBe('https://english.example.test/v1/chat/completions');
  expect(call.headers.Authorization).toBe('Bearer personal-key');
});

test('a rejected provider request does not retry or fall back to another provider', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await mount(page, { config: { ...MANUAL_CONFIG, ...ZHIPU, apiKey: 'zhipu-key' }, autoRespond: false });
  await selectText(page, 'contrition');
  await page.getByRole('button', { name: '查询选中的 contrition', exact: true }).tap();
  await expect.poll(() => requestCount(page)).toBe(1);
  await page.evaluate(() => window.__gm.respondRaw(0, { status: 429, responseText: '{"error":{"message":"rate limit"}}' }));
  await expect(dialog(page).getByRole('alert')).toContainText('额度');
  expect((await requests(page)).map(call => call.url)).toEqual([ZHIPU.endpoint]);
});
