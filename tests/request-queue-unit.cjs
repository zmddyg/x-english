// Dependency-free tests of the production scheduler, not a second implementation.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require('node:path').join(__dirname, '..', 'x-english.user.js'), 'utf8');
const scheduler = source.slice(source.indexOf('  function cancelledRequest()'), source.indexOf('  function uiError('));
const retry = source.slice(source.indexOf('  function retryAfterSeconds('), source.indexOf('  function retryAfterMessage('));
function harness() {
  const sandbox = { Date, URL, setTimeout, clearTimeout };
  vm.runInNewContext(`
    const jobs = new Map(), requestQueue = [], providerCooldowns = new Map(), cache = new Map();
    let activeRequest = null, manualStreak = 0, revision = 1, configEpoch = 0, isOpen = true;
    let autoPauseReason = '', usageStorageIssue = false, configReadFailed = false;
    const config = {endpoint:'https://example.test/api', model:'mock'}, location = {origin:'https://x.com', pathname:'/home'};
    const cacheReady = Promise.resolve(), usageReady = Promise.resolve(), sent = [], counted = [];
    const platformEnabled = () => true, configError = () => '', automaticBudgetReached = () => false;
    const cacheKey = (task, data) => JSON.stringify([task,data]);
    const updateHomeStatus = () => {}, flushUsage = async () => {};
    const pauseAutomatic = message => { autoPauseReason = message; };
    const recordRequestUsage = (task, automatic) => counted.push({task,automatic});
    const cachePut = async (key,value) => { cache.set(key,value); };
    const validateResult = (task,value) => value;
    const decodeResponse = response => { if(response.status !== 200) throw new Error('provider error'); return response.body; };
    const zhipuErrorCode = response => response.code || '';
    function requestCompletion(task,data) {
      let resolve,reject; const promise = new Promise((a,b) => {resolve=a;reject=b;});
      const result = {promise,provider:'zhipu',cancel:()=>reject(cancelledRequest())};
      sent.push({task,data,resolve,reject}); return result;
    }
    ${retry}\n${scheduler}
    this.api = {model,sent,counted,jobs,cache,requestQueue,providerCooldowns,rememberCooldown,retryAfterSeconds,
      getAutoPause:()=>autoPauseReason, clearAutoPause:()=>{autoPauseReason='';}, discardStaleRequests, move:()=>{revision++;discardStaleRequests();}, setPath:p=>{location.pathname=p;},
      finish:(index,body={ok:true})=>sent[index].resolve({status:200,body})};
  `, sandbox);
  return sandbox.api;
}
const tick = () => new Promise(resolve => setImmediate(resolve));
const submit = (api, term, automatic = false, valid = () => true) => api.model(automatic ? 'select' : 'define', {term}, {automatic, valid});
test('one active request, manual priority, and automatic fairness after three manual dispatches', async () => {
  const h=harness();
  const promises=[submit(h,'first'), submit(h,'auto',true), submit(h,'m2'),submit(h,'m3'),submit(h,'m4')];
  await tick(); assert.equal(h.sent.length,1);
  const order=[];
  for(let i=0;i<5;i++){order.push(h.sent[i].data.term);h.finish(i);await tick();}
  await Promise.all(promises);
  assert.deepEqual(order,['first','m2','m3','auto','m4']);
  assert.equal(h.counted.length,5);
});
test('shared queued consumers survive one obsolete view and account only once', async () => {
  const h=harness();let firstValid=true;
  const active=submit(h,'active'), first=submit(h,'shared',false,()=>firstValid), second=submit(h,'shared');
  await tick();firstValid=false;h.discardStaleRequests();assert.equal(h.requestQueue.length,1);
  h.finish(0);await tick();assert.equal(h.sent.length,2);h.finish(1);
  await Promise.all([active,first,second]);assert.equal(h.counted.length,2);
  await submit(h,'shared');assert.equal(h.sent.length,2);
});
test('navigation rejects every unstarted old-page request without consuming usage', async () => {
  const h=harness();const active=submit(h,'active');const queued=submit(h,'stale').catch(e=>e);
  await tick();h.setPath('/next');h.discardStaleRequests();const error=await queued;
  assert.equal(error.cancelled,true);assert.equal(h.counted.length,1);
  h.finish(0);await active;await tick();assert.equal(h.sent.length,1);
});
test('provider failure cools and rejects queued sends rather than scheduling a retry', async () => {
  const h=harness();const active=submit(h,'active').catch(e=>e);const next=submit(h,'next').catch(e=>e);
  await tick();h.sent[0].resolve({status:429,responseHeaders:'Retry-After: 60\r\n'});
  await Promise.all([active,next]);await tick();assert.equal(h.sent.length,1);assert.equal(h.counted.length,1);
  assert.ok(h.providerCooldowns.get('https://example.test/api') > Date.now()+59000);
});
test('Retry-After accepts bounded seconds/date and rejects injection/unbounded values', () => {
  const h=harness();const parse=value=>h.retryAfterSeconds({responseHeaders:`Retry-After: ${value}\r\n`});
  assert.equal(parse('0.5'),.5);assert.equal(parse('604800'),604800);assert.equal(parse('604801'),null);
  assert.equal(parse('0'),0);assert.equal(parse('-2'),null);assert.equal(parse('Infinity'),null);assert.equal(parse('<script>'),null);
  const seconds=parse(new Date(Date.now()+10000).toUTCString());assert.ok(seconds>8 && seconds<=10);
});

test('an explicit automatic resume inside cooldown re-pauses instead of allowing retry churn', async () => {
  const h=harness();h.rememberCooldown({status:429,responseHeaders:'Retry-After: 60\r\n'},'zhipu','https://example.test/api');
  h.clearAutoPause();const error=await submit(h,'auto',true).catch(e=>e);
  assert.match(error.message,/冷却/);assert.match(h.getAutoPause(),/冷却/);assert.equal(h.sent.length,0);
});
test('an explicit Retry-After zero permits a later manual request without imposing default delay', async () => {
  const h=harness();h.rememberCooldown({status:429,responseHeaders:'Retry-After: 0\r\n'},'zhipu','https://example.test/api');
  const pending=submit(h,'manual');await tick();assert.equal(h.sent.length,1);h.finish(0);await pending;
});
