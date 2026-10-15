const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const source = fs.readFileSync(path.join(__dirname, '../x-english.user.js'), 'utf8');
const helpers = source.slice(
  source.indexOf('  function extractSentenceOccurrence('),
  source.indexOf('  function selectionLimit('),
);
const validatorStart = source.indexOf('  function validateResult(');
const validator = source.slice(validatorStart, source.indexOf("    if (task === 'select')", validatorStart)) + '\n  }';
const canonicalCacheData = source.slice(
  source.indexOf('  function canonicalCacheData('),
  source.indexOf('  function cacheStorageOperation('),
);
const context = {
  Intl,
  validText: (value, maximum) => typeof value === 'string' && value.trim().length > 0 && value.length <= maximum,
};
vm.createContext(context);
vm.runInContext(helpers + validator + canonicalCacheData, context);

const paragraph = 'Dr. Smith, who leads the team, approved the plan. The team celebrated.';
const selectedStart = paragraph.indexOf('approved');
const data = context.sentenceRequestData(paragraph, selectedStart, selectedStart + 8);
assert.equal(data.sentence, 'Dr. Smith, who leads the team, approved the plan.');
const result = context.validateResult('sentence', {
  certainty: 'clear',
  main: [{ text: 'Dr. Smith' }, { text: 'approved the plan.' }],
  modifiers: [{ text: 'who leads the team', relation: 'Identifies Dr. Smith as the team leader.' }],
}, data);
assert.equal(result.main[1].start, data.sentence.indexOf('approved'));
assert.deepEqual(
  JSON.parse(JSON.stringify(context.canonicalCacheData('sentence', { ...data, term: 'approved' }))),
  JSON.parse(JSON.stringify(data)),
);
assert.equal(context.validateResult('sentence', {
  certainty: 'unknown', main: [{ text: 'invented' }],
}, data).main.length, 0);
assert.equal(context.validateResult('sentence', {
  certainty: 'clear', main: [{ text: 'approved the plan.' }, { text: 'Dr. Smith' }], modifiers: [],
}, data).certainty, 'unknown');
assert.equal(context.validateResult('sentence', {
  certainty: 'clear', main: [{ text: 'invented' }], modifiers: [],
}, data).certainty, 'unknown');

// A literal substring is insufficient: these remove part of a source word.
for (const [sentence, fragment] of [
  ['The plan worked.', 'he'],
  ["They can't leave.", 'can'],
  ['A well-known author arrived.', 'known'],
  ['Élodie arrived.', 'lodie'],
  ['Model42 worked.', 'Model'],
]) {
  const occurrence = { sentence, start: 0, end: sentence.length };
  assert.equal(context.validateResult('sentence', {
    certainty: 'clear', main: [{ text: fragment }], modifiers: [],
  }, occurrence).certainty, 'unknown');
}
const quoted = '“They can leave,” she said.';
assert.equal(context.validateResult('sentence', {
  certainty: 'clear', main: [{ text: 'she said' }], modifiers: [],
}, { sentence: quoted, start: 0, end: quoted.length }).certainty, 'clear');
assert.throws(() => context.sentenceRequestData('word '.repeat(150), 0, 4));
assert.equal(context.extractSentenceOccurrence('one\ntwo', 0, 7), null);

const multiline = 'An earlier sentence.\n\n  The target sentence is complete.\nA later sentence.';
const targetStart = multiline.indexOf('target');
const target = context.sentenceRequestData(multiline, targetStart, targetStart + 6);
assert.equal(target.sentence, 'The target sentence is complete.');
assert.equal(multiline.slice(target.start, target.end), target.sentence);
// A date abbreviation can be split by ICU; preserve its opening and paragraph offsets.
for (const month of ['Jan', 'Feb', 'Mar', 'Apr', 'Jun', 'Jul', 'Aug', 'Sep', 'Sept', 'Oct', 'Nov', 'Dec']) {
  const sentence = `On ${month}. 18, 2025, the survey vessel reached the island.`;
  const dated = `The crew prepared. ${sentence} A beacon flashed.`;
  const vesselStart = dated.indexOf('vessel');
  const extracted = context.sentenceRequestData(dated, vesselStart, vesselStart + 'vessel'.length);
  assert.equal(extracted.sentence, sentence);
  assert.equal(extracted.start, dated.indexOf('On '));
  assert.equal(dated.slice(extracted.start, extracted.end), sentence);
  const beaconStart = dated.indexOf('beacon');
  assert.equal(context.sentenceRequestData(dated, beaconStart, beaconStart + 'beacon'.length).sentence, 'A beacon flashed.');
}
const monthEnd = 'The trial ended in Feb. Engineers revised the design.';
const engineersStart = monthEnd.indexOf('Engineers');
assert.equal(context.sentenceRequestData(monthEnd, engineersStart, engineersStart + 'Engineers'.length).sentence,
  'Engineers revised the design.');
vm.runInContext('Intl = {}', context);
assert.equal(context.sentenceRequestData(paragraph, 4, 9).sentence, paragraph);
assert.equal(context.extractSentenceOccurrence(multiline, targetStart, targetStart + 6), null);
console.log('Sentence extraction, exact spans, unknown, canonical cache data and size guard verified.');

const cachedResult = source.slice(
  source.indexOf('  function cachedResult('),
  source.indexOf('  function mergeSavedCache('),
);
context.CACHE_REVISION = 'test';
context.MAX_TEXT = 10000;
vm.runInContext(cachedResult, context);
const cacheKey = JSON.stringify(['test', 'https://example.test', 'model', null, 'sentence', data]);
assert.equal(context.cachedResult(cacheKey, result).main[0].text, 'Dr. Smith');
assert.equal(context.cachedResult(cacheKey, { certainty: 'unknown' }).certainty, 'unknown');
assert.equal(context.cachedResult(cacheKey, {
  certainty: 'clear', main: [{ text: 'invented' }], modifiers: [],
}).certainty, 'unknown');

const usageConstants = source.slice(source.indexOf('  const USAGE_TASKS ='), source.indexOf('  let usageLoaded ='));
const usageHelpers = source.slice(source.indexOf('  function usageDay('), source.indexOf('  function addUsage('));
vm.runInContext(usageConstants + usageHelpers, context);
const today = vm.runInContext('usageDay()', context);
const legacyUsage = context.sanitizeUsage({ day: today, tasks: { define: 3 }, reported: 42 }, today);
assert.equal(legacyUsage.tasks.sentence, 0);
assert.equal(legacyUsage.tasks.define, 3);
assert.equal(legacyUsage.reported, 42);
console.log('Sentence cached roundtrip/unknown and legacy usage compatibility verified.');
