const { test, expect } = require('@playwright/test');
const { MANUAL_CONFIG, DEFINITION, mount, dialog, openLauncherMenu, close, requestCount } = require('./helpers');

const SAVED_KEY = 'xenglish.saved.v1';
const PRONUNCIATION_KEY = 'xenglish.pronunciation.v1';
const entry = (term = 'contrition', overrides = {}) => {
  const context = overrides.context || `The writer used ${term} in this sentence.`;
  const start = context.indexOf(term);
  return { id: `saved-${term.replace(/\W/g, '-')}`, term, context, start, end: start + term.length,
    source: { site: 'x', url: 'https://x.com/reader/status/42', title: 'A reading context' },
    definition: { ...DEFINITION, phonetic: '/wrong/', partOfSpeech: 'noun', chineseNote: '' },
    example: null, note: '', mastered: false, createdAt: Date.now() - 1000, updatedAt: Date.now() - 1000,
    ...overrides };
};
const pronunciation = (word, variants, overrides = {}) => ({ word, status: 'found', provider: 'cambridge',
  checkedAt: Date.now() - 1000, expiresAt: Date.now() + 86400000, variants, ...overrides });
const variant = (phonetic, partsOfSpeech = ['noun']) => ({ phonetic, dialect: 'US', partsOfSpeech });
const row = (page, term = 'contrition') => dialog(page).getByRole('button', { name: `查看收藏 ${term}`, exact: true });
const dictionaryCalls = page => page.evaluate(() => window.__gm.dictionaryRequests);

async function setup(page, records = [entry()], cached = [], options = {}) {
  const { beforeInject, ...rest } = options;
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await mount(page, { ...rest, beforeInject: async current => {
    await current.evaluate(async ({ records, cached, savedKey, pronunciationKey }) => {
      await GM.setValue(savedKey, { version: 1, entries: records });
      await GM.setValue(pronunciationKey, { version: 1, entries: cached });
    }, { records, cached, savedKey: SAVED_KEY, pronunciationKey: PRONUNCIATION_KEY });
    if (beforeInject) await beforeInject(current);
  } });
  await openLauncherMenu(page);
  await page.getByRole('menuitem', { name: '收藏', exact: true }).tap();
  await expect(dialog(page).locator('.saved-library')).toBeVisible();
}

async function holdDictionary(page, response = null) {
  await page.evaluate(response => {
    const original = GM.xmlHttpRequest;
    window.__heldDictionary = [];
    window.__releaseDictionary = [];
    GM.xmlHttpRequest = options => {
      if (options.method !== 'GET' || !options.url.startsWith('https://dictionary.cambridge.org/')) return original(options);
      const index = window.__heldDictionary.length;
      window.__heldDictionary.push(options.url);
      return new Promise((resolve, reject) => {
        window.__releaseDictionary[index] = () => {
          if (!response) return original(options).then(resolve, reject);
          options.onload?.(response); resolve(response);
        };
      });
    };
  }, response);
}

test('collection rows and details use trusted cached IPA and contextual POS without any network', async ({ page }) => {
  await setup(page, [entry()], [pronunciation('contrition', [variant('/kənˈtrɪʃən/')])]);
  await expect(row(page).locator('.word-phonetic')).toHaveText('/kənˈtrɪʃən/');
  await expect(row(page).locator('.word-pos')).toHaveText('n.');
  await expect(row(page).locator('.word-pos')).toHaveAttribute('aria-label', /由 AI 提供/);
  await row(page).tap();
  await expect(dialog(page).locator('.word-phonetic')).toHaveText('/kənˈtrɪʃən/');
  await expect(dialog(page).locator('.word-pronunciation')).toHaveAttribute('title', /Cambridge/);
  await expect(dialog(page).getByRole('button', { name: '补全词形与音标', exact: true })).toBeHidden();
  expect(await dictionaryCalls(page)).toHaveLength(0);
  expect(await requestCount(page)).toBe(0);
});

test('old AI or imported phonetic values never become collection pronunciation', async ({ page }) => {
  await setup(page);
  await expect(row(page).locator('.word-phonetic')).toHaveCount(0);
  await row(page).tap();
  await expect(dialog(page).locator('.word-phonetic')).toHaveCount(0);
  await expect(dialog(page).getByText('/wrong/', { exact: true })).toHaveCount(0);
  await expect(dialog(page).getByRole('button', { name: '补全词形与音标', exact: true })).toBeVisible();
  expect(await dictionaryCalls(page)).toHaveLength(0);
  expect(await requestCount(page)).toBe(0);
});

test('an old favorite may use a unique dictionary POS with a dictionary attribution', async ({ page }) => {
  const record = entry(); record.definition.partOfSpeech = '';
  await setup(page, [record], [pronunciation('contrition', [variant('/kənˈtrɪʃən/')])]);
  await expect(row(page).locator('.word-pos')).toHaveText('n.');
  await expect(row(page).locator('.word-pos')).toHaveAttribute('aria-label', /Cambridge/);
  await expect(row(page).locator('.word-pos')).not.toHaveAttribute('aria-label', /AI/);
  await row(page).tap();
  await expect(dialog(page).locator('.word-pos')).toHaveText('n.');
  expect(await requestCount(page)).toBe(0);
  expect(await dictionaryCalls(page)).toHaveLength(0);
});

test('multiple dictionary parts or readings stay unresolved instead of being guessed', async ({ page }) => {
  const record = entry('record'); record.definition.partOfSpeech = '';
  await setup(page, [record], [pronunciation('record', [variant('/ˈrek.ɚd/', ['noun']), variant('/rɪˈkɔːrd/', ['verb'])])]);
  await expect(row(page, 'record').locator('.word-phonetic, .word-pos')).toHaveCount(0);
  await row(page, 'record').tap();
  await dialog(page).getByRole('button', { name: '补全词形与音标', exact: true }).tap();
  await expect(dialog(page).locator('.saved-reading-feedback')).toContainText('保留原样');
  await expect(dialog(page).locator('.word-phonetic, .word-pos')).toHaveCount(0);
  expect(await dictionaryCalls(page)).toHaveLength(0);
  expect(await requestCount(page)).toBe(0);
});

for (const [showPhonetic, showPartOfSpeech] of [[false, true], [true, false], [false, false]]) {
  test(`collection metadata respects independent display settings ${showPhonetic}/${showPartOfSpeech}`, async ({ page }) => {
    await setup(page, [entry()], [pronunciation('contrition', [variant('/kənˈtrɪʃən/')])],
      { config: { ...MANUAL_CONFIG, showPhonetic, showPartOfSpeech } });
    await expect(row(page).locator('.word-phonetic')).toHaveCount(showPhonetic ? 1 : 0);
    await expect(row(page).locator('.word-pos')).toHaveCount(showPartOfSpeech ? 1 : 0);
    await row(page).tap();
    await expect(dialog(page).locator('.word-phonetic')).toHaveCount(showPhonetic ? 1 : 0);
    await expect(dialog(page).locator('.word-pos')).toHaveCount(showPartOfSpeech ? 1 : 0);
    expect(await dictionaryCalls(page)).toHaveLength(0);
    expect(await requestCount(page)).toBe(0);
  });
}

test('explicit single-word completion fills cached pronunciation and preserves the saved occurrence', async ({ page }) => {
  await setup(page);
  const before = await page.evaluate(key => window.__gm.store()[key], SAVED_KEY);
  await row(page).tap();
  await dialog(page).getByRole('button', { name: '补全词形与音标', exact: true }).tap();
  await expect(dialog(page).locator('.word-phonetic')).toHaveText('/kənˈtrɪʃən/');
  await expect(dialog(page).locator('.saved-reading-feedback')).toContainText('已补全');
  expect(await dictionaryCalls(page)).toHaveLength(1);
  expect(await requestCount(page)).toBe(0);
  const restored = await page.evaluate(key => window.__gm.store()[key].entries[0], SAVED_KEY);
  for (const key of ['term', 'context', 'start', 'end', 'source', 'note', 'createdAt']) expect(restored[key]).toEqual(before.entries[0][key]);
  await dialog(page).getByRole('button', { name: '返回收藏', exact: true }).tap();
  await expect(row(page).locator('.word-phonetic')).toHaveText('/kənˈtrɪʃən/');
  expect(await dictionaryCalls(page)).toHaveLength(1);
});

test('explicit collection completion deduplicates forms and never queries phrases or AI', async ({ page }) => {
  const second = entry('contrition', { id: 'second-context', context: 'Her contrition appeared sincere.' });
  const phrase = entry('a sop', { id: 'saved-phrase' }); phrase.definition.partOfSpeech = 'phrase';
  await setup(page, [entry(), second, entry('paradigm'), phrase]);
  await dialog(page).getByLabel('搜索收藏', { exact: true }).fill('contrition');
  await expect(row(page, 'paradigm')).toHaveCount(0);
  await dialog(page).getByRole('button', { name: '补全词形与读音', exact: true }).tap();
  await expect(dialog(page).locator('.saved-enrichment-progress')).toContainText('已处理 3 条收藏');
  expect((await dictionaryCalls(page)).map(call => new URL(call.url).pathname.split('/').at(-1)).sort()).toEqual(['contrition', 'paradigm']);
  await expect(row(page).first().locator('.word-phonetic')).toHaveText('/kənˈtrɪʃən/');
  expect(await requestCount(page)).toBe(0);
});

for (const action of ['stop', 'close']) {
  test(`a collection fill ${action} stops queued words while letting the in-flight dictionary result cache`, async ({ page }) => {
    await setup(page, [entry(), entry('paradigm')], [], { beforeInject: holdDictionary });
    await dialog(page).getByRole('button', { name: '补全词形与读音', exact: true }).tap();
    await expect.poll(() => page.evaluate(() => window.__heldDictionary.length)).toBe(1);
    if (action === 'stop') await dialog(page).getByRole('button', { name: '停止补全', exact: true }).tap();
    else await close(page);
    await page.evaluate(() => window.__releaseDictionary[0]());
    await expect.poll(() => page.evaluate(key => window.__gm.store()[key]?.entries?.length, PRONUNCIATION_KEY)).toBe(1);
    await page.waitForTimeout(100);
    expect(await page.evaluate(() => window.__heldDictionary.length)).toBe(1);
    if (action === 'stop') await expect(dialog(page).locator('.saved-enrichment-progress')).toContainText('已停止');
    else await expect(dialog(page)).toBeHidden();
    expect(await requestCount(page)).toBe(0);
  });
}

test('missing dictionary entries remain blank and reuse the negative cache on repeated completion', async ({ page }) => {
  await setup(page, [entry('undocumentedword')]);
  await row(page, 'undocumentedword').tap();
  await dialog(page).getByRole('button', { name: '补全词形与音标', exact: true }).tap();
  await expect(dialog(page).locator('.saved-reading-feedback')).toContainText('保留原样');
  expect(await dictionaryCalls(page)).toHaveLength(2);
  await dialog(page).getByRole('button', { name: '补全词形与音标', exact: true }).tap();
  await expect(dialog(page).getByRole('button', { name: '补全词形与音标', exact: true })).toBeEnabled();
  expect(await dictionaryCalls(page)).toHaveLength(2);
  await expect(dialog(page).locator('.word-phonetic')).toHaveCount(0);
  expect(await requestCount(page)).toBe(0);
});

test('saved headwords use their own pronunciation while preserving the original inflected context', async ({ page }) => {
  const record = entry('methods', { lemma: 'method', note: 'Keep this original example.' });
  await setup(page, [record], [pronunciation('method', [variant('/ˈmeθəd/')]), pronunciation('methods', [variant('/ˈmeθədz/')])]);
  await expect(row(page, 'methods').locator('strong')).toHaveText('method');
  await expect(row(page, 'methods').locator('.saved-original-term')).toHaveText('原文：methods');
  await expect(row(page, 'methods').locator('.word-phonetic')).toHaveText('/ˈmeθəd/');
  await dialog(page).getByLabel('搜索收藏', { exact: true }).fill('methods');
  await expect(row(page, 'methods')).toHaveCount(1);
  await row(page, 'methods').tap();
  await expect(dialog(page).getByRole('heading', { name: 'method', exact: true })).toBeVisible();
  await expect(dialog(page).locator('.saved-context-mark')).toHaveText('methods');
  await expect(dialog(page).locator('.saved-detail-form')).toHaveText('原文：methods');
  await expect(dialog(page).locator('.word-phonetic')).toHaveText('/ˈmeθəd/');
  await expect(dialog(page).getByLabel('我的笔记', { exact: true })).toHaveValue(record.note);
  expect(await dictionaryCalls(page)).toHaveLength(0);
  expect(await requestCount(page)).toBe(0);
});

for (const showPhonetic of [true, false]) {
  test(`explicit completion restores an old noun's dictionary headword with phonetic display ${showPhonetic}`, async ({ page }) => {
    const record = entry('methods', { note: 'Preserve notes while completing metadata.' });
    await setup(page, [record], [pronunciation('method', [variant('/ˈmeθəd/')])],
      { config: { ...MANUAL_CONFIG, showPhonetic, showPartOfSpeech: true } });
    await expect(row(page, 'methods').locator('strong')).toHaveText('methods');
    await row(page, 'methods').tap();
    await dialog(page).getByRole('button', { name: showPhonetic ? '补全词形与音标' : '补全词形', exact: true }).tap();
    await expect(dialog(page).getByRole('heading', { name: 'method', exact: true })).toBeVisible();
    await expect(dialog(page).locator('.saved-context-mark')).toHaveText('methods');
    await expect(dialog(page).locator('.saved-detail-form')).toHaveText('原文：methods');
    await expect(dialog(page).locator('.word-phonetic')).toHaveCount(showPhonetic ? 1 : 0);
    if (showPhonetic) await expect(dialog(page).locator('.word-phonetic')).toHaveText('/ˈmeθəd/');
    const updated = await page.evaluate(key => window.__gm.store()[key].entries[0], SAVED_KEY);
    expect(updated.lemma).toBe('method');
    for (const key of ['id', 'term', 'context', 'start', 'end', 'note', 'createdAt']) expect(updated[key]).toEqual(record[key]);
    await dialog(page).getByRole('button', { name: '返回收藏', exact: true }).tap();
    await expect(row(page, 'methods').locator('strong')).toHaveText('method');
    expect(await requestCount(page)).toBe(0);
  });
}

test('singular nouns ending in s keep their headword instead of stripping letters', async ({ page }) => {
  await setup(page, [entry('news')], [pronunciation('news', [variant('/nuːz/')])]);
  await expect(row(page, 'news').locator('strong')).toHaveText('news');
  await expect(row(page, 'news').locator('.saved-original-term')).toBeHidden();
  await expect(dialog(page).getByRole('button', { name: '补全词形与读音', exact: true })).toBeHidden();
  await row(page, 'news').tap();
  await expect(dialog(page).getByRole('heading', { name: 'news', exact: true })).toBeVisible();
  await expect(dialog(page).locator('.word-phonetic')).toHaveText('/nuːz/');
  expect(await dictionaryCalls(page)).toHaveLength(0);
  expect(await requestCount(page)).toBe(0);
});

test('a rejected headword save keeps the original collection entry and does not announce completion', async ({ page }) => {
  const record = entry('methods');
  await setup(page, [record], [pronunciation('method', [variant('/ˈmeθəd/')])], {
    beforeInject: current => current.evaluate(key => {
      const write = GM.setValue;
      GM.setValue = (name, value) => name === key ? Promise.reject(new Error('fixture saved write rejection')) : write(name, value);
    }, SAVED_KEY)
  });
  await row(page, 'methods').tap();
  await dialog(page).getByRole('button', { name: '补全词形与音标', exact: true }).tap();
  await expect(dialog(page).locator('.saved-reading-feedback')).toContainText('暂时无法补全');
  await expect(dialog(page).getByRole('heading', { name: 'methods', exact: true })).toBeVisible();
  await expect(dialog(page).getByRole('button', { name: '补全词形与音标', exact: true })).toBeEnabled();
  expect(await page.evaluate(key => window.__gm.store()[key].entries[0], SAVED_KEY)).toEqual(record);
  expect(await requestCount(page)).toBe(0);
});

test('late dictionary completion after leaving a detail cannot change the next favorite or persist a cancelled headword', async ({ page }) => {
  // Exercise a successful late result. The generic fixture returns 404 for
  // "methods"; a cancelled miss correctly skips fallback and has no IPA to cache.
  const lateMethods = { status: 200, responseText: '<div class="dictionary" data-id="cald4"><div class="entry-body__el"><div class="pos-header dpos-h"><span class="hw dhw">methods</span><span class="pos dpos">noun</span><span class="us dpron-i"><span class="ipa">ˈmeθədz</span></span></div></div></div>' };
  await setup(page, [entry('methods'), entry('paradigm')], [pronunciation('method', [variant('/ˈmeθəd/')])],
    { beforeInject: current => holdDictionary(current, lateMethods) });
  await row(page, 'methods').tap();
  await dialog(page).getByRole('button', { name: '补全词形与音标', exact: true }).tap();
  await expect.poll(() => page.evaluate(() => window.__heldDictionary.length)).toBe(1);
  expect(await page.evaluate(() => window.__heldDictionary[0])).toBe('https://dictionary.cambridge.org/dictionary/english/methods');
  await close(page);
  await openLauncherMenu(page);
  await page.getByRole('menuitem', { name: '收藏', exact: true }).tap();
  await row(page, 'paradigm').tap();
  await page.evaluate(() => window.__releaseDictionary[0]());
  await expect.poll(() => page.evaluate(key => window.__gm.store()[key].entries.some(value => value.word === 'methods'), PRONUNCIATION_KEY)).toBe(true);
  const completed = await page.evaluate(key => window.__gm.store()[key].entries.find(value => value.word === 'methods'), PRONUNCIATION_KEY);
  expect(completed).toMatchObject({ status: 'found', provider: 'cambridge' });
  expect(completed.variants.some(value => value.phonetic === '/ˈmeθədz/')).toBe(true);
  await expect(dialog(page).getByRole('heading', { name: 'paradigm', exact: true })).toBeVisible();
  expect(await page.evaluate(key => window.__gm.store()[key].entries.find(value => value.term === 'methods').lemma, SAVED_KEY)).toBeUndefined();
  expect(await page.evaluate(() => window.__heldDictionary.length)).toBe(1);
  expect(await requestCount(page)).toBe(0);
});
