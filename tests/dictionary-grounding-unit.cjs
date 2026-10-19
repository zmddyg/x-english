// Mock-only lexical trust boundary and shared dictionary transport checks.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const source = fs.readFileSync(require('node:path').join(__dirname, '..', 'x-english.user.js'), 'utf8');
const slice = source.slice(source.indexOf('  const PARTS_OF_SPEECH ='), source.indexOf('  const PROFILES ='));
const tick = () => new Promise(resolve => setImmediate(resolve));
function harness(initial = {}, cambridge = null) {
  const requests = [], writes = [];
  const sandbox = { URL, TextEncoder, setTimeout, clearTimeout, cambridge,
    document: { createElement() { throw new Error('HTML parsing is checked in browser specs'); } },
    GM: { getValue: async key => initial[key] || null, setValue: async (key, value) => writes.push({ key, value }),
      xmlHttpRequest: settings => { requests.push(settings); return { abort() {} }; } } };
  vm.runInNewContext(`${slice}
    if (cambridge) {
      const extractSenses = dictionarySenses;
      dictionarySenses = (word, provider, value) => provider === 'cambridge' ? cambridge.senses : extractSenses(word, provider, value);
      cambridgePronunciationVariants = () => cambridge.variants;
      cambridgeLemmaEvidence = () => cambridge.lemmas || [];
    }
    this.api = { dictionarySenses, dictionaryRecord, lookupDictionaryReference, boundedDictionaryReference, lookupPronunciation, pronunciationReady };`, sandbox);
  return { ...sandbox.api, requests, writes };
}
const entry = (word = 'bank') => [{ word, phonetics: [{ text: '/bæŋk/' }], meanings: [
  { partOfSpeech: 'noun', definitions: [{ definition: 'An institution holding money.' }, { definition: 'Land beside a river.' }] },
  { partOfSpeech: 'verb', definitions: [{ definition: 'To tilt while turning.' }] },
] }];
test('exact-headword references retain multiple senses and POS, reject redirects and malformed definitions', () => {
  const h = harness();
  const senses = h.dictionarySenses('bank', 'dictionaryapi', entry());
  assert.equal(senses.length, 3); assert.equal(senses[2].partOfSpeech, 'verb');
  assert.equal(h.dictionarySenses('banks', 'dictionaryapi', entry()).length, 0);
  assert.equal(h.dictionarySenses('bank', 'dictionaryapi', [...entry(), ...entry('shore')]).length, 0);
  const data = entry(); data[0].meanings[0].definitions = [{ definition: 'x'.repeat(361) }, { definition: {} }];
  assert.equal(h.dictionarySenses('bank', 'dictionaryapi', data).length, 1);
});
test('new lexical lookup shares exact GET chain with pronunciation, caches references separately without inference', async () => {
  const h = harness();
  const reference = h.lookupDictionaryReference('bank'); const ipa = h.lookupPronunciation('bank');
  await tick(); assert.equal(h.requests.length, 1);
  h.requests[0].onload({ status: 404 }); await tick(); assert.equal(h.requests.length, 2);
  h.requests[1].onload({ status: 200, responseText: JSON.stringify(entry()) });
  assert.equal((await reference).senses.length, 3); assert.equal((await ipa).phonetic, '/bæŋk/');
  await tick();
  assert.ok(h.writes.some(item => item.key === 'xenglish.dictionary.v1'));
  assert.ok(h.writes.some(item => item.key === 'xenglish.pronunciation.v1'));
  await h.lookupDictionaryReference('bank'); assert.equal(h.requests.length, 2);
  for (const request of h.requests) { assert.equal(request.method, 'GET'); assert.equal(request.data, undefined); assert.equal(request.headers.Authorization, undefined); }
});
test('local lexical cache hit and invalid consumer start no network; malformed cache cannot supply evidence', async () => {
  const now = Date.now();
  const record = { word: 'bank', provider: 'dictionaryapi', checkedAt: now, expiresAt: now + 10000,
    senses: [{ partOfSpeech: 'noun', definition: 'Land beside a river.' }] };
  const h = harness({ 'xenglish.dictionary.v1': { version: 1, entries: [record] } });
  assert.equal((await h.lookupDictionaryReference('bank')).senses.length, 1);
  assert.equal(await h.lookupDictionaryReference('river', () => false), null);
  assert.equal(h.requests.length, 0);
  assert.equal(h.dictionaryRecord({ ...record, senses: [{ partOfSpeech: 'invented', definition: 'bad' }] }), null);
});
test('temporary dictionary failures back off, and cancellation during storage waits prevents a GET', async () => {
  const h = harness(); let valid = true;
  const cancelled = h.lookupDictionaryReference('bank', () => valid); valid = false;
  assert.equal(await cancelled, null); assert.equal(h.requests.length, 0);
  const first = h.lookupDictionaryReference('bank'); await tick();
  h.requests[0].onerror(); await tick(); h.requests[1].onerror();
  assert.equal(await first, null);
  assert.equal(await h.lookupDictionaryReference('bank'), null); assert.equal(h.requests.length, 2);
});


test('a live shared IPA consumer preserves fallback after the contextual reference retires', async () => {
  const h = harness(); let valid = true;
  const reference = h.lookupDictionaryReference('bank', () => valid);
  const ipa = h.lookupPronunciation('bank');
  await tick(); valid = false;
  h.requests[0].onload({ status: 404 }); await tick();
  assert.equal(h.requests.length, 2);
  h.requests[1].onload({ status: 200, responseText: JSON.stringify(entry()) });
  assert.equal(await reference, null); assert.equal((await ipa).phonetic, '/bæŋk/');
});


test('lexical fallback fills absent Cambridge senses while preserving its independent verified reading', async () => {
  // Stub only detached HTML extraction; exercise real shared transport and caches.
  const h = harness({}, { senses: [], variants: [
    { phonetic: '/bæŋk/', dialect: 'UK', partsOfSpeech: ['noun'] },
  ] });
  const reference = h.lookupDictionaryReference('bank');
  const ipa = h.lookupPronunciation('bank');
  await tick();
  h.requests[0].onload({ status: 200, responseText: '<verified-cambridge-fixture>' });
  await tick(); assert.equal(h.requests.length, 2);
  const fallback = entry(); fallback[0].phonetics = [{ text: '/different/' }];
  h.requests[1].onload({ status: 200, responseText: JSON.stringify(fallback) });
  assert.equal((await reference).provider, 'dictionaryapi');
  assert.equal((await h.lookupDictionaryReference('bank')).senses.length, 3);
  const reading = await ipa;
  assert.equal(reading.phonetic, '/bæŋk/');
  assert.equal(reading.source, 'Cambridge Dictionary');
  assert.equal(reading.dialect, 'UK');
  assert.equal(h.requests.length, 2);
});
