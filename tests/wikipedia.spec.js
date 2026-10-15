const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const {
  CONFIG_KEY, MANUAL_CONFIG, DEFAULT_CONFIG, DEFINITION, mount, inject,
  dialog, launcher, openHome, openSettings, close, pickWord, selectText,
  scrollPage, requestCount, requests
} = require('./helpers');

const fixture = fs.readFileSync(path.join(__dirname, 'wikipedia-fixture.html'), 'utf8');
const URL = 'https://en.wikipedia.org/wiki/Acoustic_discernment';
const PROSE = 'A judicious acoustic model compares nearby echoes while preserving subtle reverberation in a crowded room.';
const CONFIG = { ...MANUAL_CONFIG, wikipediaEnabled: true };
const advance = (page, milliseconds = 250) => page.clock.runFor(milliseconds);
const tasks = async page => (await requests(page)).map(call => call.input.task);

async function center(page, id) {
  const y = await page.locator(`#${id}`).evaluate(node => {
    const rect = node.getBoundingClientRect();
    return Math.max(0, Math.round(scrollY + rect.top + rect.height / 2 - innerHeight * .45));
  });
  await scrollPage(page, y);
}

async function setup(page, options = {}) {
  const { config = CONFIG, beforeInject, ...rest } = options;
  await mount(page, { fixture, url: URL, ...rest, config, beforeInject: async page => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    if (beforeInject) await beforeInject(page);
    await center(page, 'wiki-a');
    const now = new Date('2026-10-07T12:00:00Z');
    await page.clock.install({ time: new Date(now.getTime() - 60_000) });
    await page.clock.pauseAt(now);
  } });
}

async function lookup(page, term, id = 'wiki-a', options = {}) {
  if (await dialog(page).isVisible()) await close(page);
  await center(page, id);
  await advance(page);
  const occurrence = await selectText(page, term, { selector: `#${id}`, ...options });
  await page.getByRole('button', { name: `查询选中的 ${term}`, exact: true }).tap();
  await advance(page);
  return occurrence;
}

async function pointFor(page, term, id = 'wiki-a') {
  await selectText(page, term, { selector: `#${id}` });
  return page.evaluate(() => {
    const selection = getSelection();
    const rect = [...selection.getRangeAt(0).getClientRects()].find(rect => rect.width && rect.height);
    selection.removeAllRanges(); document.dispatchEvent(new Event('selectionchange'));
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  });
}

async function observeLinks(page) {
  await page.evaluate(() => {
    window.__wikiClicks = { article: 0, citation: 0, edit: 0 };
    for (const [selector, key] of [['#wiki-prose-link', 'article'], ['#cite_ref-1 a', 'citation'], ['#wiki-edit', 'edit']]) {
      document.querySelector(selector).addEventListener('click', event => { event.preventDefault(); window.__wikiClicks[key] += 1; });
    }
    window.__wikiLink = document.querySelector('#wiki-prose-link');
    window.__wikiHTML = document.querySelector('#wiki-a').innerHTML;
  });
}

test('Wikipedia stays opt-in with an existing service key and automatic marking enabled', async ({ page }) => {
  await setup(page, { config: DEFAULT_CONFIG });
  await advance(page, 10_000);
  expect(await requestCount(page)).toBe(0);
  await launcher(page).tap();
  await expect(dialog(page).locator('[data-wikipedia-toggle]')).toHaveText('启用维基百科试用');
  await close(page);
  await lookup(page, 'judicious');
  await expect(dialog(page).locator('[data-wikipedia-toggle]')).toHaveText('启用维基百科试用');
  expect(await requestCount(page)).toBe(0);
});

test('enabling Wikipedia preserves Spectrum and GLM options through settings and reload', async ({ page }) => {
  test.slow();
  await setup(page, { config: { ...MANUAL_CONFIG, spectrumEnabled: true, glmFastMode: true, glmRetrySeconds: 120 } });
  await launcher(page).tap();
  await dialog(page).locator('[data-wikipedia-toggle]').tap();
  await advance(page);
  await openSettings(page);
  await page.getByRole('checkbox', { name: '显示音标', exact: true }).uncheck();
  await dialog(page).getByRole('button', { name: '保存并返回', exact: true }).tap();
  await advance(page);
  const expected = { wikipediaEnabled: true, spectrumEnabled: true, glmFastMode: true, glmRetrySeconds: 120, showPhonetic: false };
  expect(await page.evaluate(key => window.__gm.store()[key], CONFIG_KEY)).toMatchObject(expected);
  expect(await requestCount(page)).toBe(0);
  await page.reload(); await inject(page); await advance(page);
  await openHome(page);
  await expect(dialog(page).locator('[data-wikipedia-toggle]')).toHaveText('停用维基百科试用');
  expect(await page.evaluate(key => window.__gm.store()[key], CONFIG_KEY)).toMatchObject(expected);
  await close(page);
  await lookup(page, 'judicious');
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  expect(await requestCount(page)).toBe(1);
});

test('disabling Wikipedia prevents transmission after reload without disabling Spectrum', async ({ page }) => {
  await setup(page, { config: { ...DEFAULT_CONFIG, wikipediaEnabled: true, spectrumEnabled: true } });
  await openHome(page);
  await dialog(page).locator('[data-wikipedia-toggle]').tap();
  await advance(page);
  expect(await page.evaluate(key => window.__gm.store()[key], CONFIG_KEY)).toMatchObject({ wikipediaEnabled: false, spectrumEnabled: true });
  await page.reload(); await inject(page); await advance(page, 10_000);
  await lookup(page, 'judicious');
  await expect(dialog(page).locator('[data-wikipedia-toggle]')).toHaveText('启用维基百科试用');
  expect(await requestCount(page)).toBe(0);
});

test('failed configuration reads cannot overwrite saved Wikipedia credentials with the pilot toggle', async ({ page }) => {
  const saved = { ...CONFIG, apiKey: 'test-wikipedia-existing-key', serviceProfiles: {} };
  await setup(page, { config: saved, beforeInject: page => page.evaluate(key => {
    const read = GM.getValue.bind(GM);
    GM.getValue = async (name, ...args) => { if (name === key) throw new Error('mock config read failure'); return read(name, ...args); };
  }, CONFIG_KEY) });
  await launcher(page).tap();
  const toggle = dialog(page).locator('[data-wikipedia-toggle]');
  await expect(toggle).toBeDisabled();
  await toggle.evaluate(node => node.click());
  expect(await page.evaluate(key => window.__gm.store()[key], CONFIG_KEY)).toEqual(saved);
  expect(await requestCount(page)).toBe(0);
});

for (const [skin, url] of [['Vector', URL], ['Minerva mobile hostname', URL.replace('en.wikipedia.org', 'en.m.wikipedia.org')]]) {
  test(`${skin} English article supports exact lookup with citation-free offsets`, async ({ page }) => {
    await setup(page, { url, beforeInject: async page => {
      if (skin === 'Vector') await page.locator('body').evaluate(body => { body.className = 'skin-vector skin-vector-2022 ns-0 action-view'; });
      await observeLinks(page);
    } });
    await lookup(page, 'reverberation');
    await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
    const start = PROSE.indexOf('reverberation');
    expect((await requests(page))[0].input).toMatchObject({ task: 'define', term: 'reverberation', tweet: PROSE, start, end: start + 13 });
    expect(await page.evaluate(() => ({ html: document.querySelector('#wiki-a').innerHTML === window.__wikiHTML,
      link: document.querySelector('#wiki-prose-link') === window.__wikiLink }))).toEqual({ html: true, link: true });
  });
}

test('Wikipedia prose links keep navigation outside picking and exact touch lookup inside it', async ({ page }) => {
  await setup(page, { beforeInject: observeLinks });
  await page.locator('#wiki-prose-link').click();
  expect(await page.evaluate(() => window.__wikiClicks.article)).toBe(1);
  await launcher(page).tap(); await advance(page);
  await page.evaluate(() => {
    const style = document.createElement('style'); style.textContent = '.inline-hit,.mark{pointer-events:none!important}';
    document.querySelector('#xenglish-root').shadowRoot.append(style);
  });
  const point = await pointFor(page, 'acoustic');
  await page.touchscreen.tap(point.x, point.y); await advance(page);
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  const start = PROSE.indexOf('acoustic');
  expect((await requests(page))[0].input).toMatchObject({ term: 'acoustic', tweet: PROSE, start, end: start + 8 });
  expect(await page.evaluate(() => window.__wikiClicks.article)).toBe(1);
  await close(page);
  await page.locator('#wiki-prose-link').click();
  expect(await page.evaluate(() => window.__wikiClicks.article)).toBe(2);
  expect(await requestCount(page)).toBe(1);
});

test('a phrase can span plain text, a Wikipedia link, and plain text with one explicit request', async ({ page }) => {
  await setup(page, { beforeInject: observeLinks });
  await launcher(page).tap(); await advance(page);
  await dialog(page).getByRole('button', { name: '选词组', exact: true }).tap(); await advance(page);
  await pickWord(page, 'judicious').tap(); await advance(page);
  await pickWord(page, 'compares').tap(); await advance(page);
  const term = 'judicious acoustic model compares';
  await expect(dialog(page).locator('[data-picker-selection]')).toHaveText(term);
  expect(await requestCount(page)).toBe(0);
  await dialog(page).getByRole('button', { name: '查看词义', exact: true }).tap(); await advance(page);
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  expect((await requests(page))[0].input).toMatchObject({ task: 'define', term, tweet: PROSE, start: 2, end: 2 + term.length });
  expect(await page.evaluate(() => window.__wikiClicks.article)).toBe(0);
});

test('native phrase selection across an inline link queries its exact original-text occurrence', async ({ page }) => {
  await setup(page);
  const term = 'judicious acoustic model compares';
  await lookup(page, term);
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  expect((await requests(page))[0].input).toMatchObject({ term, tweet: PROSE, start: 2, end: 2 + term.length });
});

test('inline formulas preserve English offsets and remain barriers through native selection and section folding', async ({ page }) => {
  const prose = 'A judicious reading of [formula] preserves subtle evidence beside [formula] today.';
  await setup(page, { config: { ...DEFAULT_CONFIG, wikipediaEnabled: true }, beforeInject: page => page.evaluate(() => {
    const paragraph = document.querySelector('#wiki-a');
    for (const node of document.querySelectorAll('.mw-parser-output p,.mw-parser-output li')) {
      if (node !== paragraph) node.hidden = true;
    }
    paragraph.innerHTML = 'A judicious reading of <span id="inline-formula" class="mwe-math-element"><math><mi>x</mi><annotation encoding="application/x-tex">secretTeX</annotation></math></span> preserves subtle evidence beside <span class="mwe-math-element"><img alt="hiddenFormula" width="12" height="12"></span> today.';
    const section = paragraph.closest('section');
    section.setAttribute('aria-labelledby', 'Formula_heading');
    const heading = document.createElement('div');
    heading.className = 'mw-heading mw-heading2';
    heading.innerHTML = '<h2 id="Formula_heading"><button aria-expanded="true">Formula evidence</button></h2>';
    const content = document.createElement('div'); content.className = 'mw-collapsible-content';
    paragraph.before(heading); content.append(paragraph); heading.after(content);
    heading.querySelector('button').onclick = event => {
      content.hidden = !content.hidden;
      event.currentTarget.setAttribute('aria-expanded', String(!content.hidden));
    };
    const block = document.createElement('p'); block.id = 'block-formula';
    block.innerHTML = 'BlockExcluded <math display="block"><mi>z</mi></math> remains excluded.';
    content.append(block);
  }) });
  await advance(page, 10_000);
  expect(await requestCount(page)).toBe(0);
  await lookup(page, 'judicious');
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  await close(page); await advance(page);
  await lookup(page, 'subtle');
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  expect((await requests(page)).map(call => call.input)).toEqual([
    expect.objectContaining({ term: 'judicious', tweet: prose, start: prose.indexOf('judicious'), end: prose.indexOf('judicious') + 9 }),
    expect.objectContaining({ term: 'subtle', tweet: prose, start: prose.indexOf('subtle'), end: prose.indexOf('subtle') + 6 })
  ]);
  await dialog(page).getByRole('button', { name: '收藏这个用法', exact: true }).tap(); await advance(page);
  expect(await page.evaluate(() => window.__gm.store()['xenglish.saved.v1'].entries[0])).toMatchObject({ term: 'subtle', context: prose, start: prose.indexOf('subtle'), end: prose.indexOf('subtle') + 6 });
  await close(page); await advance(page);
  for (const [selector, term] of [['#inline-formula', 'x'], ['#wiki-a', 'reading of xsecretTeX preserves'], ['#wiki-a', 'beside  today'], ['#block-formula', 'BlockExcluded']]) {
    await selectText(page, term, { selector });
    await expect(page.getByRole('button', { name: /^查询选中的 / })).toHaveCount(0);
  }
  await page.evaluate(() => { getSelection().removeAllRanges(); document.dispatchEvent(new Event('selectionchange')); });
  await launcher(page).tap(); await advance(page);
  await dialog(page).getByRole('button', { name: '读长句', exact: true }).tap(); await advance(page);
  await pickWord(page, 'judicious').tap(); await advance(page);
  await expect(dialog(page)).toContainText('这句包含公式、网址、代码或页面控件');
  expect(await requestCount(page)).toBe(2);
  // Trigger the site's native collapse handler independently of popup placement.
  await page.locator('#Formula_heading button').evaluate(node => node.click()); await advance(page, 600);
  await expect(dialog(page).getByRole('heading', { name: '读长句', exact: true })).toBeVisible();
  await expect(dialog(page)).not.toContainText('这句包含公式、网址、代码或页面控件');
  await expect(pickWord(page, 'judicious')).toHaveCount(0);
  await page.locator('#Formula_heading button').evaluate(node => node.click()); await advance(page, 600);
  await pickWord(page, 'judicious').tap(); await advance(page);
  await expect(dialog(page)).toContainText('这句包含公式、网址、代码或页面控件');
  expect(await requestCount(page)).toBe(2);
});

test('citations remain navigation targets in picking and do not become vocabulary', async ({ page }) => {
  await setup(page, { beforeInject: observeLinks });
  await launcher(page).tap(); await advance(page);
  await page.locator('#cite_ref-1 a').click();
  expect(await page.evaluate(() => window.__wikiClicks.citation)).toBe(1);
  await selectText(page, '[1]', { selector: '#cite_ref-1' });
  await expect(page.getByRole('button', { name: /^查询选中的 / })).toHaveCount(0);
  expect(await requestCount(page)).toBe(0);
});

test('Wikipedia excludes infoboxes, navigation, notes, references, media and edit controls', async ({ page }) => {
  await setup(page);
  const ids = ['wiki-infobox', 'wiki-toc', 'wiki-description', 'wiki-hatnote', 'wiki-caption', 'wiki-thumb', 'wiki-maintenance', 'wiki-code', 'wiki-reference', 'wiki-reference-prose', 'wiki-external', 'wiki-navbox', 'wiki-hidden', 'wiki-navigation', 'wiki-edit', 'wiki-footer'];
  for (const id of ids) {
    const term = (await page.locator(`#${id}`).textContent()).trim().split(/\s+/)[0];
    await selectText(page, term, { selector: `#${id}` });
    await expect(page.getByRole('button', { name: /^查询选中的 / }), id).toHaveCount(0);
  }
  expect(await requestCount(page)).toBe(0);
  await lookup(page, 'corroborating', 'wiki-list');
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  expect((await requests(page))[0].input.tweet).toBe(await page.locator('#wiki-list').textContent());
});

test('collapsed Minerva sections become selectable when expanded without restarting the reading session', async ({ page }) => {
  await setup(page, { config: { ...DEFAULT_CONFIG, wikipediaEnabled: true }, beforeInject: page => page.evaluate(() => {
    // Legacy Minerva uses a separate section-heading toggle and mf-section body.
    const section = document.querySelector('#section-1');
    const wrapper = section.querySelector('.mw-heading');
    const heading = wrapper.querySelector('h2');
    heading.className = 'section-heading'; heading.setAttribute('aria-expanded', 'false');
    // Older Minerva binds the toggle directly, without role=button.
    heading.innerHTML = '<span class="mw-headline">Circumspect evidence</span>';
    section.before(heading); wrapper.remove(); section.classList.add('collapsed-block');
    heading.addEventListener('click', () => { section.classList.toggle('collapsed-block'); heading.setAttribute('aria-expanded', String(!section.classList.contains('collapsed-block'))); });
  }) });
  await selectText(page, 'assiduous', { selector: '#wiki-c' });
  await expect(page.getByRole('button', { name: /^查询选中的 / })).toHaveCount(0);
  await page.evaluate(() => { getSelection().removeAllRanges(); document.dispatchEvent(new Event('selectionchange')); });
  await launcher(page).tap(); await advance(page);
  await pickWord(page, 'judicious').tap(); await advance(page);
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  await center(page, 'Evidence'); await advance(page);
  await page.locator('#Evidence').click(); await advance(page, 600);
  await center(page, 'wiki-c'); await advance(page, 3000);
  await pickWord(page, 'assiduous').tap(); await advance(page);
  await expect(dialog(page).getByRole('heading', { name: 'assiduous', exact: true })).toBeVisible();
  expect(await tasks(page)).toEqual(['define', 'define']);
});

test('titles and section headings allow deliberate lookup but cannot automatically screen themselves', async ({ page }) => {
  await setup(page, { config: { ...DEFAULT_CONFIG, wikipediaEnabled: true }, beforeInject: page => page.locator('#wiki-a').evaluate(node => { node.style.marginTop = '150vh'; }) });
  await center(page, 'firstHeading'); await advance(page, 10_000);
  expect(await requestCount(page)).toBe(0);
  await lookup(page, 'discernment', 'firstHeading');
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  await lookup(page, 'Circumspect', 'Evidence');
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  expect(await tasks(page)).toEqual(['define', 'define']);
});

test('repeated Wikipedia words use distinct contextual offsets and cache the same occurrence', async ({ page }) => {
  await setup(page);
  const first = await lookup(page, 'bank', 'wiki-b');
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  const second = await lookup(page, 'bank', 'wiki-b', { last: true });
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  expect((await requests(page)).map(call => call.input.start)).toEqual([first.start, second.start]);
  expect(second.start).toBeGreaterThan(first.start);
  await lookup(page, 'bank', 'wiki-b');
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  expect(await requestCount(page)).toBe(2);
});

test('automatic Wikipedia analysis sends only the dwelling paragraph and caches empty results', async ({ page }) => {
  await setup(page, { config: { ...DEFAULT_CONFIG, wikipediaEnabled: true, autoPace: 'saving' }, beforeInject: page => page.locator('.mw-parser-output').evaluate(root => {
    for (let index = 0; index < 90; index += 1) {
      const paragraph = document.createElement('p');
      paragraph.textContent = `Later passage ${index} discusses an unrelated observation and should remain local until it is actually read. This original fixture contains many paragraphs to detect unwanted whole-article transmission or prefetching.`;
      root.append(paragraph);
    }
  }) });
  await advance(page, 1800); expect(await requestCount(page)).toBe(0);
  await advance(page, 1400); expect(await tasks(page)).toEqual(['select']);
  expect((await requests(page))[0].input.tweet).toBe(PROSE);
  await advance(page, 20_000); expect(await requestCount(page)).toBe(1);
  await launcher(page).tap(); await advance(page); await close(page); await advance(page, 20_000);
  expect(await requestCount(page)).toBe(1);
});

test('Wikipedia respects the existing daily automatic cap while deliberate lookup remains available', async ({ page }) => {
  await setup(page, { config: { ...DEFAULT_CONFIG, wikipediaEnabled: true, autoDailyLimit: 50 }, beforeInject: page => page.evaluate(() => GM.setValue('xenglish.usage.v1', {
    day: '2026-10-07', tasks: { automatic: 50, manualSelect: 0, define: 0, example: 0, gloss: 0 }, tokens: { input: 0, output: 0, total: 0 }, reported: 0
  })) });
  await advance(page, 10_000); expect(await requestCount(page)).toBe(0);
  await lookup(page, 'judicious');
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  expect(await tasks(page)).toEqual(['define']);
});

for (const path of ['/wiki/Talk:Acoustic_discernment', '/wiki/Main_Page', '/w/index.php?title=Acoustic_discernment&action=edit']) {
  test(`non-reading Wikipedia route ${path} does not extract the fixture as article prose`, async ({ page }) => {
    await setup(page, { url: new globalThis.URL(path, URL).href, config: { ...DEFAULT_CONFIG, wikipediaEnabled: true } });
    await advance(page, 10_000);
    await selectText(page, 'judicious', { selector: '#wiki-a' });
    await expect(page.getByRole('button', { name: /^查询选中的 / })).toHaveCount(0);
    expect(await requestCount(page)).toBe(0);
  });
}

test('replacing a Wikipedia paragraph drops queued lookups and never displays a stale result', async ({ page }) => {
  await setup(page, { autoRespond: false });
  await lookup(page, 'judicious');
  await lookup(page, 'bank', 'wiki-b');
  expect(await requestCount(page)).toBe(1);
  await page.locator('#wiki-b').evaluate(node => { const replacement = node.cloneNode(false); replacement.textContent = 'The page now presents a different account.'; node.replaceWith(replacement); });
  await advance(page, 500);
  await page.evaluate(() => window.__gm.respond(0)); await advance(page, 1000);
  expect(await requestCount(page)).toBe(1);
  await expect(dialog(page).locator('.entry-definition')).toHaveCount(0);
});
