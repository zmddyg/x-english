const { test, expect } = require('@playwright/test');
const {
  CONFIG_KEY, MANUAL_CONFIG, DEFINITION, mount, inject, dialog, launcher,
  openSettings, requestCount, requests, close, selectText, openHome
 } = require('./helpers');

const sourceSelector = '#tweet-a [data-testid="tweetText"]';
const PARADIGM_TEXT = 'These paradigm changes altered the way we build language models.';
const PARADIGM = {
  certainty: 'clear', sense: 'an established way of thinking or doing something',
  definition: 'An established way of thinking about or doing something.',
  chinese: '范式', chineseNote: '这里指理解、构建模型的基本方式。',
  phonetic: '/ˈpærədaɪm/', partOfSpeech: 'noun'
};
const replaceText = text => page => page.locator(sourceSelector).evaluate((node, text) => { node.textContent = text; }, text);

async function mountDefinition(page, { text = PARADIGM_TEXT, response = PARADIGM, ...options } = {}) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const { beforeInject, ...rest } = options;
  await mount(page, { ...rest, beforeInject: async currentPage => {
    await replaceText(text)(currentPage);
    await currentPage.evaluate(() => {
      const original = window.GM.xmlHttpRequest;
      const dictionary = { paradigm: '/ˈpærədaɪm/', contrition: '/kənˈtrɪʃən/',
        method: '/ˈmɛθəd/', another: '/əˈnʌðɚ/' };
      window.GM.xmlHttpRequest = options => {
        if (options.method === 'GET' && options.url.startsWith('https://dictionary.cambridge.org/')) {
          const response = { status: 404, responseText: 'Dictionary entry unavailable in this fixture.' };
          const promise = new Promise(resolve => setTimeout(() => { options.onload?.(response); resolve(response); }, 10));
          promise.abort = () => {};
          return promise;
        }
        if (options.method !== 'GET' || !options.url.startsWith('https://api.dictionaryapi.dev/')) return original(options);
        const word = decodeURIComponent(new URL(options.url).pathname.split('/').at(-1));
        const phonetics = word === 'read' ? ['/ɹiːd/', '/ɹɛd/'] : dictionary[word] ? [dictionary[word]] : [];
        const response = phonetics.length ? { status: 200, responseText: JSON.stringify([{ word,
          phonetics: phonetics.map(text => ({ text, audio: `https://api.dictionaryapi.dev/media/pronunciations/en/${word}-us.mp3` })),
          meanings: [{ partOfSpeech: word === 'read' ? 'verb' : word === 'another' ? 'determiner' : 'noun', definitions: [{ definition: 'A dictionary entry.' }] }] }]) }
          : { status: 404, responseText: '{"title":"No Definitions Found"}' };
        const promise = new Promise(resolve => setTimeout(() => { options.onload?.(response); resolve(response); }, 10));
        promise.abort = () => {};
        return promise;
      };
    });
    if (beforeInject) await beforeInject(currentPage);
  }, responses: { define: response } });
}

async function lookup(page, term = 'paradigm', options = {}) {
  const selection = await selectText(page, term, options);
  await page.getByRole('button', { name: `查询选中的 ${term}`, exact: true }).tap();
  return selection;
}

async function revealChinese(page) {
  await dialog(page).getByRole('button', { name: '查看中文', exact: true }).tap();
}

async function saveSettings(page) {
  await dialog(page).getByRole('button', { name: '保存并返回', exact: true }).click();
  await expect(dialog(page).getByRole('button', { name: '保存并返回', exact: true })).toHaveCount(0);
  await close(page);
}

test('a contextual meaning and POS use one AI request while pronunciation comes from a dictionary', async ({ page }) => {
  await mountDefinition(page);
  const selection = await lookup(page);
  await expect(dialog(page).getByText(PARADIGM.definition, { exact: true })).toBeVisible();
  await expect(dialog(page).locator('.word-phonetic')).toHaveText(PARADIGM.phonetic);
  await expect(dialog(page).locator('.word-pos')).toHaveText('n.');
  await expect(dialog(page).locator('.gloss-meaning')).toBeHidden();
  await revealChinese(page);
  await expect(dialog(page).locator('.gloss-meaning')).toHaveText('范式');
  await expect(dialog(page).locator('.gloss-note')).toHaveText(PARADIGM.chineseNote);
  await expect(dialog(page).locator('.gloss-note')).toBeVisible();
  await dialog(page).getByRole('button', { name: '收起中文', exact: true }).tap();
  await revealChinese(page);
  const calls = await requests(page);
  expect(calls.map(call => call.input.task)).toEqual(['define']);
  expect(calls[0].input).toMatchObject({ tweet: PARADIGM_TEXT, term: 'paradigm', start: selection.start, end: selection.end });
  expect(calls[0].input.occurrence).toEqual({ before: 'These ', selected: 'paradigm', after: ' changes altered the way we build language models.' });
});

test('different occurrences keep their contextual Chinese senses and separate cache entries', async ({ page }) => {
  // These are deliberately supplied responses, checking context transport and
  // rendering, not asserting that a live model always chooses the right sense.
  const text = 'The paradigm changed how we built models. Her project became a paradigm of careful research.';
  const exemplar = { ...PARADIGM, sense: 'a model example', definition: 'A model example of a particular quality.', chinese: '典范', chineseNote: '这里指严谨研究的好榜样。' };
  await mountDefinition(page, { text, autoRespond: false });
  const first = await lookup(page);
  await expect.poll(() => requestCount(page)).toBe(1);
  await page.evaluate(value => window.__gm.respond(0, value), PARADIGM);
  await revealChinese(page);
  await expect(dialog(page).locator('.gloss-meaning')).toHaveText('范式');
  await close(page);
  const second = await lookup(page, 'paradigm', { last: true });
  await expect.poll(() => requestCount(page)).toBe(2);
  await page.evaluate(value => window.__gm.respond(1, value), exemplar);
  await revealChinese(page);
  await expect(dialog(page).locator('.gloss-meaning')).toHaveText('典范');
  await expect(dialog(page).locator('.gloss-note')).toHaveText(exemplar.chineseNote);
  const calls = await requests(page);
  expect(calls[0].input.start).toBe(first.start);
  expect(calls[1].input.start).toBe(second.start);
  expect(second.start).toBeGreaterThan(first.start);
  expect(calls[1].input.occurrence.before).toMatch(/became a $/);
  await close(page);
  await lookup(page);
  await revealChinese(page);
  await expect(dialog(page).locator('.gloss-meaning')).toHaveText('范式');
  expect(await requestCount(page)).toBe(2);
});

test('legacy definitions remain readable with independent dictionary pronunciation and no invented POS or notes', async ({ page }) => {
  await mountDefinition(page, { response: DEFINITION });
  await lookup(page);
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  await revealChinese(page);
  await expect(dialog(page).locator('.gloss-meaning')).toHaveText(DEFINITION.chinese);
  await expect(dialog(page).locator('.word-phonetic')).toHaveText('/ˈpærədaɪm/');
  await expect(dialog(page).locator('.word-pos')).toHaveCount(0);
  await expect(dialog(page).locator('.gloss-note')).toHaveCount(0);
  await expect(dialog(page).getByRole('alert')).toHaveCount(0);
  expect(await requestCount(page)).toBe(1);
});

test('an unknown meaning suppresses generated metadata and notes while independent dictionary IPA remains available', async ({ page }) => {
  await mountDefinition(page, { response: { ...PARADIGM, certainty: 'unknown', chineseNote: '不应出现的推测' } });
  await lookup(page);
  await expect(dialog(page).getByText('The meaning is unclear from this context.', { exact: true })).toBeVisible();
  await expect(dialog(page).locator('.word-phonetic')).toHaveText(PARADIGM.phonetic);
  await expect(dialog(page).locator('.word-pos')).toHaveCount(0);
  await revealChinese(page);
  await expect(dialog(page).getByText('不应出现的推测', { exact: true })).toHaveCount(0);
  await expect(dialog(page).locator('.gloss-note')).toHaveCount(0);
  await expect(dialog(page).getByRole('button', { name: '换个语境', exact: true })).toHaveCount(0);
  expect(await requestCount(page)).toBe(1);
});

for (const [label, phonetic, partOfSpeech] of [
  ['HTML', '<img src=x onerror="window.__metadataExecuted=true">', '<script>window.__metadataExecuted=true</script>'],
  ['object', { text: '/ˈpærədaɪm/' }, ['noun']],
  ['oversized or unrecognized value', '/' + 'p'.repeat(400) + '/', 'an elaborate paragraph about this word']
]) {
  test(`invalid ${label} metadata is omitted without losing the definition`, async ({ page }) => {
    await mountDefinition(page, { response: { ...PARADIGM, phonetic, partOfSpeech } });
    await lookup(page);
    await expect(dialog(page).getByText(PARADIGM.definition, { exact: true })).toBeVisible();
    await expect(dialog(page).locator('.word-phonetic')).toHaveText(PARADIGM.phonetic);
    await expect(dialog(page).locator('.word-pos')).toHaveCount(0);
    await expect(dialog(page).locator('img, script')).toHaveCount(0);
    await revealChinese(page);
    await expect(dialog(page).locator('.gloss-meaning')).toHaveText('范式');
    expect(await page.evaluate(() => Boolean(window.__metadataExecuted))).toBe(false);
    await expect(dialog(page).getByRole('alert')).toHaveCount(0);
    expect(await requestCount(page)).toBe(1);
  });
}

for (const [label, chineseNote] of [
  ['non-text', { explanation: '这里指理解、构建模型的基本方式。' }],
  ['oversized', '这是冗长且不必要的背景解释。'.repeat(20)]
]) {
  test(`${label} optional notes do not break the compact meaning or trigger a repair request`, async ({ page }) => {
    await mountDefinition(page, { response: { ...PARADIGM, chineseNote } });
    await lookup(page);
    await expect(dialog(page).getByText(PARADIGM.definition, { exact: true })).toBeVisible();
    await expect(dialog(page).locator('.word-phonetic')).toHaveText(PARADIGM.phonetic);
    await revealChinese(page);
    await expect(dialog(page).locator('.gloss-meaning')).toHaveText('范式');
    await expect(dialog(page).locator('.gloss-note')).toHaveCount(0);
    await expect(dialog(page).getByRole('alert')).toHaveCount(0);
    expect(await requestCount(page)).toBe(1);
  });
}

test('an ambiguous dictionary pronunciation for read is omitted while contextual part of speech remains', async ({ page }) => {
  const result = { ...PARADIGM, definition: 'Understood written words by looking at them.', chinese: '读；阅读', chineseNote: '', phonetic: '/rɛd/', partOfSpeech: 'verb' };
  await mountDefinition(page, { text: 'Yesterday I read the report carefully before the meeting.', response: result });
  await lookup(page, 'read');
  await expect(dialog(page).locator('.word-phonetic')).toHaveCount(0);
  await expect(dialog(page).locator('.word-pos')).toHaveText('v.');
  await revealChinese(page);
  await expect(dialog(page).locator('.gloss-meaning')).toHaveText('读；阅读');
  await expect(dialog(page).locator('.gloss-note')).toHaveCount(0);
  const calls = await requests(page);
  expect(calls.map(call => call.input.task)).toEqual(['define']);
  expect(calls[0].input.occurrence.before).toBe('Yesterday I ');
});

const SPOOF = {
  certainty: 'clear', sense: 'a humorous imitation',
  definition: 'A humorous imitation of a serious work or event.',
  chinese: '恶搞；戏仿', chineseNote: '', phonetic: '/suːf/', partOfSpeech: 'noun'
};

for (const [term, phonetic] of [['spoof', '/suːf/'], ['Spoof', '/suf/'], ['spoof', '']]) {
  test(`a dictionary-checked ${term} repairs ${phonetic || 'missing IPA'} without another request`, async ({ page }) => {
    await mountDefinition(page, { text: `The comedian performed a ${term} of the speech.`, response: { ...SPOOF, phonetic } });
    await lookup(page, term);
    await expect(dialog(page).locator('.word-phonetic')).toHaveText('/spuːf/');
    await expect(dialog(page).locator('.word-pronunciation')).toHaveAttribute('title', /Cambridge/);
    await expect(dialog(page).locator('.entry-definition')).toHaveText(SPOOF.definition);
    await expect(dialog(page).locator('.word-pos')).toHaveText('n.');
    await revealChinese(page);
    await expect(dialog(page).locator('.gloss-meaning')).toHaveText(SPOOF.chinese);
    expect((await requests(page)).map(call => call.input.task)).toEqual(['define']);
  });
}

test('an old cached spoof error is corrected on reload without discarding other definitions or requesting AI', async ({ page }) => {
  await mountDefinition(page, { autoRespond: false });
  await lookup(page);
  await expect.poll(() => requestCount(page)).toBe(1);
  await page.evaluate(value => window.__gm.respond(0, value), PARADIGM);
  await expect(dialog(page).locator('.entry-definition')).toHaveText(PARADIGM.definition);
  await close(page);
  const text = 'The comedian performed a spoof of the speech.';
  await replaceText(text)(page);
  await lookup(page, 'spoof');
  await expect.poll(() => requestCount(page)).toBe(2);
  await page.evaluate(value => window.__gm.respond(1, value), SPOOF);
  await expect(dialog(page).locator('.word-phonetic')).toHaveText('/spuːf/');
  await page.evaluate(async () => {
    const key = 'xenglish.cache.v1';
    const saved = window.__gm.store()[key];
    saved.entries.find(entry => JSON.parse(entry.key)[5].term === 'spoof').value.phonetic = '/suːf/';
    await window.GM.setValue(key, saved);
  });

  await page.reload();
  await replaceText(text)(page);
  await inject(page);
  await lookup(page, 'spoof');
  await expect(dialog(page).locator('.word-phonetic')).toHaveText('/spuːf/');
  await expect(dialog(page).locator('.entry-definition')).toHaveText(SPOOF.definition);
  await close(page);
  await replaceText(PARADIGM_TEXT)(page);
  await lookup(page);
  await expect(dialog(page).locator('.word-phonetic')).toHaveText(PARADIGM.phonetic);
  await expect(dialog(page).locator('.word-pronunciation')).toHaveAttribute('title', /Free Dictionary API/);
  expect(await requestCount(page)).toBe(0);
  expect(await page.evaluate(() => window.__gm.store()['xenglish.cache.v1'].entries.length)).toBe(2);
});

test('an unchecked inflected form does not inherit the correction or generated pronunciation', async ({ page }) => {
  await mountDefinition(page, { text: 'The comedian spoofed the speech.', response: { ...SPOOF, phonetic: '/spuːft/', partOfSpeech: 'verb' } });
  await lookup(page, 'spoofed');
  await expect(dialog(page).locator('.word-phonetic')).toHaveCount(0);
  expect(await requestCount(page)).toBe(1);
});

test('a phrase containing spoof does not inherit the single-word correction', async ({ page }) => {
  await mountDefinition(page, { text: 'We watched a spoof comedy last night.', response: { ...SPOOF, phonetic: '/spuːf/', partOfSpeech: 'noun_phrase' } });
  await lookup(page, 'spoof comedy');
  await expect(dialog(page).locator('.word-phonetic')).toHaveCount(0);
  await expect(dialog(page).locator('.word-pos')).toHaveText('名词短语');
  expect(await requestCount(page)).toBe(1);
});

for (const [term, phonetic, expected, partOfSpeech, chinese] of [
  ['method', '[ˈmɛθəd]', '/ˈmɛθəd/', 'noun', '方法'],
  ['another', '/əˈnʌðɚ/', '/əˈnʌðɚ/', 'determiner', '另一个']
]) {
  test(`the independent dictionary pronunciation of ${term} preserves its dental consonant`, async ({ page }) => {
    const result = { ...PARADIGM, phonetic, partOfSpeech, chinese, chineseNote: '' };
    await mountDefinition(page, { text: 'We tried another method to solve the problem.', response: result });
    await lookup(page, term);
    await expect(dialog(page).locator('.word-phonetic')).toHaveText(expected);
    await expect(dialog(page).locator('.word-pos')).toBeVisible();
    await revealChinese(page);
    await expect(dialog(page).locator('.gloss-meaning')).toHaveText(chinese);
    expect(await requestCount(page)).toBe(1);
  });
}

test('a multiword idiom can show its type without displaying a generated whole-phrase IPA', async ({ page }) => {
  const result = { ...PARADIGM, definition: 'To disagree with or object to something.', chinese: '对……提出异议', chineseNote: '', partOfSpeech: 'idiom', phonetic: '/teɪk ˈɪʃuː wɪð/' };
  await mountDefinition(page, { text: 'Some researchers take issue with the assumptions in this report.', response: result });
  await lookup(page, 'take issue with');
  await expect(dialog(page).getByText(result.definition, { exact: true })).toBeVisible();
  await expect(dialog(page).locator('.word-pos')).toBeVisible();
  await expect(dialog(page).locator('.word-phonetic')).toHaveCount(0);
  await revealChinese(page);
  await expect(dialog(page).locator('.gloss-meaning')).toHaveText(result.chinese);
  await expect(dialog(page).locator('.gloss-note')).toHaveCount(0);
  expect(await requestCount(page)).toBe(1);
});

test('IPA and POS settings are independent, keep cached definitions, and persist across reload', async ({ page }) => {
  // Two save/lookup cycles plus a reload exercise real mobile controls. CI
  // traces exhausted the overall 20s budget before the final settings click;
  // retain actionability checks and give this compound scenario its own budget.
  test.slow();
  await mountDefinition(page);
  await lookup(page);
  await expect(dialog(page).locator('.word-phonetic')).toBeVisible();
  await openSettings(page);
  await expect(page.getByRole('checkbox', { name: '显示音标', exact: true })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: '显示词性', exact: true })).toBeChecked();
  await page.getByRole('checkbox', { name: '显示音标', exact: true }).uncheck();
  await saveSettings(page);
  await lookup(page);
  await expect(dialog(page).locator('.word-phonetic')).toHaveCount(0);
  await expect(dialog(page).locator('.word-pos')).toHaveText('n.');
  expect(await requestCount(page)).toBe(1);

  await openSettings(page);
  await page.getByRole('checkbox', { name: '显示音标', exact: true }).check();
  await page.getByRole('checkbox', { name: '显示词性', exact: true }).uncheck();
  await saveSettings(page);
  await lookup(page);
  await expect(dialog(page).locator('.word-phonetic')).toHaveText(PARADIGM.phonetic);
  await expect(dialog(page).locator('.word-pos')).toHaveCount(0);
  expect(await requestCount(page)).toBe(1);
  expect(await page.evaluate(key => window.__gm.store()[key], CONFIG_KEY)).toMatchObject({ showPhonetic: true, showPartOfSpeech: false });

  await page.reload();
  await replaceText(PARADIGM_TEXT)(page);
  await inject(page);
  await openHome(page);
  await openSettings(page);
  await expect(page.getByRole('checkbox', { name: '显示音标', exact: true })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: '显示词性', exact: true })).not.toBeChecked();
  expect(await requestCount(page)).toBe(0);
  await close(page);
  await lookup(page);
  await expect(dialog(page).locator('.word-phonetic')).toHaveText(PARADIGM.phonetic);
  await expect(dialog(page).locator('.word-pos')).toHaveCount(0);
  expect(await requestCount(page)).toBe(0);
});

test('cancelling display changes preserves preferences and the cached word', async ({ page }) => {
  await mountDefinition(page);
  await lookup(page);
  await expect(dialog(page).locator('.word-phonetic')).toBeVisible();
  const original = await page.evaluate(key => window.__gm.store()[key], CONFIG_KEY);
  await openSettings(page);
  await page.getByRole('checkbox', { name: '显示音标', exact: true }).uncheck();
  await page.getByRole('checkbox', { name: '显示词性', exact: true }).uncheck();
  await dialog(page).getByRole('button', { name: '取消', exact: true }).tap();
  await close(page);
  await lookup(page);
  await expect(dialog(page).locator('.word-phonetic')).toHaveText(PARADIGM.phonetic);
  await expect(dialog(page).locator('.word-pos')).toHaveText('n.');
  expect(await page.evaluate(key => window.__gm.store()[key], CONFIG_KEY)).toEqual(original);
  expect(await requestCount(page)).toBe(1);
});

test('disabling both metadata labels leaves the compact meaning card and makes no extra call', async ({ page }) => {
  await mountDefinition(page, { config: { ...MANUAL_CONFIG, showPhonetic: false, showPartOfSpeech: false } });
  await lookup(page);
  await expect(dialog(page).getByText(PARADIGM.definition, { exact: true })).toBeVisible();
  await expect(dialog(page).locator('.word-metadata')).toBeHidden();
  await revealChinese(page);
  await expect(dialog(page).locator('.gloss-meaning')).toHaveText('范式');
  expect(await requestCount(page)).toBe(1);
});

for (const colorScheme of ['light', 'dark']) {
  test(`metadata and expanded Chinese fit a 320px ${colorScheme} word card`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 844 });
    await page.emulateMedia({ colorScheme });
    await mountDefinition(page);
    await lookup(page);
    await expect(dialog(page).locator('.word-phonetic')).toBeVisible();
    await revealChinese(page);
    await expect(dialog(page).locator('.gloss-note')).toBeVisible();
    const bounds = await dialog(page).boundingBox();
    expect(bounds.x).toBeGreaterThanOrEqual(-1);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(321);
    expect(bounds.y).toBeGreaterThanOrEqual(-1);
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(845);
    for (const selector of ['.word-metadata', '.gloss-meaning', '.gloss-note']) {
      const dimensions = await dialog(page).locator(selector).evaluate(node => ({ client: node.clientWidth, scroll: node.scrollWidth }));
      expect(dimensions.scroll).toBeLessThanOrEqual(dimensions.client + 1);
    }
    const dimensions = await dialog(page).evaluate(node => ({ client: node.clientWidth, scroll: node.scrollWidth }));
    expect(dimensions.scroll).toBeLessThanOrEqual(dimensions.client + 1);
    expect(await requestCount(page)).toBe(1);
  });
}
