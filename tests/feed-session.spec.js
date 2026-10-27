const { test, expect } = require('@playwright/test');
const { DEFAULT_CONFIG, DEFINITION, SENTENCE, mount, dialog, pickWord, requests, requestCount, scrollPage } = require('./helpers');

const entry = page => page.locator('#xenglish-root').locator('.launcher');
const source = id => `#${id} [data-testid="tweetText"]`;

async function start(page, options = {}) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await mount(page, options);
  await entry(page).tap();
  await expect(dialog(page)).toHaveClass(/inline-mode/);
}

async function center(page, id) {
  const y = await page.locator(source(id)).evaluate(node => Math.max(0, scrollY + node.getBoundingClientRect().top - innerHeight * .4));
  await scrollPage(page, y);
  await expect(pickWord(page, id === 'tweet-a' ? 'contrition' : 'coffee')).toHaveCSS('pointer-events', 'auto');
}

async function originalPoint(page, id, term) {
  return page.locator(source(id)).evaluate((root, term) => {
    const start = root.textContent.indexOf(term);
    const end = start + term.length;
    const range = document.createRange();
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let offset = 0; let node; let begun = false;
    while ((node = walker.nextNode())) {
      const next = offset + node.length;
      if (!begun && start >= offset && start < next) { range.setStart(node, start - offset); begun = true; }
      if (begun && end <= next) { range.setEnd(node, end - offset); break; }
      offset = next;
    }
    const rect = [...range.getClientRects()].find(rect => rect.width && rect.height);
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  }, term);
}

test('one launcher enters feed-wide picking without post buttons or automatic requests', async ({ page }) => {
  let before;
  await start(page, { config: DEFAULT_CONFIG, beforeInject: async page => { before = await page.locator('main').innerHTML(); } });
  await expect(page.locator('[data-xenglish-trigger]')).toHaveCount(0);
  await expect(page.locator('#xenglish-control-motion')).toHaveCount(0);
  await expect(pickWord(page, 'contrition')).toBeVisible();
  await expect(pickWord(page, 'coffee')).toBeVisible();
  await page.waitForTimeout(1500);
  expect(await requestCount(page)).toBe(0);
  expect(await page.locator('main').innerHTML()).toBe(before);
});

test('a single feed session follows later tweets and each lookup sends only the tapped tweet', async ({ page }) => {
  await start(page);
  await pickWord(page, 'contrition').tap();
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  await center(page, 'tweet-b');
  await pickWord(page, 'coffee').tap();
  await expect(dialog(page).getByRole('heading', { name: 'coffee', exact: true })).toBeVisible();
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  const calls = await requests(page);
  expect(calls.map(call => [call.input.task, call.input.term])).toEqual([['define', 'contrition'], ['define', 'coffee']]);
  expect(calls[0].input.tweet).toBe(SENTENCE);
  expect(calls[1].input.tweet).toBe(await page.locator(source('tweet-b')).textContent());
});

test('a newly loaded tweet becomes selectable without re-entering the mode or prefetching', async ({ page }) => {
  await start(page, { config: DEFAULT_CONFIG });
  const text = 'A perspicacious reader notices which distinctions matter.';
  await page.locator('main').evaluate((main, text) => {
    const article = document.createElement('article');
    article.id = 'tweet-c'; article.setAttribute('data-testid', 'tweet');
    const paragraph = document.createElement('div');
    paragraph.setAttribute('data-testid', 'tweetText'); paragraph.lang = 'en'; paragraph.textContent = text;
    article.append(paragraph); main.append(article);
    const space = document.createElement('div'); space.style.height = '900px'; main.append(space);
  }, text);
  const y = await page.locator(source('tweet-c')).evaluate(node => scrollY + node.getBoundingClientRect().top - innerHeight * .4);
  await scrollPage(page, y);
  await expect(pickWord(page, 'perspicacious')).toHaveCSS('pointer-events', 'auto');
  await expect(dialog(page)).toHaveClass(/inline-mode/);
  expect(await requestCount(page)).toBe(0);
  await pickWord(page, 'perspicacious').tap();
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  expect((await requests(page)).map(call => call.input)).toEqual([expect.objectContaining({ task: 'define', tweet: text, term: 'perspicacious' })]);
});

test('original text taps still work throughout the feed when transparent hit targets are unavailable', async ({ page }) => {
  await start(page);
  await page.locator('#xenglish-root').evaluate(host => {
    const style = document.createElement('style'); style.textContent = '.inline-hit { pointer-events:none !important }';
    host.shadowRoot.append(style);
  });
  const first = await originalPoint(page, 'tweet-a', 'contrition');
  await page.touchscreen.tap(first.x, first.y);
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  const y = await page.locator(source('tweet-b')).evaluate(node => scrollY + node.getBoundingClientRect().top - innerHeight * .4);
  await scrollPage(page, y);
  await page.waitForTimeout(180);
  const next = await originalPoint(page, 'tweet-b', 'coffee');
  await page.touchscreen.tap(next.x, next.y);
  await expect(dialog(page).getByRole('heading', { name: 'coffee', exact: true })).toBeVisible();
  await expect.poll(async () => (await requests(page)).map(call => call.input.term)).toEqual(['contrition', 'coffee']);
});

test('recycling the starting tweet retires its pending word but keeps later tweets selectable', async ({ page }) => {
  await start(page, { autoRespond: false });
  await pickWord(page, 'contrition').tap();
  await expect.poll(() => requestCount(page)).toBe(1);
  await page.locator('#tweet-a').evaluate(node => node.remove());
  await expect(dialog(page)).toHaveClass(/inline-mode/);
  await expect(page.locator('[data-xenglish-active-word="contrition"]')).toHaveCount(0);
  await page.evaluate(() => window.__gm.respond(0));
  await pickWord(page, 'coffee').tap();
  await expect.poll(() => requestCount(page)).toBe(2);
  await page.evaluate(() => window.__gm.respond(1));
  await expect(dialog(page).getByRole('heading', { name: 'coffee', exact: true })).toBeVisible();
  expect((await requests(page)).map(call => call.input.term)).toEqual(['contrition', 'coffee']);
});

test('blank space, links and native buttons preserve the session without intercepting page actions', async ({ page }) => {
  await start(page, { beforeInject: page => page.locator(source('tweet-a')).evaluate(node => {
    node.innerHTML = 'Discuss contrition with a <a href="/reference">reference</a> or <span role="button" tabindex="0">expand</span> the source.';
    for (const control of node.querySelectorAll('a,[role="button"]')) control.addEventListener('click', event => {
      event.preventDefault(); window.__feedNativeActions = (window.__feedNativeActions || 0) + 1;
    });
  }) });
  await page.touchscreen.tap(5, 320);
  await page.locator(`${source('tweet-a')} a`).tap();
  await page.locator(`${source('tweet-a')} [role="button"]`).tap();
  expect(await page.evaluate(() => window.__feedNativeActions)).toBe(2);
  await expect(pickWord(page, 'reference')).toHaveCount(0);
  await expect(pickWord(page, 'expand')).toHaveCount(0);
  await expect(dialog(page)).toHaveClass(/inline-mode/);
  expect(await requestCount(page)).toBe(0);
});

test('phrase selection restarts in another tweet rather than joining unrelated posts', async ({ page }) => {
  await start(page);
  await dialog(page).getByRole('button', { name: '选词组', exact: true }).tap();
  await pickWord(page, 'apology').tap();
  await pickWord(page, 'contrition').tap();
  await expect(dialog(page).locator('[data-picker-selection]')).toHaveText('apology sounded less like contrition');
  await center(page, 'tweet-b');
  await pickWord(page, 'coffee').tap();
  await expect(dialog(page).locator('[data-picker-selection]')).toHaveText('coffee');
  await pickWord(page, 'home').tap();
  await expect(dialog(page).locator('[data-picker-selection]')).toHaveText('coffee on my way home');
  expect(await requestCount(page)).toBe(0);
  await dialog(page).getByRole('button', { name: '查看词义', exact: true }).tap();
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  expect((await requests(page))[0].input.term).toBe('coffee on my way home');
});

test('explicit close retires the feed session until the launcher is tapped again', async ({ page }) => {
  await start(page);
  await dialog(page).getByRole('button', { name: '关闭', exact: true }).tap();
  await expect(page.locator('.inline-hit')).toHaveCount(0);
  const point = await originalPoint(page, 'tweet-a', 'contrition');
  await page.touchscreen.tap(point.x, point.y);
  expect(await requestCount(page)).toBe(0);
  await expect(dialog(page)).toBeHidden();
  await entry(page).tap();
  await expect(pickWord(page, 'contrition')).toBeVisible();
});

for (const destination of ['/someone/status/20', '/home?tab=following']) {
  test(`navigation to ${destination} ends the old feed session`, async ({ page }) => {
    await start(page);
    await page.evaluate(destination => { history.pushState({}, '', destination); window.dispatchEvent(new PopStateEvent('popstate')); }, destination);
    await expect(dialog(page)).toBeHidden();
    await expect(page.locator('.inline-hit')).toHaveCount(0);
    expect(await requestCount(page)).toBe(0);
  });
}

test('opening settings ends picking and removes page hit targets until a new reading action', async ({ page }) => {
  await start(page);
  await pickWord(page, 'contrition').tap();
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  await dialog(page).getByRole('button', { name: '设置', exact: true }).tap();
  await expect(page.getByLabel('API Key', { exact: true })).toBeVisible();
  await expect(page.locator('.inline-hit')).toHaveCount(0);
  await dialog(page).getByRole('button', { name: '关闭', exact: true }).tap();
  await expect(page.locator('.inline-hit')).toHaveCount(0);
  expect(await requestCount(page)).toBe(1);
});
