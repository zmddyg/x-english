const fs = require('node:fs/promises');
const { test, expect } = require('@playwright/test');
const { CONFIG_KEY, MANUAL_CONFIG, mount, inject, openHome, openSettings, dialog, close, requestCount, openLauncherMenu, launcher } = require('./helpers');

const GLM = { endpoint: 'https://open.bigmodel.cn/api/paas/v4/chat/completions', model: 'glm-4.7-flash', apiKey: 'fixture-glm-key' };
const GROQ = { endpoint: MANUAL_CONFIG.endpoint, model: MANUAL_CONFIG.model, apiKey: 'fixture-groq-key' };
const MISTRAL = { endpoint: 'https://api.mistral.ai/v1/chat/completions', model: 'mistral-small-latest', apiKey: 'fixture-mistral-key' };
const OPENROUTER = { endpoint: 'https://openrouter.ai/api/v1/chat/completions', model: 'openrouter/free', apiKey: 'fixture-router-key' };
const CONFIG = { ...MANUAL_CONFIG, ...GROQ, showPhonetic: false, showPartOfSpeech: true, showSavedEncounters: true, wordCardTransparency: 12, autoFallback: true,
  communityPool: false, mistralFreeMode: true, glmFastMode: false, glmRetrySeconds: 120,
  spectrumEnabled: true, wikipediaEnabled: true, serviceProfiles: { zhipu: GLM, groq: GROQ, mistral: MISTRAL, openrouter: OPENROUTER } };
const store = page => page.evaluate(key => window.__gm.store()[key], CONFIG_KEY);
const control = (page, name) => dialog(page).getByRole('button', { name, exact: true });
const feedback = page => dialog(page).locator('.config-backup-feedback');
const portable = (config = CONFIG) => ({ format: 'x-english-settings', version: 1, exportedAt: '2026-10-14T12:00:00.000Z', config });

async function settings(page, options = {}) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await mount(page, { config: CONFIG, ...options });
  await openHome(page); await openSettings(page);
  await expect(page.getByLabel('AI 服务', { exact: true })).toBeVisible();
}

async function chooseBackup(page, value) {
  await page.getByLabel('导入设置备份', { exact: true }).setInputFiles({
    name: 'settings-fixture.json', mimeType: 'application/json', buffer: Buffer.from(typeof value === 'string' ? value : JSON.stringify(value))
  });
}

test('legacy settings backups gain the default transparency while invalid new values never overwrite keys', async ({ page }) => {
  await settings(page);
  const { wordCardTransparency, showSavedEncounters, ...legacy } = CONFIG;
  await chooseBackup(page, portable(legacy));
  await control(page, '恢复这份设置').click();
  await expect(feedback(page)).toContainText('已恢复全部服务');
  expect(await store(page)).toEqual(CONFIG);
  await expect(page.getByRole('slider', { name: '词卡透明度', exact: true })).toHaveValue('12');
  for (const invalid of [-1, 61, '20', null]) {
    await chooseBackup(page, portable({ ...CONFIG, wordCardTransparency: invalid }));
    await expect(feedback(page)).toContainText('格式不完整');
    await expect(control(page, '恢复这份设置')).toBeHidden();
    expect(await store(page)).toEqual(CONFIG);
  }
  await expect(page.getByRole('checkbox', { name: '提示再次遇到的收藏表达', exact: true })).toBeChecked();
  for (const invalid of ['true', 1, null]) {
    await chooseBackup(page, portable({ ...CONFIG, showSavedEncounters: invalid }));
    await expect(feedback(page)).toContainText('格式不完整');
    await expect(control(page, '恢复这份设置')).toBeHidden();
    expect(await store(page)).toEqual(CONFIG);
  }
  expect(await requestCount(page)).toBe(0);
});

test('one backup contains every saved service and preference, excluding drafts and other stores', async ({ page }) => {
  await settings(page);
  await page.getByLabel('API Key', { exact: true }).fill('fixture-unsaved-key');
  const downloadPromise = page.waitForEvent('download');
  await control(page, '导出全部设置').click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^x-english-settings-.*\.json$/);
  const data = JSON.parse(await fs.readFile(await download.path(), 'utf8'));
  expect(Object.keys(data).sort()).toEqual(['config', 'exportedAt', 'format', 'version']);
  expect(data).toMatchObject({ format: 'x-english-settings', version: 1, config: CONFIG });
  expect(data.config.apiKey).toBe(GROQ.apiKey);
  expect(JSON.stringify(data)).not.toContain('fixture-unsaved-key');
  expect(await store(page)).toEqual(CONFIG);
  expect(await requestCount(page)).toBe(0);
  expect(await page.evaluate(() => window.__gm.dictionaryRequests.length)).toBe(0);
});

test('import previews names before writing, restores all services once, and survives reload', async ({ page }) => {
  await settings(page, { config: null, beforeInject: page => page.evaluate(() => GM.setValue('xenglish.saved.v1', { version: 1, entries: [] })) });
  await chooseBackup(page, portable());
  await expect(feedback(page)).toContainText('Groq');
  expect(await store(page)).toBeUndefined();
  for (const value of [GLM.apiKey, GROQ.apiKey, MISTRAL.apiKey, OPENROUTER.apiKey]) {
    await expect(feedback(page)).not.toContainText(value);
  }
  await control(page, '恢复这份设置').click();
  await expect(feedback(page)).toContainText('已恢复全部服务');
  expect(await store(page)).toEqual(CONFIG);
  expect(await page.evaluate(() => window.__gm.store()['xenglish.saved.v1'])).toEqual({ version: 1, entries: [] });
  await page.reload(); await inject(page); await openHome(page); await openSettings(page);
  for (const [service, profile] of Object.entries(CONFIG.serviceProfiles)) {
    await page.getByLabel('AI 服务', { exact: true }).selectOption(service);
    await expect(page.getByLabel('API Key', { exact: true })).toHaveValue(profile.apiKey);
  }
  expect(await requestCount(page)).toBe(0);
});

for (const [label, value, expected] of [
  ['malformed JSON', '{', '无法读取'],
  ['vocabulary file', { format: 'x-english-saved', version: 1, exportedAt: '2026-10-14', entries: [] }, '收藏备份'],
  ['unknown provider', portable({ ...CONFIG, serviceProfiles: { ...CONFIG.serviceProfiles, untrusted: GLM } }), '格式不完整'],
  ['provider and endpoint mismatch', portable({ ...CONFIG, serviceProfiles: { ...CONFIG.serviceProfiles, groq: GLM } }), '格式不完整'],
  ['wrong preference type', portable({ ...CONFIG, automatic: 'true' }), '格式不完整'],
  ['extra credential field', portable({ ...CONFIG, unexpectedSecret: 'fixture-extra-key' }), '格式不完整'],
  ['oversized backup', ' '.repeat(65537), '超过 64 KiB'],
]) {
  test(`invalid import ${label} leaves current configuration intact`, async ({ page }) => {
    await settings(page); await chooseBackup(page, value);
    await expect(feedback(page)).toContainText(expected);
    await expect(control(page, '恢复这份设置')).toBeHidden();
    expect(await store(page)).toEqual(CONFIG);
    expect(await requestCount(page)).toBe(0);
  });
}

test('failed config reads cannot overwrite keys through reading control or settings save', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await mount(page, { config: CONFIG, beforeInject: page => page.evaluate(key => {
    const read = GM.getValue.bind(GM);
    GM.getValue = (name, fallback) => name === key ? Promise.reject(new Error('fixture read failed')) : read(name, fallback);
  }, CONFIG_KEY) });
  await openHome(page);
  await dialog(page).locator('[data-auto-toggle]').click();
  await expect(dialog(page).getByRole('alert')).toContainText('不会覆盖');
  expect(await store(page)).toEqual(CONFIG);
  await openSettings(page);
  await page.getByLabel('API Key', { exact: true }).fill('fixture-replacement');
  await control(page, '保存并返回').click();
  await expect(dialog(page).getByRole('alert')).toContainText('原有 Key 不会被覆盖');
  expect(await store(page)).toEqual(CONFIG);
});

test('another tab changing settings prevents a stale backup restore from overwriting keys', async ({ page }) => {
  await settings(page); await chooseBackup(page, portable({ ...CONFIG, ...GLM }));
  await expect(control(page, '恢复这份设置')).toBeVisible();
  const newer = { ...CONFIG, apiKey: 'fixture-newer-key' };
  await page.evaluate(({ key, value }) => GM.setValue(key, value), { key: CONFIG_KEY, value: newer });
  await control(page, '恢复这份设置').click();
  await expect(feedback(page)).toContainText('设置已在其他');
  expect(await store(page)).toEqual(newer);
  expect(await requestCount(page)).toBe(0);
});

test('storage bridges may reorder object keys without losing profiles or rejecting a valid save', async ({ page }) => {
  await settings(page, { beforeInject: page => page.evaluate(key => {
    const read = GM.getValue.bind(GM); let count = 0;
    const reorder = value => Array.isArray(value) ? value.map(reorder) : value && typeof value === 'object'
      ? Object.fromEntries(Object.keys(value).sort((a, b) => count % 2 ? b.localeCompare(a) : a.localeCompare(b)).map(name => [name, reorder(value[name])])) : value;
    GM.getValue = async (name, fallback) => { const value = await read(name, fallback); if (name !== key) return value; count++; return reorder(value); };
  }, CONFIG_KEY) });
  await page.getByLabel('显示音标', { exact: true }).check();
  await control(page, '保存并返回').click();
  await expect(control(page, '返回阅读')).toBeVisible();
  expect(await store(page)).toMatchObject({ ...CONFIG, showPhonetic: true });
  expect(await requestCount(page)).toBe(0);
});

test('an unfinished inactive custom draft does not block backup or restore of working services', async ({ page }) => {
  const config = { ...CONFIG, serviceProfiles: { ...CONFIG.serviceProfiles, custom: { endpoint: 'https://', model: '', apiKey: '' } } };
  await settings(page, { config });
  const downloadPromise = page.waitForEvent('download');
  await control(page, '导出全部设置').click();
  const download = await downloadPromise;
  const content = await fs.readFile(await download.path(), 'utf8');
  expect(JSON.parse(content).config).toEqual(config);
  await chooseBackup(page, content); await control(page, '恢复这份设置').click();
  await expect(feedback(page)).toContainText('已恢复全部服务');
  expect(await store(page)).toEqual(config);
  expect(await requestCount(page)).toBe(0);
});

test('a late quick-menu preference failure cannot reopen a panel after the menu is dismissed', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await mount(page, { config: CONFIG });
  await page.evaluate(key => {
    const write = GM.setValue.bind(GM);
    GM.setValue = (name, value) => name === key ? new Promise((resolve, reject) => { window.__rejectPreference = reject; }) : write(name, value);
  }, CONFIG_KEY);
  await openLauncherMenu(page);
  await page.getByRole('menuitem', { name: '恢复自动标记', exact: true }).click();
  await expect.poll(() => page.evaluate(() => typeof window.__rejectPreference)).toBe('function');
  await launcher(page).click();
  await page.evaluate(() => window.__rejectPreference(new Error('fixture late write failure')));
  await page.waitForTimeout(100);
  await expect(dialog(page)).toBeHidden();
  expect(await store(page)).toEqual(CONFIG);
});

test('a rejected write keeps settings and offers retry without falsely announcing restore', async ({ page }) => {
  await settings(page); await chooseBackup(page, portable({ ...CONFIG, ...GLM }));
  await page.evaluate(key => {
    const write = GM.setValue.bind(GM);
    GM.setValue = (name, value) => name === key ? Promise.reject(new Error('fixture failure')) : write(name, value);
  }, CONFIG_KEY);
  await control(page, '恢复这份设置').click();
  await expect(feedback(page)).toContainText('保存失败');
  await expect(control(page, '恢复这份设置')).toBeEnabled();
  expect(await store(page)).toEqual(CONFIG);
  expect(await requestCount(page)).toBe(0);
});

test('a resolved write that did not persist is detected by reading back the full configuration', async ({ page }) => {
  await settings(page); await chooseBackup(page, portable({ ...CONFIG, ...GLM }));
  await page.evaluate(key => {
    const write = GM.setValue.bind(GM);
    GM.setValue = (name, value) => name === key ? Promise.resolve() : write(name, value);
  }, CONFIG_KEY);
  await control(page, '恢复这份设置').click();
  await expect(feedback(page)).toContainText('未能确认设置完整保存');
  expect(await store(page)).toEqual(CONFIG);
  await control(page, '恢复这份设置').click();
  await expect(feedback(page)).toContainText('上次设置写入尚未确认');
});

test('dismissing a pending import read does not restore or reopen a panel', async ({ page }) => {
  await settings(page);
  await page.evaluate(() => {
    const read = FileReader.prototype.readAsText;
    FileReader.prototype.readAsText = function (...args) { window.__finishConfigFileRead = () => read.apply(this, args); };
  });
  await chooseBackup(page, portable({ ...CONFIG, ...GLM }));
  await close(page);
  await page.evaluate(() => window.__finishConfigFileRead());
  await page.waitForTimeout(150);
  await expect(dialog(page)).toBeHidden();
  expect(await store(page)).toEqual(CONFIG);
  expect(await requestCount(page)).toBe(0);
});


test('local reading preferences save without a Key while connection changes still require a valid route', async ({ page }) => {
  await settings(page, { config: { ...MANUAL_CONFIG, apiKey: '', showPhonetic: false } });
  await page.getByRole('checkbox', { name: '提示再次遇到的收藏表达', exact: true }).uncheck();
  await page.getByRole('slider', { name: '词卡透明度', exact: true }).fill('0');
  await control(page, '保存并返回').click();
  await expect(dialog(page).getByRole('heading', { name: '英文助读', exact: true })).toBeVisible();
  const persisted = await store(page);
  expect(persisted).toMatchObject({ apiKey: '', showPhonetic: false, showSavedEncounters: false, wordCardTransparency: 0 });
  await openSettings(page);
  await expect(page.getByRole('checkbox', { name: '提示再次遇到的收藏表达', exact: true })).not.toBeChecked();
  await expect(page.getByRole('slider', { name: '词卡透明度', exact: true })).toHaveValue('0');
  await page.getByLabel('AI 服务', { exact: true }).selectOption('zhipu');
  await control(page, '保存并返回').click();
  await expect(dialog(page).locator('.settings-actions [role="alert"]')).not.toBeEmpty();
  await expect(page.getByRole('heading', { name: '助读设置', exact: true })).toBeVisible();
  expect(await store(page)).toEqual(persisted);
  expect(await requestCount(page)).toBe(0);
  expect(await page.evaluate(() => window.__gm.dictionaryRequests.length)).toBe(0);
});
