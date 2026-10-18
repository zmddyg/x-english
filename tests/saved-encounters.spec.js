const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const { mount, MANUAL_CONFIG, DEFINITION, dialog, launcher, close, openSettings, requests, scrollPage } = require('./helpers');

const action = (page, name) => dialog(page).getByRole('button', { name, exact: true });
const marks = (page, term) => page.locator(`[data-xenglish-saved-encounter="${term}"]`);
const calls = page => page.evaluate(() => ({ ai: window.__gm.requests.length, dictionary: window.__gm.dictionaryRequests.length }));
function saved(id, term, context, extra = {}) {
  const start = context.indexOf(term);
  return { id, term, context, start, end: start + term.length,
    source: { url: 'https://x.com/example/status/123', title: 'Old original source', site: 'x' },
    definition: { ...DEFINITION, sense: 'An old contextual sense', definition: `Old English meaning ${id}`,
      chinese: `旧中文${id}`, chineseNote: '', phonetic: '', partOfSpeech: 'noun' },
    example: null, note: `Private old note ${id}`, mastered: false,
    createdAt: 1700000000000, updatedAt: 1700000000000 + Number(id), ...extra };
}
async function seed(page, entries) {
  await page.evaluate(entries => window.GM.setValue('xenglish.saved.v1', { version: 1, entries }), entries);
}
async function center(page, selector) {
  const y = await page.locator(selector).evaluate(node => {
    const rect = node.getBoundingClientRect();
    return Math.max(0, scrollY + rect.top + rect.height / 2 - innerHeight * .35);
  });
  await scrollPage(page, y);
}
// Measure a native source Range without opening Selection or bypassing touch hit testing.
async function tapText(page, selector, term) {
  const point = await page.locator(selector).evaluate((root, term) => {
    const start = root.textContent.indexOf(term);
    if (start < 0) throw new Error(`Missing native word ${term}`);
    const range = document.createRange();
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let cursor = 0, node, begun = false;
    while ((node = walker.nextNode())) {
      const end = cursor + node.length;
      if (!begun && start >= cursor && start < end) { range.setStart(node, start - cursor); begun = true; }
      if (begun && start + term.length <= end) { range.setEnd(node, start + term.length - cursor); break; }
      cursor = end;
    }
    const rect = [...range.getClientRects()].find(rect => rect.width && rect.height);
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  }, term);
  await page.touchscreen.tap(point.x, point.y);
}
async function hiddenAnswers(page) {
  await expect(dialog(page).locator('.saved-encounter-answer')).toHaveCount(0);
  await expect(dialog(page).locator('.saved-encounter-note')).toHaveCount(0);
  await expect(dialog(page).locator('.word-metadata')).toHaveCount(0);
  await expect(dialog(page).getByText(/Old English meaning|Private old note|旧中文/)).toHaveCount(0);
}
test.beforeEach(async ({ page }) => { await page.emulateMedia({ reducedMotion: 'reduce' }); });

test('keyless X encounters keep two old uses local, reset recall, restore settings state and query only the current occurrence explicitly', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const currentText = 'His contrition after the meeting surprised the skeptical editors.';
  const entries = [saved('2', 'contrition', 'The earlier report considered the evidence carefully. '.repeat(12)
    + 'The witness expressed contrition in the old report. ' + 'The editors kept the original circumstances in view. '.repeat(12)),
    saved('1', 'contrition', 'Her contrition seemed sincere in the generated example.', {
      source: { url: 'https://x.com/example/status/123', title: 'Old original source', site: 'x', kind: 'example', parentTerm: 'apology' },
      definition: { ...DEFINITION, sense: 'A tentative old contextual sense', definition: 'Old English meaning 1',
        chinese: '旧中文1', chineseNote: '', phonetic: '', partOfSpeech: 'noun', certainty: 'tentative' },
    })];
  await mount(page, { config: { ...MANUAL_CONFIG, apiKey: '', showPhonetic: false }, beforeInject: async current => {
    await current.locator('#tweet-a [data-testid="tweetText"]').evaluate((node, text) => { node.textContent = text; }, currentText);
    await seed(current, entries);
  } });
  await expect(marks(page, 'contrition').first()).toBeVisible();
  await marks(page, 'contrition').first().tap();
  await expect(dialog(page)).toContainText('本句词义尚未判断');
  await expect(dialog(page).locator('.saved-encounter-position')).toHaveText('1 / 2');
  await expect(dialog(page).locator('.saved-context mark')).toHaveText('contrition');
  await expect(dialog(page).locator('.saved-encounter-provenance')).toContainText('曾收藏的网页原文');
  const geometry = await dialog(page).evaluate(root => {
    const bounds = node => { const box = node.getBoundingClientRect(); return { x: box.x, y: box.y, right: box.right, bottom: box.bottom, height: box.height }; };
    return { card: bounds(root), body: bounds(root.querySelector('.body')),
      next: bounds(root.querySelector('.saved-encounter-navigation button:last-child')),
      actions: [...root.querySelectorAll('.floating-actions button')].map(bounds) };
  });
  expect(geometry.next.height).toBeGreaterThanOrEqual(44);
  expect(geometry.next.y).toBeGreaterThanOrEqual(geometry.body.y);
  expect(geometry.next.bottom).toBeLessThanOrEqual(geometry.body.bottom);
  for (const control of geometry.actions) {
    expect(control.height).toBeGreaterThanOrEqual(44);
    expect(control.y).toBeGreaterThanOrEqual(geometry.body.bottom);
    expect(control.bottom).toBeLessThanOrEqual(geometry.card.bottom);
  }
  await hiddenAnswers(page);
  await action(page, '显示旧释义').tap();
  await expect(dialog(page).getByText('Old English meaning 2', { exact: true })).toBeVisible();
  await expect(dialog(page).getByText('Private old note 2', { exact: true })).toBeVisible();
  await expect(dialog(page).getByText('旧中文2', { exact: true })).toBeHidden();
  await action(page, '查看旧释义中文').tap();
  await expect(dialog(page).getByText('旧中文2', { exact: true })).toBeVisible();
  await action(page, '下一条旧语境').tap();
  await hiddenAnswers(page);
  await expect(dialog(page).locator('.saved-encounter-provenance')).toContainText('AI 例句中的旧语境 · apology');
  await expect(dialog(page)).toContainText('旧释义：语境推测');
  await action(page, '显示旧释义').tap();
  await expect(dialog(page).getByText('Old English meaning 1', { exact: true })).toBeVisible();
  await expect(dialog(page).getByText('旧中文1', { exact: true })).toBeHidden();
  await action(page, '查看旧释义中文').tap();
  await openSettings(page);
  await page.getByRole('checkbox', { name: '提示再次遇到的收藏表达' }).uncheck();
  await action(page, '取消').tap();
  await expect(dialog(page).locator('.saved-encounter-position')).toHaveText('2 / 2');
  await expect(action(page, '收起旧释义')).toBeVisible();
  await expect(dialog(page).getByText('Old English meaning 1', { exact: true })).toBeVisible();
  await expect(dialog(page).getByText('旧中文1', { exact: true })).toBeVisible();
  await action(page, '上一条旧语境').tap();
  await hiddenAnswers(page);
  await action(page, '显示旧释义').tap();
  await expect(dialog(page).getByText('旧中文2', { exact: true })).toBeHidden();
  const box = await dialog(page).boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(320);
  expect(await calls(page)).toEqual({ ai: 0, dictionary: 0 });
  await openSettings(page);
  await page.getByLabel('API Key', { exact: true }).fill('test-key');
  await action(page, '保存并返回').tap();
  await expect(action(page, '查本句词义')).toBeVisible();
  expect(await calls(page)).toEqual({ ai: 0, dictionary: 0 });
  await action(page, '查本句词义').tap();
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  const sent = await requests(page);
  expect(sent.map(call => call.input.task)).toEqual(['define']);
  expect(sent[0].input).toMatchObject({ term: 'contrition', tweet: currentText, start: currentText.indexOf('contrition'), end: currentText.indexOf('contrition') + 'contrition'.length });
  expect(sent[0].input.sense || '').toBe('');
  expect(JSON.stringify(sent[0].input)).not.toContain('Old English meaning');
});

test('a saved word inside a cached recommendation leaves its neighbouring words selectable', async ({ page }) => {
  const currentText = 'His contrition after the meeting surprised the skeptical editors.';
  await mount(page, { config: { ...MANUAL_CONFIG, showPhonetic: false }, responses: {
    select: { items: [{ term: 'contrition after the meeting', sense: 'remorse expressed after a discussion',
      kind: 'phrase', scope: 'general', confidence: .98, value: 3, reason: 'A contextual expression.' }] },
  }, beforeInject: async current => {
    await current.locator('#tweet-a [data-testid="tweetText"]').evaluate((node, text) => { node.textContent = text; }, currentText);
    await seed(current, [saved('1', 'contrition', 'The earlier interview showed contrition.')]);
  } });
  await launcher(page).tap();
  await action(page, '检查词汇').tap();
  await expect(dialog(page)).toContainText('标出 1 处');
  await marks(page, 'contrition').first().tap();
  await expect(dialog(page).locator('.saved-encounter')).toBeVisible();
  const neighbour = page.getByRole('button', { name: '选择 after', exact: true });
  await expect(neighbour).toBeVisible();
  await neighbour.tap();
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  const sent = await requests(page);
  expect(sent.map(call => call.input.task)).toEqual(['select', 'define']);
  expect(sent[1].input.term).toBe('after');
  await expect(dialog(page).locator('.floating-actions')).toBeHidden();
});

for (const site of [
  { name: 'Spectrum', fixture: 'spectrum-fixture.html', url: 'https://spectrum.ieee.org/reading-pilot', enabled: 'spectrumEnabled', prose: '#prose-a', link: '#prose-b a', linkTerm: 'reference' },
  { name: 'Wikipedia', fixture: 'wikipedia-fixture.html', url: 'https://en.wikipedia.org/wiki/Acoustic_discernment', enabled: 'wikipediaEnabled', prose: '#wiki-a', link: '#wiki-prose-link', linkTerm: 'acoustic' },
]) {
  test(`${site.name} native quick picking recalls locally, leaves links uncovered and gives range selection priority`, async ({ page }) => {
    const fixture = fs.readFileSync(path.join(__dirname, site.fixture), 'utf8');
    const entries = [saved('3', 'judicious', 'The old review called this a judicious choice.'),
      saved('4', site.linkTerm, `The old report mentions ${site.linkTerm} here.`)];
    await mount(page, { fixture, url: site.url, config: { ...MANUAL_CONFIG, apiKey: '', [site.enabled]: true }, beforeInject: async current => {
      await seed(current, entries);
      await current.locator(site.link).evaluate(node => {
        window.__encounterLinkClicks = 0;
        node.addEventListener('click', event => { event.preventDefault(); window.__encounterLinkClicks++; });
      });
      await center(current, site.prose);
    } });
    await expect(marks(page, 'judicious').first()).toBeVisible();
    await expect(marks(page, site.linkTerm)).toHaveCount(0);
    await page.locator(site.link).tap();
    expect(await page.evaluate(() => window.__encounterLinkClicks)).toBe(1);
    await expect(dialog(page)).toBeHidden();
    await center(page, site.prose);
    await launcher(page).tap();
    await expect(action(page, '选词组')).toBeVisible();
    await tapText(page, site.prose, 'judicious');
    await expect(dialog(page).locator('.saved-encounter')).toBeVisible();
    await hiddenAnswers(page);
    await expect(dialog(page).locator('.saved-context mark')).toHaveText('judicious');
    expect(await calls(page)).toEqual({ ai: 0, dictionary: 0 });
    await close(page);
    await launcher(page).tap();
    await action(page, '选词组').tap();
    await expect(marks(page, 'judicious')).toHaveCount(0);
    await tapText(page, site.prose, 'judicious');
    await expect(dialog(page).locator('[data-picker-selection]')).toHaveText('judicious');
    await expect(dialog(page).locator('.saved-encounter')).toHaveCount(0);
    await expect(action(page, '查看词义')).toBeEnabled();
    expect(await calls(page)).toEqual({ ai: 0, dictionary: 0 });
  });
}
