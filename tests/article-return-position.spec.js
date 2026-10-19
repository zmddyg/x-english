const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const { mount, MANUAL_CONFIG, DEFINITION, dialog, openLauncherMenu, openHome, openSettings, close } = require('./helpers');

const fixture = fs.readFileSync(path.join(__dirname, 'wikipedia-fixture.html'), 'utf8');
const url = 'https://en.wikipedia.org/wiki/Acoustic_discernment';
const action = (page, name) => dialog(page).getByRole('button', { name, exact: true });

async function setup(page) {
  await mount(page, { fixture, url, config: { ...MANUAL_CONFIG, wikipediaEnabled: true }, beforeInject: async current => {
    await current.emulateMedia({ reducedMotion: 'reduce' });
    await current.evaluate(async definition => {
      const context = document.querySelector('#wiki-c').textContent;
      const term = 'assiduous';
      const start = context.indexOf(term);
      await GM.setValue('xenglish.saved.v1', { version: 1, entries: [{ id: 'deep-article-record', term, context,
        start, end: start + term.length, source: { url: location.href, title: 'Acoustic discernment', site: 'wikipedia' },
        definition: { ...definition, partOfSpeech: 'adjective', phonetic: '', chineseNote: '' }, example: null,
        note: '', mastered: false, createdAt: 1700000000000, updatedAt: 1700000000000 }] });
      // A native body scroller reproduces the article return failure without mocking scroll APIs.
      document.documentElement.style.overflow = 'hidden';
      document.body.style.cssText += ';height:100vh;overflow-y:auto';
      document.body.scrollTop = document.querySelector('#wiki-c').offsetTop - 220;
    }, DEFINITION);
  } });
  expect((await position(page)).body).toBeGreaterThan(1000);
}

const position = page => page.evaluate(() => ({ window: scrollY, body: document.body.scrollTop,
  target: document.querySelector('#wiki-c').getBoundingClientRect().top }));
async function samePosition(page, origin) {
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect.poll(() => position(page)).toEqual(origin);
  expect(await page.evaluate(() => ({ ai: __gm.requests.length, dictionary: __gm.dictionaryRequests.length })))
    .toEqual({ ai: 0, dictionary: 0 });
}

test('deep Wikipedia collection detail and list return retain the original paragraph', async ({ page }) => {
  await setup(page);
  const origin = await position(page);
  await openLauncherMenu(page);
  expect(await position(page)).toEqual(origin);
  await page.getByRole('menuitem', { name: '收藏', exact: true }).click();
  await action(page, '查看收藏 assiduous').click();
  await action(page, '返回收藏').click();
  await action(page, '关闭').focus();
  await page.keyboard.press('Shift+Tab');
  expect(await dialog(page).evaluate(node => {
    const target = node.getRootNode().activeElement;
    const area = node.querySelector('.body');
    if (!area.contains(target)) return true;
    const bounds = target.getBoundingClientRect(), viewport = area.getBoundingClientRect();
    return bounds.top >= viewport.top - 1 && bounds.bottom <= viewport.bottom + 1;
  })).toBe(true);
  await close(page);
  await samePosition(page, origin);
});

test('reading control and settings keep one source position and a later session captures a fresh position', async ({ page }) => {
  await setup(page);
  const origin = await position(page);
  await openHome(page);
  await openSettings(page);
  await action(page, '取消').click();
  await action(page, '查看收藏').click();
  await close(page);
  await samePosition(page, origin);
  await page.evaluate(() => { document.body.scrollTop += 230; });
  const later = await position(page);
  expect(later.body).not.toBe(origin.body);
  await openHome(page);
  await close(page);
  await samePosition(page, later);
});

test('a new Wikipedia section destination during a modal is not overwritten by the old offset', async ({ page }) => {
  await setup(page);
  const origin = await position(page);
  await openHome(page);
  await page.evaluate(() => {
    history.replaceState(null, '', '#Evidence');
    document.body.scrollTop = document.querySelector('#Evidence').offsetTop - 120;
  });
  const destination = await position(page);
  expect(destination.body).not.toBe(origin.body);
  await close(page);
  await samePosition(page, destination);
  // Include the Safari settle frame: stale deferred restoration must also stay retired.
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await samePosition(page, destination);
});

test('ordinary Wikipedia viewport return is instant and preserves site overflow declarations', async ({ page }) => {
  await mount(page, { fixture, url, config: { ...MANUAL_CONFIG, wikipediaEnabled: true }, beforeInject: async current => {
    await current.emulateMedia({ reducedMotion: 'reduce' });
    await current.evaluate(() => {
      for (const node of [document.documentElement, document.body]) {
        node.style.setProperty('overflow-x', 'hidden', 'important');
        node.style.setProperty('overflow-y', 'auto', 'important');
        node.style.setProperty('scroll-behavior', 'smooth', 'important');
      }
      window.scrollTo({ top: document.querySelector('#wiki-c').offsetTop - 220, behavior: 'instant' });
    });
  } });
  const origin = await position(page);
  expect(origin.window).toBeGreaterThan(1000);
  const styles = () => page.evaluate(() => [document.documentElement, document.body].map(node =>
    ['overflow-x', 'overflow-y', 'scroll-behavior'].map(name => [name, node.style.getPropertyValue(name), node.style.getPropertyPriority(name)])));
  const originalStyles = await styles();
  await openHome(page);
  await openSettings(page);
  await action(page, '取消').click();
  await close(page);
  // Observe the first frame too: site smooth scrolling must not animate the source return.
  expect(await position(page)).toEqual(origin);
  await samePosition(page, origin);
  expect(await styles()).toEqual(originalStyles);
});
