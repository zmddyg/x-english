const { test, expect } = require('@playwright/test');
const {
  CONFIG_KEY, MANUAL_CONFIG, DEFINITION, EXAMPLE, SELECTION, mount, inject, dialog,
  selectText, requestCount, requests, pickWord, close, openHome, openSettings,
  recommendationTerms
} = require('./helpers');

const NOW = new Date('2026-10-09T12:00:00Z');
const GLM_ENDPOINT = 'https://open.bigmodel.cn/api/paas/v4/chat/completions';
const GROQ_ENDPOINT = 'https://api.groq.com/openai/v1/chat/completions';
const GLM = { endpoint: GLM_ENDPOINT, model: 'glm-4.7-flash', apiKey: 'glm-test' };
const GROQ = { endpoint: GROQ_ENDPOINT, model: 'openai/gpt-oss-20b', apiKey: 'groq-test' };
const ROUTING = {
  ...MANUAL_CONFIG, ...GLM, automatic: false, autoFallback: true,
  glmFastMode: false, serviceProfiles: { zhipu: GLM, groq: GROQ }
};
const USAGE_KEY = 'xenglish.usage.v1';
const CACHE_KEY = 'xenglish.cache.v1';
const tick = (page, milliseconds = 25) => page.clock.runFor(milliseconds);
async function waitForAttempt(page, index) {
  // A manual define/gloss first prepares dictionary evidence. Advance those
  // independent mocked GET timers before delivering an inference response;
  // respondRaw silently ignores an index whose POST has not started yet.
  for (let elapsed = 0; elapsed < 700 && await requestCount(page) <= index; elapsed += 25) await tick(page);
  expect(await requestCount(page), `Inference attempt ${index} must exist before its response`).toBeGreaterThan(index);
}
const reject = async (page, index, response) => {
  await waitForAttempt(page, index);
  await page.evaluate(({ index, response }) => window.__gm.respondRaw(index, response), { index, response });
};
const respond = async (page, index, value = DEFINITION) => {
  await waitForAttempt(page, index);
  await page.evaluate(({ index, value }) => window.__gm.respond(index, value), { index, value });
};
const failure = (status, code = '', message = '', after = '') => ({
  status, responseHeaders: after ? `Retry-After: ${after}\r\n` : '',
  responseText: JSON.stringify({ error: { code, message } })
});
const busyGLM = () => failure(429, '1305', 'PRIVATE_PROVIDER_MESSAGE');
const modelOf = request => JSON.parse(request.data).model;

async function setup(page, config = ROUTING, beforeInject = null) {
  await mount(page, { config, autoRespond: false, beforeInject: async page => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.clock.install({ time: new Date(NOW.getTime() - 60_000) });
    await page.clock.pauseAt(NOW);
    await page.evaluate(() => {
      Math.random = () => .5;
      const original = GM.xmlHttpRequest.bind(GM);
      const transport = window.__routingTransport = { active: 0, maximum: 0 };
      GM.xmlHttpRequest = options => {
        // Dictionary metadata may overlap inference. This counter verifies
        // serial model attempts, not the independent dictionary GET transport.
        if (options.method !== 'POST') return original(options);
        transport.active += 1;
        transport.maximum = Math.max(transport.maximum, transport.active);
        let finished = false;
        const finish = () => { if (!finished) { finished = true; transport.active -= 1; } };
        const wrapped = { ...options };
        for (const event of ['onload', 'onerror', 'ontimeout', 'onabort']) wrapped[event] = response => {
          finish(); options[event]?.(response);
        };
        const promise = original(wrapped);
        const abort = promise.abort;
        promise.abort = () => { finish(); abort?.(); };
        return promise;
      };
    });
    if (beforeInject) await beforeInject(page);
  } });
}

async function lookup(page, term = 'apology') {
  if (await dialog(page).isVisible()) await close(page);
  await selectText(page, term);
  await page.getByRole('button', { name: `查询选中的 ${term}`, exact: true }).tap();
  await tick(page);
  await expect(dialog(page).getByRole('heading', { name: term, exact: true })).toBeVisible();
  // Cached answers and cooling accounts may finish without a POST. Otherwise
  // stop as soon as the real mocked transport starts, so timeout assertions
  // below measure the transport lifetime rather than dictionary preparation.
  for (let elapsed = 0; elapsed < 700; elapsed += 25) {
    const ready = await page.evaluate(() => window.__routingTransport?.active > 0 ||
      document.querySelector('#xenglish-root').shadowRoot.querySelector('.body').getAttribute('aria-busy') !== 'true');
    if (ready) return;
    await tick(page);
  }
  throw new Error('Manual lookup did not finish dictionary preparation or settle locally');
}

async function expectSerial(page) {
  expect(await page.evaluate(() => window.__routingTransport.maximum)).toBe(1);
}

function expectOwnKeys(calls) {
  for (const call of calls) {
    expect([GLM_ENDPOINT, GROQ_ENDPOINT]).toContain(call.url);
    expect(call.headers.Authorization).toBe(`Bearer ${call.url === GLM_ENDPOINT ? GLM.apiKey : GROQ.apiKey}`);
  }
}

test('busy GLM hands the same word card to Groq without an error flash, then the working route stays preferred', async ({ page }) => {
  await setup(page); await lookup(page);
  const card = await dialog(page).elementHandle();
  await reject(page, 0, busyGLM()); await tick(page, 100);
  const calls = await requests(page);
  expect(calls.map(call => call.url)).toEqual([GLM_ENDPOINT, GROQ_ENDPOINT]);
  expect(calls.map(call => call.input.term)).toEqual(['apology', 'apology']);
  expectOwnKeys(calls);
  await expect(dialog(page).getByRole('alert')).toHaveCount(0);
  expect(await card.evaluate(node => node.isConnected)).toBe(true);
  await respond(page, 1); await tick(page);
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  await expect(dialog(page).locator('.word-tools').getByRole('button', { name: '查看中文', exact: true })).toBeVisible();
  await expect(dialog(page).locator('.word-tools')).toContainText('选词组');
  await expect(dialog(page).getByRole('checkbox')).toHaveCount(0);
  await pickWord(page, 'contrition').tap(); await tick(page);
  await waitForAttempt(page, 2);
  expect((await requests(page)).map(call => call.url)).toEqual([GLM_ENDPOINT, GROQ_ENDPOINT, GROQ_ENDPOINT]);
  await respond(page, 2); await tick(page);
  await expect(dialog(page).getByRole('heading', { name: 'contrition', exact: true })).toBeVisible();
  expect(await page.evaluate(key => window.__gm.store()[key].tasks.define, USAGE_KEY)).toBe(3);
  await expectSerial(page);
});

test('different providers retain their own payload capabilities and never inherit the other service key', async ({ page }) => {
  await setup(page); await lookup(page);
  await reject(page, 0, busyGLM()); await tick(page, 100);
  const calls = await requests(page);
  expectOwnKeys(calls);
  const glm = JSON.parse(calls[0].data);
  const groq = JSON.parse(calls[1].data);
  expect(glm).toMatchObject({ model: GLM.model, thinking: { type: 'disabled' }, response_format: { type: 'json_object' } });
  expect(glm.max_tokens).toBeGreaterThan(0);
  expect(glm).not.toHaveProperty('max_completion_tokens');
  expect(groq).toMatchObject({ model: GROQ.model, reasoning_effort: 'low' });
  expect(groq.max_completion_tokens).toBeGreaterThan(0);
  expect(groq).not.toHaveProperty('thinking');
  expect(groq).not.toHaveProperty('max_tokens');
  await respond(page, 1); await tick(page);
  const savedCache = await page.evaluate(key => window.__gm.store()[key], CACHE_KEY);
  expect(JSON.stringify(savedCache)).not.toMatch(/glm-test|groq-test/);
});

test('example failover retains the current definition and subsequent inline gloss uses the recovered route', async ({ page }) => {
  await setup(page); await lookup(page);
  await respond(page, 0); await tick(page);
  await dialog(page).getByRole('button', { name: '换个语境', exact: true }).tap(); await tick(page);
  await reject(page, 1, busyGLM()); await tick(page, 100);
  expect((await requests(page)).map(call => call.input.task)).toEqual(['define', 'example', 'example']);
  await respond(page, 2, EXAMPLE); await tick(page);
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  await expect(dialog(page).locator('.example-text')).toHaveText(EXAMPLE.example);
  await dialog(page).getByRole('button', { name: '查看 Sincere 的词义提示', exact: true }).tap(); await tick(page);
  await waitForAttempt(page, 3);
  expect((await requests(page))[3].url).toBe(GROQ_ENDPOINT);
  expect((await requests(page))[3].input.task).toBe('gloss');
  await respond(page, 3, { certainty: 'clear', chinese: '真诚的' }); await tick(page);
  await expect(dialog(page).locator('.gloss-help')).toContainText('真诚的');
  await expectSerial(page);
});

for (const [name, glmError, groqError] of [
  ['daily quota', failure(429, '1308', 'daily request quota exceeded'), failure(429, 'rate_limit_exceeded', 'daily token quota exceeded')],
  ['invalid API key', failure(401, '1000', 'invalid API key'), failure(401, 'invalid_api_key', 'invalid API key')]
]) test(`${name} disables an entire account instead of rotating its models`, async ({ page }) => {
  await setup(page); await lookup(page);
  await reject(page, 0, glmError); await tick(page, 100);
  expect(await requestCount(page)).toBe(2);
  await reject(page, 1, groqError); await tick(page, 2000);
  expect(await requestCount(page)).toBe(2);
  await expect(dialog(page).getByRole('alert')).toBeVisible();
  await lookup(page, 'contrition'); await tick(page, 1000);
  expect(await requestCount(page)).toBe(2);
  await expect(dialog(page).getByRole('alert')).toBeVisible();
  expectOwnKeys(await requests(page));
  await expectSerial(page);
});

test('a removed Groq model is replaced by an eligible configured free route', async ({ page }) => {
  await setup(page, { ...ROUTING, ...GROQ }); await lookup(page);
  await reject(page, 0, failure(404, 'model_not_found', 'model has been decommissioned')); await tick(page, 100);
  const calls = await requests(page);
  expect(calls).toHaveLength(2);
  expect(modelOf(calls[0])).toBe(GROQ.model);
  expect(modelOf(calls[1])).not.toBe(GROQ.model);
  expect(['glm-4.7-flash', 'openai/gpt-oss-120b', 'qwen/qwen3.8-27b']).toContain(modelOf(calls[1]));
  expectOwnKeys(calls);
  await respond(page, 1); await tick(page);
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  await expectSerial(page);
});

test('Groq authentication failures skip every Groq model and use the configured GLM account', async ({ page }) => {
  await setup(page, { ...ROUTING, ...GROQ }); await lookup(page);
  await reject(page, 0, failure(401, 'invalid_api_key')); await tick(page, 100);
  expect((await requests(page)).map(call => call.url)).toEqual([GROQ_ENDPOINT, GLM_ENDPOINT]);
  expectOwnKeys(await requests(page));
  await respond(page, 1); await tick(page);
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
});

test('turning automatic switching off preserves a single explicit request', async ({ page }) => {
  await setup(page, { ...ROUTING, autoFallback: false }); await lookup(page);
  await reject(page, 0, busyGLM()); await tick(page, 5000);
  expect(await requestCount(page)).toBe(1);
  await expect(dialog(page).getByRole('alert')).toBeVisible();
});

test('a custom saved provider is never silently included in the free-model pool', async ({ page }) => {
  await setup(page, { ...ROUTING, serviceProfiles: {
    ...ROUTING.serviceProfiles,
    custom: { endpoint: 'https://paid.example.test/v1/chat/completions', model: 'paid-model', apiKey: 'custom-test' }
  } });
  await lookup(page);
  await reject(page, 0, failure(401, '1000')); await tick(page, 100);
  await reject(page, 1, failure(401, 'invalid_api_key')); await tick(page, 1000);
  expect(await requestCount(page)).toBe(2);
  expectOwnKeys(await requests(page));
  await expect(dialog(page).getByRole('alert')).toBeVisible();
});

test('an unrecognized current model preserves explicit service choice instead of enabling the free pool', async ({ page }) => {
  await setup(page, { ...ROUTING, model: 'glm-paid-custom-model' }); await lookup(page);
  await reject(page, 0, busyGLM()); await tick(page, 5000);
  expect(await requestCount(page)).toBe(1);
  await expect(dialog(page).getByRole('alert')).toBeVisible();
});

test('content-policy rejection is terminal instead of probing other providers', async ({ page }) => {
  await setup(page); await lookup(page);
  await reject(page, 0, failure(400, '1301', 'content policy violation')); await tick(page, 5000);
  expect(await requestCount(page)).toBe(1);
  await expect(dialog(page).getByRole('alert')).toBeVisible();
});

test('a successful fallback answer survives refresh without another inference request', async ({ page }) => {
  await setup(page); await lookup(page);
  await reject(page, 0, busyGLM()); await tick(page, 100);
  await respond(page, 1); await tick(page);
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  const saved = await page.evaluate(key => window.__gm.store()[key], CACHE_KEY);
  expect(saved.entries.length).toBeGreaterThan(0);
  expect(saved.entries.some(entry => JSON.parse(entry.key)[1] === GROQ_ENDPOINT)).toBe(true);
  await page.reload(); await inject(page); await tick(page);
  await lookup(page);
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  expect(await requestCount(page)).toBe(0);
});

test('cached answers remain available even when every configured provider is cooling down', async ({ page }) => {
  await setup(page); await lookup(page);
  await respond(page, 0); await tick(page);
  await lookup(page, 'contrition');
  await reject(page, 1, failure(429, '1308', 'daily request quota exceeded')); await tick(page, 100);
  await reject(page, 2, failure(429, 'rate_limit_exceeded', 'daily token quota exceeded')); await tick(page, 100);
  await expect(dialog(page).getByRole('alert')).toBeVisible();
  await lookup(page, 'apology');
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  expect(await requestCount(page)).toBe(3);
});

test('reopening a still-active lookup shares its failover sequence and caches only the successful route', async ({ page }) => {
  await setup(page); await lookup(page); await lookup(page);
  expect(await requestCount(page)).toBe(1);
  await reject(page, 0, busyGLM()); await tick(page, 100);
  expect(await requestCount(page)).toBe(2);
  await respond(page, 1); await tick(page);
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  await lookup(page);
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  expect(await requestCount(page)).toBe(2);
  const cache = await page.evaluate(key => window.__gm.store()[key], CACHE_KEY);
  expect(cache.entries.filter(entry => JSON.parse(entry.key)[1] === GLM_ENDPOINT)).toHaveLength(0);
  await expectSerial(page);
});

test('a multi-route timeout aborts the old transport before failover and ignores its late response', async ({ page }) => {
  await setup(page); await lookup(page);
  await tick(page, 12001);
  const calls = await requests(page);
  expect(calls).toHaveLength(2);
  expect(calls[0].aborted).toBe(true);
  expect(calls[1].url).toBe(GROQ_ENDPOINT);
  await respond(page, 0, { ...DEFINITION, definition: 'Late obsolete provider output.' }); await tick(page);
  await expect(dialog(page)).not.toContainText('Late obsolete provider output.');
  await respond(page, 1); await tick(page);
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  await expectSerial(page);
});

test('single-route mode retains the longer timeout and never starts another model', async ({ page }) => {
  await setup(page, { ...ROUTING, autoFallback: false }); await lookup(page);
  await tick(page, 12001);
  expect(await requestCount(page)).toBe(1);
  expect((await requests(page))[0].aborted).toBe(false);
  await tick(page, 33000);
  expect(await requestCount(page)).toBe(1);
  expect((await requests(page))[0].aborted).toBe(true);
  await expect(dialog(page).getByRole('alert')).toBeVisible();
});

test('the last available service receives the full timeout when there is nowhere else to hand off', async ({ page }) => {
  await setup(page, { ...ROUTING, ...GROQ }); await lookup(page);
  await reject(page, 0, failure(401, 'invalid_api_key')); await tick(page, 100);
  expect((await requests(page)).map(call => call.url)).toEqual([GROQ_ENDPOINT, GLM_ENDPOINT]);
  await tick(page, 20000);
  expect(await requestCount(page)).toBe(2);
  expect((await requests(page))[1].aborted).toBe(false);
  await respond(page, 1); await tick(page);
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  await expectSerial(page);
});

for (const action of ['close', 'hidden', 'navigation', 'source changed']) test(`${action} prevents an obsolete lookup from contacting its fallback provider`, async ({ page }) => {
  await setup(page); await lookup(page);
  if (action === 'close') await close(page);
  if (action === 'hidden') await page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' }); document.dispatchEvent(new Event('visibilitychange')); });
  if (action === 'navigation') await page.evaluate(() => { history.pushState(null, '', '/elsewhere'); window.dispatchEvent(new Event('popstate')); });
  if (action === 'source changed') await page.locator('#tweet-a [data-testid="tweetText"]').evaluate(node => { node.textContent += ' Changed source.'; });
  await reject(page, 0, busyGLM()); await tick(page, 20000);
  expect(await requestCount(page)).toBe(1);
});

test('a newer word replaces stale failover work while the serial queue retains the correct term', async ({ page }) => {
  await setup(page); await lookup(page);
  await pickWord(page, 'contrition').tap(); await tick(page);
  await expect(dialog(page).getByRole('heading', { name: 'contrition', exact: true })).toBeVisible();
  expect(await requestCount(page)).toBe(1);
  await reject(page, 0, busyGLM()); await tick(page, 100);
  const calls = await requests(page);
  expect(calls).toHaveLength(2);
  expect(calls[1].input.term).toBe('contrition');
  await respond(page, 1); await tick(page);
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  await expectSerial(page);
});

test('automatic failover counts each transport and stops exactly at the remaining daily allowance', async ({ page }) => {
  await setup(page, { ...ROUTING, automatic: true, autoPace: 'saving', autoDailyLimit: 50 }, page => page.evaluate(key => GM.setValue(key, {
    day: '2026-10-09', tasks: { automatic: 48, manualSelect: 0, define: 0, example: 0, gloss: 0 },
    tokens: { input: 0, output: 0, total: 0 }, reported: 0
  }), USAGE_KEY));
  await tick(page, 3000); expect(await requestCount(page)).toBe(1);
  await reject(page, 0, busyGLM()); await tick(page, 100);
  expect(await requestCount(page)).toBe(2);
  await reject(page, 1, failure(503, '', 'server busy')); await tick(page, 60000);
  expect(await requestCount(page)).toBe(2);
  expect(await page.evaluate(key => window.__gm.store()[key].tasks.automatic, USAGE_KEY)).toBe(50);
  expect(await recommendationTerms(page)).toEqual([]);
  await expect(dialog(page)).not.toBeVisible();
  await expectSerial(page);
});

test('automatic marking can recover on a fallback without opening a card or duplicating the selection', async ({ page }) => {
  await setup(page, { ...ROUTING, automatic: true, autoPace: 'saving' });
  await tick(page, 3000); expect(await requestCount(page)).toBe(1);
  await reject(page, 0, busyGLM()); await tick(page, 100);
  await respond(page, 1, SELECTION); await tick(page, 200);
  expect(await recommendationTerms(page)).toEqual(['contrition', 'a sop to his critics']);
  await expect(dialog(page)).not.toBeVisible();
  await tick(page, 20000); expect(await requestCount(page)).toBe(2);
  expect(await page.evaluate(key => window.__gm.store()[key].tasks.automatic, USAGE_KEY)).toBe(2);
  await expectSerial(page);
});

test('Retry-After blocks the whole Groq account while GLM carries the lookup', async ({ page }) => {
  await setup(page, { ...ROUTING, ...GROQ }); await lookup(page);
  await reject(page, 0, failure(429, 'rate_limit_exceeded', 'requests per minute exceeded', '20')); await tick(page, 100);
  expect((await requests(page)).map(call => call.url)).toEqual([GROQ_ENDPOINT, GLM_ENDPOINT]);
  await reject(page, 1, failure(401, '1000')); await tick(page, 100);
  await expect(dialog(page).getByRole('alert')).toBeVisible();
  await lookup(page, 'contrition'); await tick(page, 1000);
  expect(await requestCount(page)).toBe(2);
  await tick(page, 20000);
  await lookup(page, 'critics');
  const calls = await requests(page);
  expect(calls).toHaveLength(3);
  expect(calls[2].url).toBe(GROQ_ENDPOINT);
  await respond(page, 2); await tick(page);
  await expectSerial(page);
});

test('an explicitly named Groq model quota can rotate to another free model on the same account', async ({ page }) => {
  await setup(page, { ...ROUTING, ...GROQ, serviceProfiles: { groq: GROQ } }); await lookup(page);
  await reject(page, 0, failure(429, 'rate_limit_exceeded', `Rate limit reached for model ${GROQ.model} on tokens per day (TPD).`));
  await tick(page, 100);
  const calls = await requests(page);
  expect(calls).toHaveLength(2);
  expect(calls[1].url).toBe(GROQ_ENDPOINT);
  expect(['openai/gpt-oss-120b', 'qwen/qwen3.8-27b']).toContain(modelOf(calls[1]));
  expectOwnKeys(calls);
  await respond(page, 1); await tick(page);
  await lookup(page, 'contrition');
  expect(modelOf((await requests(page))[2])).toBe(modelOf(calls[1]));
  await respond(page, 2); await tick(page);
  await expectSerial(page);
});

test('an ambiguous Groq rate limit never probes more models on that account', async ({ page }) => {
  await setup(page, { ...ROUTING, ...GROQ, serviceProfiles: { groq: GROQ } }); await lookup(page);
  await reject(page, 0, failure(429, 'rate_limit_exceeded', 'organization rate limit exceeded', '20'));
  await tick(page, 1000);
  expect(await requestCount(page)).toBe(1);
  await expect(dialog(page).getByRole('alert')).toBeVisible();
  await lookup(page, 'contrition');
  expect(await requestCount(page)).toBe(1);
});

test('an account-wide Groq quota stays account-wide even if its error names the requested model', async ({ page }) => {
  await setup(page, { ...ROUTING, ...GROQ, serviceProfiles: { groq: GROQ } }); await lookup(page);
  await reject(page, 0, failure(429, 'rate_limit_exceeded', `While calling model ${GROQ.model}, organization-wide requests per day (RPD) quota exceeded; shared across all models.`));
  await tick(page, 1000);
  expect(await requestCount(page)).toBe(1);
  await expect(dialog(page).getByRole('alert')).toBeVisible();
});

for (const [name, status, code, message] of [
  ['explicit shared organization limit', 429, 'rate_limit_exceeded', 'organization-wide quota exceeded, shared across all models'],
  ['billing rejection', 402, 'billing_error', 'billing account cannot authorize this request'],
  ['insufficient account quota', 429, 'insufficient_quota', 'quota unavailable']
]) test(`account scope overrides a model-limit prefix for ${name}`, async ({ page }) => {
  await setup(page, { ...ROUTING, ...GROQ, serviceProfiles: { groq: GROQ } }); await lookup(page);
  await reject(page, 0, failure(status, code, `Rate limit reached for model ${GROQ.model} on requests per day (RPD): ${message}.`));
  await tick(page, 1000);
  expect(await requestCount(page)).toBe(1);
  await expect(dialog(page).getByRole('alert')).toBeVisible();
  await lookup(page, 'contrition');
  expect(await requestCount(page)).toBe(1);
  await expect(dialog(page).getByRole('alert')).toBeVisible();
});

test('automatic failover takes priority over repeatedly refreshing a busy GLM', async ({ page }) => {
  await setup(page, { ...ROUTING, glmFastMode: true, glmRetrySeconds: 0 }); await lookup(page);
  await reject(page, 0, busyGLM()); await tick(page, 100);
  expect((await requests(page)).map(call => call.url)).toEqual([GLM_ENDPOINT, GROQ_ENDPOINT]);
  await respond(page, 1); await tick(page, 40000);
  expect(await requestCount(page)).toBe(2);
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  await expectSerial(page);
});

test('after the immediate pool is busy, enabled GLM fast mode resumes its short serial retry', async ({ page }) => {
  await setup(page, { ...ROUTING, glmFastMode: true, glmRetrySeconds: 30 }); await lookup(page);
  await reject(page, 0, busyGLM()); await tick(page, 100);
  await reject(page, 1, failure(503, '', 'temporarily busy'));
  await tick(page, 399); expect(await requestCount(page)).toBe(2);
  await tick(page, 2); expect(await requestCount(page)).toBe(3);
  expect((await requests(page))[2].url).toBe(GLM_ENDPOINT);
  await respond(page, 2); await tick(page);
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  // Recovery must clear the old locally imposed busy cooldown; the next word
  // can use this now-working service before the original 30 s delay expires.
  await pickWord(page, 'contrition').tap(); await tick(page);
  await waitForAttempt(page, 3);
  const calls = await requests(page);
  expect(calls).toHaveLength(4);
  expect(calls[3].url).toBe(GLM_ENDPOINT);
  expect(calls[3].input.term).toBe('contrition');
  await respond(page, 3); await tick(page);
  await expect(dialog(page).getByRole('heading', { name: 'contrition', exact: true })).toBeVisible();
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  await expectSerial(page);
});

test('a finite GLM retry deadline starts at its first failure and does not restart after slow fallback attempts', async ({ page }) => {
  await setup(page, { ...ROUTING, glmFastMode: true, glmRetrySeconds: 30 }); await lookup(page);
  await reject(page, 0, busyGLM()); await tick(page, 100);
  // Each alternative completes before its own timeout, but together they use
  // more than the original 30 s GLM retry window. An available fallback can
  // finish; exhausting the pool must not start a fresh GLM retry window.
  for (let index = 1; index <= 3; index++) {
    expect(await requestCount(page)).toBe(index + 1);
    await tick(page, 11000);
    await reject(page, index, { status: 200, responseText: 'invalid JSON envelope' }); await tick(page, 100);
  }
  await tick(page, 40000);
  const calls = await requests(page);
  expect(calls.map(call => call.url)).toEqual([GLM_ENDPOINT, GROQ_ENDPOINT, GROQ_ENDPOINT, GROQ_ENDPOINT]);
  await expect(dialog(page).getByRole('alert')).toContainText('免费模型暂时都不可用');
  expect(await page.evaluate(key => window.__gm.store()[key].tasks.define, USAGE_KEY)).toBe(4);
  await expectSerial(page);
});

test('invalid output from every free candidate exhausts a finite pool without looping through the same model', async ({ page }) => {
  await setup(page); await lookup(page);
  for (let index = 0; index < 4; index++) {
    expect(await requestCount(page)).toBe(index + 1);
    await reject(page, index, { status: 200, responseText: 'invalid JSON envelope' }); await tick(page, 100);
  }
  await tick(page, 60000);
  const calls = await requests(page);
  expect(calls).toHaveLength(4);
  expect(new Set(calls.map(call => `${call.url}|${modelOf(call)}`)).size).toBe(4);
  await expect(dialog(page).getByRole('alert')).toBeVisible();
  expect(await page.evaluate(key => window.__gm.store()[key].tasks.define, USAGE_KEY)).toBe(4);
  await expectSerial(page);
});

for (const response of [
  { status: 200, responseText: 'invalid JSON envelope' },
  { status: 200, responseText: JSON.stringify({ choices: [{ message: { content: '{}' } }] }) }
]) test(`invalid successful output falls back once instead of presenting a broken explanation (${response.responseText.slice(0, 20)})`, async ({ page }) => {
  await setup(page); await lookup(page);
  await reject(page, 0, response); await tick(page, 100);
  expect(await requestCount(page)).toBe(2);
  await expect(dialog(page).getByRole('alert')).toHaveCount(0);
  await respond(page, 1); await tick(page);
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  await expectSerial(page);
});

test('a valid unknown answer stays unknown instead of seeking a more confident hallucination from another model', async ({ page }) => {
  await setup(page); await lookup(page);
  await respond(page, 0, { certainty: 'unknown' }); await tick(page, 1000);
  expect(await requestCount(page)).toBe(1);
  await expect(dialog(page)).toContainText('The meaning is unclear from this context.');
});

test('routing settings restore provider-specific keys and saving the switcher toggle invalidates pending work', async ({ page }) => {
  await setup(page); await lookup(page);
  await openSettings(page);
  const provider = page.getByLabel('AI 服务', { exact: true });
  await expect(provider).toHaveValue('zhipu');
  await expect(page.getByLabel('API Key', { exact: true })).toHaveValue(GLM.apiKey);
  await provider.selectOption('groq');
  await expect(page.getByLabel('API Key', { exact: true })).toHaveValue(GROQ.apiKey);
  await provider.selectOption('zhipu');
  await expect(page.getByLabel('API Key', { exact: true })).toHaveValue(GLM.apiKey);
  await page.getByRole('checkbox', { name: '自动接力免费模型', exact: true }).uncheck();
  await dialog(page).getByRole('button', { name: '保存并返回', exact: true }).click();
  await tick(page);
  expect(await page.evaluate(key => window.__gm.store()[key].autoFallback, CONFIG_KEY)).toBe(false);
  expect((await requests(page))[0].aborted).toBe(true);
  await reject(page, 0, busyGLM()); await tick(page, 20000);
  expect(await requestCount(page)).toBe(1);
});
