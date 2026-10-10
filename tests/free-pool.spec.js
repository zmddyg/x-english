const { test, expect, chromium, devices } = require('@playwright/test');
const { chromiumOptions } = require('../scripts/chromium-options');
const {
  CONFIG_KEY, MANUAL_CONFIG, DEFINITION, SENTENCE, mount, dialog, close,
  openHome, openSettings, selectText, requestCount, requests
} = require('./helpers');

const NOW = new Date('2026-10-10T12:00:00Z');
const DAY = 24 * 60 * 60 * 1000;
const CATALOG_KEY = 'xenglish.free-models.v1';
const CACHE_KEY = 'xenglish.cache.v1';
const USAGE_KEY = 'xenglish.usage.v1';
const KILO_URL = 'https://api.kilo.ai/api/gateway/chat/completions';
const CATALOG_URL = 'https://api.kilo.ai/api/gateway/models';
const GLM = { endpoint: 'https://open.bigmodel.cn/api/paas/v4/chat/completions', model: 'glm-4.7-flash', apiKey: 'glm-test-key' };
const MISTRAL = { endpoint: 'https://api.mistral.ai/v1/chat/completions', model: 'mistral-small-latest', apiKey: 'mistral-test-key' };
const OPENROUTER = { endpoint: 'https://openrouter.ai/api/v1/chat/completions', model: 'openrouter/free', apiKey: 'openrouter-test-key' };
const KILO = { endpoint: KILO_URL, model: 'openrouter/free', apiKey: '' };
const KILO_CONFIG = { ...MANUAL_CONFIG, ...KILO, autoFallback: true, communityPool: true, serviceProfiles: {} };
const tick = (page, milliseconds = 50) => page.clock.runFor(milliseconds);
const catalogCount = page => page.evaluate(() => window.__catalogRequests.length);
const provider = page => page.getByLabel('AI 服务', { exact: true });
const field = (page, name) => page.getByLabel(name, { exact: true });
const modelOf = request => JSON.parse(request.data).model;
const reject = (page, index, status, message = 'model unavailable', code = '', after = '') => page.evaluate(
  ({ index, status, message, code, after }) => window.__gm.respondRaw(index, {
    status, responseHeaders: after ? `Retry-After: ${after}\r\n` : '',
    responseText: JSON.stringify({ error: { code, message } })
  }), { index, status, message, code, after });
const respond = (page, index, value = DEFINITION) => page.evaluate(({ index, value }) => window.__gm.respond(index, value), { index, value });

function catalogModel(id = 'openrouter/free', overrides = {}) {
  return { id, name: 'General language model', isFree: true,
    pricing: { prompt: '0', completion: '0' },
    architecture: { input_modalities: ['text'], output_modalities: ['text'] },
    supported_parameters: ['max_tokens', 'response_format'], ...overrides };
}

function savedCatalog(models = [catalogModel()], checkedAt = NOW.getTime() - 1000) {
  return { version: 1, checkedAt, models: models.map((model, index) => ({
    id: model.id, isFree: true, pricing: { prompt: 0, completion: 0 },
    input: model.architecture.input_modalities, output: model.architecture.output_modalities,
    parameters: model.supported_parameters, expiresAt: 0, priority: index
  })) };
}

async function setup(page, { config = KILO_CONFIG, catalog = null, live = [catalogModel()], autoCatalog = true,
  catalogResponse = null, cache = null } = {}) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await mount(page, { config, autoRespond: false, beforeInject: async page => {
    await page.clock.install({ time: new Date(NOW.getTime() - 60_000) });
    await page.clock.pauseAt(NOW);
    await page.evaluate(async ({ catalog, cache, live, autoCatalog, catalogResponse, catalogKey, cacheKey, catalogURL }) => {
      if (catalog) await GM.setValue(catalogKey, catalog);
      if (cache) await GM.setValue(cacheKey, cache);
      window.__catalogRequests = [];
      const pending = [];
      const complete = (index, response) => {
        const item = pending[index];
        if (!item || item.finished) return;
        item.finished = true;
        item.options.onload?.(response);
        item.resolve(response);
      };
      window.__catalogRespond = (index = 0, response = null) => complete(index,
        response || { status: 200, responseText: JSON.stringify({ data: live }) });
      const original = GM.xmlHttpRequest.bind(GM);
      GM.xmlHttpRequest = options => {
        if (options.url !== catalogURL || options.method !== 'GET') return original(options);
        const index = window.__catalogRequests.length;
        window.__catalogRequests.push({ url: options.url, method: options.method,
          headers: options.headers || {}, data: options.data, aborted: false });
        const promise = new Promise((resolve, reject) => { pending[index] = { options, resolve, reject, finished: false }; });
        promise.catch(() => {});
        promise.abort = () => { window.__catalogRequests[index].aborted = true; };
        if (autoCatalog) setTimeout(() => complete(index, catalogResponse || {
          status: 200, responseText: JSON.stringify({ data: live })
        }), 10);
        return promise;
      };
    }, { catalog, cache, live, autoCatalog, catalogResponse, catalogKey: CATALOG_KEY, cacheKey: CACHE_KEY, catalogURL: CATALOG_URL });
  } });
}

async function lookup(page, term = 'contrition') {
  if (await dialog(page).isVisible()) await close(page);
  await selectText(page, term);
  await page.getByRole('button', { name: `查询选中的 ${term}`, exact: true }).tap();
  await tick(page, 150);
  await expect(dialog(page).getByRole('heading', { name: term, exact: true })).toBeVisible();
}

async function settings(page) {
  await openHome(page);
  if (!await provider(page).isVisible()) await openSettings(page);
}

async function save(page) {
  await dialog(page).getByRole('button', { name: '保存并返回', exact: true }).click();
  await expect(dialog(page).getByRole('button', { name: '保存并返回', exact: true })).toHaveCount(0);
}

for (const engine of ['webkit', 'chromium']) {
  const engineTest = test.extend({
    freePage: async ({ page }, use) => {
      if (engine === 'webkit') { await use(page); return; }
      const browser = await chromium.launch(chromiumOptions(chromium));
      const context = await browser.newContext({ ...devices['iPhone 13'], viewport: { width: 390, height: 844 } });
      try { await use(await context.newPage()); }
      finally { await browser.close(); }
    }
  });
  engineTest.describe(`${engine} expanded free pool`, () => {

    engineTest('opening settings leaves the optional community pool off and sends no metadata or inference', async ({ freePage: page }) => {
      await setup(page, { config: { ...MANUAL_CONFIG, autoFallback: true } });
      await settings(page);
      await expect(page.getByRole('checkbox', { name: '加入免 Key 备用池', exact: true })).not.toBeChecked();
      await provider(page).selectOption('kilo');
      await expect(provider(page)).toHaveValue('kilo');
      expect(await catalogCount(page)).toBe(0);
      expect(await requestCount(page)).toBe(0);
    });

    engineTest('a fresh saved free catalog permits anonymous lookup without metadata, credentials or token probes', async ({ freePage: page }) => {
      await setup(page, { catalog: savedCatalog() });
      await lookup(page);
      expect(await catalogCount(page)).toBe(0);
      const [call] = await requests(page);
      expect(call.url).toBe(KILO_URL);
      expect(call.headers).not.toHaveProperty('Authorization');
      const body = JSON.parse(call.data);
      expect(body.model).toBe('openrouter/free');
      expect(body.max_tokens).toBeGreaterThan(0);
      expect(body).not.toHaveProperty('max_completion_tokens');
      expect(body).not.toHaveProperty('thinking');
      expect(body).not.toHaveProperty('reasoning_effort');
      await respond(page, 0); await tick(page);
      await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
      expect(await page.evaluate(key => window.__gm.store()[key].tasks.define, USAGE_KEY)).toBe(1);
      expect(await requestCount(page)).toBe(1);
    });

    engineTest('an expired catalog refreshes once on a real lookup and metadata is not an AI attempt', async ({ freePage: page }) => {
      await setup(page, { catalog: savedCatalog([catalogModel('retired/free')], NOW.getTime() - DAY - 1000) });
      await lookup(page);
      expect(await catalogCount(page)).toBe(1);
      const metadata = await page.evaluate(() => window.__catalogRequests[0]);
      expect(metadata).toMatchObject({ method: 'GET', url: CATALOG_URL });
      expect(metadata.headers).not.toHaveProperty('Authorization');
      expect(metadata.data).toBeUndefined();
      expect((await requests(page)).map(modelOf)).toEqual(['openrouter/free']);
      await respond(page, 0); await tick(page);
      expect(await page.evaluate(key => window.__gm.store()[key].tasks.define, USAGE_KEY)).toBe(1);
      const stored = await page.evaluate(key => window.__gm.store()[key], CATALOG_KEY);
      expect(stored.checkedAt).toBeGreaterThanOrEqual(NOW.getTime());
      expect(stored.models.map(model => model.id)).toEqual(['openrouter/free']);
      expect(JSON.stringify(stored)).not.toMatch(/test-key|Bearer/);
    });

    engineTest('a working registered provider never waits for or fetches the anonymous backup directory', async ({ freePage: page }) => {
      await setup(page, { config: { ...MANUAL_CONFIG, ...GLM, autoFallback: true, communityPool: true }, autoCatalog: false });
      await lookup(page);
      expect((await requests(page)).map(call => call.url)).toEqual([GLM.endpoint]);
      expect(await catalogCount(page)).toBe(0);
      await respond(page, 0); await tick(page);
      await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
      expect(await catalogCount(page)).toBe(0);
    });

    engineTest('only exhausted registered accounts trigger a shared directory fetch before anonymous fallback', async ({ freePage: page }) => {
      const groq = { endpoint: MANUAL_CONFIG.endpoint, model: MANUAL_CONFIG.model, apiKey: 'groq-owned-key' };
      const config = { ...MANUAL_CONFIG, ...GLM, autoFallback: true, communityPool: true,
        serviceProfiles: { zhipu: GLM, groq } };
      await setup(page, { config, autoCatalog: false }); await lookup(page);
      expect(await catalogCount(page)).toBe(0);
      await reject(page, 0, 401, 'invalid API key'); await tick(page, 100);
      expect((await requests(page)).map(call => call.url)).toEqual([GLM.endpoint, groq.endpoint]);
      expect(await catalogCount(page)).toBe(0);
      await reject(page, 1, 401, 'invalid API key'); await tick(page, 100);
      expect(await requestCount(page)).toBe(2);
      expect(await catalogCount(page)).toBe(1);
      await expect(dialog(page).getByRole('alert')).toHaveCount(0);
      await page.evaluate(() => window.__catalogRespond()); await tick(page, 150);
      const calls = await requests(page);
      expect(calls.map(call => call.url)).toEqual([GLM.endpoint, groq.endpoint, KILO_URL]);
      expect(calls[0].headers.Authorization).toBe(`Bearer ${GLM.apiKey}`);
      expect(calls[1].headers.Authorization).toBe(`Bearer ${groq.apiKey}`);
      expect(calls[2].headers).not.toHaveProperty('Authorization');
      await respond(page, 2); await tick(page);
      await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
      expect(await page.evaluate(key => window.__gm.store()[key].tasks.define, USAGE_KEY)).toBe(3);
    });

    engineTest('an uncached anonymous backup gives the registered primary a short timeout before fallback', async ({ freePage: page }) => {
      const config = { ...MANUAL_CONFIG, ...GLM, autoFallback: true, communityPool: true };
      await setup(page, { config, autoCatalog: false }); await lookup(page);
      expect((await requests(page)).map(call => call.url)).toEqual([GLM.endpoint]);
      expect(await catalogCount(page)).toBe(0);
      await tick(page, 12001);
      const first = (await requests(page))[0];
      expect(first.aborted).toBe(true);
      expect(await requestCount(page)).toBe(1);
      expect(await catalogCount(page)).toBe(1);
      await page.evaluate(() => window.__catalogRespond()); await tick(page, 150);
      expect((await requests(page)).map(call => call.url)).toEqual([GLM.endpoint, KILO_URL]);
      await respond(page, 1); await tick(page);
      await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
      // The GM mock can still deliver an aborted request's callback. Its late
      // output must be ignored after the anonymous route already succeeded.
      await respond(page, 0, { ...DEFINITION, definition: 'Late abandoned GLM response.' }); await tick(page);
      await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
      await expect(dialog(page)).not.toContainText('Late abandoned GLM response.');
      expect(await page.evaluate(key => window.__gm.store()[key].tasks.define, USAGE_KEY)).toBe(2);
      expect(await requestCount(page)).toBe(2);
    });

    engineTest('a pending directory fetch releases transport so another manual registered lookup can proceed', async ({ freePage: page }) => {
      const config = { ...MANUAL_CONFIG, ...GLM, autoFallback: true, communityPool: true };
      await setup(page, { config, autoCatalog: false }); await lookup(page, 'apology');
      await reject(page, 0, 503, 'temporarily unavailable', '', '1'); await tick(page, 100);
      expect(await catalogCount(page)).toBe(1);
      expect(await requestCount(page)).toBe(1);
      // The provider's explicit one-second cooling window ends before the
      // eight-second metadata timeout. A new word must not inherit that wait.
      await tick(page, 1100); await lookup(page, 'contrition');
      const calls = await requests(page);
      expect(calls.map(call => call.url)).toEqual([GLM.endpoint, GLM.endpoint]);
      expect(calls.map(call => call.input.term)).toEqual(['apology', 'contrition']);
      expect(await catalogCount(page)).toBe(1);
      await respond(page, 1); await tick(page);
      await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
      await page.evaluate(() => window.__catalogRespond()); await tick(page, 150);
      expect(await requestCount(page)).toBe(2);
      await expect(dialog(page).getByRole('heading', { name: 'contrition', exact: true })).toBeVisible();
    });

    engineTest('a discovered model without structured-output capability receives no unsupported format option', async ({ freePage: page }) => {
      await setup(page, { live: [catalogModel('general/plain', { supported_parameters: [] })] });
      await lookup(page);
      const [call] = await requests(page);
      const body = JSON.parse(call.data);
      expect(body.model).toBe('general/plain');
      expect(body.max_tokens).toBeGreaterThan(0);
      expect(body).not.toHaveProperty('response_format');
      expect(body).not.toHaveProperty('include_reasoning');
      await respond(page, 0); await tick(page);
      await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
    });

    engineTest('disabling failover leaves one verified anonymous model even when the catalog has more', async ({ freePage: page }) => {
      await setup(page, { config: { ...KILO_CONFIG, autoFallback: false },
        catalog: savedCatalog([catalogModel(), catalogModel('other/free')]) });
      await lookup(page); await reject(page, 0, 404, 'model unavailable', 'model_not_found'); await tick(page, 1000);
      expect(await requestCount(page)).toBe(1);
      expect(await catalogCount(page)).toBe(0);
      await expect(dialog(page).getByRole('alert')).toBeVisible();
    });

    engineTest('free flags, both prices and text modalities must agree before a discovered model can be used', async ({ freePage: page }) => {
      const live = [
        catalogModel('paid/claimed-free', { pricing: { prompt: '0', completion: '0.0001' } }),
        catalogModel('paid/missing-price', { pricing: { prompt: '0' } }),
        catalogModel('paid/no-free-flag', { isFree: false }),
        catalogModel('paid/hidden-fee', { pricing: { prompt: '0', completion: '0', output_surcharge: '0.1' } }),
        catalogModel('dated/invalid-calendar', { expiration_date: '2027-02-31' }),
        catalogModel('audio/only', { architecture: { input_modalities: ['audio'], output_modalities: ['audio'] } }),
        catalogModel('safety/guardrail', { name: 'Safety moderation classifier' }),
        catalogModel('valid/general')
      ];
      await setup(page, { live }); await lookup(page);
      expect((await requests(page)).map(modelOf)).toEqual(['valid/general']);
      const saved = await page.evaluate(key => window.__gm.store()[key], CATALOG_KEY);
      expect(saved.models.map(model => model.id)).toEqual(['valid/general']);
    });

    engineTest('an expired catalog and a failed refresh cannot silently call a formerly free model', async ({ freePage: page }) => {
      await setup(page, { catalog: savedCatalog(), catalogResponse: { status: 503, responseText: 'offline' } });
      // Make the formerly verified catalog stale after loading, before lookup.
      await page.clock.runFor(DAY + 1000);
      await lookup(page);
      expect(await catalogCount(page)).toBe(1);
      expect(await requestCount(page)).toBe(0);
      await expect(dialog(page).getByRole('alert')).toBeVisible();
      await lookup(page, 'apology');
      expect(await catalogCount(page)).toBe(1);
      expect(await requestCount(page)).toBe(0);
    });

    engineTest('a catalog with no eligible models fails closed without sending an inference', async ({ freePage: page }) => {
      await setup(page, { live: [catalogModel('paid/wrong-price', { pricing: { prompt: 1, completion: 1 } })] });
      await lookup(page);
      expect(await catalogCount(page)).toBe(1);
      expect(await requestCount(page)).toBe(0);
      await expect(dialog(page).getByRole('alert')).toBeVisible();
    });

    engineTest('changing words during catalog refresh coalesces the GET and sends only the current word', async ({ freePage: page }) => {
      await setup(page, { autoCatalog: false });
      await lookup(page, 'apology');
      expect(await catalogCount(page)).toBe(1);
      expect(await requestCount(page)).toBe(0);
      await lookup(page, 'contrition');
      expect(await catalogCount(page)).toBe(1);
      await page.evaluate(() => window.__catalogRespond()); await tick(page, 150);
      expect((await requests(page)).map(call => call.input.term)).toEqual(['contrition']);
      await respond(page, 0); await tick(page);
      await expect(dialog(page).getByRole('heading', { name: 'contrition', exact: true })).toBeVisible();
      await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
    });

    engineTest('closing while metadata is pending prevents any follow-up inference', async ({ freePage: page }) => {
      await setup(page, { autoCatalog: false });
      await lookup(page); await close(page);
      await page.evaluate(() => window.__catalogRespond()); await tick(page, 1000);
      expect(await catalogCount(page)).toBe(1);
      expect(await requestCount(page)).toBe(0);
      await expect(dialog(page)).toBeHidden();
    });

    engineTest('a timed-out model-directory request is aborted and cannot authorize late inference', async ({ freePage: page }) => {
      await setup(page, { autoCatalog: false }); await lookup(page);
      expect(await catalogCount(page)).toBe(1);
      await tick(page, 8100);
      expect(await page.evaluate(() => window.__catalogRequests[0].aborted)).toBe(true);
      expect(await requestCount(page)).toBe(0);
      await expect(dialog(page).getByRole('alert')).toBeVisible();
      await page.evaluate(() => window.__catalogRespond()); await tick(page, 150);
      expect(await requestCount(page)).toBe(0);
      const saved = await page.evaluate(key => window.__gm.store()[key], CATALOG_KEY);
      expect(saved).toBeUndefined();
    });

    engineTest('a cached Kilo answer needs neither a fresh catalog nor another request', async ({ freePage: page }) => {
      const start = SENTENCE.indexOf('contrition');
      const cache = { version: 'v0.11', entries: [{
        key: JSON.stringify(['v0.11', KILO_URL, 'openrouter/free', null, 'define', {
          tweet: SENTENCE, term: 'contrition', start, end: start + 'contrition'.length,
          occurrence: { before: SENTENCE.slice(0, start), selected: 'contrition', after: SENTENCE.slice(start + 'contrition'.length) }
        }]), savedAt: NOW.getTime() - 1000, value: DEFINITION
      }] };
      await setup(page, { catalog: savedCatalog([catalogModel()], NOW.getTime() - DAY - 1000), cache });
      await lookup(page);
      await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
      expect(await catalogCount(page)).toBe(0);
      expect(await requestCount(page)).toBe(0);
    });

    engineTest('an anonymous model expiring while queued cannot send or consume an extra attempt', async ({ freePage: page }) => {
      const catalog = savedCatalog();
      catalog.models[0].expiresAt = NOW.getTime() + 1000;
      const config = { ...MANUAL_CONFIG, ...GLM, autoFallback: true, communityPool: true };
      await setup(page, { config, catalog });
      await lookup(page, 'apology');
      await lookup(page, 'contrition');
      expect(await requestCount(page)).toBe(1);
      await tick(page, 1500);
      // The first lookup was already sent. Its account rejection lets the
      // queued lookup reach its frozen anonymous route after that model expired.
      await reject(page, 0, 401, 'invalid API key'); await tick(page, 200);
      await expect(dialog(page).getByRole('alert')).toBeVisible();
      expect(await requestCount(page)).toBe(1);
      expect(await catalogCount(page)).toBe(0);
      expect(await page.evaluate(key => window.__gm.store()[key].tasks.define, USAGE_KEY)).toBe(1);
    });

    engineTest('explicit refresh only fetches a model list and saves no changed provider keys', async ({ freePage: page }) => {
      const config = { ...MANUAL_CONFIG, ...GLM, autoFallback: true, communityPool: true,
        serviceProfiles: { zhipu: GLM, openrouter: OPENROUTER, mistral: MISTRAL } };
      await setup(page, { config }); await settings(page);
      await page.getByRole('button', { name: '更新免费模型名单', exact: true }).click();
      await tick(page, 150);
      expect(await catalogCount(page)).toBe(1);
      expect(await requestCount(page)).toBe(0);
      expect(await page.evaluate(key => window.__gm.store()[key].serviceProfiles, CONFIG_KEY)).toEqual(config.serviceProfiles);
      await provider(page).selectOption('openrouter');
      await expect(field(page, 'API Key')).toHaveValue(OPENROUTER.apiKey);
      await provider(page).selectOption('mistral');
      await expect(field(page, 'API Key')).toHaveValue(MISTRAL.apiKey);
    });

    engineTest('choosing Kilo primary is saved without a Key and does not send setup traffic', async ({ freePage: page }) => {
      await setup(page, { config: { ...MANUAL_CONFIG, ...GLM, autoFallback: true } });
      await settings(page); await provider(page).selectOption('kilo');
      await save(page);
      const saved = await page.evaluate(key => window.__gm.store()[key], CONFIG_KEY);
      expect(saved.endpoint).toBe(KILO_URL);
      expect(saved.apiKey).toBe('');
      expect(saved.serviceProfiles.zhipu.apiKey).toBe(GLM.apiKey);
      expect(await catalogCount(page)).toBe(0);
      expect(await requestCount(page)).toBe(0);
      await close(page); await lookup(page);
      expect(await catalogCount(page)).toBe(1);
      const [call] = await requests(page);
      expect(call.url).toBe(KILO_URL);
      expect(call.headers).not.toHaveProperty('Authorization');
    });

    engineTest('Mistral is excluded until the user confirms that account is in free mode', async ({ freePage: page }) => {
      await setup(page, { config: { ...MANUAL_CONFIG, ...GLM, autoFallback: true, communityPool: false,
        mistralFreeMode: false, serviceProfiles: { zhipu: GLM, mistral: MISTRAL } } });
      await lookup(page); await reject(page, 0, 401, 'invalid API key'); await tick(page, 200);
      expect((await requests(page)).map(call => call.url)).toEqual([GLM.endpoint]);
      await expect(dialog(page).getByRole('alert')).toBeVisible();
    });

    engineTest('confirmed Mistral free account uses only its own credential and supported request parameters', async ({ freePage: page }) => {
      await setup(page, { config: { ...MANUAL_CONFIG, ...GLM, autoFallback: true, communityPool: false,
        mistralFreeMode: true, serviceProfiles: { zhipu: GLM, mistral: MISTRAL } } });
      await lookup(page); await reject(page, 0, 401, 'invalid API key'); await tick(page, 150);
      const calls = await requests(page);
      expect(calls.map(call => call.url)).toEqual([GLM.endpoint, MISTRAL.endpoint]);
      expect(calls[1].headers.Authorization).toBe(`Bearer ${MISTRAL.apiKey}`);
      const body = JSON.parse(calls[1].data);
      expect(body.model).toBe(MISTRAL.model);
      expect(body.max_tokens).toBeGreaterThan(0);
      expect(body).not.toHaveProperty('max_completion_tokens');
      expect(body).not.toHaveProperty('reasoning_effort');
      expect(body).not.toHaveProperty('thinking');
      await respond(page, 1); await tick(page);
      await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
      expect(await catalogCount(page)).toBe(0);
    });

    engineTest('OpenRouter free router can receive a failed lookup without borrowing the primary key', async ({ freePage: page }) => {
      await setup(page, { config: { ...MANUAL_CONFIG, ...GLM, autoFallback: true, communityPool: false,
        serviceProfiles: { zhipu: GLM, openrouter: OPENROUTER } } });
      await lookup(page); await reject(page, 0, 401, 'invalid API key'); await tick(page, 150);
      const calls = await requests(page);
      expect(calls.map(call => call.url)).toEqual([GLM.endpoint, OPENROUTER.endpoint]);
      expect(calls[1].headers.Authorization).toBe(`Bearer ${OPENROUTER.apiKey}`);
      const body = JSON.parse(calls[1].data);
      expect(body.model).toBe('openrouter/free');
      expect(body.max_tokens).toBeGreaterThan(0);
      expect(body).not.toHaveProperty('max_completion_tokens');
      expect(body.provider.max_price).toEqual({ prompt: 0, completion: 0, request: 0 });
      await respond(page, 1); await tick(page);
      await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
    });

    engineTest('a Kilo IP rate limit cools all anonymous models until the default one-hour window ends', async ({ freePage: page }) => {
      await setup(page, { catalog: savedCatalog([catalogModel(), catalogModel('other/free')]) });
      await lookup(page); await reject(page, 0, 429, 'IP request limit reached'); await tick(page, 150);
      expect(await requestCount(page)).toBe(1);
      await expect(dialog(page).getByRole('alert')).toBeVisible();
      await lookup(page, 'apology'); expect(await requestCount(page)).toBe(1);
      await page.clock.runFor(60 * 60 * 1000 + 1000);
      await lookup(page, 'critics');
      expect(await requestCount(page)).toBe(2);
      expect((await requests(page)).every(call => call.url === KILO_URL)).toBe(true);
    });

    engineTest('a Kilo retry-after controls the shared IP cooldown instead of rotating another anonymous model', async ({ freePage: page }) => {
      await setup(page, { catalog: savedCatalog([catalogModel(), catalogModel('other/free')]) });
      await lookup(page); await reject(page, 0, 429, 'IP request limit reached', '', '900'); await tick(page, 150);
      expect(await requestCount(page)).toBe(1);
      await page.clock.runFor(899000);
      await lookup(page, 'apology'); expect(await requestCount(page)).toBe(1);
      await page.clock.runFor(1500);
      await lookup(page, 'critics'); expect(await requestCount(page)).toBe(2);
    });

    engineTest('complete streamed output is decoded in place even when the gateway ignores stream:false', async ({ freePage: page }) => {
      await setup(page, { catalog: savedCatalog() }); await lookup(page);
      const card = await dialog(page).elementHandle();
      const value = JSON.stringify(DEFINITION);
      const chunks = [value.slice(0, 30), value.slice(30)];
      const stream = [
        'data: ' + JSON.stringify({ choices: [{ delta: { reasoning: 'Do not display hidden reasoning.' } }] }),
        ...chunks.map(content => 'data: ' + JSON.stringify({ choices: [{ delta: { content } }] })),
        'data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] }),
        'data: [DONE]'
      ].join('\r\n\r\n') + '\r\n\r\n';
      await page.evaluate(stream => window.__gm.respondRaw(0, { status: 200,
        responseHeaders: 'Content-Type: text/event-stream\r\n', responseText: stream }), stream);
      await tick(page, 150);
      await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
      await expect(dialog(page)).not.toContainText('Do not display hidden reasoning.');
      expect(await card.evaluate(node => node.isConnected)).toBe(true);
      expect(await requestCount(page)).toBe(1);
    });

    engineTest('truncated streamed output cannot be accepted just because a JSON prefix happens to parse', async ({ freePage: page }) => {
      await setup(page, { catalog: savedCatalog([catalogModel(), catalogModel('other/free')]) }); await lookup(page);
      const stream = 'data: ' + JSON.stringify({ choices: [{ delta: { content: JSON.stringify(DEFINITION) } }] }) + '\n\n';
      await page.evaluate(stream => window.__gm.respondRaw(0, { status: 200,
        responseHeaders: 'Content-Type: text/event-stream\r\n', responseText: stream }), stream);
      await tick(page, 150);
      expect(await requestCount(page)).toBe(2);
      await expect(dialog(page).locator('.entry-definition')).toHaveCount(0);
      await respond(page, 1); await tick(page);
      await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
    });

    engineTest('one lookup has a bounded eight-attempt free-pool search', async ({ freePage: page }) => {
      const models = Array.from({ length: 12 }, (_, index) => catalogModel(index ? `general/free-${index}` : 'openrouter/free'));
      await setup(page, { live: models }); await lookup(page);
      for (let index = 0; index < 8; index += 1) {
        expect(await requestCount(page)).toBe(index + 1);
        await reject(page, index, 404, 'model not found', 'model_not_found'); await tick(page, 100);
      }
      expect(await requestCount(page)).toBe(8);
      await expect(dialog(page).getByRole('alert')).toBeVisible();
      expect(new Set((await requests(page)).map(modelOf)).size).toBe(8);
      expect((await page.evaluate(key => window.__gm.store()[key], CATALOG_KEY)).models.length).toBeLessThanOrEqual(8);
    });

    engineTest('the eight-attempt bound also covers a larger pool spanning independent providers', async ({ freePage: page }) => {
      const models = Array.from({ length: 8 }, (_, index) => catalogModel(index ? `general/free-${index}` : 'openrouter/free'));
      const groq = { endpoint: MANUAL_CONFIG.endpoint, model: MANUAL_CONFIG.model, apiKey: 'groq-owned-key' };
      const config = { ...MANUAL_CONFIG, ...GLM, autoFallback: true, communityPool: true, mistralFreeMode: true,
        serviceProfiles: { zhipu: GLM, groq, mistral: MISTRAL, openrouter: OPENROUTER } };
      await setup(page, { config, catalog: savedCatalog(models) }); await lookup(page);
      for (let index = 0; index < 8; index += 1) {
        expect(await requestCount(page)).toBe(index + 1);
        const call = (await requests(page))[index];
        await reject(page, index, 404, 'model not found', call.url === GLM.endpoint ? '1211' : 'model_not_found');
        await tick(page, 100);
      }
      expect(await requestCount(page)).toBe(8);
      await expect(dialog(page).getByRole('alert')).toBeVisible();
      const calls = await requests(page);
      expect(new Set(calls.map(call => call.url)).size).toBe(5);
      expect(await page.evaluate(key => window.__gm.store()[key].tasks.define, USAGE_KEY)).toBe(8);
      expect(await catalogCount(page)).toBe(0);
    });
  });
}
