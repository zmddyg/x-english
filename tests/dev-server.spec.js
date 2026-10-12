const { test, expect } = require('@playwright/test');
const http = require('node:http');
const { createServer } = require('../dev/server');
const { selectText } = require('./helpers');

let server;
let origin;
test.beforeAll(async () => {
  server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
});
test.afterAll(async () => {
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
});

test('preview uses the real word card with local-only responses and usable follow-up actions', async ({ page }) => {
  const network = [];
  page.on('request', request => network.push(request.url()));
  await page.goto(`${origin}/preview?scene=word&theme=dark`);
  await expect(page.getByText('Sincere regret for something wrong you have done.', { exact: true })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-preview-requests', '1');
  await page.getByRole('button', { name: '查看中文', exact: true }).tap();
  await expect(page.getByText('悔意', { exact: true })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-preview-requests', '1');
  await page.getByRole('button', { name: '收藏这个用法', exact: true }).tap();
  await expect(page.getByRole('button', { name: '取消收藏这个用法', exact: true })).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => window.__xenglishPreview.store()['xenglish.saved.v1'].entries[0].source.url))
    .toBe('https://x.com/alex/status/1001');
  await expect(page.locator('html')).toHaveAttribute('data-preview-requests', '1');
  await page.getByRole('button', { name: '换个语境', exact: true }).tap();
  await expect(page.getByText('Her quiet admission showed more contrition than his elaborate apology.', { exact: true })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-preview-requests', '2');
  expect(network.every(url => url.startsWith(`${origin}/`))).toBe(true);
  await page.reload();
  await expect(page.getByText('Sincere regret for something wrong you have done.', { exact: true })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-preview-requests', '1');
});

test('saved preview seeds local records and supports search, recall and durable mock notes without inference', async ({ page }) => {
  const network = [];
  const errors = [];
  page.on('request', request => network.push(request.url()));
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${origin}/preview?scene=saved&theme=light&motion=reduce`);
  await expect(page.getByRole('heading', { name: '收藏', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /^查看收藏 / })).toHaveCount(3);
  await page.getByLabel('搜索收藏', { exact: true }).fill('范式');
  await expect(page.getByRole('button', { name: '查看收藏 paradigm', exact: true })).toHaveCount(1);
  await expect(page.getByRole('button', { name: '查看收藏 contrition', exact: true })).toHaveCount(0);
  await page.getByLabel('搜索收藏', { exact: true }).fill('');
  await page.getByRole('button', { name: '回想模式', exact: true }).tap();
  await page.getByRole('button', { name: '查看收藏 contrition', exact: true }).tap();
  const definition = page.getByText('Sincere regret for something wrong you have done.', { exact: true });
  await expect(definition).toBeHidden();
  await page.getByRole('button', { name: '显示释义', exact: true }).tap();
  await expect(definition).toBeVisible();
  await page.getByRole('link', { name: '打开原文', exact: true }).tap();
  expect(page.context().pages()).toHaveLength(1);
  await page.getByLabel('我的笔记', { exact: true }).fill('A personal comparison for this use.');
  await page.getByRole('button', { name: '保存笔记', exact: true }).tap();
  await expect.poll(() => page.evaluate(() => window.__xenglishPreview.store()['xenglish.saved.v1'].entries[0].note))
    .toBe('A personal comparison for this use.');
  await page.getByRole('button', { name: '返回收藏', exact: true }).tap();
  await page.getByRole('button', { name: '查看收藏 contrition', exact: true }).tap();
  await expect(page.getByLabel('我的笔记', { exact: true })).toHaveValue('A personal comparison for this use.');
  await expect(page.locator('html')).toHaveAttribute('data-preview-requests', '0');
  await expect(page.locator('html')).toHaveAttribute('data-preview-catalog-requests', '0');
  expect(errors).toEqual([]);
  expect(network.every(url => url.startsWith(`${origin}/`))).toBe(true);
});

test('loading can be resolved from the dev toolbar and the 429 scene stays local', async ({ page }) => {
  await page.goto(`${origin}/?scene=loading&theme=light&width=320&motion=reduce`);
  const frame = page.frameLocator('#preview');
  await expect(frame.getByText('读取这个用法…', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '完成等待', exact: true }).click();
  await expect(frame.getByText('Sincere regret for something wrong you have done.', { exact: true })).toBeVisible();
  await expect(page.locator('#status')).toContainText('1 次模拟请求');
  await page.locator('#scene').selectOption('error');
  await expect(frame.getByText(/今日请求次数已到上限/)).toBeVisible();
  await expect(page.locator('#status')).toContainText('1 次模拟请求');
  expect(await page.locator('#preview').evaluate(node => node.getBoundingClientRect().width)).toBe(320);
});

test('anonymous free-pool settings, directory refresh, lookup and cache remain entirely local', async ({ page }) => {
  const network = [];
  const pageErrors = [];
  page.on('request', request => network.push(request.url()));
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.goto(`${origin}/preview?scene=settings&theme=light&motion=reduce`);
  await expect(page.getByLabel('AI 服务', { exact: true })).toBeVisible();
  await page.getByLabel('AI 服务', { exact: true }).selectOption('kilo');
  await expect(page.getByLabel('API Key', { exact: true })).toBeHidden();
  await page.getByRole('button', { name: '保存并返回', exact: true }).click();
  await expect(page.getByRole('heading', { name: '英文助读', exact: true })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-preview-requests', '0');
  await expect(page.locator('html')).toHaveAttribute('data-preview-catalog-requests', '0');
  await page.getByRole('button', { name: '关闭', exact: true }).click();
  await page.locator('#tweet-a').scrollIntoViewIfNeeded();
  await selectText(page, 'contrition');
  await page.getByRole('button', { name: '查询选中的 contrition', exact: true }).tap();
  await expect(page.getByText('Sincere regret for something wrong you have done.', { exact: true })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-preview-requests', '1');
  await expect(page.locator('html')).toHaveAttribute('data-preview-catalog-requests', '1');
  const routing = await page.evaluate(() => ({
    catalogURL: window.__xenglishPreview.catalogRequests[0].options.url,
    inferenceURL: window.__xenglishPreview.requests[0].options.url,
    authorization: window.__xenglishPreview.requests[0].options.headers.Authorization,
  }));
  expect(routing.catalogURL).toBe('https://api.kilo.ai/api/gateway/models');
  expect(routing.inferenceURL).toBe('https://api.kilo.ai/api/gateway/chat/completions');
  expect(routing.authorization).toBeUndefined();
  await page.getByRole('button', { name: '关闭', exact: true }).click();
  await selectText(page, 'contrition');
  await page.getByRole('button', { name: '查询选中的 contrition', exact: true }).tap();
  await expect(page.getByText('Sincere regret for something wrong you have done.', { exact: true })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-preview-requests', '1');
  await expect(page.locator('html')).toHaveAttribute('data-preview-catalog-requests', '1');
  const safeBoundary = await page.evaluate(async () => {
    const unknown = await GM.xmlHttpRequest({ method: 'GET', url: 'https://unknown.invalid/models' });
    let loaded = false; let aborted = 0;
    const cancelled = GM.xmlHttpRequest({ method: 'GET', url: 'https://api.kilo.ai/api/gateway/models',
      onload() { loaded = true; }, onabort() { aborted += 1; } });
    cancelled.abort(); cancelled.abort();
    const rejection = await cancelled.then(() => false, () => true);
    await new Promise(resolve => setTimeout(resolve, 50));
    return { status: unknown.status, message: JSON.parse(unknown.responseText).error.message, loaded, aborted, rejection };
  });
  expect(safeBoundary).toEqual({ status: 400, message: 'Unsupported local preview metadata endpoint.', loaded: false, aborted: 1, rejection: true });
  expect(pageErrors).toEqual([]);
  expect(network.every(url => url.startsWith(`${origin}/`))).toBe(true);
});

test('a cloud workbench on another origin can embed the playground and use the real word card', async ({ page }) => {
  const workbench = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">
      <title>Simulated cloud workbench</title><body style="margin:0">
      <iframe id="workbench" title="Forwarded preview" style="width:100%;height:100vh;border:0"
        src="${origin}/?scene=word&theme=dark&width=390&motion=reduce"></iframe></body>`);
  });
  await new Promise(resolve => workbench.listen(0, '127.0.0.1', resolve));
  const workbenchOrigin = `http://127.0.0.1:${workbench.address().port}`;
  const network = [];
  page.on('request', request => network.push(request.url()));
  try {
    await page.goto(workbenchOrigin);
    const playground = page.frameLocator('#workbench');
    const preview = playground.frameLocator('#preview');
    await expect(preview.getByText('Sincere regret for something wrong you have done.', { exact: true })).toBeVisible();
    await preview.getByRole('button', { name: '查看中文', exact: true }).tap();
    await expect(preview.getByText('悔意', { exact: true })).toBeVisible();
    await expect(playground.locator('#status')).toContainText('1 次模拟请求');
    expect(network.every(url => url.startsWith(`${origin}/`) || url.startsWith(`${workbenchOrigin}/`))).toBe(true);
  } finally {
    workbench.closeAllConnections();
    await new Promise(resolve => workbench.close(resolve));
  }
});

test('article selection remains on the original page and unknown words are not fabricated', async ({ page }) => {
  await page.goto(`${origin}/preview?scene=article&theme=light&motion=reduce`);
  await expect(page.locator('html')).toHaveAttribute('data-preview-ready', 'true');
  await expect(page.getByRole('button', { name: '选择 paradigm', exact: true })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-preview-requests', '0');
  await page.getByRole('button', { name: '选择 paradigm', exact: true }).tap();
  await expect(page.getByText('A basic model of ideas and methods that guides how people approach a subject.', { exact: true })).toBeVisible();
  await page.goto(`${origin}/preview?scene=unknown&theme=light`);
  await expect(page.getByText('The meaning is unclear from this context.', { exact: true })).toBeVisible();
});

test('theme and reduced-motion controls affect production CSS and script state', async ({ page }) => {
  const colors = [];
  for (const theme of ['light', 'dark']) {
    await page.goto(`${origin}/preview?scene=word&theme=${theme}&motion=reduce`);
    await expect(page.getByText('Sincere regret for something wrong you have done.', { exact: true })).toBeVisible();
    const state = await page.locator('.sheet').evaluate(node => ({
      color: getComputedStyle(node).color,
      prefersDark: matchMedia('(prefers-color-scheme: dark)').matches,
      reduce: matchMedia('(prefers-reduced-motion: reduce)').matches,
      running: document.getElementById('xenglish-root').shadowRoot.getAnimations().filter(animation => animation.playState === 'running').length,
    }));
    expect(state.prefersDark).toBe(theme === 'dark');
    expect(state.reduce).toBe(true);
    expect(state.running).toBe(0);
    colors.push(state.color);
  }
  expect(colors[0]).not.toBe(colors[1]);
});

test('dev server exposes only preview files and blocks outbound resources with CSP', async ({ request }) => {
  for (const file of ['/package.json', '/.env', '/dev/server.js', '/tests/helpers.js', '/%2e%2e/package.json', '/workspace/x-english/package.json']) {
    expect((await request.get(`${origin}${file}`)).status()).toBe(404);
  }
  const preview = await request.get(`${origin}/preview`);
  expect(preview.headers()['content-security-policy']).toContain("connect-src 'self'");
  expect(await preview.text()).toContain('<script src="/x-english.user.js"></script>');
  const source = await request.get(`${origin}/x-english.user.js`);
  expect(await source.text()).toContain('// ==UserScript==');
  expect((await request.post(`${origin}/`)).status()).toBe(405);
});
