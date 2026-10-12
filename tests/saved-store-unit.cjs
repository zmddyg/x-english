// Run the production durable-store functions in isolation. Every record,
// storage operation and clock is local; no browser or AI service is contacted.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');
const source = fs.readFileSync(path.join(__dirname, '..', 'x-english.user.js'), 'utf8');
const storeSource = source.slice(source.indexOf('  const SAVED_KEY ='), source.indexOf('  const USAGE_STORAGE_KEY ='));
const metadataSource = source.slice(source.indexOf('  const PARTS_OF_SPEECH ='), source.indexOf('  const PROFILES ='));
const pronunciationSource = source.slice(source.indexOf('  function validText('), source.indexOf('  function validateResult('));
const NOW = Date.parse('2026-10-12T12:00:00Z');
const clone = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
const tick = () => new Promise(resolve => setImmediate(resolve));

function harness(initial = null, options = {}) {
  let persisted = clone(initial), now = NOW, sequence = 0;
  const timers = new Map(), writes = [], reads = [], deferred = [];
  let readFailure = Boolean(options.readFailure), writeFailure = false, pendingWrites = false, hangingRead = Boolean(options.hangingRead);
  class ClockDate extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  }
  const sandbox = {
    URL, TextEncoder, crypto: webcrypto, Date: ClockDate,
    location: { origin: 'https://x.com', pathname: '/home' },
    document: { title: 'Learning on X' }, platform: { id: 'x' },
    setTimeout(callback, delay) {
      const id = ++sequence; timers.set(id, { callback, deadline: now + delay }); return id;
    },
    clearTimeout: id => timers.delete(id),
    GM: {
      getValue(key) {
        if (key === 'xenglish.pronunciation.v1') return Promise.resolve(null);
        reads.push(key);
        if (readFailure) return Promise.reject(new Error('PRIVATE_STORAGE_DETAIL'));
        if (hangingRead) return new Promise(() => {});
        return Promise.resolve(clone(persisted));
      },
      setValue(key, value) {
        writes.push({ key, value: clone(value) });
        if (writeFailure) return Promise.reject(new Error('PRIVATE_STORAGE_DETAIL'));
        if (pendingWrites) return new Promise((resolve, reject) => {
          deferred.push({ resolve: () => { persisted = clone(value); resolve(); }, reject });
        });
        persisted = clone(value); return Promise.resolve();
      },
    },
  };
  vm.runInNewContext(`
    const MAX_TEXT = 12000;
    ${metadataSource}\n${pronunciationSource}\n${storeSource}
    this.api = { savedReady, savedEntries, savedFind, savedSave, savedRemove, savedUpdate, savedExport,
      savedImport, savedSnapshot, savedRefresh, savedStore, savedReadFailed: () => savedReadFailed,
      savedWriteUncertain: () => savedWriteUncertain, dictionaryPronunciation };
  `, sandbox);
  return {
    ...sandbox.api, reads, writes, deferred,
    persisted: () => clone(persisted), replace: value => { persisted = clone(value); },
    failReads: value => { readFailure = value; }, failWrites: value => { writeFailure = value; },
    pendingWrites: value => { pendingWrites = value; }, hangingRead: value => { hangingRead = value; },
    advance(milliseconds) {
      now += milliseconds;
      for (const [id, timer] of timers) {
        if (timer.deadline > now) continue;
        timers.delete(id); timer.callback();
      }
    },
    site: (site, origin, pathname) => { sandbox.platform.id = site; sandbox.location.origin = origin; sandbox.location.pathname = pathname; },
  };
}

function draft(api, context = 'A paradigm can guide research.', term = 'paradigm', start = context.indexOf(term)) {
  return api.savedSnapshot({ text: context, url: 'https://x.com/learner/status/123?tracking=1#secret', kind: 'tweet' },
    { term, start, end: start + term.length }, { certainty: 'clear', sense: 'a model of thought',
      definition: 'A model or pattern used to understand something.', chinese: '范式', chineseNote: '',
      phonetic: '/ˈpærədaɪm/', partOfSpeech: 'noun' });
}

function fixture(index = 0, context = `A paradigm guides study ${index}.`) {
  const term = 'paradigm', start = context.indexOf(term);
  return { id: `test-record-${index}`, term, context, start, end: start + term.length,
    source: { url: 'https://x.com/learner/status/123', title: 'Learning on X', site: 'x' },
    definition: { certainty: 'clear', sense: 'a model of thought', definition: 'A model or pattern used to understand something.',
      chinese: '范式', chineseNote: '', phonetic: '', partOfSpeech: 'noun' },
    example: null, note: '', mastered: false, createdAt: NOW - 1000, updatedAt: NOW };
}

function backup(entries) { return JSON.stringify({ format: 'x-english-saved', version: 1, exportedAt: new Date(NOW).toISOString(), entries }); }

test('fresh store reads once without writing or contacting any model', async () => {
  const h = harness(); await h.savedReady;
  assert.equal(h.savedReadFailed(), false);
  assert.deepEqual(clone(h.savedEntries()), []);
  assert.deepEqual(h.reads, ['xenglish.saved.v1']);
  assert.equal(h.writes.length, 0);
});

test('manual save persists first, survives reload, and returns detached plain data', async () => {
  const h = harness(); await h.savedReady;
  const record = await h.savedSave(draft(h));
  assert.match(record.id, /^[A-Za-z0-9_-]{1,100}$/);
  assert.equal(h.writes.length, 1);
  assert.equal(h.writes[0].key, 'xenglish.saved.v1');
  assert.equal(h.persisted().entries[0].term, 'paradigm');
  record.note = 'mutated returned object';
  const list = h.savedEntries(); list[0].definition.chinese = 'mutated listing';
  assert.equal(h.savedEntries()[0].definition.chinese, '范式');
  const reloaded = harness(h.persisted()); await reloaded.savedReady;
  assert.equal(reloaded.savedEntries()[0].note, '');
  assert.equal(reloaded.savedEntries()[0].source.url, 'https://x.com/learner/status/123');
});

test('save promise remains pending and memory unchanged until persistence is confirmed', async () => {
  const h = harness(); await h.savedReady; h.pendingWrites(true);
  let resolved = false;
  const saving = h.savedSave(draft(h)).then(value => { resolved = true; return value; });
  await tick();
  assert.equal(resolved, false); assert.equal(h.savedEntries().length, 0);
  h.deferred[0].resolve(); await saving;
  assert.equal(resolved, true); assert.equal(h.savedEntries().length, 1);
});

test('write failure cannot show a fake memory save or leak storage details', async () => {
  const h = harness(); await h.savedReady; h.failWrites(true);
  await assert.rejects(h.savedSave(draft(h)), error => /未能保存/.test(error.message) && !error.message.includes('PRIVATE'));
  assert.equal(h.savedEntries().length, 0); assert.equal(h.persisted(), null);
  h.failWrites(false); await h.savedSave(draft(h));
  assert.equal(h.savedEntries().length, 1);
});

test('a timed-out write stays unconfirmed and blocks later writes in that page', async () => {
  const h = harness(); await h.savedReady; h.pendingWrites(true);
  const saving = h.savedSave(draft(h)).catch(error => error);
  await tick(); h.advance(2500); const error = await saving;
  assert.match(error.message, /尚未确认保存/); assert.equal(h.savedWriteUncertain(), true);
  assert.equal(h.savedEntries().length, 0);
  await assert.rejects(h.savedSave(draft(h, 'This paradigm has changed.')), /尚未确认/);
  assert.equal(h.writes.length, 1);
  // GM cannot cancel a started storage write; a reload will discover its result.
  h.deferred[0].resolve(); await tick();
  assert.equal(h.savedEntries().length, 0); assert.equal(h.persisted().entries.length, 1);
});

test('failed initial read prevents every mutation until an explicit successful reread', async () => {
  const old = { version: 1, entries: [fixture()] };
  const h = harness(old, { readFailure: true }); await h.savedReady;
  assert.equal(h.savedReadFailed(), true);
  await assert.rejects(h.savedSave(draft(h)), /原数据不会被覆盖/);
  assert.equal(h.writes.length, 0); assert.deepEqual(h.persisted(), old);
  h.failReads(false); await h.savedRefresh();
  assert.equal(h.savedReadFailed(), false); assert.equal(h.savedEntries().length, 1);
  await h.savedSave(draft(h)); assert.equal(h.savedEntries().length, 2);
});

test('initial read is bounded and preserves a store that could not be read', async () => {
  const h = harness({ version: 1, entries: [fixture()] }, { hangingRead: true });
  await tick(); h.advance(2500); await h.savedReady;
  assert.equal(h.savedReadFailed(), true);
  await assert.rejects(h.savedRemove('test-record-0'), /尚未完整读取/);
  assert.equal(h.writes.length, 0);
});

for (const [label, value] of [
  ['unsupported schema', { version: 99, entries: [fixture()] }],
  ['broken record', { version: 1, entries: [{ ...fixture(), end: 999 }] }],
  ['duplicate occurrence', { version: 1, entries: [fixture(), { ...fixture(), id: 'other-id' }] }],
  ['duplicate ID', { version: 1, entries: [fixture(0), { ...fixture(1), id: 'test-record-0' }] }],
  ['unexpected credential field', { version: 1, entries: [{ ...fixture(), apiKey: 'DUMMY_KEY' }] }],
]) {
  test(`malformed stored ${label} is preserved rather than overwritten`, async () => {
    const h = harness(value); await h.savedReady;
    assert.equal(h.savedReadFailed(), true);
    await assert.rejects(h.savedSave(draft(h)));
    assert.deepEqual(h.persisted(), value); assert.equal(h.writes.length, 0);
  });
}

test('every mutation rereads other-tab changes and serial local saves preserve both', async () => {
  const h = harness(); await h.savedReady;
  h.replace({ version: 1, entries: [fixture()] });
  const first = h.savedSave(draft(h)), second = h.savedSave(draft(h, 'A second paradigm is useful.'));
  await Promise.all([first, second]);
  assert.equal(h.persisted().entries.length, 3);
  assert.equal(h.savedEntries().length, 3);
  assert.equal(h.writes.length, 2);
});

test('a failed fresh read aborts updates without overwriting another tab', async () => {
  const h = harness({ version: 1, entries: [fixture()] }); await h.savedReady;
  h.failReads(true);
  await assert.rejects(h.savedUpdate('test-record-0', { note: 'do not lose records' }), /不会被覆盖/);
  assert.equal(h.writes.length, 0); assert.equal(h.persisted().entries[0].note, '');
});

test('a missing previously populated store does not recreate stale records', async () => {
  const h = harness({ version: 1, entries: [fixture()] }); await h.savedReady; h.replace(null);
  await assert.rejects(h.savedSave(draft(h)), /原记录不会被覆盖/);
  assert.equal(h.writes.length, 0); assert.equal(h.persisted(), null);
});

test('same occurrence updates meaning while preserving ID, created time, note and mastery', async () => {
  const h = harness(); await h.savedReady;
  const first = await h.savedSave(draft(h));
  await h.savedUpdate(first.id, { note: '科研语境下的范式', mastered: true });
  h.advance(1000);
  const next = draft(h); next.definition.chinese = '思维范式';
  next.source.url = 'https://twitter.com/another/status/456';
  const second = await h.savedSave(next);
  assert.equal(h.savedEntries().length, 1); assert.equal(second.id, first.id);
  assert.equal(second.createdAt, first.createdAt); assert.equal(second.updatedAt, NOW + 1000);
  assert.equal(second.note, '科研语境下的范式'); assert.equal(second.mastered, true);
  assert.equal(second.definition.chinese, '思维范式');
});

test('same spelling in different context and repeated positions remains distinct', async () => {
  const h = harness(); await h.savedReady;
  const context = 'A paradigm differs from another paradigm.';
  await h.savedSave(draft(h, context, 'paradigm', context.indexOf('paradigm')));
  await h.savedSave(draft(h, context, 'paradigm', context.lastIndexOf('paradigm')));
  await h.savedSave(draft(h, 'This paradigm is a model.'));
  assert.equal(h.savedEntries().length, 3);
  assert.equal(h.savedFind(draft(h, context, 'paradigm', context.lastIndexOf('paradigm'))).start, context.lastIndexOf('paradigm'));
});

test('ambiguous repeated words need offsets, and mismatched or partial offsets are rejected', async () => {
  const h = harness(); await h.savedReady;
  const result = draft(h).definition;
  assert.throws(() => h.savedSnapshot({ text: 'A paradigm follows a paradigm.', url: '', kind: 'tweet' }, { term: 'paradigm' }, result), /重复词/);
  assert.throws(() => draft(h, 'A paradigm can guide research.', 'paradigm', 0), /位置不一致/);
  assert.throws(() => draft(h, 'A paradigm can guide research.', 'digm'), /位置不一致/);
  const context = '🙂 A paradigm can guide research.';
  assert.equal(draft(h, context).start, context.indexOf('paradigm'));
});

test('source URLs strip tracking, fragments and credentials while home feeds never become permalinks', async () => {
  const h = harness(); await h.savedReady;
  assert.equal(draft(h).source.url, 'https://x.com/learner/status/123');
  const result = draft(h).definition;
  const source = { text: 'A paradigm can guide research.', url: 'https://x.com/home?api_key=DUMMY', kind: 'tweet' };
  assert.equal(h.savedSnapshot(source, { term: 'paradigm' }, result).source.url, '');
  assert.throws(() => h.savedSnapshot({ ...source, url: 'https://DUMMY_KEY@x.com/learner/status/123' }, { term: 'paradigm' }, result), /不受支持/);
  assert.throws(() => h.savedSnapshot({ ...source, url: 'https://en.wikipedia.org.evil.test/wiki/Paradigm' }, { term: 'paradigm' }, result), /不受支持/);
});

test('article snapshots use the current supported article URL and keep raw original text', async () => {
  const h = harness(); await h.savedReady;
  h.site('wikipedia', 'https://en.wikipedia.org', '/wiki/Paradigm');
  const value = h.savedSnapshot({ text: 'A paradigm can guide research.', kind: 'article', heading: true },
    { term: 'paradigm' }, draft(h).definition);
  assert.equal(value.source.site, 'wikipedia'); assert.equal(value.source.url, 'https://en.wikipedia.org/wiki/Paradigm');
  assert.equal(value.source.title, 'Learning on X');
  assert.equal(value.context, 'A paradigm can guide research.');
});

test('unknown meaning stores original context with a canonical placeholder, never fabricated fields', async () => {
  const h = harness(); await h.savedReady;
  const value = draft(h);
  value.definition = { ...value.definition, certainty: 'unknown', definition: 'An invented technical thing.', chinese: '幻觉词义', sense: 'fake', phonetic: '/fake/' };
  const saved = await h.savedSave(value);
  assert.equal(saved.definition.definition, 'The meaning is unclear from this context.');
  assert.equal(saved.definition.chinese, '仅凭这段上下文，无法确定这个表达的意思。');
  assert.equal(saved.definition.sense, ''); assert.equal(saved.definition.phonetic, '');
  assert.equal(saved.context, value.context);
  const later = draft(h); await h.savedSave(later);
  await h.savedSave(value);
  assert.equal(h.savedEntries()[0].definition.certainty, 'clear');
});

test('backups omit pronunciations while exact checked spoof metadata remains available offline', async () => {
  const h = harness(); await h.savedReady;
  const value = draft(h, 'The spoof amused everyone.', 'spoof'); value.definition.phonetic = '/suːf/';
  await h.savedSave(value);
  assert.equal(h.savedEntries()[0].definition.phonetic, '');
  assert.equal(h.dictionaryPronunciation('spoof').phonetic, '/spuːf/');
  const exported = await h.savedExport(); const next = harness(); await next.savedReady;
  await next.savedImport(exported);
  assert.equal(next.savedEntries()[0].definition.phonetic, '');
  assert.equal(next.dictionaryPronunciation('spoof').phonetic, '/spuːf/');
});

test('user-requested example attaches to saved entry without losing notes or resurrecting deleted material', async () => {
  const h = harness(); await h.savedReady;
  const record = await h.savedSave(draft(h));
  await h.savedUpdate(record.id, { note: '记住科研场景' });
  const example = { example: 'The discovery introduced a new paradigm.', chinese: '这项发现引入了一种新范式。' };
  await h.savedUpdate(record.id, { example });
  await h.savedSave(draft(h));
  assert.deepEqual(clone(h.savedEntries()[0].example), example); assert.equal(h.savedEntries()[0].note, '记住科研场景');
  await h.savedRemove(record.id);
  assert.equal(await h.savedUpdate(record.id, { example }), null); assert.equal(h.savedEntries().length, 0);
});

test('notes and mastery validate atomically and removing another tab deleted entry is harmless', async () => {
  const h = harness({ version: 1, entries: [fixture()] }); await h.savedReady;
  await assert.rejects(h.savedUpdate('test-record-0', { note: '字'.repeat(501) }), /500/);
  await assert.rejects(h.savedUpdate('test-record-0', { mastered: 'yes' }), /格式/);
  await assert.rejects(h.savedUpdate('test-record-0', { apiKey: 'DUMMY' }), /格式/);
  assert.equal(h.writes.length, 0);
  await h.savedRemove('missing-id'); assert.equal(h.writes.length, 0);
  await h.savedRemove('test-record-0'); assert.equal(h.persisted().entries.length, 0);
});

test('portable export reads latest store and includes only learning entries', async () => {
  const h = harness({ version: 1, entries: [fixture()] }); await h.savedReady;
  h.replace({ version: 1, entries: [fixture(), fixture(1)] });
  const data = JSON.parse(await h.savedExport());
  assert.deepEqual(Object.keys(data).sort(), ['entries', 'exportedAt', 'format', 'version']);
  assert.equal(data.format, 'x-english-saved'); assert.equal(data.version, 1);
  assert.equal(data.exportedAt, new Date(NOW).toISOString()); assert.equal(data.entries.length, 2);
  for (const key of ['apiKey', 'config', 'cache', 'usage', 'serviceProfiles']) assert.equal(Object.hasOwn(data, key), false);
  assert.equal(h.writes.length, 0);
});

test('import merges once, deduplicates within files, and preserves existing notes and status', async () => {
  const old = fixture(); old.note = '保留自己的笔记'; old.mastered = true;
  const h = harness({ version: 1, entries: [old] }); await h.savedReady;
  const conflicting = { ...old, note: '不覆盖', mastered: false };
  const incoming = fixture(1);
  const result = await h.savedImport(backup([conflicting, incoming, { ...incoming, id: 'third-id' }]));
  assert.deepEqual(clone(result), { added: 1, duplicates: 2 }); assert.equal(h.writes.length, 1);
  assert.equal(h.savedEntries()[0].note, old.note); assert.equal(h.savedEntries()[0].mastered, true);
  const again = await h.savedImport(backup([old, incoming]));
  assert.deepEqual(clone(again), { added: 0, duplicates: 2 }); assert.equal(h.writes.length, 1);
});

test('import ID collision is repaired for a distinct occurrence without replacing either record', async () => {
  const h = harness({ version: 1, entries: [fixture()] }); await h.savedReady;
  const incoming = { ...fixture(1), id: 'test-record-0' };
  await h.savedImport(backup([incoming]));
  assert.equal(h.savedEntries().length, 2);
  assert.notEqual(h.savedEntries()[0].id, h.savedEntries()[1].id);
});

test('undo through merge import preserves original ID, creation time and user data', async () => {
  const old = fixture(); old.note = 'saved note'; old.mastered = true;
  const h = harness({ version: 1, entries: [old] }); await h.savedReady;
  await h.savedRemove(old.id); await h.savedImport(backup([old]));
  assert.deepEqual(clone(h.savedEntries()), [old]);
});

for (const [label, mutation] of [
  ['bad last offset', record => { record.end = 999999; }],
  ['unexpected credentials', record => { record.apiKey = 'DUMMY_SECRET'; }],
  ['JavaScript source', record => { record.source.url = 'javascript:alert(1)'; }],
  ['unsupported hostname', record => { record.source.url = 'https://example.test/article'; }],
  ['wrong source site', record => { record.source.site = 'wikipedia'; }],
  ['invalid phonetic field type', record => { record.definition.phonetic = { data: 'bad' }; }],
  ['missing definition metadata', record => { delete record.definition.partOfSpeech; }],
  ['coerced part-of-speech array', record => { record.definition.partOfSpeech = ['noun']; }],
  ['invalid mastery', record => { record.mastered = 1; }],
  ['invalid date order', record => { record.updatedAt = record.createdAt - 1; }],
]) {
  test(`mixed import with ${label} rejects atomically`, async () => {
    const old = fixture(); const h = harness({ version: 1, entries: [old] }); await h.savedReady;
    const bad = fixture(2); mutation(bad);
    await assert.rejects(h.savedImport(backup([fixture(1), bad])));
    assert.equal(h.writes.length, 0); assert.deepEqual(h.persisted().entries, [old]);
  });
}

test('HTML-looking definition text stays plain data and malformed JSON cannot alter records', async () => {
  const h = harness(); await h.savedReady;
  const value = fixture(); value.definition.definition = '<img src=x onerror=alert(1)> means a sample.';
  await h.savedImport(backup([value]));
  assert.equal(h.savedEntries()[0].definition.definition, value.definition.definition);
  await assert.rejects(h.savedImport('{"entries":['), /JSON/);
  assert.equal(h.savedEntries().length, 1); assert.equal(h.writes.length, 1);
});

test('oversized files and record limits fail before any write without eviction', async () => {
  const h = harness(); await h.savedReady;
  await assert.rejects(h.savedImport(' '.repeat(4 * 1024 * 1024 + 1)), /4 MiB/);
  const entries = Array.from({ length: 2000 }, (_, index) => fixture(index));
  await h.savedImport(backup(entries));
  assert.equal(h.savedEntries().length, 2000);
  await assert.rejects(h.savedSave(draft(h)), /2,000/);
  assert.equal(h.savedEntries().length, 2000); assert.equal(h.writes.length, 1);
});

test('UTF-8 total budget checks merged material, retains old entries, and exported JSON reimports', async () => {
  const context = 'paradigm ' + '汉'.repeat(11500);
  const initial = Array.from({ length: 90 }, (_, index) => fixture(index, context + index));
  const added = Array.from({ length: 35 }, (_, index) => fixture(index + 90, context + (index + 90)));
  const h = harness(); await h.savedReady;
  await h.savedImport(backup(initial));
  assert.equal(h.savedEntries().length, 90);
  await assert.rejects(h.savedImport(backup(added)), /4 MiB/);
  assert.equal(h.savedEntries().length, 90); assert.equal(h.writes.length, 1);
  const exported = await h.savedExport();
  assert.ok(Buffer.byteLength(exported, 'utf8') <= 4 * 1024 * 1024);
  const next = harness(); await next.savedReady;
  assert.equal((await next.savedImport(exported)).added, 90);
});

test('an old saved entry never expires or gets evicted after many days', async () => {
  const old = fixture(); old.createdAt = Date.parse('2020-01-01T00:00:00Z'); old.updatedAt = old.createdAt;
  const h = harness({ version: 1, entries: [old] }); await h.savedReady;
  h.advance(366 * 24 * 60 * 60 * 1000);
  await h.savedSave(draft(h));
  assert.equal(h.savedEntries().length, 2); assert.equal(h.savedEntries()[0].createdAt, old.createdAt);
});
