// Production serializers exercised with synthetic records; no network or personal data.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require('node:path').join(__dirname, '..', 'x-english.user.js'), 'utf8');
const code = source.slice(source.indexOf('  function savedStudyRows('), source.indexOf('  async function savedImport('));
const matching = source.slice(source.indexOf('  function savedMatches('), source.indexOf('  function savedContext('));
function harness(records = []) {
  const calls = [];
  const sandbox = {
    dictionaryPronunciation(word, pos) { calls.push([word, pos]); return word === 'write' ? { phonetic: '/raɪt/', source: 'Checked dictionary', url: 'https://example.test/write' } : null; },
    savedRefresh: async () => records,
    pronunciationReady: Promise.resolve(),
  };
  vm.runInNewContext(code + matching + '\nthis.api = { savedStudyFile, savedStudyExport, savedStudyCsvCell };', sandbox);
  return { ...sandbox.api, calls };
}
function record(overrides = {}) {
  return { id: 'context-a', context: 'She writes, “你好”.\nNext line.', term: 'writes', lemma: 'write', start: 4, end: 10,
    definition: { definition: 'puts words on paper', sense: 'record', chinese: '写下', chineseNote: '语境说明', partOfSpeech: 'verb', certainty: 'tentative', phonetic: '/UNTRUSTED/' },
    source: { url: 'https://example.test/article', title: 'Article', kind: 'example', parentTerm: 'record' },
    note: 'a note', mastered: false, ...overrides };
}
test('Anki escapes source HTML/delimiters and retains distinct stable context IDs and provenance', () => {
  const api = harness();
  const input = record({ context: '<img src=x onerror=alert(1)> & "quote"\tend\r\nnext', note: '<script>bad()</script>' });
  const text = api.savedStudyFile([input, record({ id: 'context-b' })], 'anki');
  const lines = text.trimEnd().split('\n');
  assert.deepEqual(lines.slice(0, 3), ['#separator:Tab', '#html:true', '#columns:ID\tFront\tBack']);
  assert.equal(lines.length, 5);
  assert.equal(lines[3].split('\t').length, 3);
  assert.match(lines[3], /^context-a\t&lt;img/);
  assert.match(lines[4], /^context-b\t/);
  assert.match(lines[3], /&amp; &quot;quote&quot;&#9;end<br>next/);
  assert.doesNotMatch(text, /<script>|<img|UNTRUSTED/);
  for (const preserved of ['writes', 'write', '写下', '语境说明', '/raɪt/', 'tentative', 'AI-generated example', 'record', 'https://example.test/article']) assert.ok(text.includes(preserved));
  assert.deepEqual(api.calls, [['write', 'verb'], ['write', 'verb']]);
});
test('CSV preserves UTF-8/newlines/quotes, quotes all cells, and protects formula prefixes', () => {
  const api = harness();
  for (const input of ['=1+1', '+123', '-123', '@sum(A1)', ' \t\r\n=1', '\u0000+evil']) assert.equal(api.savedStudyCsvCell(input), '"\'' + input + '"');
  assert.equal(api.savedStudyCsvCell('safe "你好"\nline'), '"safe ""你好""\nline"');
  const text = api.savedStudyFile([record({ note: '=HYPERLINK("bad")' })], 'csv');
  assert.ok(text.startsWith('\ufeff"ID","Context"'));
  assert.ok(text.includes('“你好”.\nNext line.'));
  assert.ok(text.includes('"\'=HYPERLINK(""bad"")"'));
  assert.ok(text.endsWith('\r\n'));
  assert.doesNotMatch(text, /UNTRUSTED/);
});
test('study export refreshes and applies current search/status across all entries without fetching IPA', async () => {
  const records = [record(), record({ id: 'b', mastered: true }), record({ id: 'c', context: 'Unrelated context.', term: 'other', lemma: '' })];
  const api = harness(records);
  const text = await api.savedStudyExport('anki', { search: '写下', filter: 'mastered' });
  assert.equal(text.trimEnd().split('\n').length, 4);
  assert.match(text, /\nb\t/);
  assert.deepEqual(api.calls, [['write', 'verb']]);
  const missing = api.savedStudyFile([record({ term: 'other', lemma: '' })], 'csv');
  assert.doesNotMatch(missing, /raɪt|UNTRUSTED/);
});

test('Anki fronts mark only the exact saved occurrence in repeated hostile source context', () => {
  const api = harness();
  const context = '<script>evil()</script> writes then writes & ends.';
  const first = context.indexOf('writes'), second = context.lastIndexOf('writes');
  const input = [record({ context, start: first, end: first + 6 }),
    record({ id: 'second-span', context, start: second, end: second + 6 })];
  const fronts = api.savedStudyFile(input, 'anki').trimEnd().split('\n').slice(3).map(line => line.split('\t')[1]);
  assert.equal(fronts[0], '&lt;script&gt;evil()&lt;/script&gt; <b>writes</b> then writes &amp; ends.');
  assert.equal(fronts[1], '&lt;script&gt;evil()&lt;/script&gt; writes then <b>writes</b> &amp; ends.');
  assert.notEqual(fronts[0], fronts[1]);
  for (const front of fronts) {
    assert.doesNotMatch(front, /<script>|puts words on paper|写下/);
    assert.equal((front.match(/<b>/g) || []).length, 1);
  }
});
