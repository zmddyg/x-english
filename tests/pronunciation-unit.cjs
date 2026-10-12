// Exercise the production trust boundary, provider chain and persistent cache.
// All transports are mocked; these tests consume no inference or live services.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '..', 'x-english.user.js'), 'utf8');
const dictionarySource = source.slice(source.indexOf('  const PARTS_OF_SPEECH ='), source.indexOf('  const PROFILES ='));
const pronunciationSource = source.slice(source.indexOf('  function validText('), source.indexOf('  function validateResult('));
const NOW = Date.parse('2026-10-12T12:00:00Z');
const DAY = 24 * 60 * 60 * 1000;
const clone = value => JSON.parse(JSON.stringify(value));
const tick = () => new Promise(resolve => setImmediate(resolve));

function harness(initial = null, options = {}) {
  let now = NOW, timerSequence = 0;
  const timers = new Map(), requests = [], writes = [], reads = [];
  let persisted = clone(initial), writeFailure = Boolean(options.writeFailure);
  class ClockDate extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  }
  const sandbox = {
    URL, TextEncoder, Date: ClockDate,
    document: { createElement() { throw new Error('Use browser tests for inert Cambridge HTML parsing.'); } },
    setTimeout(callback, delay = 0) {
      const id = ++timerSequence; timers.set(id, { callback, deadline: now + delay }); return id;
    },
    clearTimeout: id => timers.delete(id),
    GM: {
      getValue(key) {
        reads.push(key);
        if (options.readFailure) return Promise.reject(new Error('PRIVATE_READ_DETAIL'));
        if (options.hangingRead) return new Promise(() => {});
        return Promise.resolve(clone(persisted));
      },
      setValue(key, value) {
        writes.push({ key, value: clone(value) });
        if (writeFailure) return Promise.reject(new Error('PRIVATE_WRITE_DETAIL'));
        persisted = clone(value); return Promise.resolve();
      },
      xmlHttpRequest(settings) {
        let resolve;
        const promise = new Promise(value => { resolve = value; });
        const request = { settings, aborted: false, complete(response) { settings.onload(response); resolve(response); } };
        requests.push(request);
        const handle = { abort() { request.aborted = true; settings.onabort(); } };
        if (options.promiseTransport) handle.then = promise.then.bind(promise);
        return handle;
      },
    },
  };
  vm.runInNewContext(`${dictionarySource}\n${pronunciationSource}
    this.api = { pronunciationReady, pronunciationWord, pronunciation, dictionaryPronunciation, lookupPronunciation,
      pronunciationVariants, pronunciationCacheRecord, dictionaryIpa, pronunciationRegion,
      cacheSize:()=>pronunciationCache.size, pendingSize:()=>pronunciationPending.size };
  `, sandbox);
  return {
    ...sandbox.api, requests, writes, reads,
    persisted: () => clone(persisted), failWrites: value => { writeFailure = value; },
    advance(milliseconds) {
      now += milliseconds;
      for (const [id, timer] of timers) {
        if (timer.deadline > now) continue;
        timers.delete(id); timer.callback();
      }
    },
    finish(index, response) { requests[index].complete(response); },
  };
}

function entry(word = 'contrition', phonetic = '/kənˈtrɪʃ.ən/', audio = 'https://audio.example/contrition-us.mp3', part = 'noun') {
  return { word, phonetics: [{ text: phonetic, audio }], meanings: [{ partOfSpeech: part, definitions: [] }] };
}
const response = body => ({ status: 200, responseText: JSON.stringify(body) });
function cached(word = 'contrition', phonetic = '/kənˈtrɪʃ.ən/', extras = {}) {
  return { word, checkedAt: NOW - 1000, expiresAt: NOW - 1000 + 180 * DAY, status: 'found', provider: 'dictionaryapi',
    variants: [{ phonetic, dialect: 'US', partsOfSpeech: ['noun'] }], ...extras };
}
async function openApiFallback(h, term = 'contrition', part = 'noun') {
  const result = h.lookupPronunciation(term, part);
  await tick(); assert.equal(h.requests.length, 1);
  h.finish(0, { status: 522, responseText: '' });
  await tick(); assert.equal(h.requests.length, 2);
  return { result };
}

test('manual exact-form corrections ignore even contradictory AI values and work offline', async () => {
  const h = harness(); await h.pronunciationReady;
  assert.equal(h.pronunciation('/suːf/', 'spoof'), '/spuːf/');
  assert.equal(h.pronunciation('/ˈperɪfərəl/', 'peripheral'), '/pəˈrɪf.ɚ.əl/');
  assert.equal(h.pronunciation('/pəˈrɪf.ɚ.əl/', 'Peripheral'), '/pəˈrɪf.ɚ.əl/');
  const result = await h.lookupPronunciation('peripheral', 'adjective');
  assert.equal(result.source, 'Cambridge Dictionary'); assert.equal(result.dialect, 'US');
  assert.equal(result.url, 'https://dictionary.cambridge.org/dictionary/english/peripheral');
  assert.equal(h.requests.length, 0); assert.equal(h.writes.length, 0);
});

test('unverified AI and old cache IPA are ignored even if their formatting is valid', async () => {
  const h = harness(); await h.pronunciationReady;
  assert.equal(h.pronunciation('/kənˈtrɪʃ.ən/', 'contrition'), '');
  assert.equal(h.pronunciation('/fake/', 'invented'), '');
  assert.equal(h.dictionaryPronunciation('contrition'), null);
  assert.equal(h.requests.length, 0);
});

test('word eligibility never derives a lemma or allows a phrase, URL, number or paragraph', async () => {
  const h = harness(); await h.pronunciationReady;
  for (const word of ['ahead of the curve', 'https://example.test', 'word\nparagraph', '  spoof ', 'COVID-19', '', 'a'.repeat(81)]) {
    assert.equal(h.pronunciationWord(word), ''); assert.equal(await h.lookupPronunciation(word), null);
  }
  assert.equal(h.pronunciationWord('spoofed'), 'spoofed');
  assert.equal(h.pronunciation('/spuːf/', 'spoofed'), '');
  assert.equal(h.pronunciationWord('co-operate'), 'co-operate');
  assert.equal(h.requests.length, 0);
});

test('all-capital acronyms never borrow the lowercase word pronunciation or send dictionary requests', async () => {
  const h = harness({ version: 1, entries: [cached('us', '/ʌs/', {
    variants: [{ phonetic: '/ʌs/', dialect: 'US', partsOfSpeech: ['pronoun'] }],
  })] }); await h.pronunciationReady;
  assert.equal(h.dictionaryPronunciation('us', 'pronoun').phonetic, '/ʌs/');
  for (const acronym of ['US', 'AI', 'NASA', 'IPA', 'PERIPHERAL']) {
    assert.equal(h.pronunciationWord(acronym), '');
    assert.equal(h.pronunciation('/fake/', acronym), '');
    assert.equal(await h.lookupPronunciation(acronym), null);
  }
  assert.equal(h.requests.length, 0);
});

test('cache read is local, bounded and never requires inference or provider credentials', async () => {
  const h = harness(null, { hangingRead: true });
  await tick(); h.advance(2500); await h.pronunciationReady;
  assert.deepEqual(h.reads, ['xenglish.pronunciation.v1']);
  assert.equal(h.requests.length, 0); assert.equal(h.cacheSize(), 0);
});

test('verified dictionary cache is reusable offline with explicit source and dialect', async () => {
  const h = harness({ version: 1, entries: [cached()] }); await h.pronunciationReady;
  assert.equal(h.pronunciation('/fake/', 'contrition'), '/kənˈtrɪʃ.ən/');
  const result = await h.lookupPronunciation('contrition', 'noun');
  assert.equal(result.source, 'Free Dictionary API'); assert.equal(result.dialect, 'US');
  assert.equal(h.requests.length, 0); assert.equal(h.writes.length, 0);
});

test('Cambridge cache retains exact provider attribution rather than an API or AI label', async () => {
  const h = harness({ version: 1, entries: [cached('contrition', '/kənˈtrɪʃ.ən/', { provider: 'cambridge' })] }); await h.pronunciationReady;
  const result = h.dictionaryPronunciation('contrition', 'noun');
  assert.equal(result.source, 'Cambridge Dictionary');
  assert.equal(result.url, 'https://dictionary.cambridge.org/dictionary/english/contrition');
});

for (const [label, mutation] of [
  ['unknown provider', record => { record.provider = 'model'; }],
  ['non-exact word', record => { record.word = 'Contrition'; }],
  ['expired', record => { record.expiresAt = NOW - 1; }],
  ['invalid IPA shape', record => { record.variants[0].phonetic = 'kuhn-TRISH-uhn'; }],
  ['bad dialect', record => { record.variants[0].dialect = 'probably-US'; }],
  ['coerced POS', record => { record.variants[0].partsOfSpeech = [['noun']]; }],
  ['excessive TTL', record => { record.expiresAt += DAY; }],
]) {
  test(`invalid dictionary cache ${label} is discarded without trusting AI instead`, async () => {
    const record = cached(); mutation(record);
    const h = harness({ version: 1, entries: [record] }); await h.pronunciationReady;
    assert.equal(h.pronunciation('/fake/', 'contrition'), ''); assert.equal(h.cacheSize(), 0);
    assert.equal(h.requests.length, 0);
  });
}

test('exact word GET chain sends no auth, context, task or request body and persists metadata separately', async () => {
  const h = harness(); await h.pronunciationReady;
  const { result } = await openApiFallback(h);
  assert.equal(h.requests[0].settings.method, 'GET');
  assert.equal(h.requests[0].settings.url, 'https://dictionary.cambridge.org/dictionary/english/contrition');
  assert.equal(h.requests[1].settings.url, 'https://api.dictionaryapi.dev/api/v2/entries/en/contrition');
  for (const request of h.requests) {
    assert.equal(request.settings.data, undefined); assert.equal(request.settings.timeout, 3000);
    assert.equal(Object.hasOwn(request.settings.headers, 'Authorization'), false);
    assert.deepEqual(Object.keys(request.settings.headers), ['Accept']);
  }
  h.finish(1, response([entry()]));
  const metadata = await result; await tick();
  assert.equal(metadata.phonetic, '/kənˈtrɪʃ.ən/'); assert.equal(metadata.dialect, 'US');
  assert.equal(h.writes[0].key, 'xenglish.pronunciation.v1');
  assert.equal(h.persisted().entries[0].provider, 'dictionaryapi');
});

test('simultaneous requests for one exact form share one provider chain', async () => {
  const h = harness(); await h.pronunciationReady;
  const one = h.lookupPronunciation('contrition', 'noun'), two = h.lookupPronunciation('Contrition', 'noun');
  await tick(); assert.equal(h.requests.length, 1); assert.equal(h.pendingSize(), 1);
  h.finish(0, { status: 503, responseText: '' }); await tick();
  assert.equal(h.requests.length, 2);
  h.finish(1, response([entry()]));
  assert.equal((await one).phonetic, (await two).phonetic);
  assert.equal(h.pendingSize(), 0); await h.lookupPronunciation('contrition', 'noun');
  assert.equal(h.requests.length, 2);
});

test('callback plus Promise transport settles once without duplicate cache writes', async () => {
  const h = harness(null, { promiseTransport: true }); await h.pronunciationReady;
  const { result } = await openApiFallback(h);
  h.finish(1, response([entry()])); await result; await tick();
  assert.equal(h.writes.length, 1); assert.equal(h.pendingSize(), 0);
});

test('wrong surface word cannot borrow a lemma pronunciation or trust model IPA', async () => {
  const h = harness(); await h.pronunciationReady;
  const { result } = await openApiFallback(h, 'spoofed', 'verb');
  h.finish(1, response([entry('spoof', '/spuːf/', '', 'verb')]));
  assert.equal(await result, null); assert.equal(h.pronunciation('/spuːf/', 'spoofed'), '');
  assert.equal(h.persisted().entries[0].status, 'temporary');
});

test('US selection uses only the paired region-tagged audio; unlabeled phonetics stay unlabeled', async () => {
  const h = harness(); await h.pronunciationReady;
  const variants = h.pronunciationVariants('record', [{ ...entry('record', '/ˈrek.ɔːd/', 'https://audio.example/record-uk.mp3'),
    phonetics: [
      { text: '/ˈrek.ɔːd/', audio: 'https://audio.example/record-uk.mp3' },
      { text: '/ˈrek.ɚd/', audio: 'https://audio.example/record-us.mp3' },
    ] }]);
  assert.equal(variants[0].dialect, 'UK'); assert.equal(variants[1].dialect, 'US');
  const h2 = harness({ version: 1, entries: [cached('record', '/ˈrek.ɚd/', { variants: clone(variants) })] }); await h2.pronunciationReady;
  assert.equal(h2.dictionaryPronunciation('record').phonetic, '/ˈrek.ɚd/');
  const unlabelled = harness({ version: 1, entries: [cached('contrition', '/kənˈtrɪʃ.ən/', {
    variants: [{ phonetic: '/kənˈtrɪʃ.ən/', dialect: '', partsOfSpeech: ['noun'] }],
  })] }); await unlabelled.pronunciationReady;
  assert.equal(unlabelled.dictionaryPronunciation('contrition').dialect, '');
});

test('audio region labels require an explicit token, not a matching substring or unsafe URL', async () => {
  const h = harness(); await h.pronunciationReady;
  assert.equal(h.pronunciationRegion('https://audio.example/En-us-word.ogg'), 'US');
  assert.equal(h.pronunciationRegion('https://audio.example/word_en_gb_1.mp3'), 'UK');
  assert.equal(h.pronunciationRegion('https://audio.example/useless.mp3'), '');
  assert.equal(h.pronunciationRegion('http://audio.example/word-us.mp3'), '');
  assert.equal(h.pronunciationRegion('https://SECRET@audio.example/word-us.mp3'), '');
});

test('distinct same-POS pronunciations are omitted rather than selecting the first', async () => {
  const variants = [
    { phonetic: '/riːd/', dialect: 'US', partsOfSpeech: ['verb'] },
    { phonetic: '/red/', dialect: 'US', partsOfSpeech: ['verb'] },
  ];
  const h = harness({ version: 1, entries: [cached('read', '/riːd/', { variants })] }); await h.pronunciationReady;
  assert.equal(h.dictionaryPronunciation('read'), null); assert.equal(h.dictionaryPronunciation('read', 'verb'), null);
  assert.equal(h.pronunciation('/riːd/', 'read', 'verb'), ''); assert.equal(h.requests.length, 0);
});

test('oversized phonetic lists are rejected instead of truncating away an ambiguous pronunciation', async () => {
  const h = harness(); await h.pronunciationReady;
  const value = entry('read', '/riːd/', '', 'verb');
  value.phonetics = Array.from({ length: 41 }, (_, index) => ({ text: index === 40 ? '/red/' : '/riːd/', audio: '' }));
  assert.equal(h.pronunciationVariants('read', [value]), null);
});

test('separate dictionary entries can distinguish noun and verb pronunciations by contextual POS', async () => {
  const variants = [
    { phonetic: '/ˈrek.ɚd/', dialect: 'US', partsOfSpeech: ['noun', 'adjective'] },
    { phonetic: '/rɪˈkɔːrd/', dialect: 'US', partsOfSpeech: ['verb'] },
  ];
  const h = harness({ version: 1, entries: [cached('record', '/ˈrek.ɚd/', { provider: 'cambridge', variants })] }); await h.pronunciationReady;
  assert.equal(h.dictionaryPronunciation('record'), null);
  assert.equal(h.dictionaryPronunciation('record', 'noun').phonetic, '/ˈrek.ɚd/');
  assert.equal(h.dictionaryPronunciation('record', 'verb').phonetic, '/rɪˈkɔːrd/');
  assert.equal(h.dictionaryPronunciation('record', 'adverb'), null);
});

test('successful ambiguous payload is cached without repeating requests or inventing an IPA', async () => {
  const h = harness(); await h.pronunciationReady;
  const { result } = await openApiFallback(h, 'read', 'verb');
  h.finish(1, response([{ ...entry('read', '/riːd/', '', 'verb'), phonetics: [{ text: '/riːd/', audio: '' }, { text: '/red/', audio: '' }] }]));
  assert.equal(await result, null);
  assert.equal(await h.lookupPronunciation('read', 'verb'), null); assert.equal(h.requests.length, 2);
  assert.equal(h.persisted().entries[0].status, 'found');
});

test('both missing providers cache absence for one day without generating model IPA', async () => {
  const h = harness(); await h.pronunciationReady;
  const waiting = h.lookupPronunciation('novelword'); await tick();
  h.finish(0, { status: 404, responseText: '' }); await tick();
  h.finish(1, { status: 404, responseText: '' }); assert.equal(await waiting, null); await tick();
  const record = h.persisted().entries[0];
  assert.equal(record.status, 'missing'); assert.equal(record.expiresAt - record.checkedAt, DAY);
  assert.equal(await h.lookupPronunciation('novelword'), null); assert.equal(h.requests.length, 2);
});

test('transient errors are cached briefly and a later explicit lookup can retry', async () => {
  const h = harness(); await h.pronunciationReady;
  const { result } = await openApiFallback(h);
  h.requests[1].settings.onerror(); assert.equal(await result, null); await tick();
  assert.equal(h.persisted().entries[0].expiresAt - h.persisted().entries[0].checkedAt, 5 * 60 * 1000);
  await h.lookupPronunciation('contrition'); assert.equal(h.requests.length, 2);
  h.advance(5 * 60 * 1000 + 1);
  const retry = h.lookupPronunciation('contrition'); await tick();
  assert.equal(h.requests.length, 3);
  h.finish(2, { status: 522, responseText: '' }); await tick();
  h.finish(3, response([entry()])); assert.equal((await retry).phonetic, '/kənˈtrɪʃ.ən/');
});

test('a stalled provider chain stops after six seconds, aborts each request and ignores late responses', async () => {
  const h = harness(); await h.pronunciationReady;
  const waiting = h.lookupPronunciation('contrition'); await tick();
  h.advance(3000); await tick(); assert.equal(h.requests[0].aborted, true); assert.equal(h.requests.length, 2);
  h.advance(3000); assert.equal(await waiting, null); assert.equal(h.requests[1].aborted, true);
  h.finish(1, response([entry()])); await tick();
  assert.equal(h.dictionaryPronunciation('contrition'), null); assert.equal(h.writes.length, 1);
});

test('write failure does not turn a verified in-memory pronunciation into model-generated content', async () => {
  const h = harness(null, { writeFailure: true }); await h.pronunciationReady;
  const { result } = await openApiFallback(h);
  h.finish(1, response([entry()])); assert.equal((await result).phonetic, '/kənˈtrɪʃ.ən/'); await tick();
  assert.equal(h.pronunciation('/wrong/', 'contrition'), '/kənˈtrɪʃ.ən/'); assert.equal(h.persisted(), null);
});

test('persistent dictionary cache keeps only 1000 recent exact forms and has no original context', async () => {
  const entries = Array.from({ length: 1000 }, (_, index) => cached(`word${String.fromCharCode(97 + index % 26)}${String.fromCharCode(97 + Math.floor(index / 26) % 26)}${String.fromCharCode(97 + Math.floor(index / 676))}`));
  const h = harness({ version: 1, entries }); await h.pronunciationReady;
  assert.equal(h.cacheSize(), 1000);
  const { result } = await openApiFallback(h); h.finish(1, response([entry()])); await result; await tick();
  assert.equal(h.cacheSize(), 1000); assert.equal(h.persisted().entries.length, 1000);
  const text = JSON.stringify(h.persisted());
  assert.equal(text.includes('apiKey'), false); assert.equal(text.includes('context'), false); assert.equal(text.includes('tweet'), false);
});
