const { test, expect } = require('@playwright/test');
const { SENTENCE, DEFINITION, mount, dialog, openLauncherMenu, close } = require('./helpers');

const KEY = 'xenglish.saved.v1';
const action = (page, name) => dialog(page).getByRole('button', { name, exact: true });
const row = (page, term) => action(page, `查看收藏 ${term}`);

function entry(index) {
  const term = index ? `expression${index}` : 'contrition';
  const context = index ? `The author used ${term} while describing this unusual approach to the problem.` : SENTENCE;
  const start = context.indexOf(term);
  return { id: `motion-record-${index}`, term, context, start, end: start + term.length,
    source: { url: `https://x.com/alex/status/${1001 + index}`, title: 'Reading context', site: 'x' },
    definition: { ...DEFINITION, chineseNote: '', phonetic: '', partOfSpeech: 'noun' }, example: null, note: '', mastered: false,
    createdAt: 1700000000000 - index, updatedAt: 1700000000000 - index };
}

async function mountCollection(page) {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await mount(page, { beforeInject: async current => {
    await current.evaluate(async ({ key, entries }) => {
      await window.GM.setValue(key, { version: 1, entries });
      window.__modalMotions = [];
      window.__pauseModalMotion = false;
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (frames, options) {
        const animation = animate.call(this, frames, options);
        window.__modalMotions.push({ node: this, animation });
        if (window.__pauseModalMotion) animation.pause();
        return animation;
      };
      const read = window.GM.getValue;
      window.__holdCollectionRead = false;
      window.GM.getValue = (name, fallback) => name === key && window.__holdCollectionRead
        ? new Promise(resolve => { window.__releaseCollectionRead = () => {
          window.__holdCollectionRead = false;
          resolve(read(name, fallback));
        }; }) : read(name, fallback);
    }, { key: KEY, entries: Array.from({ length: 14 }, (_, index) => entry(index)) });
  } });
  await openLauncherMenu(page);
  await page.getByRole('menuitem', { name: '收藏', exact: true }).tap();
  await expect(row(page, 'contrition')).toBeVisible();
}

const log = page => page.evaluate(() => window.__modalMotions.map(({ node, animation }) => ({
  id: animation.id, state: animation.playState, sheet: node.matches('.sheet'),
  body: node.matches('.body'), start: animation.startTime, end: animation.effect.getComputedTiming().endTime,
  properties: [...new Set(animation.effect.getKeyframes().flatMap(Object.keys))]
})));
const count = async (page, id) => (await log(page)).filter(value => value.id === id).length;
const finish = page => page.evaluate(async () => {
  window.__pauseModalMotion = false;
  for (const { animation } of window.__modalMotions) {
    if (!['idle', 'finished'].includes(animation.playState)) animation.finish();
  }
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
});
const click = locator => locator.evaluate(node => node.click());
const noRequests = async page => expect(await page.evaluate(() => ({ ai: window.__gm.requests.length,
  dictionary: window.__gm.dictionaryRequests.length }))).toEqual({ ai: 0, dictionary: 0 });

async function navigationPose(page) {
  return page.evaluate(async () => {
    const record = window.__modalMotions.filter(value => value.animation.id === 'xenglish-navigate').at(-1);
    record.animation.currentTime = 120;
    await new Promise(resolve => requestAnimationFrame(resolve));
    const style = getComputedStyle(record.node);
    return { x: new DOMMatrixReadOnly(style.transform).m41, opacity: Number(style.opacity),
      state: record.animation.playState };
  });
}

test('collection enters once and detail/back share the same shell with one reversible content lane', async ({ page }) => {
  await mountCollection(page);
  expect(await count(page, 'xenglish-panel')).toBe(1);
  expect(await count(page, 'xenglish-backdrop')).toBe(1);
  await finish(page);
  await page.evaluate(() => { window.__pauseModalMotion = true; });
  await click(row(page, 'contrition'));
  await expect(dialog(page).getByRole('heading', { name: 'contrition', exact: true })).toBeVisible();
  const forward = await navigationPose(page);
  expect(forward.x).toBeGreaterThan(0);
  expect(forward.opacity).toBeGreaterThan(0);
  expect(forward.opacity).toBeLessThan(1);
  expect(forward.state).toBe('paused');
  expect(await count(page, 'xenglish-panel')).toBe(1);
  expect(await count(page, 'xenglish-backdrop')).toBe(1);
  await click(action(page, '返回收藏'));
  await expect(dialog(page).getByLabel('搜索收藏', { exact: true })).toBeVisible();
  const backward = await navigationPose(page);
  expect(backward.x).toBeLessThan(0);
  const navigation = (await log(page)).filter(value => value.id === 'xenglish-navigate');
  expect(navigation).toHaveLength(2);
  expect(navigation[0].state).toBe('idle');
  expect(navigation.every(value => value.body && !value.sheet)).toBe(true);
  for (const value of navigation) expect(value.properties.filter(property =>
    !['opacity', 'transform', 'offset', 'computedOffset', 'easing', 'composite'].includes(property))).toEqual([]);
  expect(await count(page, 'xenglish-panel')).toBe(1);
  expect(await count(page, 'xenglish-backdrop')).toBe(1);
  await finish(page);
  await expect(dialog(page).locator('.body')).toHaveCSS('transform', 'none');
  await noRequests(page);
});

test('only visible collection rows enter on a shared clock and typing does not replay the list', async ({ page }) => {
  await mountCollection(page);
  const rows = (await log(page)).filter(value => value.id === 'xenglish-saved-row');
  expect(rows.length).toBeGreaterThan(0);
  expect(rows.length).toBeLessThanOrEqual(6);
  expect(new Set(rows.map(value => value.start)).size).toBe(1);
  expect(new Set(rows.map(value => value.end)).size).toBe(1);
  await finish(page);
  await dialog(page).getByLabel('搜索收藏', { exact: true }).fill('expression1');
  await expect(dialog(page).locator('.saved-row-main')).toHaveCount(5);
  expect(await count(page, 'xenglish-saved-row')).toBe(rows.length);
  await noRequests(page);
});

test('a slow collection refresh preserves the current surface and close rejects its late result', async ({ page }) => {
  await mountCollection(page); await finish(page);
  await row(page, 'contrition').tap(); await finish(page);
  const before = await dialog(page).boundingBox();
  await page.evaluate(() => { window.__holdCollectionRead = true; });
  await click(action(page, '返回收藏'));
  await expect(dialog(page).locator('.body')).toHaveAttribute('aria-busy', 'true');
  expect(await dialog(page).locator('.body').evaluate(node => node.inert)).toBe(true);
  await expect(dialog(page).locator('.saved-detail')).toHaveCount(1);
  await expect(dialog(page).locator('.saved-library')).toHaveCount(0);
  const waiting = await dialog(page).boundingBox();
  expect(Math.abs(waiting.height - before.height)).toBeLessThanOrEqual(1);
  await expect(action(page, '关闭')).toBeEnabled();
  await close(page);
  await page.evaluate(() => window.__releaseCollectionRead());
  await finish(page);
  await expect(dialog(page)).toBeHidden();
  await expect(dialog(page).locator('.saved-library')).toHaveCount(0);
  expect(await page.locator('#xenglish-root .sheet .body').evaluate(node => node.inert)).toBe(false);
  expect(await page.evaluate(() => document.body.inert)).toBe(false);
  await noRequests(page);
});

test('reduced motion immediately settles navigation and leaves collection controls usable', async ({ page }) => {
  await mountCollection(page); await finish(page);
  await page.evaluate(() => { window.__pauseModalMotion = true; });
  await click(row(page, 'contrition'));
  await expect(dialog(page).locator('.saved-detail')).toBeVisible();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(dialog(page).locator('.body')).toHaveCSS('transform', 'none');
  expect((await log(page)).filter(value => value.id === 'xenglish-navigate').at(-1).state).toBe('idle');
  expect(await dialog(page).locator('.body').evaluate(node => node.inert)).toBe(false);
  await action(page, '返回收藏').tap();
  await expect(row(page, 'contrition')).toBeVisible();
  expect(await dialog(page).evaluate(node => node.getAnimations({ subtree: true }).length)).toBe(0);
  await noRequests(page);
});
