const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const {
  CONFIG_KEY, MANUAL_CONFIG, DEFAULT_CONFIG, DEFINITION, mount, inject,
  dialog, launcher, close, pickWord, selectText, scrollPage, requestCount, requests
} = require('./helpers');

const URL = 'https://spectrum.ieee.org/reading-pilot';
const fixture = fs.readFileSync(path.join(__dirname, 'spectrum-fixture.html'), 'utf8');
const BODY = '.current_post_content .article_post--body-and-tags article .body-description';
const articleEntry = page => page.getByRole('button', { name: '在文章原文中选词', exact: true });
const articleMenu = page => page.locator('.article-menu');
const advance = (page, milliseconds = 200) => page.clock.runFor(milliseconds);

async function center(page, id) {
  const y = await page.locator(`#${id}`).evaluate(node => {
    const rect = node.getBoundingClientRect();
    return Math.max(0, Math.round(scrollY + rect.top + rect.height / 2 - innerHeight * .45));
  });
  await scrollPage(page, y);
}

async function mountSpectrum(page, options = {}) {
  const { config = { ...MANUAL_CONFIG, spectrumEnabled: true }, beforeInject, ...rest } = options;
  await mount(page, { ...rest, fixture, url: URL, config, beforeInject: async page => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    // Give the first paragraph enough scroll room to center it consistently.
    await page.locator('main').evaluate(node => { node.style.paddingTop = '240px'; });
    if (beforeInject) await beforeInject(page);
    if (await page.locator('#prose-a').count()) await center(page, 'prose-a');
    const now = new Date('2026-10-06T12:00:00Z');
    await page.clock.install({ time: new Date(now.getTime() - 60_000) });
    await page.clock.pauseAt(now);
  } });
}

async function lookup(page, term, id, options = {}) {
  if (await dialog(page).isVisible()) await close(page);
  await center(page, id);
  await advance(page);
  const occurrence = await selectText(page, term, { selector: `#${id}`, ...options });
  await page.getByRole('button', { name: `查询选中的 ${term}`, exact: true }).tap();
  await advance(page);
  return occurrence;
}

test('Spectrum is opt-in even with an existing key and automatic marking enabled', async ({ page }) => {
  await mountSpectrum(page, { config: DEFAULT_CONFIG });
  await advance(page, 10_000);
  expect(await requestCount(page)).toBe(0);
  await articleEntry(page).tap();
  await expect(dialog(page).getByRole('button', { name: '启用 Spectrum 试用', exact: true })).toBeVisible();
  await expect(dialog(page)).toContainText('主动查询的段落和停留筛选的段落会发送给设置中的 AI 服务');
  await expect(dialog(page)).toContainText('不会提前发送整篇文章');
  await close(page);
  await lookup(page, 'judicious', 'prose-a');
  await expect(dialog(page).getByRole('button', { name: '启用 Spectrum 试用', exact: true })).toBeVisible();
  expect(await requestCount(page)).toBe(0);
});

test('explicit enabling persists and remains local until a deliberate lookup with automatic marking off', async ({ page }) => {
  await mountSpectrum(page, { config: MANUAL_CONFIG });
  await articleEntry(page).tap();
  await dialog(page).getByRole('button', { name: '启用 Spectrum 试用', exact: true }).tap();
  await advance(page);
  expect(await page.evaluate(key => window.__gm.store()[key].spectrumEnabled, CONFIG_KEY)).toBe(true);
  await expect(dialog(page).getByRole('button', { name: '停用 Spectrum 试用', exact: true })).toBeVisible();
  expect(await requestCount(page)).toBe(0);
  await close(page);
  await advance(page, 5000);
  expect(await requestCount(page)).toBe(0);
  const occurrence = await lookup(page, 'judicious', 'prose-a');
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  expect((await requests(page))[0].input).toMatchObject({
    task: 'define', term: 'judicious', tweet: occurrence.text, start: occurrence.start, end: occurrence.end
  });
  expect(await requestCount(page)).toBe(1);
});

test('only article prose and section headings are recognized; excluded site content cannot become a native lookup', async ({ page }) => {
  await mountSpectrum(page);
  const excluded = ['ad', 'caption', 'recommendation', 'hidden-prose', 'css-hidden', 'editor', 'code', 'author', 'comment', 'related'];
  for (const id of excluded) {
    const text = (await page.locator(`#${id}`).textContent()).trim().split(/\s+/)[0];
    await selectText(page, text, { selector: `#${id}` });
    await expect(page.getByRole('button', { name: /^查询选中的 / })).toHaveCount(0);
  }
  await page.evaluate(() => { window.getSelection().removeAllRanges(); document.dispatchEvent(new Event('selectionchange')); });
  await articleMenu(page).tap();
  await expect(dialog(page).locator('[data-detection-count]')).toHaveText('识别到 4 段文章正文');
  await expect(page.locator('[data-xenglish-trigger]')).toHaveCount(0);
  expect(await requestCount(page)).toBe(0);
});

test('native lookup preserves original paragraphs and links and sends only the selected paragraph', async ({ page }) => {
  await mountSpectrum(page, { beforeInject: page => page.evaluate(() => {
    window.__originalSpectrumBody = document.querySelector('.body-description').innerHTML;
    window.__originalSpectrumLink = document.querySelector('#prose-b a');
  }) });
  const occurrence = await lookup(page, 'assiduous', 'prose-b');
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  const calls = await requests(page);
  expect(calls).toHaveLength(1);
  expect(calls[0].input).toMatchObject({ tweet: occurrence.text, term: 'assiduous', start: occurrence.start, end: occurrence.end });
  expect(calls[0].input.tweet).not.toMatch(/judicious|bank|Excluded/);
  expect(await page.evaluate(() => ({
    html: document.querySelector('.body-description').innerHTML === window.__originalSpectrumBody,
    link: document.querySelector('#prose-b a') === window.__originalSpectrumLink
  }))).toEqual({ html: true, link: true });
  await expect(page.locator('#prose-b a')).toHaveAttribute('href', '/reference');
  await close(page);
  await selectText(page, 'the reference', { selector: '#prose-b' });
  await expect(page.getByRole('button', { name: /^查询选中的 / })).toHaveCount(0);
  expect(await requestCount(page)).toBe(1);
});

test('repeated words retain occurrence offsets and separate contextual caches', async ({ page }) => {
  await mountSpectrum(page);
  const first = await lookup(page, 'bank', 'prose-c');
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  const second = await lookup(page, 'bank', 'prose-c', { last: true });
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  const calls = await requests(page);
  expect(calls).toHaveLength(2);
  expect(calls[0].input).toMatchObject({ term: 'bank', start: first.start, end: first.end });
  expect(calls[1].input).toMatchObject({ term: 'bank', start: second.start, end: second.end });
  expect(second.start).toBeGreaterThan(first.start);
  expect(calls[1].input.occurrence.before).toMatch(/river $/);
  await lookup(page, 'bank', 'prose-c');
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  expect(await requestCount(page)).toBe(2);
});

test('a native selection across article paragraphs cannot send a combined context', async ({ page }) => {
  await mountSpectrum(page);
  await page.evaluate(() => {
    const first = document.querySelector('#prose-a').firstChild;
    const second = document.querySelector('#prose-b').firstChild;
    const range = document.createRange();
    range.setStart(first, first.length - 10); range.setEnd(second, 12);
    const selection = window.getSelection();
    selection.removeAllRanges(); selection.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
  });
  await expect(page.getByRole('button', { name: /^查询选中的 / })).toHaveCount(0);
  expect(await requestCount(page)).toBe(0);
});

test('automatic screening waits for dwell and sends one visible paragraph without prefetching the article', async ({ page }) => {
  await mountSpectrum(page, {
    config: { ...DEFAULT_CONFIG, spectrumEnabled: true },
    beforeInject: page => page.locator(BODY).evaluate(root => {
      for (let index = 0; index < 100; index += 1) {
        const paragraph = document.createElement('p');
        paragraph.textContent = `Additional section ${index} explains another part of this deliberately long mock article. Reading one paragraph must not send adjacent sections or the complete document to the configured service.`;
        root.append(paragraph);
      }
    })
  });
  expect((await page.locator(BODY).textContent()).length).toBeGreaterThan(12000);
  await advance(page, 1000);
  expect(await requestCount(page)).toBe(0);
  await advance(page, 800);
  expect((await requests(page)).map(request => request.input.task)).toEqual(['select']);
  expect((await requests(page))[0].input.tweet).toBe(await page.locator('#prose-a').textContent());
  await advance(page, 10_000);
  expect(await requestCount(page)).toBe(1);
  await expect(dialog(page)).toBeHidden();
});

test('article picking survives scrolling and suppresses automatic requests until explicitly closed', async ({ page }) => {
  await mountSpectrum(page, { config: { ...DEFAULT_CONFIG, spectrumEnabled: true } });
  await articleEntry(page).tap();
  await advance(page);
  await pickWord(page, 'judicious').tap();
  await advance(page);
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  await center(page, 'prose-c');
  await advance(page, 3000);
  expect((await requests(page)).map(request => request.input.task)).toEqual(['define']);
  await center(page, 'prose-b');
  await advance(page, 3000);
  await pickWord(page, 'assiduous').tap();
  await advance(page);
  await expect(dialog(page).getByRole('heading', { name: 'assiduous', exact: true })).toBeVisible();
  expect((await requests(page)).map(request => request.input.term)).toEqual(['judicious', 'assiduous']);
  await center(page, 'prose-a');
  await advance(page, 3000);
  await pickWord(page, 'judicious').tap();
  await advance(page);
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  expect(await requestCount(page)).toBe(2);
  await close(page);
  await advance(page, 2000);
  expect((await requests(page)).map(request => request.input.task)).toEqual(['define', 'define', 'select']);
});

for (const invalidation of ['replacement', 'navigation']) {
  test(`Spectrum ${invalidation} discards queued lookups and keeps late results out of the current view`, async ({ page }) => {
    await mountSpectrum(page, { autoRespond: false });
    await lookup(page, 'judicious', 'prose-a');
    await lookup(page, 'assiduous', 'prose-b');
    expect(await requestCount(page)).toBe(1);
    await page.evaluate(invalidation => {
      if (invalidation === 'navigation') {
        history.pushState({}, '', '/another-article');
        window.dispatchEvent(new PopStateEvent('popstate'));
      } else {
        const previous = document.querySelector('#prose-b');
        const replacement = previous.cloneNode(false);
        replacement.textContent = 'The second paragraph now contains a different discussion.';
        previous.replaceWith(replacement);
      }
    }, invalidation);
    await advance(page, 500);
    await page.evaluate(() => window.__gm.respond(0));
    await advance(page, 1000);
    expect(await requestCount(page)).toBe(1);
    expect((await requests(page))[0].aborted).toBe(false);
    await expect(dialog(page).locator('.entry-definition')).toHaveCount(0);
  });
}

test('an unrecognized Spectrum layout has no whole-page or generic-article fallback', async ({ page }) => {
  await mountSpectrum(page, { config: { ...DEFAULT_CONFIG, spectrumEnabled: true }, beforeInject: page => page.locator('main').evaluate(main => {
    main.innerHTML = '<article data-testid="tweet"><h1>Unrecognized layout</h1><p id="unrecognized" data-testid="tweetText" lang="en">A judicious reader should not send this generic article automatically.</p></article>';
  }) });
  await advance(page, 10_000);
  await expect(articleEntry(page)).toHaveCount(0);
  await expect(page.locator('[data-xenglish-trigger]')).toHaveCount(0);
  await selectText(page, 'judicious', { selector: '#unrecognized' });
  await expect(page.getByRole('button', { name: /^查询选中的 / })).toHaveCount(0);
  await launcher(page).tap();
  await expect(dialog(page).locator('[data-detection-count]')).toHaveText('识别到 0 条英文正文');
  expect(await requestCount(page)).toBe(0);
});

test('disabling the pilot persists across reload and prevents both automatic and manual transmission', async ({ page }) => {
  await mountSpectrum(page, { config: { ...DEFAULT_CONFIG, spectrumEnabled: true } });
  await articleMenu(page).tap();
  await dialog(page).getByRole('button', { name: '停用 Spectrum 试用', exact: true }).tap();
  await advance(page);
  expect(await page.evaluate(key => window.__gm.store()[key].spectrumEnabled, CONFIG_KEY)).toBe(false);
  await close(page);
  await advance(page, 5000);
  expect(await requestCount(page)).toBe(0);
  await page.reload();
  await inject(page);
  await advance(page, 5000);
  await lookup(page, 'judicious', 'prose-a');
  await expect(dialog(page).getByRole('button', { name: '启用 Spectrum 试用', exact: true })).toBeVisible();
  expect(await requestCount(page)).toBe(0);
});
