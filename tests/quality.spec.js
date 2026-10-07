const { test, expect } = require('@playwright/test');
const {
  DEFAULT_CONFIG, DEFINITION, mount, analyzeTweet, dialog, enterPicking, pickWord,
  termButton, recommendationTerms, marks, requests, requestCount
} = require('./helpers');

const sourceSelector = '#tweet-a [data-testid="tweetText"]';
const replaceText = text => page => page.locator(sourceSelector).evaluate((node, text) => { node.textContent = text; }, text);
const candidate = (term, scope = 'general', extra = {}) => ({
  term, scope, sense: `contextual meaning of ${term}`, kind: 'rare',
  confidence: .99, value: 3, reason: '这个表达在其他语境中也能复用。', ...extra
});

async function automatic(page, options = {}) {
  const beforeInject = options.beforeInject;
  await mount(page, { ...options, config: DEFAULT_CONFIG, beforeInject: async page => {
    if (beforeInject) await beforeInject(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const now = new Date('2026-10-04T12:00:00Z');
    // Start before the freeze target so transport latency cannot overtake it.
    await page.clock.install({ time: new Date(now.getTime() - 60_000) });
    await page.clock.pauseAt(now);
  } });
}

async function lookup(page, term = 'contrition') {
  await enterPicking(page);
  await pickWord(page, term).tap();
}

test('automatic recommendations reject topic-bound labels even at high value and keep reusable words and collocations', async ({ page }) => {
  const text = 'SI dooming about AGI and Acme prompted contrition; the editor took issue with the obscure QZX claim before leaving to buy coffee.';
  const items = [
    candidate('SI dooming'), // A malformed general classification must not promote this narrow label.
    candidate('AGI', 'specialist'), candidate('Acme', 'name'), candidate('QZX', 'uncertain'),
    candidate('contrition'), candidate('took issue with', 'general', { kind: 'phrase', value: 2 }),
    candidate('buy coffee', 'general', { kind: 'phrase', value: 1 })
  ];
  await automatic(page, { beforeInject: replaceText(text), responses: { select: { items } } });
  await page.clock.runFor(1800);
  await expect.poll(() => recommendationTerms(page)).toEqual(['contrition', 'took issue with']);
  for (const term of ['SI dooming', 'AGI', 'Acme', 'QZX', 'buy coffee']) await expect(termButton(page, term)).toHaveCount(0);
  await expect(dialog(page)).toBeHidden();
  expect((await requests(page)).map(call => call.input.task)).toEqual(['select']);
});

test('general acronyms and established slang survive while unclassified candidates are omitted', async ({ page }) => {
  const text = 'A PR stunt can exploit FOMO and encourage doomscrolling, according to the commentary and report.';
  const legacy = candidate('commentary');
  delete legacy.scope;
  const items = [
    candidate('PR stunt', 'general', { kind: 'phrase' }),
    candidate('FOMO'), candidate('doomscrolling'), legacy, candidate('report', 'legacy')
  ];
  await mount(page, { beforeInject: replaceText(text), responses: { select: { items } } });
  await analyzeTweet(page);
  await expect.poll(() => recommendationTerms(page)).toEqual(['PR stunt', 'FOMO', 'doomscrolling']);
  await expect(dialog(page).getByRole('alert')).toHaveCount(0);
  expect((await requests(page)).map(call => call.input.task)).toEqual(['select']);
});

test('missing scope yields a quiet cached zero without stopping later automatic work or manual lookup', async ({ page }) => {
  const text = 'The debate about superintelligence (SI) kept returning to SI dooming. Its critics questioned the forecast.';
  const legacy = candidate('debate');
  delete legacy.scope;
  await automatic(page, { autoRespond: false, beforeInject: replaceText(text) });
  await page.clock.runFor(1700);
  expect(await requestCount(page)).toBe(1);
  await page.evaluate(items => window.__gm.respond(0, { items }), [legacy, candidate('forecast', 'legacy')]);
  await page.clock.runFor(5000);
  await expect(marks(page)).toHaveCount(0);
  await expect(dialog(page)).toBeHidden();
  expect(await requestCount(page)).toBe(1);

  // Await WebKit's compositor scroll before advancing its paused dwell timer.
  await page.evaluate(() => new Promise(resolve => {
    window.addEventListener('scroll', () => resolve(), { once: true });
    window.scrollTo(0, 220);
  }));
  await page.clock.runFor(1700);
  expect(await requestCount(page)).toBe(2);
  expect((await requests(page))[1].input.tweet).toContain('I took a walk');
  await page.evaluate(() => window.__gm.respond(1, { items: [] }));
  await page.clock.runFor(100);

  await enterPicking(page);
  await dialog(page).getByRole('button', { name: '选词组', exact: true }).tap();
  await page.clock.runFor(350); // Settle the entry's centering scroll and its geometry frame.
  await page.getByRole('button', { name: '选择 SI', exact: true }).last().tap();
  await pickWord(page, 'dooming').tap();
  await expect(dialog(page).locator('[data-picker-selection]')).toHaveText('SI dooming');
  await dialog(page).getByRole('button', { name: '查看词义', exact: true }).tap();
  await expect.poll(() => requestCount(page)).toBe(3);
  const definition = { certainty: 'clear', sense: 'pessimistic predictions about superintelligence', definition: 'Predicting catastrophic outcomes from superintelligence.', chinese: '对超级智能可能造成的灾难作出悲观预测。' };
  await page.evaluate(value => window.__gm.respond(2, value), definition);
  await expect(dialog(page).getByText(definition.definition, { exact: true })).toBeVisible();
  await expect(dialog(page).getByRole('button', { name: '换个语境', exact: true })).toBeEnabled();
  expect((await requests(page)).map(call => call.input.task)).toEqual(['select', 'select', 'define']);
  expect((await requests(page))[2].input.term).toBe('SI dooming');
});

test('a tentative meaning stays useful without offering a made-up new context or extra requests', async ({ page }) => {
  const result = { ...DEFINITION, certainty: 'tentative' };
  await mount(page, { responses: { define: result } });
  await lookup(page);
  await expect(dialog(page).getByText(result.definition, { exact: true })).toBeVisible();
  await expect(dialog(page).getByText('仅按当前上下文推测', { exact: true })).toBeVisible();
  await expect(dialog(page).getByRole('button', { name: '换个语境', exact: true })).toHaveCount(0);
  await dialog(page).getByRole('button', { name: '查看中文', exact: true }).tap();
  await expect(dialog(page).getByText(result.chinese, { exact: true })).toBeVisible();
  expect((await requests(page)).map(call => call.input.task)).toEqual(['define']);
});

test('an unknown meaning replaces invented response text with a neutral fallback and offers no example', async ({ page }) => {
  const invented = 'This secret acronym definitely predicts the future.';
  await mount(page, { responses: { define: { certainty: 'unknown', sense: 'invented expansion', definition: invented, chinese: '没有依据的缩写展开。' } } });
  await analyzeTweet(page);
  await termButton(page).tap();
  await expect(dialog(page).getByText('The meaning is unclear from this context.', { exact: true })).toBeVisible();
  await expect(dialog(page).getByText(invented, { exact: true })).toHaveCount(0);
  await expect(dialog(page).getByText('没有依据的缩写展开。', { exact: true })).toHaveCount(0);
  await expect(dialog(page).getByRole('button', { name: '换个语境', exact: true })).toHaveCount(0);
  await expect(dialog(page).getByText('为什么标记', { exact: true })).toHaveCount(0);
  await expect(dialog(page).getByRole('alert')).toHaveCount(0);
  expect((await requests(page)).map(call => call.input.task)).toEqual(['select', 'define']);
});

test('a legacy definition without certainty is shown as tentative and never unlocks example generation', async ({ page }) => {
  const legacy = { ...DEFINITION };
  delete legacy.certainty;
  await mount(page, { responses: { define: legacy } });
  await lookup(page);
  await expect(dialog(page).getByText(legacy.definition, { exact: true })).toBeVisible();
  await expect(dialog(page).getByText('仅按当前上下文推测', { exact: true })).toBeVisible();
  await expect(dialog(page).getByRole('button', { name: '换个语境', exact: true })).toHaveCount(0);
  await expect(dialog(page).getByRole('alert')).toHaveCount(0);
  expect((await requests(page)).map(call => call.input.task)).toEqual(['define']);
});
