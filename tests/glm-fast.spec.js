const { test, expect } = require('@playwright/test');
const { MANUAL_CONFIG, DEFINITION, mount, dialog, selectText, requestCount, requests, pickWord, close, openHome } = require('./helpers');

const NOW = new Date('2026-10-07T12:00:00Z');
const ZHIPU = { ...MANUAL_CONFIG, endpoint: 'https://open.bigmodel.cn/api/paas/v4/chat/completions', model: 'glm-4.7-flash', glmFastMode: true };
const failure = (code = '1305', { status = 429, after = '', message = 'PRIVATE_PROVIDER_TEXT' } = {}) => ({
  status, responseHeaders: after ? `Retry-After: ${after}\r\n` : '', responseText: JSON.stringify({ error: { code, message } })
});
const tick = (page, ms = 10) => page.clock.runFor(ms);
const reject = (page, index, response = failure()) => page.evaluate(({ index, response }) => window.__gm.respondRaw(index, response), { index, response });
const respond = (page, index, value = DEFINITION) => page.evaluate(({ index, value }) => window.__gm.respond(index, value), { index, value });
async function setup(page, config = ZHIPU) {
  await mount(page, { config, autoRespond: false, beforeInject: async page => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.clock.install({ time: new Date(NOW.getTime() - 60000) });
    await page.clock.pauseAt(NOW);
    await page.evaluate(() => {
      const original = GM.xmlHttpRequest.bind(GM);
      const stats = window.__fastTransport = { active: 0, maximum: 0 };
      GM.xmlHttpRequest = options => {
        stats.active += 1; stats.maximum = Math.max(stats.maximum, stats.active);
        let settled = false;
        const wrapped = { ...options };
        for (const event of ['onload', 'onerror', 'ontimeout', 'onabort']) wrapped[event] = value => {
          if (!settled) { settled = true; stats.active -= 1; }
          options[event]?.(value);
        };
        return original(wrapped);
      };
    });
  } });
}
async function lookup(page, term = 'apology') {
  await selectText(page, term);
  await page.getByRole('button', { name: `查询选中的 ${term}`, exact: true }).tap();
  await tick(page);
  await expect(dialog(page).getByRole('heading', { name: term, exact: true })).toBeVisible();
}

test('busy GLM retries at 1/2/4 seconds, counts every send and stops after four attempts', async ({ page }) => {
  await setup(page); await lookup(page);
  for (let attempt = 0; attempt < 3; attempt++) {
    await reject(page, attempt);
    await tick(page, 2 ** attempt * 1000 - 1);
    expect(await requestCount(page)).toBe(attempt + 1);
    await tick(page, 2);
    expect(await requestCount(page)).toBe(attempt + 2);
    await expect(dialog(page).locator('.error')).toHaveCount(0);
  }
  await reject(page, 3); await tick(page, 60000);
  expect(await requestCount(page)).toBe(4);
  await expect(dialog(page).getByRole('alert')).toContainText('1305');
  await expect(dialog(page)).not.toContainText('PRIVATE_PROVIDER_TEXT');
  expect(await page.evaluate(() => window.__gm.store()['xenglish.usage.v1'].tasks.define)).toBe(4);
  expect(await page.evaluate(() => window.__fastTransport.maximum)).toBe(1);
});

test('a recovered request caches one result and does not alter the word-card controls', async ({ page }) => {
  await setup(page); await lookup(page);
  await reject(page, 0); await tick(page, 1001); await respond(page, 1); await tick(page);
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  await expect(dialog(page).locator('.word-tools')).toContainText('查看中文');
  await expect(dialog(page).locator('.word-tools')).toContainText('选词组');
  await expect(dialog(page).getByRole('checkbox')).toHaveCount(0);
  await close(page); await lookup(page);
  expect(await requestCount(page)).toBe(2);
  expect(await page.evaluate(() => window.__gm.store()['xenglish.cache.v1'].entries.length)).toBe(1);
});

for (const [label, response, wait] of [
  ['busy response', failure('1305', { after: '3' }), 3000],
  ['rate limit', failure('1302', { after: '2' }), 2000],
  ['generic per-minute limit', failure('', { after: '2', message: 'requests per minute exceeded' }), 2000],
  ['HTTP date', failure('1305', { after: 'Wed, 07 Oct 2026 12:00:03 GMT' }), null]
]) test(`fast mode respects a short Retry-After (${label})`, async ({ page }) => {
  await setup(page); await lookup(page);
  const delay = wait ?? await page.evaluate(() => Date.parse('Wed, 07 Oct 2026 12:00:03 GMT') - Date.now());
  await reject(page, 0, response); await tick(page, delay - 1);
  expect(await requestCount(page)).toBe(1);
  await tick(page, 2); expect(await requestCount(page)).toBe(2);
  await respond(page, 1); await tick(page);
});

for (const [label, response] of [
  ['rate limit without advice', failure('1302')],
  ['generic 429 without advice', failure('')],
  ['long advised wait', failure('1305', { after: '90' })],
  ['daily quota code', failure('1308', { after: '1' })],
  ['monthly quota code', failure('1310', { after: '1' })],
  ['insufficient balance', failure('1113', { status: 500, after: '1' })],
  ['auth rejection', failure('1000', { status: 401, after: '1' })],
  ['invalid parameter', failure('1214', { status: 500, after: '1' })],
  ['content filter', failure('1301', { after: '1' })],
  ['generic daily limit', failure('insufficient_quota', { after: '1', message: 'daily token quota exceeded' })],
  ['malformed successful JSON', { status: 200, responseText: 'not json' }],
  ['invalid completion', { status: 200, responseText: JSON.stringify({ choices: [{ message: { content: '{}' } }] }) }]
]) test(`fast mode does not repeat ${label}`, async ({ page }) => {
  await setup(page); await lookup(page); await reject(page, 0, response); await tick(page, 35000);
  expect(await requestCount(page)).toBe(1);
  await expect(dialog(page).getByRole('alert')).toBeVisible();
});

for (const [label, config] of [['disabled mode', { ...ZHIPU, glmFastMode: false }], ['other provider', { ...MANUAL_CONFIG, glmFastMode: true }]]) {
  test(`${label} preserves one request per explicit operation`, async ({ page }) => {
    await setup(page, config); await lookup(page); await reject(page, 0); await tick(page, 10000);
    expect(await requestCount(page)).toBe(1); await expect(dialog(page).getByRole('alert')).toBeVisible();
  });
}

for (const transportError of ['network', 'server']) test(`${transportError} transient failures can recover without a second tap`, async ({ page }) => {
  await setup(page); await lookup(page);
  if (transportError === 'network') await page.evaluate(() => window.__gm.fail(0));
  else await reject(page, 0, failure('', { status: 503 }));
  await tick(page, 1001); expect(await requestCount(page)).toBe(2);
  await respond(page, 1); await tick(page);
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
});

test('changing words discards the old delayed retry and sends the new word immediately', async ({ page }) => {
  await setup(page); await lookup(page); await reject(page, 0, failure('1305', { after: '10' })); await tick(page);
  await pickWord(page, 'contrition').tap(); await tick(page);
  expect((await requests(page)).map(request => request.input.term)).toEqual(['apology', 'contrition']);
  await respond(page, 1); await tick(page, 15000);
  expect(await requestCount(page)).toBe(2);
  await expect(dialog(page).getByRole('heading', { name: 'contrition', exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.__fastTransport.maximum)).toBe(1);
});

for (const action of ['hidden', 'navigation', 'source changed', 'close']) test(`${action} retires a delayed repeat`, async ({ page }) => {
  await setup(page); await lookup(page); await reject(page, 0, failure('1305', { after: '10' })); await tick(page);
  if (action === 'hidden') await page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' }); document.dispatchEvent(new Event('visibilitychange')); });
  if (action === 'navigation') await page.evaluate(() => { history.pushState(null, '', '/elsewhere'); window.dispatchEvent(new Event('popstate')); });
  if (action === 'source changed') await page.locator('#tweet-a [data-testid="tweetText"]').evaluate(node => { node.textContent += ' This source has changed.'; });
  if (action === 'close') await close(page);
  await tick(page, 20000); expect(await requestCount(page)).toBe(1);
});

test('opening controls and disabling fast mode cannot leave a retry running in the background', async ({ page }) => {
  await setup(page); await lookup(page); await reject(page, 0, failure('1305', { after: '10' })); await tick(page);
  await close(page); await openHome(page);
  await page.getByRole('checkbox', { name: 'GLM 高频模式', exact: true }).uncheck(); await tick(page, 20000);
  expect(await requestCount(page)).toBe(1);
  expect(await page.evaluate(() => window.__gm.store()['xenglish.config.v1'].glmFastMode)).toBe(false);
});

test('a timed-out transport is aborted before retry and its late callback cannot replace the new result', async ({ page }) => {
  await setup(page); await lookup(page);
  await tick(page, 45000);
  expect((await requests(page))[0].aborted).toBe(true);
  await tick(page, 1001); expect(await requestCount(page)).toBe(2);
  await respond(page, 0, { ...DEFINITION, definition: 'Obsolete late transport output.' });
  await tick(page);
  await expect(dialog(page)).not.toContainText('Obsolete late transport output.');
  await respond(page, 1); await tick(page);
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  expect(await page.evaluate(() => window.__gm.store()['xenglish.usage.v1'].tasks.define)).toBe(2);
});
