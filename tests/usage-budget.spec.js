const { test, expect } = require('@playwright/test');
const {
  CONFIG_KEY, DEFAULT_CONFIG, MANUAL_CONFIG, DEFINITION, mount, inject,
  analyzeTweet, dialog, launcher, openSettings, requestCount, requests,
  close, selectText, scrollPage, openHome
 } = require('./helpers');

const USAGE_KEY = 'xenglish.usage.v1';
const TODAY = '2026-10-05';
const NOW = new Date(`${TODAY}T12:00:00Z`);
const usage = (automatic = 0, day = TODAY) => ({
  day, tasks: { automatic, manualSelect: 0, define: 0, example: 0, gloss: 0 },
  tokens: { input: 0, output: 0, total: 0 }, reported: 0
});
const storedUsage = page => page.evaluate(key => window.__gm.store()[key], USAGE_KEY);
const advance = (page, duration = 1800) => page.clock.runFor(duration);

async function metered(page, { ledger, config = { ...DEFAULT_CONFIG, autoPace: 'standard', autoDailyLimit: 100 }, ...options } = {}) {
  await mount(page, { ...options, config, beforeInject: async page => {
    if (ledger !== undefined) await page.evaluate(async ({ key, value }) => GM.setValue(key, value), { key: USAGE_KEY, value: ledger });
    if (options.beforeInject) await options.beforeInject(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    // Start before the freeze target so transport latency cannot overtake it.
    await page.clock.install({ time: new Date(NOW.getTime() - 60_000) });
    await page.clock.pauseAt(NOW);
  } });
}

async function lookup(page, term = 'contrition') {
  await selectText(page, term);
  await page.getByRole('button', { name: `查询选中的 ${term}`, exact: true }).tap();
  await advance(page, 100);
}

test('saving pace waits for a longer reading pause and spaces automatic requests', async ({ page }) => {
  await metered(page, { config: { ...DEFAULT_CONFIG, autoPace: 'saving', autoDailyLimit: 100 } });
  await advance(page, 2100);
  expect(await requestCount(page)).toBe(0);
  await advance(page, 800);
  expect(await requestCount(page)).toBe(1);
  await scrollPage(page, 220);
  await advance(page, 3000);
  expect(await requestCount(page)).toBe(1);
  await advance(page, 13_000);
  expect(await requestCount(page)).toBe(2);
  expect((await requests(page)).map(call => call.input.task)).toEqual(['select', 'select']);
  expect((await storedUsage(page)).tasks.automatic).toBe(2);
});

test('the automatic daily cap leaves manual vocabulary checking and definitions available', async ({ page }) => {
  await metered(page, { ledger: usage(100) });
  await advance(page, 10_000);
  expect(await requestCount(page)).toBe(0);
  await analyzeTweet(page, 'tweet-b');
  await advance(page, 100);
  expect(await requestCount(page)).toBe(1);
  await close(page);
  await scrollPage(page, 0);
  await lookup(page);
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  expect((await requests(page)).map(call => call.input.task)).toEqual(['select', 'define']);
  expect((await storedUsage(page)).tasks).toMatchObject({ automatic: 100, manualSelect: 1, define: 1 });
  await close(page);
  await advance(page, 10_000);
  expect(await requestCount(page)).toBe(2);
});

test('usage counts sends rather than repeated cached definitions or translation reveals', async ({ page }) => {
  await metered(page, { config: MANUAL_CONFIG });
  await lookup(page);
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  await dialog(page).getByRole('button', { name: '查看中文', exact: true }).tap();
  await advance(page, 100);
  await close(page);
  await lookup(page);
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  expect(await requestCount(page)).toBe(1);
  expect((await storedUsage(page)).tasks).toEqual({ automatic: 0, manualSelect: 0, define: 1, example: 0, gloss: 0, sentence: 0 });
  await dialog(page).getByRole('button', { name: '换个语境', exact: true }).tap();
  await advance(page, 100);
  expect((await storedUsage(page)).tasks).toMatchObject({ define: 1, example: 1 });
  expect(await requestCount(page)).toBe(2);
});

test('a failed automatic attempt is counted once and never retried in the background', async ({ page }) => {
  await metered(page, { autoRespond: false });
  await advance(page);
  expect(await requestCount(page)).toBe(1);
  await page.evaluate(() => window.__gm.respondRaw(0, { status: 429, responseText: '{"error":{"message":"rate limit"}}' }));
  await advance(page, 60_000);
  expect(await requestCount(page)).toBe(1);
  expect((await storedUsage(page)).tasks.automatic).toBe(1);
  expect((await storedUsage(page)).reported).toBe(0);
});

test('reported token usage is collected from the response without a separate API request', async ({ page }) => {
  await metered(page, { config: MANUAL_CONFIG, autoRespond: false });
  await lookup(page);
  await expect.poll(() => requestCount(page)).toBe(1);
  await page.evaluate(result => window.__gm.respondRaw(0, {
    status: 200,
    responseText: JSON.stringify({ choices: [{ message: { content: JSON.stringify(result) } }], usage: { prompt_tokens: 123, completion_tokens: 45, total_tokens: 168 } })
  }), DEFINITION);
  await advance(page, 100);
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  expect(await storedUsage(page)).toMatchObject({ reported: 1, tokens: { input: 123, output: 45, total: 168 } });
  expect(await requestCount(page)).toBe(1);
});

test('yesterday’s automatic usage resets on the next local day', async ({ page }) => {
  await metered(page, { ledger: usage(100, '2026-10-04') });
  await advance(page);
  expect(await requestCount(page)).toBe(1);
  expect(await storedUsage(page)).toMatchObject({ day: TODAY, tasks: { automatic: 1, manualSelect: 0 } });
});

test('a pending previous-day storage read cannot strand the first request of the new day', async ({ page }) => {
  await metered(page, { config: MANUAL_CONFIG, autoRespond: false, beforeInject: page => page.evaluate(key => {
    const original = GM.getValue.bind(GM);
    let reads = 0;
    GM.getValue = async (name, ...args) => {
      if (name === key && ++reads === 2) {
        await new Promise(resolve => { window.__releaseYesterdayUsageRead = resolve; });
      }
      return original(name, ...args);
    };
  }, USAGE_KEY) });
  await page.clock.setSystemTime(new Date(`${TODAY}T23:59:59.800Z`));
  await lookup(page);
  await close(page);
  await page.clock.runFor(200);
  await lookup(page, 'apology');
  expect(await requestCount(page)).toBe(1);
  await page.evaluate(() => { window.__gm.respond(0); window.__releaseYesterdayUsageRead(); });
  await advance(page, 100);
  expect(await requestCount(page)).toBe(2);
  await advance(page, 100);
  expect(await storedUsage(page)).toMatchObject({ day: '2026-10-06', tasks: { define: 1 } });
});

test('the final automatic request of the day remains counted after reload', async ({ page }) => {
  await metered(page, { ledger: usage(99) });
  await advance(page);
  expect(await requestCount(page)).toBe(1);
  expect((await storedUsage(page)).tasks.automatic).toBe(100);
  await page.reload();
  await inject(page);
  await advance(page, 5000);
  expect(await requestCount(page)).toBe(0);
  await scrollPage(page, 220);
  await advance(page, 5000);
  expect(await requestCount(page)).toBe(0);
  expect((await storedUsage(page)).tasks.automatic).toBe(100);
});

test('malformed saved usage does not break manual definitions or corrupt the next count', async ({ page }) => {
  await metered(page, { config: MANUAL_CONFIG, ledger: { day: TODAY, tasks: { automatic: 'unlimited', define: -9 }, tokens: null, reported: 'many' } });
  await lookup(page);
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  expect((await storedUsage(page)).tasks.define).toBe(1);
  expect(await requestCount(page)).toBe(1);
});

for (const operation of ['getValue', 'setValue']) {
  test(`usage ${operation} failure pauses automatic work but leaves manual lookup usable`, async ({ page }) => {
    await metered(page, { beforeInject: page => page.evaluate(({ key, operation }) => {
      const original = GM[operation].bind(GM);
      GM[operation] = async (name, ...args) => {
        if (name === key) throw new Error('Mocked usage storage unavailable');
        return original(name, ...args);
      };
    }, { key: USAGE_KEY, operation }) });
    await advance(page, 3000);
    const initialRequests = await requestCount(page);
    await scrollPage(page, 220);
    await advance(page, 20_000);
    expect(await requestCount(page)).toBe(initialRequests);
    await scrollPage(page, 0);
    await lookup(page);
    await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
    expect(await requestCount(page)).toBe(initialRequests + 1);
    expect((await requests(page)).at(-1).input.task).toBe('define');
  });
}

test('automatic pace and budget settings persist without a setup or validation request', async ({ page }) => {
  await metered(page, { config: MANUAL_CONFIG });
  await openHome(page);
  await openSettings(page);
  await page.getByLabel('自动标记节奏', { exact: true }).selectOption('saving');
  await page.getByLabel('每日自动标记上限', { exact: true }).selectOption('50');
  await dialog(page).getByRole('button', { name: '保存并返回', exact: true }).click();
  expect(await page.evaluate(key => window.__gm.store()[key], CONFIG_KEY)).toMatchObject({ autoPace: 'saving', autoDailyLimit: 50 });
  expect(await requestCount(page)).toBe(0);
  await page.reload();
  await inject(page);
  await openHome(page);
  await openSettings(page);
  await expect(page.getByLabel('自动标记节奏', { exact: true })).toHaveValue('saving');
  await expect(page.getByLabel('每日自动标记上限', { exact: true })).toHaveValue('50');
  expect(await requestCount(page)).toBe(0);
});
