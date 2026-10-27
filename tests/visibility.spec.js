const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const { CONFIG_KEY, MANUAL_CONFIG, SENTENCE, ZERO, mount, inject, openSettings, openHome, dialog, launcher, analyzeTweet, termButton, pickWord, requestCount, requests } = require('./helpers');

const sentence = SENTENCE;

test('Userscripts lifecycle starts the entry before a slow page resource finishes loading', async ({ page }) => {
  const script = fs.readFileSync(process.env.XENGLISH_TEST_SCRIPT || path.join(__dirname, '..', 'x-english.user.js'), 'utf8');
  await page.route('https://x.com/home', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><body><main>Loading timeline…</main><img src="/pending-image.png"></body>' }));
  await page.route('https://x.com/pending-image.png', () => {});
  // Model Userscripts' documented readyState gates. Direct addScriptTag tests
  // bypassed these gates in v0.1.0 and could not catch a document-idle stall.
  await page.addInitScript(source => {
    const runAt = source.match(/@run-at\s+(\S+)/)?.[1];
    const requiredState = runAt === 'document-start' ? 'loading' : runAt === 'document-end' ? 'interactive' : 'complete';
    const run = () => {
      if (window.__userscriptInjected || document.readyState !== requiredState) return;
      window.__userscriptInjected = true;
      (0, eval)(source);
    };
    document.addEventListener('readystatechange', run);
    run();
  }, script);
  await page.goto('https://x.com/home', { waitUntil: 'domcontentloaded' });
  expect(await page.evaluate(() => document.readyState)).toBe('interactive');
  await expect(launcher(page)).toBeVisible({ timeout: 2500 });
});

test('provides a visible entry and settings even when X has not rendered any tweets', async ({ page }) => {
  await mount(page, {
    config: null,
    beforeInject: page => page.locator('main').evaluate(el => { el.innerHTML = '<p>Loading your timeline…</p>'; })
  });
  await expect(launcher(page)).toBeVisible();
  const bounds = await launcher(page).boundingBox();
  expect(bounds.width).toBeGreaterThanOrEqual(44);
  expect(bounds.height).toBeGreaterThanOrEqual(44);
  await openHome(page);
  await expect(dialog(page)).toBeVisible();
  await expect(dialog(page).getByRole('button', { name: '重新识别', exact: true })).toBeVisible();
  await openSettings(page);
  await expect(page.getByLabel('API Key', { exact: true })).toBeVisible();
  expect(await requestCount(page)).toBe(0);
});

for (const { name, markup } of [
  { name: 'article without a data-testid', markup: `<article id="tweet-a"><div data-testid="tweetText" lang="en">${sentence}</div></article>` },
  { name: 'tweet data-testid on a div', markup: `<div data-testid="tweet" id="tweet-a"><div data-testid="tweetText" lang="en">${sentence}</div></div>` },
  { name: 'semantic article role', markup: `<div role="article" id="tweet-a"><div data-testid="tweetText" lang="en">${sentence}</div></div>` },
  { name: 'English direction-marked text without tweetText', markup: `<article id="tweet-a"><div dir="auto" lang="en">${sentence}</div></article>` }
]) {
  test(`recognizes ${name} and explains its actual text`, async ({ page }) => {
    await mount(page, { beforeInject: page => page.locator('main').evaluate((el, content) => { el.innerHTML = content; }, markup) });
    await expect(launcher(page)).toBeVisible();
    await expect(page.locator('[data-xenglish-trigger]')).toHaveCount(0);
    await analyzeTweet(page);
    await expect(termButton(page)).toBeVisible();
    const messages = await page.evaluate(() => JSON.parse(window.__gm.requests[0].data).messages);
    expect(JSON.stringify(messages)).toContain(sentence);
  });
}

test('does not mistake surrounding controls or an embedded quote for the primary tweet', async ({ page }) => {
  await mount(page, { beforeInject: page => page.locator('main').evaluate(el => {
    el.innerHTML = `
      <p lang="en" dir="auto">Trending stories and recommendations</p>
      <article id="quote-only" data-testid="tweet">
        <div data-testid="User-Name" lang="en" dir="auto">Alice</div>
        <div role="link" tabindex="0">
          <div data-testid="tweetText" lang="en">This belongs to a quoted post, not Alice.</div>
        </div>
      </article>
      <article id="tweet-a" data-testid="tweet">
        <div data-testid="tweetText" lang="en">Read the original sentence before asking for help.</div>
        <div role="link" tabindex="0">
          <div data-testid="tweetText" lang="en">This is an unrelated embedded quote.</div>
        </div>
      </article>`;
  }) });
  await expect(launcher(page)).toBeVisible();
  await expect(page.locator('#quote-only [data-xenglish-trigger]')).toHaveCount(0);
  await expect(page.locator('[data-xenglish-trigger]')).toHaveCount(0);
  await analyzeTweet(page);
  await expect(dialog(page).getByText(ZERO, { exact: true })).toBeVisible();
  const messages = await page.evaluate(() => JSON.stringify(JSON.parse(window.__gm.requests[0].data).messages));
  expect(messages).toContain('Read the original sentence before asking for help.');
  expect(messages).not.toContain('unrelated embedded quote');
});

test('survives injection before body exists and notices the body when it arrives', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await mount(page, { beforeInject: page => page.evaluate(() => {
    window.__fixtureBody = document.body;
    document.body.remove();
  }) });
  await page.evaluate(() => { document.documentElement.append(window.__fixtureBody); });
  await expect(launcher(page)).toBeVisible();
  await expect(page.locator('[data-xenglish-trigger]')).toHaveCount(0);
  await analyzeTweet(page);
  await expect(termButton(page)).toBeVisible();
  expect(errors).toEqual([]);
});

test('continues recognizing new tweets after the site replaces its body', async ({ page }) => {
  await mount(page);
  await expect(launcher(page)).toBeVisible();
  await page.evaluate(() => {
    const replacement = document.createElement('body');
    replacement.innerHTML = '<main><p>Loading another view…</p></main>';
    document.body.replaceWith(replacement);
  });
  await page.evaluate(text => {
    const article = document.createElement('article');
    article.id = 'replacement';
    article.dataset.testid = 'tweet';
    const tweet = document.createElement('div');
    tweet.dataset.testid = 'tweetText';
    tweet.textContent = text;
    article.append(tweet);
    document.querySelector('main').append(article);
  }, sentence);
  await expect(page.locator('[data-xenglish-trigger]')).toHaveCount(0);
  await expect(launcher(page)).toBeVisible();
  await analyzeTweet(page, 'replacement');
  await expect(termButton(page)).toBeVisible();
});

test('the shared launcher rescans a replaced body before choosing its source in the same task', async ({ page }) => {
  await mount(page);
  await expect(launcher(page)).toBeVisible();
  const replacement = 'A trenchant reply can clarify the whole discussion.';
  const openedPicker = await page.evaluate(text => {
    const replacementBody = document.createElement('body');
    replacementBody.innerHTML = '<main style="padding-top:120px"><article data-testid="tweet" id="replacement"><div data-testid="tweetText" lang="en"></div></article></main>';
    replacementBody.querySelector('[data-testid="tweetText"]').textContent = text;
    document.body.replaceWith(replacementBody);
    const shadow = document.querySelector('#xenglish-root').shadowRoot;
    // Keep replacement and activation in one task: MutationObserver and its
    // delayed scan must not run first and conceal stale-source entry behaviour.
    shadow.querySelector('.launcher').click();
    return shadow.querySelector('[role="dialog"]').classList.contains('inline-mode');
  }, replacement);
  expect(openedPicker).toBe(true);
  await expect(dialog(page)).toHaveClass(/inline-mode/);
  expect(await requestCount(page)).toBe(0);
  await pickWord(page, 'trenchant').tap();
  await expect(dialog(page).getByRole('heading', { name: 'trenchant', exact: true })).toBeVisible();
  expect((await requests(page))[0].input).toMatchObject({ task: 'define', tweet: replacement, term: 'trenchant' });
});

test('an unresponsive settings read leaves settings accessible and protects saved keys until refresh', async ({ page }) => {
  await mount(page, { beforeInject: page => page.evaluate(key => {
    const read = GM.getValue.bind(GM);
    GM.getValue = (name, fallback) => name === key
      ? new Promise(resolve => { window.__finishStorageRead = resolve; }) : read(name, fallback);
  }, CONFIG_KEY) });
  await expect(launcher(page)).toBeVisible();
  await openHome(page);
  await openSettings(page);
  await expect(page.getByLabel('API Key', { exact: true })).toBeVisible();
  await page.getByLabel('API Key', { exact: true }).fill('my-new-test-key');
  await page.getByRole('button', { name: '保存并返回', exact: true }).click();
  await expect(dialog(page).getByRole('alert')).toContainText('原有 Key 不会被覆盖');
  expect(await page.evaluate(key => window.__gm.store()[key], CONFIG_KEY)).toEqual(MANUAL_CONFIG);
  expect(await requestCount(page)).toBe(0);
  // The timed-out read may eventually resolve, but must not reconfigure the
  // current page or overwrite credentials. A fresh page can safely read again.
  await page.evaluate(config => window.__finishStorageRead(config), { ...MANUAL_CONFIG, apiKey: 'late-test-key' });
  await expect(page.getByLabel('API Key', { exact: true })).toHaveValue('my-new-test-key');
  await page.reload(); await inject(page); await openHome(page); await openSettings(page);
  await expect(page.getByLabel('API Key', { exact: true })).toHaveValue(MANUAL_CONFIG.apiKey);
  await page.getByLabel('API Key', { exact: true }).fill('my-new-test-key');
  await page.getByRole('button', { name: '保存并返回', exact: true }).click();
  await expect(page.getByRole('button', { name: '返回阅读', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '关闭', exact: true }).click();
  await analyzeTweet(page);
  await expect(termButton(page)).toBeVisible();
  const authorization = await page.evaluate(() => window.__gm.requests[0].headers.Authorization);
  expect(authorization).toBe('Bearer my-new-test-key');
});

test('home has no pasted text workflow and returns directly to original word lookup', async ({ page }) => {
  await mount(page);
  await openHome(page);
  await expect(dialog(page).getByText('也可以粘贴英文', { exact: true })).toHaveCount(0);
  await expect(dialog(page).locator('textarea, .picker-copy, .source')).toHaveCount(0);
  await expect(dialog(page).getByRole('button', { name: '检查词汇', exact: true })).toHaveCount(0);
  await expect(dialog(page).getByText('本机今日用量', { exact: true })).toBeVisible();
  await expect(dialog(page).getByRole('button', { name: '设置', exact: true })).toBeVisible();
  expect(await requestCount(page)).toBe(0);
  await dialog(page).getByRole('button', { name: '返回阅读', exact: true }).click();
  await expect(dialog(page)).toHaveClass(/inline-mode/);
  await page.getByRole('button', { name: '选择 apology', exact: true }).tap();
  await expect(dialog(page).getByRole('heading', { name: 'apology', exact: true })).toBeVisible();
  expect(await requestCount(page)).toBe(1);
});

test('unrecognized markup offers re-detection without a removed paste fallback or request', async ({ page }) => {
  await mount(page, { beforeInject: page => page.locator('main').evaluate(el => { el.innerHTML = '<p>The timeline markup has changed.</p>'; }) });
  await openHome(page);
  await expect(dialog(page).getByText('还没找到正文。页面加载后可重新识别。', { exact: true })).toBeVisible();
  await expect(dialog(page).locator('textarea')).toHaveCount(0);
  await expect(dialog(page).getByText(/粘贴/)).toHaveCount(0);
  await dialog(page).getByRole('button', { name: '重新识别', exact: true }).click();
  expect(await requestCount(page)).toBe(0);
  await page.locator('main').evaluate((node, text) => {
    node.innerHTML = '<article id="tweet-a"><div data-testid="tweetText" lang="en"></div></article>';
    node.querySelector('[data-testid="tweetText"]').textContent = text;
  }, sentence);
  await dialog(page).getByRole('button', { name: '重新识别', exact: true }).click();
  await expect(dialog(page).getByText('识别到 1 条英文正文', { exact: true })).toBeVisible();
  await dialog(page).getByRole('button', { name: '返回阅读', exact: true }).click();
  await expect(dialog(page)).toHaveClass(/inline-mode/);
  await expect(page.locator('[data-xenglish-trigger]')).toHaveCount(0);
  expect(await requestCount(page)).toBe(0);
  await page.getByRole('button', { name: '选择 apology', exact: true }).tap();
  await expect(dialog(page).getByRole('heading', { name: 'apology', exact: true })).toBeVisible();
  // The heading precedes bounded dictionary preparation and the actual POST.
  await expect.poll(() => requestCount(page)).toBe(1);
});
