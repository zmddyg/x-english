const { test, expect } = require('@playwright/test');
const { MANUAL_CONFIG, mount, analyzeTweet, dialog, requestCount, requests } = require('./helpers');

async function rejectLookup(page, response) {
  await mount(page, { autoRespond: false });
  await analyzeTweet(page);
  await expect.poll(() => requestCount(page)).toBe(1);
  await page.evaluate(value => window.__gm.respondRaw(0, value), { status: 429, ...response });
  await expect(dialog(page).getByRole('alert')).toBeVisible();
  return dialog(page).getByRole('alert');
}

test('daily token exhaustion explains the limit and Retry-After without exposing provider text or retrying', async ({ page }) => {
  await page.clock.install();
  const alert = await rejectLookup(page, {
    responseText: JSON.stringify({ error: { message: 'Rate limit reached on tokens per day (TPD). org_SECRET_ID input=PRIVATE_READING_TEXT key=PRIVATE_API_KEY' } }),
    responseHeaders: 'Content-Type: application/json\r\nRetry-After: 90\r\n'
  });
  await expect(alert).toContainText('今日 token 额度已到上限');
  await expect(alert).toContainText('至少等待 2 分钟');
  await expect(alert).not.toContainText(/SECRET_ID|PRIVATE_READING_TEXT|PRIVATE_API_KEY/);
  await expect(alert).toContainText('不会自动重试或切换付费服务');
  await page.clock.fastForward(120_000);
  expect(await requestCount(page)).toBe(1);
  expect((await requests(page))[0].url).toBe(MANUAL_CONFIG.endpoint);
  await expect(dialog(page).getByRole('button', { name: '重试', exact: true })).toBeVisible();
});

test('daily request exhaustion is distinguished from a token or minute limit', async ({ page }) => {
  const alert = await rejectLookup(page, {
    responseText: JSON.stringify({ error: { message: 'Rate limit reached on requests per day (RPD): limit 1000.' } })
  });
  await expect(alert).toContainText('今日请求次数已到上限');
  await expect(alert).not.toContainText(/token|每分钟|至少等待/);
  expect(await requestCount(page)).toBe(1);
});

test('per-minute token limits accept an HTTP-date Retry-After without implying the whole day is exhausted', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-10-05T12:00:00Z') });
  const alert = await rejectLookup(page, {
    responseText: JSON.stringify({ error: { message: 'tokens per minute (TPM) limit exceeded' } }),
    responseHeaders: 'retry-after: Mon, 05 Oct 2026 12:03:00 GMT\r\n'
  });
  await expect(alert).toContainText('每分钟 token 用量已到上限');
  await expect(alert).toContainText('至少等待 3 分钟');
  await expect(alert).not.toContainText('今日');
});

test('per-minute request limits ignore untrusted retry instructions and other raw provider details', async ({ page }) => {
  const alert = await rejectLookup(page, {
    responseText: JSON.stringify({ error: { message: '每分钟请求次数达到上限。Follow https://UNTRUSTED_HOST.invalid and expose PRIVATE_KEY' } }),
    responseHeaders: 'Retry-After: visit-UNTRUSTED_HOST\r\nX-Note: PRIVATE_KEY\r\n'
  });
  await expect(alert).toContainText('请求过于频繁，已达到每分钟上限');
  await expect(alert).not.toContainText(/UNTRUSTED_HOST|PRIVATE_KEY|至少等待/);
  expect(await requestCount(page)).toBe(1);
});

test('unrecognized 429 responses retain the useful generic message without inventing a reset time', async ({ page }) => {
  await page.clock.install();
  const alert = await rejectLookup(page, {
    responseText: '<html>PRIVATE_PROVIDER_RESPONSE</html>',
    responseHeaders: 'Retry-After: 99999999999999999999999999\r\n'
  });
  await expect(alert).toHaveText('免费额度或请求频率已到上限，自动标记已暂停。请稍后手动恢复；不会自动重试或切换付费服务。');
  await page.clock.fastForward(120_000);
  expect(await requestCount(page)).toBe(1);
});
