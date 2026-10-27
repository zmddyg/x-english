const { test, expect } = require('@playwright/test');
const { MANUAL_CONFIG, DEFINITION, SELECTION, mount, dialog, selectText, requestCount, requests, pickWord, close, openHome, recommendationTerms, scrollPage } = require('./helpers');

const NOW = new Date('2026-10-07T12:00:00Z');
const ZHIPU = { ...MANUAL_CONFIG, endpoint: 'https://open.bigmodel.cn/api/paas/v4/chat/completions', model: 'glm-4.7-flash', glmFastMode: true, glmRetrySeconds: 60 };
const failure = (code = '1305', { status = 429, after = '', message = 'PRIVATE_PROVIDER_TEXT' } = {}) => ({
  status, responseHeaders: after ? `Retry-After: ${after}\r\n` : '', responseText: JSON.stringify({ error: { code, message } })
});
const tick = (page, ms = 10) => page.clock.runFor(ms);
async function waitForAttempt(page, index) {
  // Manual queries prepare independent dictionary evidence before their POST.
  // Wait for the real mock attempt instead of silently responding to an index
  // that does not exist yet; retry windows below still start at the response.
  for (let elapsed = 0; elapsed < 700 && await requestCount(page) <= index; elapsed += 25) await tick(page, 25);
  expect(await requestCount(page), `Inference attempt ${index} must exist before its response`).toBeGreaterThan(index);
}
const reject = async (page, index, response = failure()) => {
  await waitForAttempt(page, index);
  await page.evaluate(({ index, response }) => window.__gm.respondRaw(index, response), { index, response });
};
const respond = async (page, index, value = DEFINITION) => {
  await waitForAttempt(page, index);
  await page.evaluate(({ index, value }) => window.__gm.respond(index, value), { index, value });
};
async function setup(page, config = ZHIPU, beforeInject = null) {
  await mount(page, { config, autoRespond: false, beforeInject: async page => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.clock.install({ time: new Date(NOW.getTime() - 60000) });
    await page.clock.pauseAt(NOW);
    await page.evaluate(() => {
      Math.random = () => .5;
      const original = GM.xmlHttpRequest.bind(GM);
      const stats = window.__fastTransport = { active: 0, maximum: 0 };
      GM.xmlHttpRequest = options => {
        // Dictionary GETs do not participate in the inference retry queue.
        if (options.method !== 'POST') return original(options);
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
    if (beforeInject) await beforeInject(page);
  } });
}
async function lookup(page, term = 'apology') {
  await selectText(page, term);
  await page.getByRole('button', { name: `查询选中的 ${term}`, exact: true }).tap();
  await tick(page);
  await expect(dialog(page).getByRole('heading', { name: term, exact: true })).toBeVisible();
  // A cached result can settle without transport. Otherwise measure timeout
  // and retry assertions from an actual inference, not dictionary preparation.
  for (let elapsed = 0; elapsed < 700; elapsed += 25) {
    const ready = await page.evaluate(() => window.__fastTransport?.active > 0 ||
      document.querySelector('#xenglish-root').shadowRoot.querySelector('.body').getAttribute('aria-busy') !== 'true');
    if (ready) return;
    await tick(page, 25);
  }
  throw new Error('Manual lookup did not finish dictionary preparation or settle locally');
}

test('busy GLM retries in 400 ms after failures, remains serial, and stops at the captured sixty-second window', async ({ page }) => {
  await setup(page); await lookup(page);
  for (let attempt = 0; attempt < 4; attempt++) {
    await reject(page, attempt);
    await tick(page, 399);
    expect(await requestCount(page)).toBe(attempt + 1);
    await tick(page, 2);
    expect(await requestCount(page)).toBe(attempt + 2);
    await expect(dialog(page).locator('.error')).toHaveCount(0);
  }
  // A pending request must not trigger extra sends, even after the retry
  // window ends. Keep each transport below the separate 45 s timeout.
  await tick(page, 35000); expect(await requestCount(page)).toBe(5);
  await reject(page, 4); await tick(page, 401);
  expect(await requestCount(page)).toBe(6);
  await tick(page, 30000); expect(await requestCount(page)).toBe(6);
  await reject(page, 5); await tick(page, 60000);
  expect(await requestCount(page)).toBe(6);
  await expect(dialog(page).getByRole('alert')).toContainText('1305');
  await expect(dialog(page)).not.toContainText('PRIVATE_PROVIDER_TEXT');
  expect(await page.evaluate(() => window.__gm.store()['xenglish.usage.v1'].tasks.define)).toBe(6);
  expect(await page.evaluate(() => window.__fastTransport.maximum)).toBe(1);
});

test('a recovered request caches one result and does not alter the word-card controls', async ({ page }) => {
  await setup(page); await lookup(page);
  await reject(page, 0); await tick(page, 401); await respond(page, 1); await tick(page);
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  await expect(dialog(page).locator('.word-tools').getByRole('button', { name: '查看中文', exact: true })).toBeVisible();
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
  ['advised wait beyond the window', failure('1305', { after: '90' })],
  ['advised wait exactly fills the window', failure('1305', { after: '60' })],
  ['daily quota code', failure('1308', { after: '1' })],
  ['monthly quota code', failure('1310', { after: '1' })],
  ['insufficient balance', failure('1113', { status: 500, after: '1' })],
  ['auth rejection', failure('1000', { status: 401, after: '1' })],
  ['invalid parameter', failure('1214', { status: 500, after: '1' })],
  ['content filter', failure('1301', { after: '1' })],
  ['generic daily limit', failure('insufficient_quota', { after: '1', message: 'daily token quota exceeded' })],
  ['quota reported with a server error', failure('', { status: 503, message: 'daily token quota exceeded' })],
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
  await tick(page, 401); expect(await requestCount(page)).toBe(2);
  await respond(page, 1); await tick(page);
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
});

test('changing words discards the old delayed retry and sends the new word immediately', async ({ page }) => {
  await setup(page); await lookup(page); await reject(page, 0, failure('1305', { after: '10' })); await tick(page);
  await pickWord(page, 'contrition').tap(); await tick(page);
  await waitForAttempt(page, 1);
  expect((await requests(page)).map(request => request.input.term)).toEqual(['apology', 'contrition']);
  await respond(page, 1); await tick(page, 15000);
  expect(await requestCount(page)).toBe(2);
  await expect(dialog(page).getByRole('heading', { name: 'contrition', exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.__fastTransport.maximum)).toBe(1);
});

for (const action of ['hidden', 'navigation', 'source changed', 'close']) test(`${action} retires a continuous delayed repeat`, async ({ page }) => {
  await setup(page, { ...ZHIPU, glmRetrySeconds: 0 }); await lookup(page); await reject(page, 0, failure('1305', { after: '10' })); await tick(page);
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
  await tick(page, 401); expect(await requestCount(page)).toBe(2);
  await respond(page, 0, { ...DEFINITION, definition: 'Obsolete late transport output.' });
  await tick(page);
  await expect(dialog(page)).not.toContainText('Obsolete late transport output.');
  await respond(page, 1); await tick(page);
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  expect(await page.evaluate(() => window.__gm.store()['xenglish.usage.v1'].tasks.define)).toBe(2);
});


test('automatic fast retries recover under saving pace and paint one cached selection without opening a card', async ({ page }) => {
  await setup(page, { ...ZHIPU, automatic: true, autoPace: 'saving' });
  await tick(page, 1700);
  expect(await requestCount(page)).toBe(1);
  await reject(page, 0); await tick(page, 399);
  expect(await requestCount(page)).toBe(1);
  await tick(page, 2);
  expect(await requestCount(page)).toBe(2);
  expect((await requests(page)).map(request => request.input.task)).toEqual(['select', 'select']);
  await respond(page, 1, SELECTION); await tick(page, 100);
  expect(await recommendationTerms(page)).toEqual(['contrition', 'a sop to his critics']);
  await expect(dialog(page)).not.toBeVisible();
  await tick(page, 20000); expect(await requestCount(page)).toBe(2);
  await scrollPage(page, 1200); await tick(page, 2000);
  await scrollPage(page, 0); await tick(page, 3000);
  expect(await requestCount(page)).toBe(2);
  expect(await recommendationTerms(page)).toEqual(['contrition', 'a sop to his critics']);
  const saved = await page.evaluate(() => window.__gm.store());
  expect(saved['xenglish.usage.v1'].tasks).toMatchObject({ automatic: 2, manualSelect: 0, define: 0 });
  expect(saved['xenglish.cache.v1'].entries).toHaveLength(1);
  expect(await page.evaluate(() => window.__fastTransport.maximum)).toBe(1);
});

test('an automatic fast retry stops exactly at the remaining daily allowance without restarting after dwell', async ({ page }) => {
  await setup(page, { ...ZHIPU, automatic: true, autoPace: 'saving', autoDailyLimit: 50 }, page => page.evaluate(() => GM.setValue('xenglish.usage.v1', {
    day: '2026-10-07', tasks: { automatic: 48, manualSelect: 0, define: 0, example: 0, gloss: 0 },
    tokens: { input: 0, output: 0, total: 0 }, reported: 0
  })));
  await tick(page, 1700); expect(await requestCount(page)).toBe(1);
  await reject(page, 0); await tick(page, 401); expect(await requestCount(page)).toBe(2);
  await reject(page, 1); await tick(page, 60000);
  expect(await requestCount(page)).toBe(2);
  expect(await recommendationTerms(page)).toEqual([]);
  await expect(dialog(page)).not.toBeVisible();
  expect(await page.evaluate(() => window.__gm.store()['xenglish.usage.v1'].tasks.automatic)).toBe(50);
  expect(await page.evaluate(() => window.__fastTransport.maximum)).toBe(1);
});


test('a two-minute retry window honors a ninety-second Retry-After and returns the recovered result', async ({ page }) => {
  await setup(page, { ...ZHIPU, glmRetrySeconds: 120 }); await lookup(page);
  await reject(page, 0, failure('1305', { after: '90' }));
  await tick(page, 89999); expect(await requestCount(page)).toBe(1);
  await tick(page, 2); expect(await requestCount(page)).toBe(2);
  await respond(page, 1); await tick(page);
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  expect(await page.evaluate(() => window.__fastTransport.maximum)).toBe(1);
});

test('an expired waiting example stops showing loading while another inline lookup is still in flight', async ({ page }) => {
  await setup(page, { ...ZHIPU, glmRetrySeconds: 30 }); await lookup(page);
  await respond(page, 0); await tick(page);
  await dialog(page).getByRole('button', { name: '换个语境', exact: true }).tap(); await tick(page);
  await reject(page, 1, failure('1305', { after: '29' })); await tick(page);
  await dialog(page).getByRole('button', { name: '查看 Sincere 的词义提示', exact: true }).tap(); await tick(page);
  await waitForAttempt(page, 2);
  expect((await requests(page)).map(request => request.input.task)).toEqual(['define', 'example', 'gloss']);
  await tick(page, 31000);
  await expect(dialog(page).getByRole('alert')).toContainText('1305');
  await expect(dialog(page)).not.toContainText('找一个相同用法的新例句…');
  expect(await requestCount(page)).toBe(3);
  await respond(page, 2, { certainty: 'clear', chinese: '真诚的' }); await tick(page);
  await expect(dialog(page).locator('.gloss-help')).toContainText('真诚的');
  expect(await page.evaluate(() => window.__fastTransport.maximum)).toBe(1);
});


test('continuous mode survives a wait longer than two minutes, retries quickly afterward, and stops on success', async ({ page }) => {
  await setup(page, { ...ZHIPU, glmRetrySeconds: 0 }); await lookup(page);
  await reject(page, 0, failure('1305', { after: '150' }));
  await tick(page, 149999); expect(await requestCount(page)).toBe(1);
  await tick(page, 2); expect(await requestCount(page)).toBe(2);
  await reject(page, 1); await tick(page, 399);
  expect(await requestCount(page)).toBe(2);
  await tick(page, 2); expect(await requestCount(page)).toBe(3);
  await respond(page, 2); await tick(page, 180000);
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  expect(await requestCount(page)).toBe(3);
  expect(await page.evaluate(() => window.__gm.store()['xenglish.usage.v1'].tasks.define)).toBe(3);
  expect(await page.evaluate(() => window.__fastTransport.maximum)).toBe(1);
  await close(page); await lookup(page);
  expect(await requestCount(page)).toBe(3);
});
