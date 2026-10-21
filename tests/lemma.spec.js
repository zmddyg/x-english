const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '..', 'x-english.user.js'), 'utf8');
const wordSource = source.slice(source.indexOf('  function pronunciationWord('), source.indexOf('  function pronunciationVariants('));
const parserSource = source.slice(source.indexOf('  function cambridgePronunciationVariants('), source.indexOf('  function pronunciationCacheRecord('));
const lemmaSource = source.slice(source.indexOf('  const SAVED_IRREGULAR_NOUNS ='), source.indexOf('  function savedDefinition('));
const partSource = source.slice(source.indexOf('  const PARTS_OF_SPEECH ='), source.indexOf('  // Exact forms independently checked'));

const entry = (word, part, definitions) => `<div class="entry-body__el"><div class="pos-header dpos-h">
  <span class="hw dhw">${word}</span><span class="pos dpos">${part}</span>
  <span class="us dpron-i"><span class="region dreg">us</span><span class="ipa">dɑɡ</span></span></div>
  ${definitions.map(text => `<div class="def ddef_d">${text}</div>`).join('')}</div>`;
const dictionary = (...entries) => `<div class="dictionary" data-id="cald4">${entries.join('')}</div>`;

test.beforeEach(async ({ page }) => {
  await page.evaluate(code => { (0, eval)(code); }, `${partSource}\n${wordSource}\n${lemmaSource}\n${parserSource}
    globalThis.lemmaTest = { cambridgeLemmaEvidence, cambridgePronunciationVariants };`);
});

test('dictionary redirects support the saved headword without borrowing its IPA for the surface', async ({ page }) => {
  const html = dictionary(entry('dog', 'noun', ['an animal']));
  const value = await page.evaluate(html => ({
    evidence: lemmaTest.cambridgeLemmaEvidence('dogs', html),
    pronunciation: lemmaTest.cambridgePronunciationVariants('dogs', html),
  }), html);
  expect(value.evidence).toEqual([{ lemma: 'dog', partOfSpeech: 'noun' }]);
  expect(value.pronunciation).toBeNull();
});

test('doubled consonant redirects preserve lemma evidence without borrowing headword IPA', async ({ page }) => {
  for (const [surface, base, part] of [['quipped', 'quip', 'verb'], ['quizzes', 'quiz', 'noun']]) {
    const html = dictionary(entry(base, part, ['a dictionary definition']));
    const value = await page.evaluate(({ surface, html }) => ({
      evidence: lemmaTest.cambridgeLemmaEvidence(surface, html),
      pronunciation: lemmaTest.cambridgePronunciationVariants(surface, html),
    }), { surface, html });
    expect(value.evidence).toEqual([{ lemma: base, partOfSpeech: part }]);
    expect(value.pronunciation).toBeNull();
  }
});

test('explicit past-of evidence recognizes quipped under its surface headword', async ({ page }) => {
  const html = dictionary(
    entry('quipped', 'verb', ['<span class="lab">past simple and past participle of</span> <a>quip</a>']),
  );
  const evidence = await page.evaluate(html => lemmaTest.cambridgeLemmaEvidence('quipped', html), html);
  expect(evidence).toEqual([{ lemma: 'quip', partOfSpeech: 'verb' }]);
});

test('explicit irregular relationship and lexical adjective remain separate', async ({ page }) => {
  const html = dictionary(
    entry('written', 'verb', ['<span class="lab">past participle of</span> <a>write</a>']),
    entry('written', 'adjective', ['expressed in writing']),
  );
  const evidence = await page.evaluate(html => lemmaTest.cambridgeLemmaEvidence('written', html), html);
  expect(evidence).toEqual([{ lemma: 'write', partOfSpeech: 'verb' }, { lemma: 'written', partOfSpeech: 'adjective' }]);
});

test('multiple plural relationships remain available for ambiguity checks', async ({ page }) => {
  const html = dictionary(entry('axes', 'noun', ['plural of <a>axis</a>', 'plural of <a>axe</a>']));
  const evidence = await page.evaluate(html => lemmaTest.cambridgeLemmaEvidence('axes', html), html);
  expect(evidence).toEqual([{ lemma: 'axis', partOfSpeech: 'noun' }, { lemma: 'axe', partOfSpeech: 'noun' }]);
});

test('unrelated headwords and ordinary definition prose do not become inflection evidence', async ({ page }) => {
  const html = dictionary(entry('cat', 'noun', ['an animal']), entry('dogs', 'noun', ['a phrase mentioning the plural of animal']));
  const evidence = await page.evaluate(html => lemmaTest.cambridgeLemmaEvidence('dogs', html), html);
  expect(evidence).toEqual([{ lemma: 'dogs', partOfSpeech: 'noun' }]);
});

test('dictionary parsing stays detached and does not execute scripts or create frames', async ({ page }) => {
  const html = dictionary(entry('children', 'noun', ['plural of child'])) + '<script>window.untrustedLemmaScript = true</script><iframe src="https://invalid.example/"></iframe>';
  const value = await page.evaluate(html => ({
    evidence: lemmaTest.cambridgeLemmaEvidence('children', html),
    executed: window.untrustedLemmaScript === true,
    frames: document.querySelectorAll('iframe').length,
  }), html);
  expect(value).toEqual({ evidence: [{ lemma: 'child', partOfSpeech: 'noun' }], executed: false, frames: 0 });
});
