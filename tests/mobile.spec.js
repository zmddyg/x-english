const { test, expect } = require('@playwright/test');
const { CONFIG_KEY, MANUAL_CONFIG, recommendationTerms, pickWord, SELECTION, DEFINITION, EXAMPLE, ZERO, mount, openSettings, openHome, inject, launcher, enterPicking, analyzeTweet, dialog, termButton, requestCount, requests, close } = require('./helpers');
const waitForRequests = (page, count) => expect.poll(() => requestCount(page)).toBe(count);

async function openWord(page) {
  await analyzeTweet(page);
  await termButton(page).click();
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
}

test('injects one shared entry, handles added posts, and respects paused automatic marking', async ({ page }) => {
  await mount(page);
  await expect(page.locator('#xenglish-root')).toHaveCount(1);
  await expect(launcher(page)).toBeVisible();
  await expect(page.locator('[data-xenglish-trigger]')).toHaveCount(0);
  await page.evaluate(() => {
    const article = document.querySelector('#tweet-a').cloneNode(true);
    article.id = 'tweet-c';
    article.querySelector('[data-testid="tweetText"]').textContent = 'Practice makes progress, even when it feels slow.';
    document.querySelector('main .filler').before(article);
  });
  await inject(page);
  await page.locator('#tweet-a').evaluate(el => el.setAttribute('data-scan-trigger', 'changed'));
  await expect(page.locator('#xenglish-root')).toHaveCount(1);
  await expect(page.locator('[data-xenglish-trigger]')).toHaveCount(0);
  expect(await requestCount(page)).toBe(0);
  await enterPicking(page, 'tweet-c');
  await pickWord(page, 'Practice').tap();
  await expect(dialog(page).getByRole('heading', { name: 'Practice', exact: true })).toBeVisible();
  expect((await requests(page))[0].input).toMatchObject({ task: 'define', tweet: 'Practice makes progress, even when it feels slow.', term: 'Practice' });
});

test('selection has no compulsory lesson; definition and same-sense example are separate opt-in calls', async ({ page }) => {
  await mount(page);
  await analyzeTweet(page);
  await expect(termButton(page)).toBeVisible();
  expect((await requests(page)).map(request => request.input.task)).toEqual(['select']);
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toHaveCount(0);
  await expect(dialog(page).getByRole('button', { name: '展开译文', exact: true })).toHaveCount(0);
  // Keep word activation on touch input, including the faster cached reopen.
  await termButton(page).tap();
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  await expect(dialog(page).getByText(DEFINITION.chinese, { exact: true })).toBeHidden();
  expect((await requests(page)).map(request => request.input.task)).toEqual(['select', 'define']);
  await page.getByRole('button', { name: '查看中文', exact: true }).click();
  await expect(dialog(page).getByText(DEFINITION.chinese, { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '收起中文', exact: true }).click();
  await expect(dialog(page).getByText(DEFINITION.chinese, { exact: true })).toBeHidden();
  await page.getByRole('button', { name: '换个语境', exact: true }).click();
  await expect(dialog(page).getByText(EXAMPLE.example, { exact: true })).toBeVisible();
  await expect(dialog(page).getByText(EXAMPLE.chinese, { exact: true })).toBeHidden();
  await page.getByRole('button', { name: '查看例句中文', exact: true }).click();
  await expect(dialog(page).getByText(EXAMPLE.chinese, { exact: true })).toBeVisible();
  const calls = await requests(page);
  expect(calls.map(request => request.input.task)).toEqual(['select', 'define', 'example']);
  expect(calls[2].input).toMatchObject({ term: 'contrition', sense: DEFINITION.sense, definition: DEFINITION.definition });
  await close(page);
  await analyzeTweet(page);
  await termButton(page).tap();
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  const exampleButton = page.getByRole('button', { name: '换个语境', exact: true });
  if (await exampleButton.isVisible()) await exampleButton.click();
  await expect(dialog(page).getByText(EXAMPLE.example, { exact: true })).toBeVisible();
  expect(await requestCount(page)).toBe(3);
  await close(page);
  await analyzeTweet(page); // Cached recommendations must still permit free choice.
  await expect(termButton(page)).toBeVisible();
  await dialog(page).getByRole('button', { name: '重选', exact: true }).tap();
  await pickWord(page, 'apology').tap();
  await expect(dialog(page).getByRole('heading', { name: 'apology', exact: true })).toBeVisible();
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  expect((await requests(page)).map(call => call.input.task)).toEqual(['select', 'define', 'example', 'define']);
  expect((await requests(page))[3].input.term).toBe('apology');
  const saved = await page.evaluate(() => window.__gm.store());
  expect(Object.keys(saved).sort()).toEqual([CONFIG_KEY, 'xenglish.cache.v1', 'xenglish.usage.v1', 'xenglish.pronunciation.v1', 'xenglish.dictionary.v1'].sort());
  expect(JSON.stringify(saved['xenglish.cache.v1'])).not.toContain('test-key');
  expect(saved['xenglish.pronunciation.v1']).toMatchObject({ version: 1 });
  expect(JSON.stringify(saved['xenglish.pronunciation.v1'])).not.toMatch(/test-key|His apology sounded/);
  expect(JSON.stringify(saved['xenglish.dictionary.v1'])).not.toMatch(/test-key|His apology sounded/);
});

test('empty recommendations are valid and cached without inventing definitions', async ({ page }) => {
  await mount(page, { responses: { select: { items: [] } } });
  await analyzeTweet(page);
  await expect(dialog(page).getByText(ZERO, { exact: true })).toBeVisible();
  await expect.poll(async () => (await recommendationTerms(page)).length).toBe(0);
  await close(page);
  await analyzeTweet(page);
  await expect(dialog(page).getByText(ZERO, { exact: true })).toBeVisible();
  expect((await requests(page)).map(request => request.input.task)).toEqual(['select']);
});

test('rejects hallucinated, low-confidence, and ordinary-value terms without padding', async ({ page }) => {
  await mount(page, { responses: { select: { items: [
    { term: 'not in the original', kind: 'rare', scope: 'general', confidence: 1, sense: 'invented', value: 3, reason: '不存在的表达' },
    { term: 'apology', kind: 'rare', scope: 'general', confidence: 0.4, sense: 'ordinary word', value: 3, reason: '语义不确定' },
    ...SELECTION.items,
    { term: 'sounded', kind: 'rare', scope: 'general', confidence: 0.99, sense: 'appeared to be', value: 1, reason: '普通日常用法' }
  ] } } });
  await analyzeTweet(page);
  await expect.poll(async () => (await recommendationTerms(page)).length).toBe(2);
  await expect(termButton(page, 'not in the original')).toHaveCount(0);
  await expect(termButton(page, 'apology')).toHaveCount(0);
  await expect(termButton(page, 'sounded')).toHaveCount(0);
  expect(await requestCount(page)).toBe(1);
});

test('reads the current text when X reuses an article node', async ({ page }) => {
  await mount(page);
  await analyzeTweet(page);
  await expect(termButton(page)).toBeVisible();
  await close(page);
  const replacement = 'What matters is whether you keep going when progress becomes difficult.';
  await page.locator('#tweet-a [data-testid="tweetText"]').evaluate((el, text) => { el.textContent = text; }, replacement);
  await analyzeTweet(page);
  await expect(dialog(page).getByText(ZERO, { exact: true })).toBeVisible();
  expect((await requests(page))[1].input.tweet).toBe(replacement);
});

test('a real quota response stays accurate while explicit manual retry bypasses local backoff', async ({ page }) => {
  await page.clock.install();
  await mount(page, { autoRespond: false });
  await analyzeTweet(page);
  await waitForRequests(page, 1);
  const quota = {
    status: 429, responseHeaders: 'Retry-After: 90\r\n',
    responseText: '{"error":{"code":"insufficient_quota","message":"daily token limit reached"}}'
  };
  await page.evaluate(response => window.__gm.respondRaw(0, response), quota);
  await expect(page.getByRole('button', { name: '重试', exact: true })).toBeVisible();
  await expect(dialog(page).getByRole('alert')).toContainText('今日 token 额度已到上限');
  expect(await requestCount(page)).toBe(1);
  await page.getByRole('button', { name: '重试', exact: true }).click();
  await waitForRequests(page, 2);
  // A manual request is allowed through; it cannot promise the provider has quota.
  await page.evaluate(response => window.__gm.respondRaw(1, response), quota);
  await expect(dialog(page).getByRole('alert')).toContainText('今日 token 额度已到上限');
  await expect(dialog(page).getByRole('alert')).not.toContainText(/额度(?:已恢复|充足)|服务正在冷却/);
  await page.clock.fastForward(120_000);
  expect(await requestCount(page)).toBe(2);
  await page.getByRole('button', { name: '重试', exact: true }).click();
  await waitForRequests(page, 3);
  await page.evaluate(() => window.__gm.respond(2));
  await expect(termButton(page)).toBeVisible();
  expect((await requests(page)).every(request => request.url === MANUAL_CONFIG.endpoint)).toBe(true);
});

test('late responses cannot reopen a closed panel or overwrite a newer tweet', async ({ page }) => {
  await mount(page, { autoRespond: false });
  await analyzeTweet(page);
  await waitForRequests(page, 1);
  await close(page);
  await analyzeTweet(page, 'tweet-b');
  await expect(dialog(page).locator('.body')).toHaveAttribute('aria-busy', 'true');
  expect(await requestCount(page)).toBe(1);
  await page.evaluate(() => window.__gm.respond(0));
  await waitForRequests(page, 2);
  await expect(dialog(page).locator('.body')).toHaveAttribute('aria-busy', 'true');
  await expect(termButton(page)).toHaveCount(0);
  expect((await requests(page))[1].input.tweet).toBe(await page.locator('#tweet-b [data-testid="tweetText"]').textContent());
  await page.evaluate(() => window.__gm.respond(1));
  await expect(dialog(page).getByText(ZERO, { exact: true })).toBeVisible();
  await expect(termButton(page)).toHaveCount(0);
  await close(page);
  await expect(dialog(page)).toBeHidden();
});

test('opening settings prevents a late definition from replacing the settings form', async ({ page }) => {
  await mount(page, { autoRespond: false });
  await analyzeTweet(page);
  await waitForRequests(page, 1);
  await page.evaluate(() => window.__gm.respond(0));
  await termButton(page).click();
  await waitForRequests(page, 2);
  await openSettings(page);
  await expect(page.getByLabel('API 地址', { exact: true })).toBeVisible();
  await page.evaluate(() => window.__gm.respond(1));
  await expect(page.getByLabel('API 地址', { exact: true })).toBeVisible();
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toHaveCount(0);
  await dialog(page).getByRole('button', { name: '取消', exact: true }).click();
  await expect(dialog(page).getByRole('heading', { name: 'contrition', exact: true })).toBeVisible();
  await expect(dialog(page).getByRole('button', { name: '重试', exact: true })).toBeVisible();
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toHaveCount(0);
  expect(await requestCount(page)).toBe(2);
  const retry = dialog(page).getByRole('button', { name: '重试', exact: true });
  await dialog(page).evaluate(node => Promise.allSettled(node.getAnimations({ subtree: true }).map(animation => animation.finished)));
  // WebKit's locator auto-scroll can scroll the page past an already visible
  // document-plane card. Verify its real hit target, then use the iPhone touch.
  await expect.poll(() => retry.evaluate(node => {
    const box = node.getBoundingClientRect();
    return box.top >= 0 && box.bottom <= innerHeight &&
      node.getRootNode().elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) === node;
  })).toBe(true);
  const bounds = await retry.boundingBox();
  await page.touchscreen.tap(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  expect(await requestCount(page)).toBe(2);
});

test('AI definitions are rendered as text instead of executable HTML', async ({ page }) => {
  const payload = '<img src=x onerror="window.__unexpectedExecution = true">';
  await mount(page, { responses: { define: { certainty: 'clear', definition: payload, chinese: '<script>window.__unexpectedExecution = true</script>' } } });
  await analyzeTweet(page);
  await termButton(page).click();
  await expect(dialog(page).getByText(payload, { exact: true })).toBeVisible();
  expect(await page.evaluate(() => Boolean(window.__unexpectedExecution))).toBe(false);
  expect(await page.locator('#xenglish-root').evaluate(el => el.shadowRoot.querySelectorAll('img, script').length)).toBe(0);
});

test('first-run settings save through GM storage and survive reload', async ({ page }) => {
  await mount(page, { config: null });
  await analyzeTweet(page);
  await expect(dialog(page)).toHaveClass(/inline-mode/);
  await expect(dialog(page)).toContainText('请填写 API Key');
  await expect(page.getByLabel('API Key', { exact: true })).toHaveCount(0);
  await dialog(page).getByRole('button', { name: '检查设置', exact: true }).click();
  await expect(page.getByLabel('API Key', { exact: true })).toBeVisible();
  expect(await requestCount(page)).toBe(0);
  await page.getByLabel('API 地址', { exact: true }).fill('https://api.example.test/v1/chat/completions');
  await page.getByLabel('模型', { exact: true }).fill('my-reading-model');
  await page.getByLabel('API Key', { exact: true }).fill('saved-test-key');
  await page.getByRole('button', { name: '保存并返回', exact: true }).click();
  await expect(dialog(page)).toHaveClass(/inline-mode/);
  await expect(dialog(page).getByRole('button', { name: '检查词汇', exact: true })).toBeVisible();
  expect(await requestCount(page)).toBe(0);
  await close(page);
  await analyzeTweet(page);
  await waitForRequests(page, 1);
  expect(await page.evaluate(key => window.__gm.store()[key], CONFIG_KEY)).toMatchObject({ endpoint: 'https://api.example.test/v1/chat/completions', model: 'my-reading-model', apiKey: 'saved-test-key' });
  const request = (await requests(page))[0];
  expect(request.url).toBe('https://api.example.test/v1/chat/completions');
  expect(JSON.parse(request.data).model).toBe('my-reading-model');
  expect(request.headers.Authorization).toBe('Bearer saved-test-key');
  await expect(page.getByRole('button', { name: '查看 contrition', exact: true }).first()).toBeVisible();
  await page.reload();
  await inject(page);
  await analyzeTweet(page);
  await expect(page.getByRole('button', { name: '查看 contrition', exact: true }).first()).toBeVisible();
  expect(await requestCount(page)).toBe(0);
});

for (const width of [390, 320]) {
  test(`word card and settings fit an iPhone viewport at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await mount(page);
    await openWord(page);
    const bounds = await dialog(page).boundingBox();
    expect(bounds.x).toBeGreaterThanOrEqual(-1);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(width + 1);
    expect(bounds.y).toBeGreaterThanOrEqual(-1);
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(845);
    const dimensions = await dialog(page).evaluate(el => ({ width: el.clientWidth, contentWidth: el.scrollWidth }));
    expect(dimensions.contentWidth).toBeLessThanOrEqual(dimensions.width + 1);
    await openSettings(page);
    const keyField = page.getByLabel('API Key', { exact: true });
    await expect(keyField).toBeVisible();
    const keyBounds = await keyField.boundingBox();
    expect(keyBounds.x).toBeGreaterThanOrEqual(0);
    expect(keyBounds.x + keyBounds.width).toBeLessThanOrEqual(width);
    expect(await keyField.evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16);
    await close(page);
  });
}

test('settings stay scrollable inside a shortened visual viewport when the keyboard opens', async ({ page }) => {
  await mount(page, { config: null });
  await analyzeTweet(page);
  await dialog(page).getByRole('button', { name: '检查设置', exact: true }).click();
  await expect(page.getByLabel('API Key', { exact: true })).toBeVisible();
  await page.evaluate(() => {
    Object.defineProperty(window.visualViewport, 'height', { configurable: true, value: 400 });
    Object.defineProperty(window.visualViewport, 'offsetTop', { configurable: true, value: 24 });
    window.visualViewport.dispatchEvent(new Event('resize'));
  });
  await expect.poll(async () => { const bounds = await dialog(page).boundingBox(); return bounds.y + bounds.height; }).toBeLessThanOrEqual(425);
  const save = page.getByRole('button', { name: '保存并返回', exact: true });
  await save.scrollIntoViewIfNeeded();
  const saveBounds = await save.boundingBox();
  expect(saveBounds.y).toBeGreaterThanOrEqual(24);
  expect(saveBounds.y + saveBounds.height).toBeLessThanOrEqual(425);
  await close(page);
  await expect(dialog(page)).toBeHidden();
});
