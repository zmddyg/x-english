const { test, expect } = require('@playwright/test');
const { MANUAL_CONFIG, DEFINITION, mount, inject, dialog, close, selectText,
  openLauncherMenu, requestCount, requests } = require('./helpers');

const PRONUNCIATION_KEY = 'xenglish.pronunciation.v1';
const TEXT = 'These paradigm changes alter the method we use.';
const dictionaryEntry = (word, phonetic, dialect = 'US') => ({
  word, phonetics: [{ text: phonetic, audio: dialect
    ? `https://api.dictionaryapi.dev/media/pronunciations/en/${word}-${dialect.toLowerCase()}.mp3` : '' }],
  meanings: [{ partOfSpeech: 'noun', definitions: [{ definition: 'A dictionary entry.' }] }]
});
const dictionaryCalls = page => page.evaluate(() => window.__pronunciationMock?.requests || window.__gm.dictionaryRequests || []);
const allDictionaryCalls = page => page.evaluate(() => window.__pronunciationMock
  ? [...window.__pronunciationMock.requests, ...window.__pronunciationMock.cambridgeRequests] : window.__gm.dictionaryRequests || []);
const dictionaryStatus = (page, word) => page.evaluate(({ key, word }) =>
  window.__gm.store()[key]?.entries?.find(entry => entry.word === word)?.status, { key: PRONUNCIATION_KEY, word });
const ipa = page => dialog(page).locator('.word-phonetic');

async function setup(page, { text = TEXT, dictionary = {}, cambridge = {}, autoDictionary = true, cambridgeDelay = 10,
  config = MANUAL_CONFIG, response = { ...DEFINITION, phonetic: '/wrong/', partOfSpeech: 'noun' }, beforeInject } = {}) {
  await mount(page, { config, responses: { define: response }, beforeInject: async currentPage => {
    await currentPage.locator('#tweet-a [data-testid="tweetText"]').evaluate((node, value) => { node.textContent = value; }, text);
    await currentPage.evaluate(({ dictionary, cambridge, autoDictionary, cambridgeDelay }) => {
      const original = window.GM.xmlHttpRequest;
      const pending = [];
      const recorded = [];
      const cambridgeRequests = [];
      const settle = (index, value) => {
        const request = pending[index];
        if (!request || request.settled) return;
        request.settled = true;
        const response = value?.status ? value : { status: 200, responseText: JSON.stringify(value) };
        request.options.onload?.(response); request.resolve(response);
      };
      window.__pronunciationMock = { requests: recorded, cambridgeRequests, respond: settle,
        setCambridge: (word, html) => { cambridge[word] = html; } };
      window.GM.xmlHttpRequest = options => {
        if (options.method === 'GET' && options.url.startsWith('https://dictionary.cambridge.org/')) {
          const recordedCambridge = { url: options.url, headers: options.headers, data: options.data, completed: false };
          cambridgeRequests.push(recordedCambridge);
          const word = decodeURIComponent(new URL(options.url).pathname.split('/').at(-1));
          const response = Object.prototype.hasOwnProperty.call(cambridge, word)
            ? { status: 200, responseText: cambridge[word] }
            : { status: 404, responseText: 'Dictionary entry unavailable in this fixture.' };
          const promise = new Promise(resolve => setTimeout(() => { options.onload?.(response); recordedCambridge.completed = true; resolve(response); }, cambridgeDelay));
          promise.abort = () => {};
          return promise;
        }
        if (options.method !== 'GET' || !options.url.startsWith('https://api.dictionaryapi.dev/')) return original(options);
        const word = decodeURIComponent(new URL(options.url).pathname.split('/').at(-1));
        const index = recorded.length;
        recorded.push({ url: options.url, method: options.method, headers: options.headers,
          data: options.data, timeout: options.timeout, aborted: false });
        const promise = new Promise(resolve => { pending[index] = { options, resolve, settled: false }; });
        promise.abort = () => { recorded[index].aborted = true; };
        if (autoDictionary) setTimeout(() => settle(index, Object.prototype.hasOwnProperty.call(dictionary, word)
          ? dictionary[word] : { status: 404, responseText: '{"title":"No Definitions Found"}' }), 10);
        return promise;
      };
    }, { dictionary, cambridge, autoDictionary, cambridgeDelay });
    if (beforeInject) await beforeInject(currentPage);
  } });
}

async function lookup(page, term = 'paradigm', options = {}) {
  await selectText(page, term, options);
  await page.getByRole('button', { name: `查询选中的 ${term}`, exact: true }).tap();
  await expect(dialog(page).locator('.entry-definition')).toBeVisible();
}

test.beforeEach(async ({ page }) => { await page.emulateMedia({ reducedMotion: 'reduce' }); });

test('a checked peripheral keeps its correct stress while lexical references use the exact word', async ({ page }) => {
  await setup(page, { text: 'This remains a peripheral concern for the study.',
    response: { ...DEFINITION, phonetic: '/ˈperɪfərəl/', partOfSpeech: 'adjective' } });
  await lookup(page, 'peripheral');
  await expect(ipa(page)).toHaveText('/pəˈrɪf.ɚ.əl/');
  await expect(dialog(page).locator('.word-pronunciation')).toHaveAttribute('title', /Cambridge/);
  expect(await allDictionaryCalls(page)).toHaveLength(2);
  expect(await requestCount(page)).toBe(1);
});

test('dictionary pronunciation replaces plausible AI IPA and sends only the word without credentials or context', async ({ page }) => {
  await setup(page, { dictionary: { paradigm: [dictionaryEntry('paradigm', '/ˈpærədaɪm/')] },
    response: { ...DEFINITION, phonetic: '/ˈpærədɪm/', partOfSpeech: 'noun' } });
  await lookup(page);
  await expect(ipa(page)).toHaveText('/ˈpærədaɪm/');
  await expect(dialog(page).locator('.word-dialect')).toHaveText('美');
  await expect(dialog(page).locator('.word-pronunciation')).toHaveAttribute('title', /Free Dictionary API/);
  const calls = await dictionaryCalls(page);
  expect(calls).toHaveLength(1);
  expect(calls[0].url).toBe('https://api.dictionaryapi.dev/api/v2/entries/en/paradigm');
  expect(calls[0].data).toBeUndefined();
  expect(Object.keys(calls[0].headers || {}).some(name => name.toLowerCase() === 'authorization')).toBe(false);
  expect(JSON.stringify(calls)).not.toContain(MANUAL_CONFIG.apiKey);
  expect(JSON.stringify(calls)).not.toContain(TEXT);
  for (const call of await allDictionaryCalls(page)) {
    expect(Object.keys(call.headers || {}).some(name => name.toLowerCase() === 'authorization')).toBe(false);
    expect(call.data).toBeUndefined();
  }
  expect((await requests(page)).map(call => call.input.task)).toEqual(['define']);
  expect(await page.evaluate(() => window.__gm.store()['xenglish.usage.v1'].tasks.define)).toBe(1);
});

test('Cambridge supplies the exact headword and US pronunciation before the fallback dictionary', async ({ page }) => {
  const html = '<div class="dictionary" data-id="cald4"><div class="entry-body__el"><div class="pos-header dpos-h">'
    + '<span class="hw dhw">paradigm</span><span class="pos dpos">noun</span>'
    + '<span class="uk dpron-i"><span class="region dreg">uk</span><span class="ipa">ˈpær.ə.daɪm</span></span>'
    + '<span class="us dpron-i"><span class="region dreg">us</span><span class="ipa">ˈper.ə.daɪm</span></span>'
    // Supply lexical evidence too: an IPA-only entry correctly starts the
    // independent lexical fallback and cannot assert zero fallback GETs.
    + '</div><div class="pr dsense"><div class="def ddef_d db">a typical example or pattern of something</div></div>'
    + '</div></div><script>window.__cambridgeExecuted=true</script><img src=x onerror="window.__cambridgeExecuted=true">';
  await setup(page, { cambridge: { paradigm: html } });
  await lookup(page);
  await expect(ipa(page)).toHaveText('/ˈper.ə.daɪm/');
  await expect(dialog(page).locator('.word-dialect')).toHaveText('美');
  await expect(dialog(page).locator('.word-pronunciation')).toHaveAttribute('title', /Cambridge Dictionary/);
  expect(await dictionaryCalls(page)).toHaveLength(0);
  expect(await allDictionaryCalls(page)).toHaveLength(1);
  expect(await page.evaluate(() => Boolean(window.__cambridgeExecuted))).toBe(false);
  await expect(dialog(page).locator('img,script')).toHaveCount(0);
  expect(await requestCount(page)).toBe(1);
});

test('a dictionary entry without an explicit region displays IPA without claiming an American accent', async ({ page }) => {
  await setup(page, { dictionary: { paradigm: [dictionaryEntry('paradigm', '/ˈpærədaɪm/', '')] } });
  await lookup(page);
  await expect(ipa(page)).toHaveText('/ˈpærədaɪm/');
  await expect(dialog(page).locator('.word-dialect')).not.toHaveText('美');
  await expect(dialog(page).locator('.word-pronunciation')).not.toHaveAttribute('aria-label', /美式/);
  expect(await requestCount(page)).toBe(1);
});

test('dictionary failure omits IPA while keeping the successful meaning and part of speech', async ({ page }) => {
  await setup(page);
  await lookup(page);
  await expect.poll(async () => (await dictionaryCalls(page)).length).toBe(1);
  await expect.poll(() => dictionaryStatus(page, 'paradigm')).toBe('missing');
  await expect(ipa(page)).toHaveCount(0);
  await expect(dialog(page).locator('.word-pos')).toHaveText('n.');
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  await expect(dialog(page).getByRole('alert')).toHaveCount(0);
  expect(await requestCount(page)).toBe(1);
});

test('HTML-shaped dictionary pronunciation cannot execute code or replace the meaning', async ({ page }) => {
  await setup(page, { dictionary: { paradigm: [dictionaryEntry('paradigm', '<img src=x onerror="window.__ipaExecuted=true">')] } });
  await lookup(page);
  await expect.poll(async () => (await dictionaryCalls(page)).length).toBe(1);
  await expect.poll(() => dictionaryStatus(page, 'paradigm')).toBe('missing');
  await expect(ipa(page)).toHaveCount(0);
  await expect(dialog(page).locator('img,script')).toHaveCount(0);
  expect(await page.evaluate(() => Boolean(window.__ipaExecuted))).toBe(false);
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
});

test('a dictionary response for a different headword does not supply an inferred inflected pronunciation', async ({ page }) => {
  await setup(page, { text: 'The comedian spoofed the speech.',
    dictionary: { spoofed: [dictionaryEntry('spoof', '/spuːf/')] },
    response: { ...DEFINITION, phonetic: '/spuːft/', partOfSpeech: 'verb' } });
  await lookup(page, 'spoofed');
  await expect.poll(async () => (await dictionaryCalls(page)).length).toBe(1);
  await expect.poll(() => dictionaryStatus(page, 'spoofed')).toBe('temporary');
  await expect(ipa(page)).toHaveCount(0);
  expect((await dictionaryCalls(page))[0].url).toMatch(/\/spoofed$/);
  expect(await requestCount(page)).toBe(1);
});

test('ambiguous read variants are omitted instead of using generated contextual pronunciation', async ({ page }) => {
  const value = dictionaryEntry('read', '/ɹiːd/');
  value.phonetics.push({ text: '/ɹɛd/', audio: 'https://api.dictionaryapi.dev/media/pronunciations/en/read-us.mp3' });
  value.meanings[0].partOfSpeech = 'verb';
  await setup(page, { text: 'Yesterday I read the report.', dictionary: { read: [value] },
    response: { ...DEFINITION, phonetic: '/rɛd/', partOfSpeech: 'verb' } });
  await lookup(page, 'read');
  await expect.poll(async () => (await dictionaryCalls(page)).length).toBe(1);
  await expect.poll(() => dictionaryStatus(page, 'read')).toBe('found');
  await expect(ipa(page)).toHaveCount(0);
  await expect(dialog(page).locator('.word-pos')).toHaveText('v.');
});

test('phonetics off still permits lexical grounding, while phrase lookups start no dictionary requests', async ({ page }) => {
  await setup(page, { config: { ...MANUAL_CONFIG, showPhonetic: false } });
  await lookup(page);
  await expect(ipa(page)).toHaveCount(0);
  expect(await allDictionaryCalls(page)).toHaveLength(2);
  await close(page);
  await lookup(page, 'paradigm changes');
  await expect(ipa(page)).toHaveCount(0);
  expect(await allDictionaryCalls(page)).toHaveLength(2);
  expect(await requestCount(page)).toBe(2);
});

test('phrases and all-caps acronyms cannot inherit generated IPA or trigger dictionary requests', async ({ page }) => {
  await setup(page, { text: 'These paradigm changes alter the API method.' });
  await lookup(page, 'paradigm changes');
  await expect(ipa(page)).toHaveCount(0);
  expect(await allDictionaryCalls(page)).toHaveLength(0);
  await close(page);
  await lookup(page, 'API');
  await expect(ipa(page)).toHaveCount(0);
  expect(await allDictionaryCalls(page)).toHaveLength(0);
  expect(await requestCount(page)).toBe(2);
});

test('uncertain AI meaning cannot supply IPA but an independent dictionary pronunciation can still be read', async ({ page }) => {
  await setup(page, { dictionary: { paradigm: [dictionaryEntry('paradigm', '/ˈpærədaɪm/')] },
    response: { ...DEFINITION, certainty: 'unknown', phonetic: '/wrong/', partOfSpeech: 'noun' } });
  await lookup(page);
  await expect(dialog(page).locator('.entry-definition')).toHaveText('The meaning is unclear from this context.');
  await expect(ipa(page)).toHaveText('/ˈpærədaɪm/');
  await expect(dialog(page).locator('.word-pos')).toHaveCount(0);
  expect(await dictionaryCalls(page)).toHaveLength(1);
  expect(await requestCount(page)).toBe(1);
});

test('a late dictionary response cannot overwrite the next word card', async ({ page }) => {
  await setup(page, { autoDictionary: false });
  await lookup(page);
  await expect.poll(async () => (await dictionaryCalls(page)).length).toBe(1);
  await close(page);
  await lookup(page, 'method');
  await expect.poll(async () => (await dictionaryCalls(page)).length).toBe(2);
  await page.evaluate(value => window.__pronunciationMock.respond(0, value), [dictionaryEntry('paradigm', '/ˈpærədaɪm/')]);
  await expect(dialog(page).getByRole('heading', { name: 'method', exact: true })).toBeVisible();
  await expect(ipa(page)).toHaveCount(0);
  await page.evaluate(value => window.__pronunciationMock.respond(1, value), [dictionaryEntry('method', '/ˈmɛθəd/')]);
  await expect(ipa(page)).toHaveText('/ˈmɛθəd/');
  expect(await requestCount(page)).toBe(2);
});

test('two live consumers of the same word share its pending dictionary request', async ({ page }) => {
  await setup(page, { text: 'The paradigm changed. Another paradigm stayed.', autoDictionary: false });
  await lookup(page);
  await expect.poll(async () => (await dictionaryCalls(page)).length).toBe(1);
  await close(page);
  await lookup(page, 'paradigm', { last: true });
  await expect(dialog(page).locator('.entry-definition')).toBeVisible();
  expect(await dictionaryCalls(page)).toHaveLength(1);
  await page.evaluate(value => window.__pronunciationMock.respond(0, value), [dictionaryEntry('paradigm', '/ˈpærədaɪm/')]);
  await expect(ipa(page)).toHaveText('/ˈpærədaɪm/');
  expect(await requestCount(page)).toBe(2);
});

test('trusted dictionary metadata survives reload independently of old generated IPA', async ({ page }) => {
  await setup(page, { dictionary: { paradigm: [dictionaryEntry('paradigm', '/ˈpærədaɪm/')] } });
  await lookup(page);
  await expect(ipa(page)).toHaveText('/ˈpærədaɪm/');
  await expect.poll(async () => page.evaluate(key => window.__gm.store()[key]?.entries?.length || 0, PRONUNCIATION_KEY)).toBe(1);
  await page.evaluate(async () => {
    const key = 'xenglish.cache.v1';
    const value = window.__gm.store()[key];
    value.entries[0].value.phonetic = '/ˈpærədɪm/';
    await window.GM.setValue(key, value);
  });
  await page.reload();
  await page.locator('#tweet-a [data-testid="tweetText"]').evaluate((node, value) => { node.textContent = value; }, TEXT);
  await inject(page);
  await lookup(page);
  await expect(ipa(page)).toHaveText('/ˈpærədaɪm/');
  expect(await allDictionaryCalls(page)).toHaveLength(0);
  expect(await requestCount(page)).toBe(0);
});

test('reading imported favorites neither trusts backup IPA nor contacts a dictionary', async ({ page }) => {
  const now = Date.now(); const start = TEXT.indexOf('paradigm');
  const record = { id: 'legacy-generated-ipa', term: 'paradigm', context: TEXT, start, end: start + 8,
    source: { url: 'https://x.com/alex/status/1001', title: 'A saved word', site: 'x' },
    definition: { ...DEFINITION, chineseNote: '', phonetic: '/ˈpærədɪm/', partOfSpeech: 'noun' },
    example: null, note: '', mastered: false, createdAt: now, updatedAt: now };
  await setup(page, { beforeInject: currentPage => currentPage.evaluate(async value => {
    await window.GM.setValue('xenglish.saved.v1', { version: 1, entries: [value] });
  }, record) });
  await openLauncherMenu(page);
  await page.getByRole('menuitem', { name: '收藏', exact: true }).tap();
  await dialog(page).getByRole('button', { name: '查看收藏 paradigm', exact: true }).tap();
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  await expect(ipa(page)).toHaveCount(0);
  expect(await allDictionaryCalls(page)).toHaveLength(0);
  expect(await requestCount(page)).toBe(0);

  await page.evaluate(async ({ key, now }) => {
    await window.GM.setValue(key, { version: 1, entries: [{ word: 'paradigm', checkedAt: now,
      expiresAt: now + 30 * 86400000, status: 'found', provider: 'dictionaryapi',
      variants: [{ phonetic: '/ˈpærədaɪm/', dialect: 'US', partsOfSpeech: ['noun'] }] }] });
  }, { key: PRONUNCIATION_KEY, now });
  await page.reload();
  await inject(page);
  await openLauncherMenu(page);
  const savedMenuItem = page.getByRole('menuitem', { name: '收藏', exact: true });
  await savedMenuItem.focus();
  await expect(savedMenuItem).toBeFocused();
  await page.keyboard.press('Enter');
  await dialog(page).getByRole('button', { name: '查看收藏 paradigm', exact: true }).tap();
  await expect(ipa(page)).toHaveText('/ˈpærədaɪm/');
  expect(await allDictionaryCalls(page)).toHaveLength(0);
  expect(await requestCount(page)).toBe(0);
});

test('a hung dictionary request stops without blocking successful definitions or sending AI repairs', async ({ page }) => {
  await setup(page, { autoDictionary: false });
  await lookup(page);
  await expect.poll(async () => (await dictionaryCalls(page)).length).toBe(1);
  await expect.poll(async () => (await dictionaryCalls(page))[0].aborted, { timeout: 6000 }).toBe(true);
  await expect(ipa(page)).toHaveCount(0);
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  expect(await requestCount(page)).toBe(1);
});

test('dictionary grounding keeps exact-headword senses as same-call references and excludes nested phrase definitions', async ({ page }) => {
  const html = '<div class="dictionary" data-id="cald4"><div class="entry-body__el">'
    + '<div class="pos-header dpos-h"><span class="hw dhw">paradigm</span><span class="pos dpos">noun</span>'
    + '<span class="us dpron-i"><span class="region dreg">us</span><span class="ipa">ˈper.ə.daɪm</span></span></div>'
    + '<div class="pr dsense dsense-noh"><div class="sense-body dsense_b"><div class="def-block ddef_block">'
    + '<div class="ddef_h"><div class="def ddef_d">A typical example.</div></div>'
    + '<div class="ddef_h"><div class="def ddef_d">A model for understanding something.</div></div></div></div></div>'
    + '<div class="phrase-block"><div class="def ddef_d">Unrelated nested phrase sense.</div></div></div>'
    + '<div class="entry-body__el"><div class="pos-header dpos-h"><span class="hw dhw">other</span><span class="pos dpos">noun</span></div>'
    + '<div class="def ddef_d">Redirected headword.</div></div></div>';
  await setup(page, { cambridge: { paradigm: html } });
  await lookup(page);
  const calls = await requests(page);
  expect(calls.map(call => call.input.task)).toEqual(['define']);
  expect(calls[0].input.dictionaryReference).toEqual({ headword: 'paradigm', provider: 'cambridge', senses: [
    { partOfSpeech: 'noun', definition: 'A typical example.' },
    { partOfSpeech: 'noun', definition: 'A model for understanding something.' },
  ] });
  const disclosure = dialog(page).locator('.dictionary-reference');
  await expect(disclosure).toBeVisible();
  await expect(disclosure.locator('summary')).toHaveText('词典义');
  await disclosure.locator('summary').tap();
  await expect(disclosure.getByRole('link', { name: 'Cambridge Dictionary', exact: true })).toHaveAttribute('href', 'https://dictionary.cambridge.org/dictionary/english/paradigm');
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  await expect(disclosure.locator('.dictionary-pos').first()).toHaveText('n.');
  await expect(disclosure.locator('.dictionary-pos').first()).toHaveAttribute('aria-label', '名词，来源于词典');
  await expect(disclosure).toContainText('A model for understanding something.');
  await expect(disclosure).not.toContainText('nested phrase');
  expect(await allDictionaryCalls(page)).toHaveLength(1);
  await close(page); await lookup(page);
  expect(await requestCount(page)).toBe(1);
  expect(await allDictionaryCalls(page)).toHaveLength(1);
  await page.reload();
  await page.locator('#tweet-a [data-testid="tweetText"]').evaluate((node, text) => { node.textContent = text; }, TEXT);
  await inject(page); await lookup(page);
  await expect(disclosure).toBeVisible();
  expect(await requestCount(page)).toBe(0);
  expect(await allDictionaryCalls(page)).toHaveLength(0);
});


test('closing after bounded grounding wait prevents a delayed Cambridge failure from starting a fallback GET', async ({ page }) => {
  await setup(page, { cambridgeDelay: 1400, config: { ...MANUAL_CONFIG, showPhonetic: false }, beforeInject: async page => {
    const now = new Date('2026-10-27T00:00:00Z');
    await page.clock.install({ time: new Date(now.getTime() - 60_000) });
    await page.clock.pauseAt(now);
  } });
  await selectText(page, 'paradigm');
  await page.getByRole('button', { name: '查询选中的 paradigm', exact: true }).tap();
  await expect.poll(() => page.evaluate(() => window.__pronunciationMock.cambridgeRequests.length)).toBe(1);
  // Cross the 700 ms grounding bound and finish the 25 ms AI fixture, while
  // keeping the delayed dictionary failure pending until after dismissal.
  await page.clock.runFor(750);
  await expect(dialog(page).locator('.entry-definition')).toBeVisible();
  expect(await requestCount(page)).toBe(1);
  expect(await dictionaryCalls(page)).toHaveLength(0);
  expect(await page.evaluate(() => window.__pronunciationMock.cambridgeRequests[0].completed)).toBe(false);
  await close(page);
  await expect(dialog(page)).toBeHidden();
  await page.clock.runFor(700);
  await expect.poll(() => page.evaluate(() => window.__pronunciationMock.cambridgeRequests[0]?.completed)).toBe(true);
  expect(await allDictionaryCalls(page)).toHaveLength(1);
  expect(await dictionaryCalls(page)).toHaveLength(0);
  expect(await requestCount(page)).toBe(1);
});


test('a cached contextual meaning offers an explicit sourced dictionary lookup and restores its open view locally', async ({ page }) => {
  const config = { ...MANUAL_CONFIG, showPhonetic: false };
  const html = '<div class="dictionary" data-id="cald4"><div class="entry-body__el">'
    + '<div class="pos-header dpos-h"><span class="hw dhw">paradigm</span><span class="pos dpos">noun</span>'
    + '<span class="us dpron-i"><span class="region dreg">us</span><span class="ipa">ˈper.ə.daɪm</span></span></div>'
    + '<div class="def ddef_d">A typical example or pattern.</div></div></div>';
  await setup(page, { config, cambridge: { paradigm: html } });
  await lookup(page);
  await close(page);
  // Reload the fixture with the contextual result retained but no lexical/IPA snapshot.
  await setup(page, { config, cambridge: { paradigm: html }, beforeInject: async currentPage => {
    await currentPage.evaluate(async () => {
      await window.GM.setValue('xenglish.dictionary.v1', null);
      await window.GM.setValue('xenglish.pronunciation.v1', null);
    });
  } });
  await lookup(page);
  const disclosure = dialog(page).locator('.dictionary-reference');
  await expect(disclosure.locator('summary')).toHaveText('词典义');
  await expect(disclosure).not.toHaveAttribute('open', '');
  expect(await requestCount(page)).toBe(0);
  expect(await allDictionaryCalls(page)).toHaveLength(0);
  await disclosure.locator('summary').tap();
  await expect(disclosure).toContainText('A typical example or pattern.');
  await expect(disclosure.locator('.dictionary-pos')).toHaveText('n.');
  await expect(disclosure.getByRole('link', { name: 'Cambridge Dictionary', exact: true })).toHaveAttribute('href', 'https://dictionary.cambridge.org/dictionary/english/paradigm');
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  const calls = await allDictionaryCalls(page);
  expect(calls).toHaveLength(1);
  expect(calls[0].url).toBe('https://dictionary.cambridge.org/dictionary/english/paradigm');
  expect(calls[0].data).toBeUndefined();
  expect(calls[0].headers.Authorization).toBeUndefined();
  await disclosure.locator('summary').tap();
  await disclosure.locator('summary').tap();
  await expect(disclosure).toContainText('A typical example or pattern.');
  await dialog(page).getByRole('button', { name: '设置', exact: true }).click();
  await dialog(page).getByRole('button', { name: '取消', exact: true }).click();
  await expect(disclosure).toHaveAttribute('open', '');
  await expect(disclosure).toContainText('A typical example or pattern.');
  expect(await requestCount(page)).toBe(0);
  expect(await allDictionaryCalls(page)).toHaveLength(1);
});

test('collapsing an explicit dictionary lookup retires its delayed provider fallback', async ({ page }) => {
  const config = { ...MANUAL_CONFIG, showPhonetic: false };
  await setup(page, { config });
  await lookup(page);
  await close(page);
  await setup(page, { config, cambridgeDelay: 1400, beforeInject: async currentPage => {
    await currentPage.evaluate(async () => {
      await window.GM.setValue('xenglish.dictionary.v1', null);
      await window.GM.setValue('xenglish.pronunciation.v1', null);
    });
  } });
  await lookup(page);
  expect(await allDictionaryCalls(page)).toHaveLength(0);
  const disclosure = dialog(page).locator('.dictionary-reference');
  await disclosure.locator('summary').tap();
  await expect.poll(async () => (await allDictionaryCalls(page)).length).toBe(1);
  await disclosure.locator('summary').tap();
  await expect(disclosure).not.toHaveAttribute('open', '');
  await expect.poll(() => page.evaluate(() => window.__pronunciationMock.cambridgeRequests[0]?.completed)).toBe(true);
  expect(await dictionaryCalls(page)).toHaveLength(0);
  expect(await requestCount(page)).toBe(0);
});

test('a failed explicit dictionary lookup retries Cambridge senses without another AI request', async ({ page }) => {
  const config = { ...MANUAL_CONFIG, showPhonetic: false };
  await setup(page, { config });
  await lookup(page);
  await close(page);
  await setup(page, { config, beforeInject: async currentPage => {
    await currentPage.evaluate(async () => {
      await window.GM.setValue('xenglish.dictionary.v1', null);
      await window.GM.setValue('xenglish.pronunciation.v1', null);
    });
  } });
  await lookup(page);
  const disclosure = dialog(page).locator('.dictionary-reference');
  await disclosure.locator('summary').tap();
  const retry = disclosure.locator('.dictionary-retry');
  await expect(retry).toBeVisible();
  expect(await allDictionaryCalls(page)).toHaveLength(2);
  await page.evaluate(() => window.__pronunciationMock.setCambridge('paradigm',
    '<div class="dictionary" data-id="cald4"><div class="entry-body__el">'
    + '<div class="pos-header dpos-h"><span class="hw dhw">paradigm</span><span class="pos dpos">noun</span>'
    + '<span class="us dpron-i"><span class="region dreg">us</span><span class="ipa">ˈper.ə.daɪm</span></span></div>'
    + '<div class="pr dsense dsense-noh"><div class="sense-body dsense_b"><div class="def-block ddef_block">'
    + '<div class="ddef_h"><div class="def ddef_d">A model or typical example.</div></div></div></div></div></div></div>'));
  await retry.tap();
  await expect(disclosure).toContainText('A model or typical example.');
  await expect(disclosure.getByRole('link', { name: 'Cambridge Dictionary', exact: true })).toHaveAttribute('href', 'https://dictionary.cambridge.org/dictionary/english/paradigm');
  await expect(retry).toHaveCount(0);
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  expect(await allDictionaryCalls(page)).toHaveLength(3);
  expect(await requestCount(page)).toBe(0);
});
