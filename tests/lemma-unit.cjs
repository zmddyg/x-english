const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '..', 'x-english.user.js'), 'utf8');
const wordSource = source.slice(source.indexOf('  function pronunciationWord('), source.indexOf('  function dictionaryIpa('));
const lemmaSource = source.slice(source.indexOf('  const SAVED_IRREGULAR_NOUNS ='), source.indexOf('  function savedDefinition('));
const lookupSource = source.slice(source.indexOf('  async function lookupSavedLemma('), source.indexOf('  const PROFILES ='));

function harness(records = {}, onLookup) {
  const requests = [], pronunciationCache = new Map(Object.entries(records));
  const sandbox = { pronunciationCache, async lookupPronunciation(word, part) {
    requests.push({ word, part });
    pronunciationCache.set(word, records[word] || { status: 'missing', variants: [], expiresAt: Date.now() + 60000 });
    if (onLookup) onLookup(word);
  } };
  vm.runInNewContext(`${wordSource}\n${lemmaSource}\n${lookupSource}
    this.api = { savedLemma, savedLemmaCandidates, savedLemmaNeedsLookup, savedResultLemma, lookupSavedLemma };`, sandbox);
  return { ...sandbox.api, requests };
}
const api = harness();

test('regular plurals and verb inflections normalize only a related proposal', () => {
  for (const [surface, base, part] of [
    ['dogs', 'dog', 'noun'], ['businesses', 'business', 'noun'], ['constructors', 'constructor', 'noun'], ['studies', 'study', 'noun'], ['boxes', 'box', 'noun'],
    ['goes', 'go', 'verb'], ['watches', 'watch', 'verb'], ['studied', 'study', 'verb'], ['running', 'run', 'verb'],
    ['making', 'make', 'verb'], ['lying', 'lie', 'verb'], ['panicking', 'panic', 'verb'], ['referred', 'refer', 'verb'],
    ['travelling', 'travel', 'verb'], ['visited', 'visit', 'verb'], ['opened', 'open', 'verb'], ['opening', 'open', 'verb'],
    ['acquitted', 'acquit', 'verb'], ['acquitting', 'acquit', 'verb'], ['signalled', 'signal', 'verb'], ['fuelling', 'fuel', 'verb'],
    ['scrapped', 'scrap', 'verb'], ['happier', 'happy', 'adjective'],
  ]) assert.equal(api.savedLemma(base, surface, part), base, surface);
});

test('spelling families agree between inflection validation and candidate generation', () => {
  for (const [base, forms] of [
    ['quip', ['quipped', 'quipping']], ['quiz', ['quizzed', 'quizzing', 'quizzes']],
    ['squat', ['squatted', 'squatting']], ['equip', ['equipped', 'equipping']],
    ['plan', ['planned', 'planning']], ['hop', ['hopped', 'hopping']],
    ['study', ['studied', 'studying']], ['acquire', ['acquired']], ['quiet', ['quieted']],
    ['remit', ['remitted', 'remitting']], ['worship', ['worshipped', 'worshiped']], ['benefit', ['benefited', 'benefitted']],
  ]) {
    for (const surface of forms) {
      assert.equal(api.savedLemma(base, surface, 'verb'), base, surface);
      assert.ok(api.savedLemmaCandidates(surface, 'verb').includes(base), surface);
    }
  }
  assert.equal(api.savedLemma('quiz', 'quizzes', 'noun'), 'quiz');
  assert.ok(api.savedLemmaCandidates('quizzes', 'noun').includes('quiz'));
  for (const [base, invalid] of [['acquire', 'acquirred'], ['quiet', 'quietted']]) {
    assert.equal(api.savedLemma(base, invalid, 'verb'), '', invalid);
    assert.ok(!api.savedLemmaCandidates(invalid, 'verb').includes(base), invalid);
  }
});

test('irregular nouns and verbs retain the original contextual category', () => {
  for (const [surface, base, part] of [
    ['children', 'child', 'noun'], ['mice', 'mouse', 'noun'], ['analyses', 'analysis', 'noun'], ['criteria', 'criterion', 'noun'],
    ['went', 'go', 'verb'], ['written', 'write', 'verb'], ['has', 'have', 'verb'], ['was', 'be', 'verb'], ['bought', 'buy', 'verb'],
  ]) assert.equal(api.savedLemma(base, surface, part), base, surface);
  assert.equal(api.savedLemma('write', 'written', 'adjective'), '');
  assert.equal(api.savedLemma('written', 'written', 'adjective'), 'written');
  assert.equal(api.savedLemma('interest', 'interesting', 'adjective'), '');
  assert.equal(api.savedLemma('interesting', 'interesting', 'adjective'), 'interesting');
  assert.equal(api.savedLemma('run', 'running', 'noun'), '');
});

test('base nouns, invariant forms, phrases and unknown POS are not blindly stemmed', () => {
  for (const [surface, invalid] of [['news', 'new'], ['series', 'serie'], ['species', 'specie'], ['business', 'busines']]) {
    assert.equal(api.savedLemma(invalid, surface, 'noun'), '', surface);
    assert.equal(api.savedLemma(surface, surface, 'noun'), surface);
  }
  assert.equal(api.savedLemma('go', 'going'), '');
  assert.equal(api.savedLemma('carry out', 'carried out', 'phrasal_verb'), '');
  assert.equal(api.savedLemma('dog', 'cats', 'noun'), '');
  assert.equal(api.savedLemma('<dog>', 'dogs', 'noun'), '');
  assert.equal(api.savedLemma('usa', 'USA', 'noun'), '');
  assert.equal(api.savedLemma('Dog', 'Dogs', 'noun'), 'dog');
});

test('candidates retain ambiguity rather than choosing the first spelling', () => {
  const axes = [...api.savedLemmaCandidates('axes', 'noun')];
  assert.ok(axes.includes('axis'));
  assert.ok(axes.includes('axe'));
  assert.ok(api.savedLemmaCandidates('running', 'verb').includes('run'));
  assert.deepEqual([...api.savedLemmaCandidates('interesting', 'adjective')], []);
  assert.deepEqual([...api.savedLemmaCandidates('news', 'noun')], []);
  for (const term of ['running', 'referred', 'panicking', 'studies', 'axes']) {
    assert.ok(api.savedLemmaCandidates(term, 'verb').length <= 4);
  }
});

test('legacy completion trusts unique contextual dictionary relationships', async () => {
  const checked = harness({ written: { status: 'found', variants: [], lemmas: [
    { lemma: 'write', partOfSpeech: 'verb' }, { lemma: 'written', partOfSpeech: 'adjective' },
  ] } });
  assert.equal(await checked.lookupSavedLemma('written', 'verb'), 'write');
  assert.equal(await checked.lookupSavedLemma('written', 'adjective'), 'written');
  assert.deepEqual(checked.requests.map(value => value.word), ['written', 'written']);
});

test('legacy completion rejects ambiguous dictionary plural relationships', async () => {
  const checked = harness({ axes: { status: 'found', variants: [], lemmas: [
    { lemma: 'axis', partOfSpeech: 'noun' }, { lemma: 'axe', partOfSpeech: 'noun' },
  ] } });
  assert.equal(await checked.lookupSavedLemma('axes', 'noun'), '');
  assert.equal(checked.requests.length, 1);
});

test('legacy candidate lookup verifies a compatible dictionary POS without AI', async () => {
  const checked = harness({
    running: { status: 'found', variants: [{ partsOfSpeech: ['noun', 'adjective'] }] },
    run: { status: 'found', variants: [{ partsOfSpeech: ['noun', 'verb'] }] },
  });
  assert.equal(await checked.lookupSavedLemma('running', 'verb'), 'run');
  assert.ok(checked.requests.length <= 5);
});

test('a possible surface headword remains an ambiguity rather than a guessed conversion', async () => {
  const checked = harness({
    saw: { status: 'found', variants: [{ partsOfSpeech: ['verb'] }] },
    see: { status: 'found', variants: [{ partsOfSpeech: ['verb'] }] },
  });
  assert.equal(await checked.lookupSavedLemma('saw', 'verb'), '');
});

test('cached evidence repairs omitted or surface-equal proposals without treating failed alternatives as absent', async () => {
  const expiresAt = Date.now() + 60000;
  const checked = harness({ quipped: { status: 'missing', variants: [], expiresAt,
    lemmas: [{ lemma: 'quip', partOfSpeech: 'verb' }] } });
  for (const lemma of ['', 'quipped']) assert.equal(checked.savedResultLemma({ certainty: 'clear', partOfSpeech: 'verb', lemma }, 'quipped'), 'quip');
  const ambiguous = harness({
    axes: { status: 'missing', variants: [], expiresAt },
    axis: { status: 'found', variants: [{ partsOfSpeech: ['noun'] }], expiresAt },
    axe: { status: 'temporary', variants: [], expiresAt },
    ax: { status: 'missing', variants: [], expiresAt },
  });
  assert.equal(ambiguous.savedResultLemma({ certainty: 'clear', partOfSpeech: 'noun' }, 'axes'), '');
  assert.equal(await ambiguous.lookupSavedLemma('axes', 'noun'), '');
  assert.equal(checked.requests.length, 0);
});

test('leaving the view stops starting candidate requests and discards late results', async () => {
  let active = true;
  const checked = harness({}, () => { active = false; });
  assert.equal(await checked.lookupSavedLemma('running', 'verb', { valid: () => active }), '');
  assert.equal(checked.requests.length, 1);
  assert.equal(await checked.lookupSavedLemma('running', 'verb', { valid: () => false }), '');
  assert.equal(checked.requests.length, 1);
});

test('completion eligibility is local and does not repeatedly offer checked ambiguous forms', () => {
  const future = Date.now() + 60000;
  const checked = harness({
    axes: { expiresAt: future, status: 'found', variants: [], lemmas: [
      { lemma: 'axis', partOfSpeech: 'noun' }, { lemma: 'axe', partOfSpeech: 'noun' },
    ] },
    dogs: { expiresAt: future, status: 'found', variants: [], lemmas: [{ lemma: 'dog', partOfSpeech: 'noun' }] },
    running: { expiresAt: future, status: 'found', variants: [], lemmas: [{ lemma: 'running', partOfSpeech: 'noun' }] },
  });
  assert.equal(checked.savedLemmaNeedsLookup('axes', 'noun'), false);
  assert.equal(checked.savedLemmaNeedsLookup('dogs', 'noun'), true);
  assert.equal(checked.savedLemmaNeedsLookup('running', 'noun'), false);
  assert.equal(checked.savedLemmaNeedsLookup('news', 'noun'), false);
  assert.equal(checked.savedLemmaNeedsLookup('obdurate', 'adjective'), false);
  assert.equal(checked.requests.length, 0);
});

test('optional persisted dictionary relationships reject unrelated or wrong-category lemmas', () => {
  const partSource = source.slice(source.indexOf('  const PARTS_OF_SPEECH ='), source.indexOf('  // Exact forms independently checked'));
  const ipaSource = source.slice(source.indexOf('  function dictionaryIpa('), source.indexOf('  function pronunciationRegion('));
  const cacheSource = source.slice(source.indexOf('  function pronunciationCacheRecord('), source.indexOf('  function pronunciationStorage('));
  const ttlSource = source.slice(source.indexOf('  const PRONUNCIATION_TTL ='), source.indexOf('  const PRONUNCIATION_BASE ='));
  const sandbox = {};
  vm.runInNewContext(`${partSource}\n${ttlSource}\n${wordSource}\n${ipaSource}\n${lemmaSource}\n${cacheSource}
    this.check = pronunciationCacheRecord;`, sandbox);
  const now = Date.now();
  const value = { word: 'dogs', checkedAt: now, expiresAt: now + 60000, status: 'found', provider: 'cambridge',
    variants: [{ phonetic: '/dɑɡz/', dialect: 'US', partsOfSpeech: ['noun'] }],
    lemmas: [{ lemma: 'dog', partOfSpeech: 'noun' }] };
  assert.equal(sandbox.check(value).lemmas[0].lemma, 'dog');
  assert.equal(sandbox.check({ ...value, lemmas: [{ lemma: 'cat', partOfSpeech: 'noun' }] }), null);
  assert.equal(sandbox.check({ ...value, lemmas: [{ lemma: 'dog', partOfSpeech: 'adjective' }] }), null);
  assert.equal(sandbox.check({ ...value, lemmas: [{ lemma: 'dog', partOfSpeech: 'unknown' }] }), null);
});
