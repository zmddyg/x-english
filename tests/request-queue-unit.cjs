// Dependency-free tests of the production scheduler and error decoding, not
// second implementations. All provider responses and elapsed time are local.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require('node:path').join(__dirname, '..', 'x-english.user.js'), 'utf8');
const scheduler = source.slice(source.indexOf('  function cancelledRequest()'), source.indexOf('  function uiError('));
const responses = source.slice(source.indexOf('  function rateLimitMessage('), source.indexOf('  function validText('));
const ENDPOINT = 'https://example.test/api';
const NOW = Date.parse('2026-10-06T12:00:00Z');

function harness({ slowFlush = false, fastMode = false, autoLimit = Infinity, retrySeconds = 60, random = .5, dictionaryReference = async () => null } = {}) {
  let now = NOW;
  let timerId = 0;
  const timers = new Map();
  class ClockDate extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  }
  const sandbox = {
    dictionaryReference, Date: ClockDate, URL, Math: Object.assign(Object.create(Math), { random: () => random }),
    setTimeout(callback, delay = 0) {
      const id = ++timerId;
      timers.set(id, { callback, deadline: now + Number(delay) });
      return id;
    },
    clearTimeout: id => timers.delete(id)
  };
  vm.runInNewContext(`
    const jobs = new Map(), requestQueue = [], providerCooldowns = new Map(), cache = new Map();
    let activeRequest = null, manualStreak = 0, revision = 1, configEpoch = 0, isOpen = true;
    let autoPauseReason = '', usageStorageIssue = false, configReadFailed = false;
    const config = {endpoint:'${ENDPOINT}', model:'mock', glmRetrySeconds:${retrySeconds}}, location = {origin:'https://x.com', pathname:'/home'};
    const cacheReady = Promise.resolve(), usageReady = Promise.resolve(), sent = [], counted = [];
    const platformEnabled = () => true, configError = () => '';
    const pronunciationWord = term => /^[a-z]+$/i.test(term || '') ? term.toLowerCase() : '';
    const boundedDictionaryReference = (...args) => dictionaryReference(...args);
    const automaticBudgetReached = () => counted.filter(item => item.automatic).length >= ${autoLimit};
    let fastMode = ${fastMode};
    const glmFastEnabled = () => fastMode, document = { visibilityState: 'visible' };
    const cacheKey = (task, data) => JSON.stringify([task,data]);
    const storageWrites = [];
    const updateHomeStatus = () => {}, recordTokenUsage = () => {};
    const flushUsage = () => ${slowFlush ? 'new Promise(resolve => storageWrites.push(resolve))' : 'Promise.resolve()'};
    const pauseAutomatic = message => { autoPauseReason = message; };
    const recordRequestUsage = (task, automatic) => counted.push({task,automatic});
    const cachePut = async (key,value) => { cache.set(key,value); };
    const validateResult = (task,value) => value;
    function requestCompletion(task,data) {
      let resolve,reject; const promise = new Promise((a,b) => {resolve=a;reject=b;});
      const result = {promise,provider:'zhipu',cancel:()=>reject(cancelledRequest())};
      sent.push({task,data,resolve,reject}); return result;
    }
    ${responses}\n${scheduler}
    this.api = {model,sent,counted,jobs,cache,requestQueue,providerCooldowns,rememberCooldown,retryAfterSeconds,decodeResponse,storageWrites,
      getAutoPause:()=>autoPauseReason, clearAutoPause:()=>{autoPauseReason='';}, discardStaleRequests,
      setFastMode:value=>{fastMode=value;discardStaleRequests();drainRequestQueue();},
      setRetrySeconds:value=>{config.glmRetrySeconds=value;},
      setVisibility:value=>{document.visibilityState=value;discardStaleRequests();drainRequestQueue();},
      move:()=>{revision++;discardStaleRequests();}, setPath:p=>{location.pathname=p;},
      finish:(index,body={ok:true})=>sent[index].resolve({status:200,responseText:JSON.stringify({choices:[{message:{content:JSON.stringify(body)}}]})})};
  `, sandbox);
  return {
    ...sandbox.api,
    now: () => now,
    timerCount: () => timers.size,
    advance(milliseconds) {
      now += milliseconds;
      for (const [id, timer] of timers) {
        if (timer.deadline > now) continue;
        timers.delete(id);
        timer.callback();
      }
    }
  };
}
const tick = () => new Promise(resolve => setImmediate(resolve));
const submit = (api, term, automatic = false, valid = () => true) => api.model(automatic ? 'select' : 'define', {term}, {automatic, valid});
const failure = (status = 429, code = '1305', headers = 'Retry-After: 90\r\n', message = 'PRIVATE_PROVIDER_TEXT') => ({
  status, responseHeaders: headers, responseText: JSON.stringify({ error: { code, message } })
});
const sentTerms = api => Array.from(api.sent, request => request.data.term);

test('one active request, manual priority, and automatic fairness after three manual dispatches', async () => {
  const h = harness();
  const promises = [submit(h, 'first'), submit(h, 'auto', true), submit(h, 'm2'), submit(h, 'm3'), submit(h, 'm4')];
  await tick();
  assert.equal(h.sent.length, 1);
  const order = [];
  for (let index = 0; index < 5; index++) {
    order.push(h.sent[index].data.term);
    h.finish(index);
    await tick();
  }
  await Promise.all(promises);
  assert.deepEqual(order, ['first', 'm2', 'm3', 'auto', 'm4']);
  assert.equal(h.counted.length, 5);
});

test('shared queued consumers survive one obsolete view and account only once', async () => {
  const h = harness();
  let firstValid = true;
  const active = submit(h, 'active');
  const first = submit(h, 'shared', false, () => firstValid);
  const second = submit(h, 'shared');
  await tick();
  firstValid = false;
  h.discardStaleRequests();
  assert.equal(h.requestQueue.length, 1);
  h.finish(0);
  await tick();
  assert.equal(h.sent.length, 2);
  h.finish(1);
  await Promise.all([active, first, second]);
  assert.equal(h.counted.length, 2);
  await submit(h, 'shared');
  assert.equal(h.sent.length, 2);
});

test('navigation rejects every unstarted old-page request without consuming usage', async () => {
  const h = harness();
  const active = submit(h, 'active');
  const queued = submit(h, 'stale').catch(error => error);
  await tick();
  h.setPath('/next');
  h.discardStaleRequests();
  const error = await queued;
  assert.equal(error.cancelled, true);
  assert.equal(h.counted.length, 1);
  h.finish(0);
  await active;
  await tick();
  assert.equal(h.sent.length, 1);
});

for (const [label, code] of [['generic HTTP 429', ''], ['busy Zhipu 1305', '1305']]) {
  test(`${label} from an older request dispatches the valid queued manual lookup once and stops automatic work`, async () => {
    const h = harness();
    const active = submit(h, 'active').catch(error => error);
    const automatic = submit(h, 'automatic', true).catch(error => error);
    const next = submit(h, 'next');
    const shared = submit(h, 'next');
    await tick();
    assert.equal(h.sent.length, 1);
    h.sent[0].resolve(failure(429, code));
    await active;
    await tick();
    assert.deepEqual(sentTerms(h), ['active', 'next']);
    assert.equal(h.counted.length, 2);
    assert.equal(h.providerCooldowns.get(ENDPOINT), NOW + 90_000);
    h.finish(1);
    await Promise.all([next, shared]);
    await automatic;
    h.advance(120_000);
    await tick();
    assert.deepEqual(sentTerms(h), ['active', 'next']);
    assert.equal(h.timerCount(), 0);
  });
}

test('a failed same-key request releases immediately for manual retry while usage storage is still pending', async () => {
  const h = harness({ slowFlush: true });
  const failed = submit(h, 'contrition').catch(error => error);
  await tick();
  h.sent[0].resolve(failure());
  const error = await failed;
  assert.match(error.message, /服务繁忙/);
  assert.equal(h.storageWrites.length, 1);
  const retried = submit(h, 'contrition');
  const shared = submit(h, 'contrition');
  await tick();
  assert.deepEqual(sentTerms(h), ['contrition', 'contrition']);
  assert.equal(h.storageWrites.length, 1); // The first usage write is deliberately unresolved.
  h.finish(1);
  await Promise.all([retried, shared]);
  assert.equal(h.counted.length, 2);
  assert.equal(h.storageWrites.length, 2);
  for (const resolve of h.storageWrites) resolve();
  await tick();
  assert.equal(h.jobs.size, 0);
  assert.equal(h.sent.length, 2);
});

for (const task of ['define', 'select', 'example', 'gloss']) {
  test(`manual ${task} retries immediately during Retry-After 90 and shares its active context`, async () => {
    const h = harness();
    const data = {term: 'contrition'};
    const options = {valid: () => true};
    const first = h.model(task, data, options).catch(error => error);
    await tick();
    h.sent[0].resolve(failure());
    const error = await first;
    await tick();
    assert.match(error.message, /服务繁忙/);
    assert.doesNotMatch(error.message, /额度|欠费|速率限制|PRIVATE_PROVIDER_TEXT/);
    assert.equal(h.providerCooldowns.get(ENDPOINT), NOW + 90_000);
    const retried = h.model(task, data, options);
    const shared = h.model(task, data, options);
    await tick();
    assert.equal(h.sent.length, 2);
    assert.equal(h.counted.length, 2);
    assert.ok(h.counted.every(request => request.automatic === false));
    h.finish(1);
    await Promise.all([retried, shared]);
    const cached = await h.model(task, data, options);
    assert.equal(cached.ok, true);
    assert.equal(h.sent.length, 2);
    h.advance(120_000);
    await tick();
    assert.equal(h.sent.length, 2);
    assert.equal(h.timerCount(), 0);
  });
}

test('cached definitions remain readable while an uncached manual retry is allowed during backoff', async () => {
  const h = harness();
  const cached = submit(h, 'cached');
  await tick();
  h.finish(0, {definition: 'Saved definition'});
  await cached;
  h.rememberCooldown(failure(), 'zhipu', ENDPOINT);
  const result = await submit(h, 'cached');
  assert.equal(result.definition, 'Saved definition');
  assert.equal(h.sent.length, 1);
  const uncached = submit(h, 'new');
  await tick();
  assert.equal(h.sent.length, 2);
  h.finish(1);
  await uncached;
});

const backoffs = [
  ['numeric Retry-After', failure(429, '', 'Retry-After: 10\r\n'), 10],
  ['HTTP-date Retry-After', failure(429, '', 'retry-after: Tue, 06 Oct 2026 12:00:10 GMT\r\n'), 10],
  ['missing Retry-After', failure(429, '', ''), 30],
  ['invalid Retry-After', failure(429, '', 'Retry-After: PRIVATE_UNTRUSTED_VALUE\r\n'), 30],
  ['non-429 Zhipu 1302', failure(400, '1302', ''), 30],
  ['non-429 Zhipu 1305', failure(503, 1305, ''), 30]
];
for (const [label, response, seconds] of backoffs) {
  test(`${label} blocks only automatic work, including resume, without scheduling an expiry retry`, async () => {
    const h = harness();
    h.rememberCooldown(response, 'zhipu', ENDPOINT);
    assert.equal(h.providerCooldowns.get(ENDPOINT), NOW + seconds * 1000);
    h.clearAutoPause();
    const first = await submit(h, 'automatic', true).catch(error => error);
    assert.match(first.message, new RegExp(`自动标记已暂停：脚本还会等待 ${seconds} 秒`));
    assert.match(first.message, /主动查词和手动重试仍可使用/);
    assert.doesNotMatch(first.message, /服务正在冷却|PRIVATE_UNTRUSTED_VALUE/);
    h.advance(3000);
    h.clearAutoPause();
    const resumed = await submit(h, 'automatic', true).catch(error => error);
    assert.match(resumed.message, new RegExp(`等待 ${seconds - 3} 秒`));
    assert.equal(h.getAutoPause(), resumed.message);
    assert.equal(h.sent.length, 0);
    assert.equal(h.counted.length, 0);
    const manual = submit(h, 'manual');
    await tick();
    assert.deepEqual(sentTerms(h), ['manual']);
    h.finish(0);
    await manual;
    h.advance(seconds * 1000 + 1000);
    await tick();
    assert.deepEqual(sentTerms(h), ['manual']);
    assert.equal(h.timerCount(), 0);
    h.clearAutoPause();
    const deliberateResume = submit(h, 'automatic', true);
    await tick();
    assert.deepEqual(sentTerms(h), ['manual', 'automatic']);
    h.finish(1);
    await deliberateResume;
  });
}

test('Retry-After accepts bounded seconds/date and rejects injection/unbounded values', () => {
  const h = harness();
  const parse = value => h.retryAfterSeconds({responseHeaders: `Retry-After: ${value}\r\n`});
  assert.equal(parse('0.5'), 0.5);
  assert.equal(parse('604800'), 604800);
  assert.equal(parse('604801'), null);
  assert.equal(parse('0'), 0);
  assert.equal(parse('-2'), null);
  assert.equal(parse('Infinity'), null);
  assert.equal(parse('<script>'), null);
  assert.equal(parse(new Date(NOW + 10_000).toUTCString()), 10);
});

test('an explicit Retry-After zero imposes no default automatic delay', async () => {
  const h = harness();
  h.rememberCooldown(failure(429, '', 'Retry-After: 0\r\n'), 'zhipu', ENDPOINT);
  const pending = submit(h, 'automatic', true);
  await tick();
  assert.equal(h.sent.length, 1);
  h.finish(0);
  await pending;
});

for (const [code, meaning, incorrect] of [
  ['1305', /服务繁忙/, /额度|欠费|速率限制/],
  ['1302', /速率限制/, /服务繁忙|欠费/],
  ['1113', /账户欠费/, /服务繁忙|速率限制/],
  ['1308', /周期用量上限/, /服务繁忙|额度已恢复/],
  ['1310', /每周或每月用量上限/, /服务繁忙|额度已恢复/]
]) {
  test(`Zhipu ${code} retains its accurate provider diagnosis on a manual retry`, async () => {
    const h = harness();
    for (let index = 0; index < 2; index++) {
      const pending = submit(h, 'contrition').catch(error => error);
      await tick();
      assert.equal(h.sent.length, index + 1);
      h.sent[index].resolve(failure(429, code));
      const error = await pending;
      await tick();
      assert.match(error.message, meaning);
      assert.match(error.message, new RegExp(`智谱错误码 ${code}`));
      assert.doesNotMatch(error.message, incorrect);
      assert.doesNotMatch(error.message, /PRIVATE_PROVIDER_TEXT|服务正在冷却/);
    }
    h.advance(120_000);
    await tick();
    assert.equal(h.sent.length, 2);
  });
}

test('actual daily quota remains an error after manual retry rather than a promise of available quota', async () => {
  const h = harness();
  for (let index = 0; index < 2; index++) {
    const pending = submit(h, 'contrition').catch(error => error);
    await tick();
    assert.equal(h.sent.length, index + 1);
    h.sent[index].resolve(failure(429, 'insufficient_quota', 'Retry-After: 90\r\n', 'daily token limit reached'));
    const error = await pending;
    await tick();
    assert.match(error.message, /今日 token 额度已到上限/);
    assert.doesNotMatch(error.message, /额度(?:已恢复|充足)|服务正在冷却/);
  }
  assert.equal(h.cache.size, 0);
  h.advance(120_000);
  await tick();
  assert.equal(h.sent.length, 2);
});


test('fast retry waiting frees the transport for another manual consumer and preserves coalescing', async () => {
  const h = harness({ fastMode: true });
  const first = submit(h, 'first');
  await tick();
  h.sent[0].resolve(failure(429, '1305', ''));
  await tick();
  const shared = submit(h, 'first');
  const second = submit(h, 'second');
  await tick();
  assert.deepEqual(sentTerms(h), ['first', 'second']);
  h.finish(1); await second;
  h.advance(400); await tick();
  assert.deepEqual(sentTerms(h), ['first', 'second', 'first']);
  h.finish(2);
  await Promise.all([first, shared]);
  assert.equal(h.counted.length, 3);
  assert.equal(h.jobs.size, 0);
  assert.equal(h.timerCount(), 0);
});

for (const stop of ['mode off', 'hidden']) {
  test(`stopping a valid fast retry (${stop}) settles its original error and clears timers`, async () => {
    const h = harness({ fastMode: true });
    const result = submit(h, 'first').catch(error => error);
    await tick();
    h.sent[0].resolve(failure(429, '1305', ''));
    await tick();
    assert.equal(h.requestQueue.length, 1);
    if (stop === 'mode off') h.setFastMode(false); else h.setVisibility('hidden');
    const error = await result;
    assert.match(error.message, /1305/);
    assert.ok(!error.cancelled);
    h.advance(10000); await tick();
    assert.equal(h.sent.length, 1);
    assert.equal(h.timerCount(), 0);
    assert.equal(h.jobs.size, 0);
  });
}

test('automatic retries cannot overrun the remaining automatic daily budget', async () => {
  const h = harness({ fastMode: true, autoLimit: 2 });
  const result = submit(h, 'paragraph', true).catch(error => error);
  await tick();
  h.sent[0].resolve(failure(429, '1305', '')); await tick();
  h.advance(400); await tick();
  assert.equal(h.sent.length, 2);
  h.sent[1].resolve(failure(429, '1305', '')); await tick();
  const error = await result;
  assert.match(error.message, /1305/);
  h.advance(10000); await tick();
  assert.equal(h.sent.length, 2);
  assert.equal(h.counted.filter(item => item.automatic).length, 2);
  assert.equal(h.timerCount(), 0);
});


test('a retry whose deadline passes behind another active request settles without transmitting', async () => {
  const h = harness({ fastMode: true, retrySeconds: 30 });
  const first = submit(h, 'first').catch(error => error);
  await tick();
  h.sent[0].resolve(failure(429, '1305', '')); await tick();
  const second = submit(h, 'second'); await tick();
  assert.deepEqual(sentTerms(h), ['first', 'second']);
  h.advance(31000); await tick();
  const error = await first;
  assert.match(error.message, /1305/);
  h.finish(1); await second;
  assert.equal(h.sent.length, 2);
  assert.equal(h.timerCount(), 0);
});

test('changing retry duration cannot extend the captured deadline of a waiting operation', async () => {
  const h = harness({ fastMode: true, retrySeconds: 30 });
  const first = submit(h, 'first').catch(error => error);
  await tick();
  h.sent[0].resolve(failure(429, '1305', 'Retry-After: 29.8\r\n')); await tick();
  h.setRetrySeconds(120);
  h.advance(29800); await tick();
  assert.equal(h.sent.length, 2);
  h.sent[1].resolve(failure(429, '1305', '')); await tick();
  assert.match((await first).message, /1305/);
  h.advance(90000); await tick();
  assert.equal(h.sent.length, 2);
});

test('an already transmitted retry may return a useful result beyond its retry window', async () => {
  const h = harness({ fastMode: true, retrySeconds: 30 });
  const first = submit(h, 'first'); await tick();
  h.sent[0].resolve(failure(429, '1305', 'Retry-After: 29\r\n')); await tick();
  h.advance(29000); await tick();
  h.advance(30000); await tick();
  h.finish(1, { recovered: true });
  assert.equal((await first).recovered, true);
  assert.equal(h.sent.length, 2);
  assert.equal(h.cache.size, 1);
});

for (const [random, delay] of [[0, 300], [.999, 500]]) {
  test(`fast mode waits ${delay} ms at the jitter boundary and never duplicates a pending transport`, async () => {
    const h = harness({ fastMode: true, random });
    const pending = submit(h, 'first'); await tick();
    h.advance(3000); await tick();
    assert.equal(h.sent.length, 1);
    h.sent[0].resolve(failure(429, '1305', '')); await tick();
    h.advance(delay - 1); await tick();
    assert.equal(h.sent.length, 1);
    h.advance(1); await tick();
    assert.equal(h.sent.length, 2);
    h.advance(3000); await tick();
    assert.equal(h.sent.length, 2);
    h.finish(1); await pending;
    assert.equal(h.counted.length, 2);
    assert.equal(h.timerCount(), 0);
  });
}

test('continuous retries wait for provider advice beyond finite windows, then recover and reuse the cache', async () => {
  const h = harness({ fastMode: true, retrySeconds: 0 });
  const pending = submit(h, 'first'); await tick();
  h.sent[0].resolve(failure(429, '1305', 'Retry-After: 150\r\n')); await tick();
  h.advance(149999); await tick();
  assert.equal(h.sent.length, 1);
  h.advance(1); await tick();
  assert.equal(h.sent.length, 2);
  h.sent[1].resolve(failure(429, '1305', '')); await tick();
  h.advance(400); await tick();
  assert.equal(h.sent.length, 3);
  h.finish(2, { recovered: true });
  assert.equal((await pending).recovered, true);
  assert.equal((await submit(h, 'first')).recovered, true);
  assert.equal(h.sent.length, 3);
  assert.equal(h.counted.length, 3);
  assert.equal(h.timerCount(), 0);
});

test('continuous waiting creates no infinite expiry timer while another manual request owns the transport', async () => {
  const h = harness({ fastMode: true, retrySeconds: 0 });
  let current = true;
  const first = submit(h, 'first', false, () => current).catch(error => error);
  await tick();
  h.sent[0].resolve(failure(429, '1305', '')); await tick();
  const second = submit(h, 'second'); await tick();
  h.advance(180000); await tick();
  assert.deepEqual(sentTerms(h), ['first', 'second']);
  assert.equal(h.timerCount(), 0);
  current = false; h.discardStaleRequests();
  assert.equal((await first).cancelled, true);
  h.finish(1); await second;
  assert.equal(h.sent.length, 2);
  assert.equal(h.timerCount(), 0);
});

test('continuous automatic retries still stop at the daily automatic budget', async () => {
  const h = harness({ fastMode: true, retrySeconds: 0, autoLimit: 2 });
  const pending = submit(h, 'paragraph', true).catch(error => error);
  await tick();
  h.sent[0].resolve(failure(429, '1305', '')); await tick();
  h.advance(400); await tick();
  h.sent[1].resolve(failure(429, '1305', '')); await tick();
  assert.match((await pending).message, /1305/);
  h.advance(180000); await tick();
  assert.equal(h.sent.length, 2);
  assert.equal(h.counted.filter(item => item.automatic).length, 2);
  assert.equal(h.timerCount(), 0);
});

test('switching to continuous cannot extend an already captured finite window', async () => {
  const h = harness({ fastMode: true, retrySeconds: 30 });
  const pending = submit(h, 'first').catch(error => error); await tick();
  h.sent[0].resolve(failure(429, '1305', 'Retry-After: 29.8\r\n')); await tick();
  h.setRetrySeconds(0);
  h.advance(29800); await tick();
  h.sent[1].resolve(failure(429, '1305', '')); await tick();
  assert.match((await pending).message, /1305/);
  h.advance(180000); await tick();
  assert.equal(h.sent.length, 2);
});

for (const [label, response] of [
  ['quota', failure(429, '1308', 'Retry-After: 1\r\n')],
  ['quota reported with a server error', failure(503, '', '', 'daily token quota exceeded')],
  ['authentication', failure(401, '1000', '')],
  ['unadvised rate limit', failure(429, '1302', '')],
  ['unclassified 429', failure(429, '', '')]
]) test(`continuous mode stops on ${label}`, async () => {
  const h = harness({ fastMode: true, retrySeconds: 0 });
  const pending = submit(h, 'first').catch(error => error); await tick();
  h.sent[0].resolve(response);
  assert.ok((await pending).message); await tick();
  h.advance(180000); await tick();
  assert.equal(h.sent.length, 1);
  assert.equal(h.timerCount(), 0);
});


test('cancelled dictionary preparation sends and meters no inference, while duplicate consumers share preparation', async () => {
  let release, preparations = 0;
  const h = harness({ dictionaryReference: () => { preparations++; return new Promise(resolve => { release = resolve; }); } });
  let valid = true;
  const first = submit(h, 'bank', false, () => valid);
  const second = submit(h, 'bank', false, () => valid);
  const results = Promise.allSettled([first, second]);
  await tick();
  assert.equal(preparations, 1); assert.equal(h.sent.length, 0); assert.equal(h.counted.length, 0);
  valid = false; release(null);
  const settled = await results;
  assert.ok(settled.every(item => item.status === 'rejected' && item.reason.cancelled));
  assert.equal(h.sent.length, 0); assert.equal(h.counted.length, 0);
});
