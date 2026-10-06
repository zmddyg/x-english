const { test, expect } = require('@playwright/test');
const {
  MANUAL_CONFIG, DEFAULT_CONFIG, DEFINITION, EXAMPLE, mount, dialog, close,
  selectText, requestCount, requests, pickWord, openSettings, scrollPage
} = require('./helpers');

const NOW = new Date('2026-10-06T12:00:00Z');
const ZHIPU = {
  ...MANUAL_CONFIG,
  endpoint: 'https://open.bigmodel.cn/api/paas/v4/chat/completions',
  model: 'glm-4.7-flash'
};
const CACHE_KEY = 'xenglish.cache.v1';
const USAGE_KEY = 'xenglish.usage.v1';
const advance = (page, milliseconds = 100) => page.clock.runFor(milliseconds);
const terms = async page => (await requests(page)).map(request => request.input.term);
const tasks = async page => (await requests(page)).map(request => request.input.task);
const retry = page => dialog(page).getByRole('button', { name: '重试', exact: true });

async function mountQueue(page, { config = MANUAL_CONFIG, beforeInject } = {}) {
  await mount(page, { config, autoRespond: false, beforeInject: async page => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.clock.install({ time: new Date(NOW.getTime() - 60_000) });
    await page.clock.pauseAt(NOW);
    // Observe transport activity at the existing GM boundary. No test-only
    // production hooks, external API calls, or provider credentials are used.
    await page.evaluate(() => {
      const original = GM.xmlHttpRequest.bind(GM);
      const transport = window.__queueTransport = { active: 0, maximum: 0 };
      GM.xmlHttpRequest = options => {
        transport.active += 1;
        transport.maximum = Math.max(transport.maximum, transport.active);
        let settled = false;
        const wrapped = { ...options };
        for (const name of ['onload', 'onerror', 'ontimeout', 'onabort']) {
          wrapped[name] = value => {
            if (!settled) { settled = true; transport.active -= 1; }
            options[name]?.(value);
          };
        }
        return original(wrapped);
      };
    });
    if (beforeInject) await beforeInject(page);
  } });
}

async function lookup(page, term = 'apology', options = {}) {
  if (await dialog(page).isVisible()) await close(page);
  await selectText(page, term, options);
  await page.getByRole('button', { name: `查询选中的 ${term}`, exact: true }).tap();
  await advance(page);
  await expect(dialog(page).getByRole('heading', { name: term, exact: true })).toBeVisible();
}

async function respond(page, index, value = DEFINITION) {
  await page.evaluate(({ index, value }) => window.__gm.respond(index, value), { index, value });
  await advance(page);
}

async function reject(page, index, response) {
  await page.evaluate(({ index, response }) => window.__gm.respondRaw(index, response), { index, response });
  await advance(page);
}

async function singleTransport(page) {
  expect(await page.evaluate(() => window.__queueTransport.maximum)).toBe(1);
}

test('rapid word changes retain only the latest queued view, while the active old result remains cached', async ({ page }) => {
  await mountQueue(page);
  await lookup(page, 'apology');
  expect(await terms(page)).toEqual(['apology']);
  await pickWord(page, 'contrition').tap();
  await advance(page);
  await pickWord(page, 'critics').tap();
  await advance(page);
  await expect(dialog(page).getByRole('heading', { name: 'critics', exact: true })).toBeVisible();
  expect(await terms(page)).toEqual(['apology']);

  await respond(page, 0, { ...DEFINITION, definition: 'The earlier request finished in the background.' });
  expect(await terms(page)).toEqual(['apology', 'critics']);
  await expect(dialog(page)).not.toContainText('The earlier request finished in the background.');
  expect((await requests(page))[0].aborted).toBe(false);
  await respond(page, 1);
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);

  await lookup(page, 'apology');
  await expect(dialog(page).locator('.entry-definition')).toHaveText('The earlier request finished in the background.');
  expect(await requestCount(page)).toBe(2);
  const usage = await page.evaluate(key => window.__gm.store()[key], USAGE_KEY);
  expect(usage.tasks.define).toBe(2); // Discarded work spends no request budget.
  await singleTransport(page);
});

test('reopening the same active context shares one request and then reads its cache', async ({ page }) => {
  await mountQueue(page);
  await lookup(page);
  await lookup(page);
  expect(await requestCount(page)).toBe(1);
  await respond(page, 0);
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  await lookup(page);
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  expect(await requestCount(page)).toBe(1);
  const cache = await page.evaluate(key => window.__gm.store()[key], CACHE_KEY);
  expect(cache.entries).toHaveLength(1);
  await singleTransport(page);
});

test('returning to a queued context attaches a current view without sending duplicate work', async ({ page }) => {
  await mountQueue(page);
  await lookup(page, 'apology');
  await lookup(page, 'contrition');
  await lookup(page, 'contrition');
  expect(await terms(page)).toEqual(['apology']);
  await respond(page, 0);
  expect(await terms(page)).toEqual(['apology', 'contrition']);
  await respond(page, 1);
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  await advance(page, 1000);
  expect(await requestCount(page)).toBe(2);
  await singleTransport(page);
});

for (const invalidation of ['close', 'navigation', 'source replacement']) {
  test(`an unstarted manual request is discarded after ${invalidation}`, async ({ page }) => {
    await mountQueue(page);
    await lookup(page, 'apology');
    await lookup(page, 'contrition');
    expect(await requestCount(page)).toBe(1);
    if (invalidation === 'close') await close(page);
    if (invalidation === 'navigation') {
      await page.evaluate(() => {
        history.pushState({}, '', '/someone/status/9999');
        window.dispatchEvent(new PopStateEvent('popstate'));
      });
    }
    if (invalidation === 'source replacement') {
      await page.locator('#tweet-a [data-testid="tweetText"]').evaluate(node => {
        const replacement = node.cloneNode(false);
        replacement.textContent = 'The morning was quiet and the coffee was warm.';
        node.replaceWith(replacement);
      });
    }
    await advance(page, 500);
    await respond(page, 0);
    await advance(page, 1000);
    expect(await terms(page)).toEqual(['apology']);
    expect((await requests(page))[0].aborted).toBe(false);
    await expect(dialog(page).locator('.entry-definition')).toHaveCount(0);
    const cache = await page.evaluate(key => window.__gm.store()[key], CACHE_KEY);
    expect(cache.entries).toHaveLength(1);
    expect(JSON.parse(cache.entries[0].key)[5].term).toBe('apology');
    await singleTransport(page);
  });
}

test('examples and inline glosses use the same serial transport as definitions', async ({ page }) => {
  await mountQueue(page);
  await lookup(page);
  await respond(page, 0);
  await dialog(page).getByRole('button', { name: '换个语境', exact: true }).tap();
  await advance(page);
  await dialog(page).getByRole('button', { name: '查看 Sincere 的简短中文提示', exact: true }).tap();
  await advance(page);
  expect(await tasks(page)).toEqual(['define', 'example']);
  await respond(page, 1, EXAMPLE);
  expect(await tasks(page)).toEqual(['define', 'example', 'gloss']);
  await respond(page, 2, { certainty: 'clear', chinese: '真诚的' });
  await expect(dialog(page).locator('.example-text')).toHaveText(EXAMPLE.example);
  await expect(dialog(page).locator('.gloss-help')).toContainText('真诚的');
  await singleTransport(page);
});

test('a transport failure releases the queue for the current deliberate lookup', async ({ page }) => {
  await mountQueue(page);
  await lookup(page, 'apology');
  await lookup(page, 'contrition');
  expect(await requestCount(page)).toBe(1);
  await page.evaluate(() => window.__gm.fail(0));
  await advance(page);
  expect(await terms(page)).toEqual(['apology', 'contrition']);
  await respond(page, 1);
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  await expect(dialog(page).getByRole('alert')).toHaveCount(0);
  await singleTransport(page);
});

test('a manual lookup waits behind the one already-active automatic request', async ({ page }) => {
  await mountQueue(page, { config: DEFAULT_CONFIG });
  await advance(page, 1700);
  expect(await tasks(page)).toEqual(['select']);
  await lookup(page, 'contrition');
  expect(await tasks(page)).toEqual(['select']);
  await respond(page, 0, { items: [] });
  expect(await tasks(page)).toEqual(['select', 'define']);
  expect((await requests(page))[1].input.term).toBe('contrition');
  await respond(page, 1);
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  await advance(page, 2000);
  expect(await requestCount(page)).toBe(2);
  await singleTransport(page);
});

test('a new manual view retires queued automatic work before it can send', async ({ page }) => {
  await mountQueue(page, { config: DEFAULT_CONFIG });
  await lookup(page, 'apology');
  await scrollPage(page, 430);
  await advance(page, 2000);
  await expect(dialog(page)).toBeHidden();
  expect(await tasks(page)).toEqual(['define']);
  // The offscreen card permits a dwell on the second post, but its automatic
  // job cannot start while the first definition owns the transport.
  await lookup(page, 'coffee', { selector: '#tweet-b [data-testid="tweetText"]' });
  expect(await tasks(page)).toEqual(['define']);
  await respond(page, 0);
  expect(await tasks(page)).toEqual(['define', 'define']);
  expect(await terms(page)).toEqual(['apology', 'coffee']);
  await respond(page, 1);
  await advance(page, 2000);
  expect(await tasks(page)).toEqual(['define', 'define']);
  const usage = await page.evaluate(key => window.__gm.store()[key], USAGE_KEY);
  expect(usage.tasks.automatic).toBe(0);
  await singleTransport(page);
});

const limits = [
  { name: 'HTTP 429 with numeric Retry-After', config: MANUAL_CONFIG, status: 429, headers: 'Retry-After: 10\r\n', seconds: 10 },
  { name: 'HTTP 429 with an HTTP-date Retry-After', config: MANUAL_CONFIG, status: 429, headers: 'retry-after: Tue, 06 Oct 2026 12:00:10 GMT\r\n', seconds: 10 },
  { name: 'HTTP 429 without Retry-After', config: MANUAL_CONFIG, status: 429, seconds: 30 },
  { name: 'HTTP 429 with invalid Retry-After', config: MANUAL_CONFIG, status: 429, headers: 'Retry-After: PRIVATE_UNTRUSTED_VALUE\r\n', seconds: 30 },
  { name: 'Zhipu 1302 on a non-429 response', config: ZHIPU, status: 400, code: '1302', seconds: 30 },
  { name: 'Zhipu 1305 on a non-429 response', config: ZHIPU, status: 503, code: 1305, seconds: 30 }
];

for (const limit of limits) {
  test(`${limit.name} blocks repeated manual retries, shows time remaining, and never retries itself`, async ({ page }) => {
    await mountQueue(page, { config: limit.config });
    await lookup(page);
    await reject(page, 0, {
      status: limit.status,
      responseHeaders: limit.headers || '',
      responseText: JSON.stringify({ error: { code: limit.code, message: 'PRIVATE_PROVIDER_TEXT' } })
    });
    const alert = dialog(page).getByRole('alert');
    await expect(alert).toBeVisible();
    await expect(alert).not.toContainText(/PRIVATE_PROVIDER_TEXT|PRIVATE_UNTRUSTED_VALUE/);
    await retry(page).tap();
    await advance(page);
    await expect(alert).toContainText(/(?:等待|剩余|冷却).*\d+\s*秒/);
    expect(await requestCount(page)).toBe(1);
    const initialMessage = await alert.textContent();
    await advance(page, 3000);
    await retry(page).tap();
    await advance(page);
    expect(await requestCount(page)).toBe(1);
    expect(await alert.textContent()).not.toBe(initialMessage);
    await advance(page, limit.seconds * 1000);
    expect(await requestCount(page)).toBe(1); // Cooldown expiry is not a retry timer.
    await retry(page).tap();
    await advance(page);
    expect(await requestCount(page)).toBe(2);
    await respond(page, 1);
    await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
    await advance(page, 1000);
    expect(await requestCount(page)).toBe(2);
    await singleTransport(page);
  });
}

test('a limit rejects waiting work without sending it later at cooldown expiry', async ({ page }) => {
  await mountQueue(page);
  await lookup(page, 'apology');
  await lookup(page, 'contrition');
  expect(await requestCount(page)).toBe(1);
  await reject(page, 0, { status: 429, responseText: '{"error":{"message":"rate limit"}}' });
  await expect(dialog(page).getByRole('alert')).toContainText(/(?:等待|剩余|冷却).*\d+\s*秒/);
  await advance(page, 60_000);
  expect(await terms(page)).toEqual(['apology']);
  await retry(page).tap();
  await advance(page);
  expect(await terms(page)).toEqual(['apology', 'contrition']);
  await respond(page, 1);
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  await singleTransport(page);
});

test('cached definitions remain available during provider cooldown', async ({ page }) => {
  await mountQueue(page);
  await lookup(page, 'apology');
  await respond(page, 0);
  await lookup(page, 'contrition');
  await reject(page, 1, { status: 429, responseText: '{"error":{"message":"rate limit"}}' });
  await lookup(page, 'apology');
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  expect(await terms(page)).toEqual(['apology', 'contrition']);
  await singleTransport(page);
});

test('cooldown belongs to the failed endpoint and does not block an explicitly selected provider', async ({ page }) => {
  await mountQueue(page);
  await lookup(page);
  await reject(page, 0, { status: 429, responseHeaders: 'Retry-After: 90\r\n', responseText: '{"error":{"message":"rate limit"}}' });
  await openSettings(page);
  await page.getByLabel('AI 服务', { exact: true }).selectOption('zhipu');
  await page.getByLabel('API Key', { exact: true }).fill('test-zhipu-key');
  await dialog(page).getByRole('button', { name: '保存并返回', exact: true }).click();
  await lookup(page);
  expect(await requestCount(page)).toBe(2);
  expect((await requests(page))[1].url).toBe(ZHIPU.endpoint);
  await respond(page, 1);
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  await singleTransport(page);
});

test('resuming automatic marking during cooldown does not spin or retry when the deadline expires', async ({ page }) => {
  await mountQueue(page, { config: DEFAULT_CONFIG });
  await advance(page, 1700);
  await reject(page, 0, { status: 429, responseHeaders: 'Retry-After: 10\r\n', responseText: '{"error":{"message":"rate limit"}}' });
  await page.getByRole('button', { name: '打开英文助读', exact: true }).tap();
  await dialog(page).getByRole('button', { name: '恢复自动标记', exact: true }).tap();
  await close(page);
  await advance(page, 2000);
  expect(await requestCount(page)).toBe(1);
  await advance(page, 60_000);
  expect(await requestCount(page)).toBe(1);
  await page.getByRole('button', { name: '打开英文助读', exact: true }).tap();
  await expect(dialog(page).locator('[data-auto-state]')).toContainText('冷却');
});

test('a scroll retires queued automatic work and requires a fresh dwell before dispatch', async ({ page }) => {
  await mountQueue(page, { config: DEFAULT_CONFIG });
  await lookup(page, 'apology');
  await scrollPage(page, 430);
  await advance(page, 2000);
  expect(await tasks(page)).toEqual(['define']);
  await scrollPage(page, 435);
  await advance(page, 200);
  await respond(page, 0);
  expect(await tasks(page)).toEqual(['define']);
  await advance(page, 1300);
  expect(await tasks(page)).toEqual(['define', 'select']);
  await respond(page, 1, { items: [] });
  await singleTransport(page);
});
