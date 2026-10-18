const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require('node:path').join(__dirname, '..', 'x-english.user.js'), 'utf8');
const code = source.slice(source.indexOf("  const FEEDBACK_KEY ="), source.indexOf('  function providerKind('));
const clone = value => value == null ? value : JSON.parse(JSON.stringify(value));
function harness(initial = null, options = {}) {
  let persisted = clone(initial), failRead = !!options.failRead, failWrite = false, ignoreWrite = false;
  const reads = [], writes = [];
  const context = {
    Date, TextEncoder, setTimeout, clearTimeout,
    GM: {
      async getValue(key) { reads.push(key); if (failRead) throw new Error('SECRET'); return clone(persisted); },
      async setValue(key, value) { writes.push(clone(value)); if (failWrite) throw new Error('SECRET'); if (!ignoreWrite) persisted = clone(value); }
    }
  };
  vm.runInNewContext(code + '\nthis.api = {feedbackReady, feedbackEntries, feedbackEnabled, feedbackKey, feedbackFind, feedbackSet, feedbackSetEnabled, feedbackHints, feedbackFilter, feedbackExport, feedbackImport, failed: () => feedbackReadFailed};', context);
  return { ...context.api, reads, writes, persisted: () => clone(persisted), replace: value => { persisted = clone(value); },
    failReads: value => { failRead = value; }, failWrites: value => { failWrite = value; }, ignoreWrites: value => { ignoreWrite = value; } };
}
const record = (term = 'bank', sense = 'financial institution', preference = 'known') => ({term, sense, preference, updatedAt: Date.now() - 1000});
const store = entries => ({version: 1, enabled: true, entries});
const plain = value => JSON.parse(JSON.stringify(value));
test('startup is read-only; durable changes retain display spelling and normalize only identities', async () => {
  const api = harness(); await api.feedbackReady;
  assert.equal(api.writes.length, 0); assert.equal(api.feedbackEnabled(), true);
  assert.equal(api.reads[0], 'xenglish.feedback.v1');
  const saved = await api.feedbackSet(' BANK ', 'Financial  Institution', 'known');
  assert.equal(saved.term, 'BANK'); assert.equal(saved.sense, 'Financial  Institution');
  assert.equal(api.feedbackFind('bank', ' financial\tINSTITUTION ').preference, 'known');
  assert.deepEqual(api.persisted().entries, plain(api.feedbackEntries()));
  saved.preference = 'interesting'; const detached = api.feedbackEntries(); detached[0].term = 'bad';
  assert.equal(api.feedbackFind('BANK', 'financial institution').term, 'BANK');
  await api.feedbackSet('bank', 'financial institution', 'interesting');
  assert.equal(api.feedbackEntries().length, 1);
  assert.equal(await api.feedbackSet('bank', 'financial institution', null), null);
  assert.equal(api.feedbackEntries().length, 0);
});
test('known filtering requires exact term AND sense; hints use boundaries and feature toggle preserves records', async () => {
  const api = harness(store([record(), record('shore', 'edge of water', 'interesting')])); await api.feedbackReady;
  const items = [{term:'bank',sense:'financial institution'}, {term:'bank',sense:'river edge'}, {term:'banks',sense:'financial institution'}, {term:'bank'}, {term:'shore',sense:'edge of water'}];
  assert.deepEqual(plain(api.feedbackFilter(items)), items.slice(1));
  assert.equal(api.feedbackHints('banking embankment').length, 0);
  assert.deepEqual(plain(api.feedbackHints('The BANK, near shore.')), [{term:'bank',sense:'financial institution',preference:'known'}, {term:'shore',sense:'edge of water',preference:'interesting'}]);
  await api.feedbackSetEnabled(false);
  assert.equal(api.feedbackEnabled(), false); assert.deepEqual(plain(api.feedbackHints('bank')), []);
  assert.deepEqual(plain(api.feedbackFilter(items)), items);
  assert.equal(api.feedbackEntries().length, 2);
  await api.feedbackSetEnabled(true); assert.equal(api.feedbackEnabled(), true);
});
test('serialized mutations reread other-tab changes and preserve enabled status', async () => {
  const api = harness(); await api.feedbackReady;
  api.replace({version:1,enabled:false,entries:[record('shore','water edge','interesting')]});
  await Promise.all([api.feedbackSet('bank','financial institution','known'), api.feedbackSet('bank','river edge','interesting')]);
  assert.equal(api.persisted().enabled, false); assert.equal(api.persisted().entries.length, 3);
  api.replace(store([record('other','other sense','interesting')]));
  await api.feedbackSet('bank','financial institution','known');
  assert.equal(api.persisted().entries.length, 2);
  assert.equal(api.feedbackFind('shore','water edge'), null);
});
test('malformed stores and initial read failures block mutation without overwriting', async () => {
  for (const initial of [store([record(),record(' BANK ','Financial institution')]), store([{...record(),preference:'bad'}]), {...store([]),token:'secret'}, store([{...record(),sense:''}])]) {
    const api = harness(initial); await api.feedbackReady;
    assert.equal(api.failed(), true);
    await assert.rejects(api.feedbackSet('bank','river edge','known'));
    assert.equal(api.writes.length,0); assert.deepEqual(api.persisted(),initial);
  }
  const api=harness(null,{failRead:true}); await api.feedbackReady;
  api.failReads(false); await assert.rejects(api.feedbackSetEnabled(false)); assert.equal(api.writes.length,0);
});
test('write rejection and failed readback do not publish a false durable preference', async () => {
  for (const failure of ['failWrites','ignoreWrites']) {
    const api=harness(); await api.feedbackReady; api[failure](true);
    await assert.rejects(api.feedbackSet('bank','river edge','known'));
    assert.equal(api.feedbackEntries().length,0); assert.equal(api.feedbackEnabled(),false);
    await assert.rejects(api.feedbackSet('shore','water edge','interesting'));
    assert.equal(api.writes.length,1);
  }
  const api=harness(store([record()])); await api.feedbackReady; api.failReads(true);
  await assert.rejects(api.feedbackSetEnabled(false)); assert.equal(api.writes.length,0);
});
test('bounds reject additions without evicting entries; hints are capped at twelve', async () => {
  const entries=Array.from({length:300},(_,i)=>record('word'+i,'sense '+i,'interesting'));
  const api=harness(store(entries)); await api.feedbackReady;
  await assert.rejects(api.feedbackSet('extra','new sense','known'), /300/);
  assert.equal(api.writes.length,0); assert.equal(api.feedbackEntries().length,300);
  await api.feedbackSet('word0','sense 0','known');
  assert.equal(api.feedbackEntries().length,300);
  assert.equal(api.feedbackHints(entries.slice(0,20).map(item=>item.term).join(' ')).length,12);
  for(const [term,sense] of [['x'.repeat(81),'sense'],['bank','x'.repeat(161)],['bank',''],['','sense']]) {
    await assert.rejects(api.feedbackSet(term,sense,'known'));
    assert.equal(api.feedbackKey(term,sense),'');
  }
  assert.equal(api.feedbackEntries().length,300);
});

const envelope = (entries, enabled = true) => JSON.stringify({ format:'x-english-feedback', version:1, exportedAt:new Date().toISOString(), enabled, entries });
test('feedback backup rereads durable data; import merges additions while retaining preferences, dates and enabled state', async () => {
  const api = harness(); await api.feedbackReady;
  const original = { ...record(), updatedAt: Date.now() - 20000 };
  api.replace({version:1,enabled:false,entries:[original]});
  const exported = JSON.parse(await api.feedbackExport());
  assert.equal(exported.format,'x-english-feedback'); assert.equal(exported.enabled,false);
  assert.deepEqual(exported.entries,[original]); assert.equal(api.writes.length,0);
  const result = await api.feedbackImport(envelope([{...original, preference:'interesting',updatedAt:Date.now()},record('shore','water edge','interesting')]));
  assert.deepEqual(plain(result),{added:1,duplicates:1});
  assert.equal(api.persisted().enabled,false); assert.deepEqual(api.persisted().entries[0],original);
  const again = await api.feedbackImport(await api.feedbackExport());
  assert.deepEqual(plain(again),{added:0,duplicates:2});
});
test('feedback imports fully reject malformed, oversized and overflowing backups before writes', async () => {
  const api=harness(store([record()])); await api.feedbackReady;
  const badLast=JSON.parse(envelope([record('shore','water edge'),{...record('last','sense'),preference:'invalid'}]));
  const extra=JSON.parse(envelope([])); extra.apiKey='synthetic secret';
  for(const input of ['{', JSON.stringify(extra), JSON.stringify(badLast),envelope([record(),record()]),' '.repeat(512*1024+1)]) {
    await assert.rejects(api.feedbackImport(input));
    assert.equal(api.writes.length,0); assert.equal(api.feedbackEntries().length,1);
  }
  api.replace(store(Array.from({length:300},(_,i)=>record('word'+i,'sense '+i))));
  await assert.rejects(api.feedbackImport(envelope([record('new','new sense')])),/300/);
  assert.equal(api.writes.length,0); assert.equal(api.persisted().entries.length,300);
});
test('feedback hints prefer newest relevant entries before applying the twelve-entry cap', async () => {
  const now=Date.now();
  const entries=Array.from({length:14},(_,i)=>({...record('word'+i,'sense '+i),updatedAt:now-1000+i}));
  const api=harness(store(entries)); await api.feedbackReady;
  const hints=api.feedbackHints(entries.map(item=>item.term).join(' '));
  assert.equal(hints.length,12); assert.equal(hints[0].term,'word13'); assert.equal(hints[11].term,'word2');
});
