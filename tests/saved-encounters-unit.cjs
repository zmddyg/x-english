const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require('node:path').join(__dirname, '..', 'x-english.user.js'), 'utf8');
const code = source.slice(source.indexOf('  // Local occurrence hints only:'), source.indexOf('  async function enrichSavedRecord('));
const plain = value => JSON.parse(JSON.stringify(value));
function harness(entries) {
  const state = { entries };
  const context = { savedState: state, MAX_TEXT: 10000, savedClone: plain,
    snapshotText: node => ({ text: node.text, leading: node.leading || 0, barriers: node.barriers || [], segments: node.segments || [] }),
    selectableSpan: (source, start, end, snapshot) => !snapshot.barriers.some(barrier => barrier.end > start + snapshot.leading && barrier.start < end + snapshot.leading) };
  vm.runInNewContext(code + '\nthis.api={savedEncounterMatches,savedEncounterRecords};', context);
  const node = { isConnected: true, text: '' };
  return { ...context.api, state, node, matches(text) { node.text = text; return plain(context.api.savedEncounterMatches({ node, text })); } };
}
function record(id, term, extra = {}) { return { id, term, context: 'Old ' + term, start: 4, end: 4 + term.length, createdAt: 1, updatedAt: 1, source: {}, ...extra }; }
test('exact forms, repeated positions, conservative case and complete phrases', () => {
  const api = harness([record('bank', 'bank'), record('phrase', 'bank on'), record('US', 'US'), record('Apple', 'Apple'), record('dogs', 'dogs', { lemma: 'dog' })]);
  const matches = api.matches('Bank on it; bank, banking bank-on US us Apple apple dog dogs doggy.');
  assert.deepEqual(matches.map(item => item.term), ['Bank on', 'bank', 'US', 'Apple', 'dog', 'dogs']);
  assert.equal(matches[0].start, 0);
  assert.equal(matches[1].start, 12);
  assert.equal(api.matches('bank bank').length, 2);
  assert.equal(api.matches('bank\t on')[0].term, 'bank\t on');
  assert.deepEqual(api.matches('bank, on').map(item => item.term), ['bank']);
});
test('skip original occurrence but retain other contexts; latest cloned provenance', () => {
  const first = record('a', 'bank', { context: 'bank', start: 0, end: 4 });
  const api = harness([first]);
  assert.deepEqual(api.matches('bank'), []);
  api.state.entries = [first, record('b', 'bank', { updatedAt: 9, source: { kind: 'example', parentTerm: 'river' } })];
  const match = api.matches('bank')[0];
  assert.deepEqual(match.ids, ['b']);
  const records = api.savedEncounterRecords({ ids: ['a', 'b', 'b'] });
  assert.equal(records[0].id, 'b'); assert.equal(records[0].source.kind, 'example');
  records[0].source.kind = 'bad';
  assert.equal(api.savedEncounterRecords(match)[0].source.kind, 'example');
  api.state.entries = [first];
  assert.deepEqual(plain(api.savedEncounterRecords(match)), []);
});
test('live barriers and links invalidate cached candidates; text/entries changes refresh', () => {
  const api = harness([record('phrase', 'bank on'), record('word', 'bank')]);
  assert.equal(api.matches('bank on')[0].term, 'bank on');
  api.node.barriers = [{ start: 4, end: 5 }];
  assert.equal(api.matches('bank on')[0].term, 'bank');
  api.node.segments = [{ start: 0, end: 4, node: { parentElement: { closest: () => ({}) } } }];
  assert.deepEqual(api.matches('bank on'), []);
  api.node.segments = []; api.node.barriers = [];
  assert.equal(api.matches('bank bank').length, 2);
  api.state.entries = [record('new', 'shore')];
  assert.deepEqual(api.matches('bank bank'), []);
  assert.equal(api.matches('shore')[0].term, 'shore');
  api.node.isConnected = false; assert.deepEqual(api.matches('shore'), []);
});
test('bounded result count and punctuation-sensitive phrases', () => {
  const api = harness([record('word', 'bank'), record('phrase', 'in fact')]);
  assert.equal(api.matches(('bank ').repeat(60)).length, 40);
  assert.equal(api.matches('in\n fact').length, 0);
  assert.equal(api.matches('in fact')[0].term, 'in fact');
  assert.equal(api.matches('in-fact').length, 0);
});

test('Unicode boundaries retain UTF-16 offsets and proper-name lemmas do not bypass case', () => {
  const api = harness([record('word', 'bank'), record('name', 'Apple', { lemma: 'apple' })]);
  assert.deepEqual(api.matches('𐐀bank bank𐐀 apple APPLE'), []);
  const matches = api.matches('𐐀 bank Apple');
  assert.deepEqual(matches.map(item => [item.term, item.start, item.end]), [['bank', 3, 7], ['Apple', 8, 13]]);
});
