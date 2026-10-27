const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { webkit, chromium, devices, expect } = require('@playwright/test');
const { createServer } = require('../dev/server');
const { chromiumOptions } = require('../scripts/chromium-options');
const { openLauncherMenu } = require('./helpers');
const renderer = process.env.XENGLISH_CAPTURE_ENGINE === 'chromium' ? 'Chromium' : 'WebKit';
const destination = path.join(__dirname, '..', 'artifacts', 'library-design-review');
const output = renderer === 'Chromium' ? path.join(destination, 'chromium') : destination;
const source = fs.readFileSync(path.join(__dirname, '..', 'x-english.user.js'));
const report = { renderer, realDevice: false, originalAnimationSpeed: true,
  sourceSHA256: crypto.createHash('sha256').update(source).digest('hex'),
  fixtureSHA256: crypto.createHash('sha256').update(fs.readFileSync(path.join(__dirname, '..', 'dev', 'mock.js'))).digest('hex'),
  note: 'Actual installation userscript; local original page and mock services. Menu opened through its keyboard alternative, then browser touch chooses actions. No iPhone frame-rate claim. Linux WebKit reports backdrop-filter but does not paint its blur in this environment; Chromium provides the material comparison.', captures: [] };
const panel = page => page.getByRole('dialog', { name: '推文助读' });
const button = (page, name) => panel(page).getByRole('button', { name, exact: true });
async function settled(page) {
  await panel(page).evaluate(async node => {
    await Promise.allSettled(node.getAnimations({ subtree: true }).map(animation => animation.finished));
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
}
async function capture(page, variant, scene) {
  await settled(page);
  const state = await panel(page).evaluate(node => {
    const box = node.getBoundingClientRect(), body = node.querySelector('.body');
    return { left: box.left, right: box.right, top: box.top, bottom: box.bottom,
      overflow: Math.max(node.scrollWidth - node.clientWidth, body.scrollWidth - body.clientWidth),
      inference: window.__xenglishPreview.requests.length, dictionary: window.__xenglishPreview.dictionaryRequests.length,
      catalog: window.__xenglishPreview.catalogRequests.length,
      animations: node.getAnimations({ subtree: true }).filter(animation => animation.playState === 'running').length };
  });
  const name = `${variant.width}-${variant.theme}-${scene}.png`;
  await page.screenshot({ path: path.join(output, name) });
  report.captures.push({ ...variant, scene, name, ...state });
  if (state.left < -1 || state.right > variant.width + 1 || state.top < -1 || state.bottom > variant.height + 1 || state.overflow > 1 || state.animations) {
    throw new Error(`Invalid frame ${name}: ${JSON.stringify(state)}`);
  }
}
(async () => {
  fs.mkdirSync(output, { recursive: true });
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = renderer === 'Chromium' ? await chromium.launch(chromiumOptions(chromium)) : await webkit.launch();
  async function actualEntry(page, scene, theme, motion) {
    await page.goto(`${origin}/preview?scene=${scene}&theme=${theme}&motion=${motion}`);
    await page.locator('html[data-preview-ready="true"]').waitFor();
    if (scene === 'word') {
      await page.locator('#tweet-a [data-testid="tweetText"]').evaluate(node => {
        node.scrollIntoView({ block: 'center' });
        const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT), range = document.createRange();
        const start = node.textContent.indexOf('contrition'), end = start + 'contrition'.length;
        let text, offset = 0, started = false;
        while ((text = walker.nextNode())) {
          const next = offset + text.length;
          if (!started && start >= offset && start < next) { range.setStart(text, start - offset); started = true; }
          if (started && end > offset && end <= next) { range.setEnd(text, end - offset); break; }
          offset = next;
        }
        getSelection().removeAllRanges(); getSelection().addRange(range);
        document.dispatchEvent(new Event('selectionchange'));
      });
      await page.waitForFunction(() => {
        document.dispatchEvent(new Event('selectionchange'));
        return document.querySelector('#xenglish-root')?.shadowRoot.querySelector('[data-xenglish-selection="contrition"]');
      });
      await page.getByRole('button', { name: '查询选中的 contrition', exact: true }).tap();
    } else {
      await openLauncherMenu(page);
      await page.getByRole('menuitem', { name: scene === 'saved' ? '收藏' : '阅读控制', exact: true }).tap();
    }
  }
  async function touchDriver(page) {
    // Replace only the developer's synthetic scene click with browser touch.
    // The production script, fixture data and service mocks are unmodified.
    await page.route(`${origin}/dev/scenario.js`, route => route.fulfill({ contentType: 'text/javascript',
      body: 'window.__xenglishPreview.applyMediaOverrides(); document.documentElement.dataset.previewReady="true";' }));
  }
  try {
    for (const variant of [{ width: 390, height: 844, theme: 'light', full: true },
      { width: 320, height: 480, theme: 'dark', full: true },
      { width: 320, height: 568, theme: 'light' }, { width: 390, height: 844, theme: 'dark' }]) {
      const context = await browser.newContext({ ...devices['iPhone 13'], deviceScaleFactor: 1,
        viewport: { width: variant.width, height: variant.height }, colorScheme: variant.theme, reducedMotion: 'reduce' });
      const page = await context.newPage();
      await touchDriver(page);
      const errors = [], external = [];
      page.on('pageerror', error => errors.push(error.message));
      page.on('request', request => { if (!request.url().startsWith(origin + '/')) external.push(request.url()); });
      const scene = async name => {
        await actualEntry(page, name, variant.theme, 'reduce');
      };
      await scene('saved');
      await button(page, '查看收藏 contrition').waitFor();
      await capture(page, variant, 'library');
      await button(page, '查看收藏 methods').tap();
      await expect(panel(page).getByRole('heading', { name: 'method', exact: true })).toBeVisible();
      await expect(panel(page).getByText('原文：methods', { exact: true })).toBeVisible();
      await capture(page, variant, 'lemma-detail');
      await button(page, '返回收藏').tap();
      await button(page, '查看收藏 contrition').tap();
      await page.getByLabel('我的笔记', { exact: true }).waitFor();
      await capture(page, variant, 'detail');
      if (variant.full) {
        await button(page, '返回收藏').tap();
        await button(page, '回想模式').tap();
        await button(page, '查看收藏 contrition').tap();
        await button(page, '显示释义').waitFor();
        await capture(page, variant, 'recall');
        await button(page, '显示释义').tap();
        await expect(panel(page).locator('.saved-answer')).toBeVisible();
        await capture(page, variant, 'answer');
        await scene('home');
        await button(page, '返回阅读').waitFor();
        await capture(page, variant, 'control');
        await button(page, '设置').tap();
        await page.getByLabel('API Key', { exact: true }).fill('');
        await panel(page).locator('.body').evaluate(node => { node.scrollTop = 0; });
        await capture(page, variant, 'settings');
        await page.getByLabel('显示音标', { exact: true }).scrollIntoViewIfNeeded();
        await capture(page, variant, 'settings-display');
        await scene('word');
        await button(page, '收藏这个用法').waitFor();
        await panel(page).locator('.word-phonetic').waitFor();
        await capture(page, variant, 'word');
        await button(page, '收藏这个用法').tap();
        await button(page, '取消收藏这个用法').waitFor();
        await capture(page, variant, 'word-saved');
        await button(page, '查看 Sincere 的词义提示').tap();
        await button(page, '收藏词内查询的 Sincere').waitFor();
        await capture(page, variant, 'word-gloss');
        await button(page, '收藏词内查询的 Sincere').tap();
        await expect(button(page, '取消收藏词内查询的 Sincere')).toHaveAttribute('aria-pressed', 'true');
        await capture(page, variant, 'word-gloss-saved');
        await button(page, '关闭').tap();
        await openLauncherMenu(page);
        await page.getByRole('menuitem', { name: '收藏', exact: true }).tap();
        await button(page, '查看收藏 Sincere').tap();
        await expect(panel(page).getByText('释义中的语境 · contrition', { exact: true })).toBeVisible();
        await capture(page, variant, 'gloss-detail');
      }
      if (errors.length || external.length) throw new Error(JSON.stringify({ errors, external }));
      await context.close();
    }
    const context = await browser.newContext({ ...devices['iPhone 13'], deviceScaleFactor: 1,
      viewport: { width: 390, height: 844 }, colorScheme: 'light', reducedMotion: 'no-preference',
      recordVideo: { dir: path.join(output, '.recording'), size: { width: 390, height: 844 } } });
    const page = await context.newPage(), video = page.video();
    const videoErrors = [], videoExternal = [];
    page.on('pageerror', error => videoErrors.push(error.message));
    page.on('request', request => { if (!request.url().startsWith(origin + '/')) videoExternal.push(request.url()); });
    await touchDriver(page);
    const pause = milliseconds => page.waitForTimeout(milliseconds);
    await actualEntry(page, 'saved', 'light', 'system');
    await button(page, '查看收藏 contrition').waitFor();
    await pause(1000);
    await button(page, '查看收藏 contrition').tap();
    await pause(1200);
    await button(page, '返回收藏').tap();
    await pause(700);
    await button(page, '查看收藏 methods').tap();
    await pause(1200);
    await button(page, '返回收藏').tap();
    await pause(700);
    await button(page, '回想模式').tap();
    await pause(700);
    await button(page, '查看收藏 paradigm').tap();
    await pause(1100);
    await button(page, '显示释义').tap();
    await pause(1400);
    await button(page, '返回收藏').tap();
    await pause(800);
    await button(page, '关闭').tap();
    await openLauncherMenu(page);
    await page.getByRole('menuitem', { name: '阅读控制', exact: true }).tap();
    await pause(1200);
    await button(page, '设置').tap();
    await page.getByLabel('API Key', { exact: true }).evaluate(node => { node.value = ''; });
    await pause(1200);
    await page.getByLabel('显示音标', { exact: true }).scrollIntoViewIfNeeded();
    await pause(1000);
    await button(page, '关闭').tap();
    await actualEntry(page, 'word', 'light', 'system');
    await button(page, '收藏这个用法').waitFor();
    await pause(1000);
    await button(page, '收藏这个用法').tap();
    await pause(1100);
    await button(page, '查看中文').tap();
    await pause(1000);
    await button(page, '查看 Sincere 的词义提示').tap();
    await button(page, '收藏词内查询的 Sincere').waitFor();
    await pause(800);
    await button(page, '收藏词内查询的 Sincere').tap();
    await expect(button(page, '取消收藏词内查询的 Sincere')).toHaveAttribute('aria-pressed', 'true');
    await pause(1000);
    if (videoErrors.length || videoExternal.length) throw new Error(JSON.stringify({ videoErrors, videoExternal }));
    await context.close();
    const webm = path.join(output, 'collection-motion.webm');
    await video.saveAs(webm); await video.delete();
    const conversion = spawnSync(process.env.XENGLISH_FFMPEG_PATH || 'ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', webm,
      '-c:v', 'libx264', '-preset', 'fast', '-crf', '23', '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
      path.join(output, 'collection-motion.mp4')], { encoding: 'utf8' });
    if (conversion.status !== 0) throw new Error(conversion.stderr || 'Video conversion failed');
    fs.rmSync(path.join(output, '.recording'), { recursive: true, force: true });
    fs.writeFileSync(path.join(output, 'review.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify({ captures: report.captures.length, sourceSHA256: report.sourceSHA256,
      zeroOverflow: true, noExternalRequests: true, video: 'collection-motion.mp4' }));
  } finally {
    await browser.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
