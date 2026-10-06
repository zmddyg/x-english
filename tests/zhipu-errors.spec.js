const { test, expect } = require('@playwright/test');
const { MANUAL_CONFIG, mount, analyzeTweet, dialog, requestCount, requests } = require('./helpers');

const ZHIPU = {
  ...MANUAL_CONFIG,
  endpoint: 'https://open.bigmodel.cn/api/paas/v4/chat/completions',
  model: 'glm-4.7-flash'
};
const PRIVATE_TEXT = 'PRIVATE_API_KEY PRIVATE_READING_TEXT PRIVATE_ACCOUNT_ID';

async function rejectLookup(page, { status, code, responseText, responseHeaders = '', config = ZHIPU }) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await mount(page, { config, autoRespond: false });
  await analyzeTweet(page);
  await expect.poll(() => requestCount(page)).toBe(1);
  await page.evaluate(response => window.__gm.respondRaw(0, response), {
    status, responseHeaders,
    responseText: responseText ?? JSON.stringify({ error: { code, message: PRIVATE_TEXT } })
  });
  const alert = dialog(page).getByRole('alert');
  await expect(alert).toBeVisible();
  await expect(alert).not.toContainText(/PRIVATE_API_KEY|PRIVATE_READING_TEXT|PRIVATE_ACCOUNT_ID/);
  return alert;
}

const knownErrors = [
  [400, '1210', '请求参数有误'],
  [400, '1214', '请求参数不合法'],
  [400, '1215', '请求参数互相冲突'],
  [400, '1211', '未找到这个模型'],
  [400, '1301', '内容审核'],
  [400, '1261', '输入长度'],
  [401, '1003', '凭据已过期'],
  [429, '1305', '服务繁忙'],
  [429, '1302', '速率限制'],
  [429, '1113', '账户欠费'],
  [429, '1310', '每周或每月用量上限'],
  [429, '1311', '未开放这个模型的权限'],
  [429, '1315', '仅限企业编程套餐'],
  [500, '1234', '服务端报告网络错误'],
];

for (const [status, code, reason] of knownErrors) {
  test(`Zhipu ${code} explains ${reason} with safe diagnostic codes`, async ({ page }) => {
    await page.clock.install();
    const alert = await rejectLookup(page, { status, code });
    await expect(alert).toContainText(reason);
    await expect(alert).toContainText(`HTTP ${status}`);
    await expect(alert).toContainText(`智谱错误码 ${code}`);
    await expect(alert).not.toContainText('免费额度或请求频率已到上限');
    await page.clock.fastForward(120_000);
    expect(await requestCount(page)).toBe(1);
    expect((await requests(page))[0].url).toBe(ZHIPU.endpoint);
  });
}

test('a busy Zhipu model honors a numeric Retry-After without treating it as exhausted quota', async ({ page }) => {
  const alert = await rejectLookup(page, { status: 429, code: 1305, responseHeaders: 'Retry-After: 90\r\n' });
  await expect(alert).toContainText('服务繁忙');
  await expect(alert).toContainText('至少等待 2 分钟');
  await expect(alert).toContainText('不会自动重试或切换服务');
  await expect(alert).not.toContainText('额度');
});

test('unknown Zhipu codes retain rate-limit and Retry-After classification without exposing raw messages', async ({ page }) => {
  const alert = await rejectLookup(page, {
    status: 429, responseHeaders: 'Retry-After: 30\r\n',
    responseText: JSON.stringify({ error: { code: '1999', message: `tokens per minute (TPM) ${PRIVATE_TEXT}` } })
  });
  await expect(alert).toContainText('每分钟 token 用量已到上限');
  await expect(alert).toContainText('至少等待 30 秒');
  await expect(alert).toContainText('HTTP 429；智谱错误码 1999');
});

test('non-numeric codes and malformed bodies cannot leak provider text into diagnostics', async ({ page }) => {
  const alert = await rejectLookup(page, { status: 400, code: `1214-${PRIVATE_TEXT}` });
  await expect(alert).toContainText('请检查请求参数和模型设置');
  await expect(alert).toContainText('HTTP 400');
  await expect(alert).not.toContainText('智谱错误码');
  await dialog(page).getByRole('button', { name: '重试', exact: true }).click();
  await expect.poll(() => requestCount(page)).toBe(2);
  await page.evaluate(raw => window.__gm.respondRaw(1, { status: 400, responseText: raw }), `<html>${PRIVATE_TEXT}</html>`);
  await expect(alert).toContainText('HTTP 400');
  await expect(alert).not.toContainText(/PRIVATE_|智谱错误码/);
});

test('a matching numeric code from Groq is never interpreted as a Zhipu account or service error', async ({ page }) => {
  const alert = await rejectLookup(page, {
    status: 429, config: MANUAL_CONFIG,
    responseHeaders: 'Retry-After: 10\r\n',
    responseText: JSON.stringify({ error: { code: '1113', message: `requests per minute (RPM) ${PRIVATE_TEXT}` } })
  });
  await expect(alert).toContainText('每分钟上限');
  await expect(alert).toContainText('至少等待 10 秒');
  await expect(alert).not.toContainText(/智谱|欠费/);
  expect((await requests(page))[0].url).toBe(MANUAL_CONFIG.endpoint);
});
