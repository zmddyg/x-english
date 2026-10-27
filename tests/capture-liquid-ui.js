'use strict';

// Bounded art review of the actual installation script. All page text, saved
// entries and service responses come from the checked-in local preview.
// Run: node tests/capture-liquid-ui.js
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { chromium, webkit, devices, expect } = require('@playwright/test');
const { createServer } = require('../dev/server');
const { chromiumOptions } = require('../scripts/chromium-options');
const { openLauncherMenu, openHome, enterPicking, selectText, scrollPage, dialog, launcher } = require('./helpers');

const root = path.resolve(__dirname, '..');
const output = path.resolve(process.env.XENGLISH_LIQUID_UI_OUTPUT || path.join(root, 'artifacts/liquid-ui-review'));
const scriptPath = path.join(root, 'x-english.user.js');
const source = fs.readFileSync(scriptPath);
const mock = fs.readFileSync(path.join(root, 'dev/mock.js'));
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const metadata = Object.fromEntries([...source.toString('utf8').matchAll(/^\/\/\s+@([\w:]+)\s+(.+)$/gm)]
  .filter(([, name]) => ['name', 'namespace', 'version', 'downloadURL', 'updateURL'].includes(name))
  .map(([, name, value]) => [name, value.trim()]));
const engine = process.env.XENGLISH_CAPTURE_ENGINE === 'webkit' ? 'WebKit' : 'Chromium';
const definition = 'Sincere regret for something wrong you have done.';
const example = 'Her quiet admission showed more contrition than his elaborate apology.';
const button = (page, name) => dialog(page).getByRole('button', { name, exact: true });
const report = {
  createdAt: new Date().toISOString(), complete: false, renderer: engine,
  source: 'x-english.user.js; frozen before capture and served unchanged',
  sourceSHA256: hash(source), scriptMetadata: metadata,
  mockSHA256: hash(mock), fixtureSHA256: hash(fs.readFileSync(path.join(root, 'tests/fixture.html'))),
  actualIPhone: false, realAPIRequests: false, originalAnimationSpeed: true,
  note: 'Actual userscript UI and native browser actions on original local fixture data. No userscript style override, re-created UI, real key, account content or live service. Desktop mobile emulation does not establish iPhone gestures, energy use or frame rate.',
  staticFocus: 'After settling, static captures blur the focused Shadow DOM control introduced by the keyboard menu alternative. No focus CSS is changed; normal-speed video keeps real navigation focus. Keyboard focus behavior is covered separately by browser tests.',
  screenshots: [], sessions: [], videoEvents: [],
};
const save = () => fs.writeFileSync(path.join(output, 'provenance.json'), `${JSON.stringify(report, null, 2)}\n`);

async function requestState(page) {
  return page.evaluate(() => {
    const preview = window.__xenglishPreview;
    return {
      inference: preview.requests.length, dictionary: preview.dictionaryRequests.length, catalog: preview.catalogRequests.length,
      tasks: preview.requests.map(request => ({ task: request.input.task, settled: request.settled, aborted: request.aborted })),
      pending: [...preview.requests, ...preview.dictionaryRequests, ...preview.catalogRequests].filter(request => !request.settled).length,
    };
  });
}

async function settle(page) {
  await expect(dialog(page)).toBeVisible();
  await expect.poll(async () => (await requestState(page)).pending, { timeout: 10000 }).toBe(0);
  await expect.poll(() => dialog(page).evaluate(node => node.getAnimations({ subtree: true })
    .filter(animation => animation.playState === 'running').length), { timeout: 7000 }).toBe(0);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

async function uiOnly(page, action) {
  const before = await requestState(page);
  await action();
  await settle(page);
  const after = await requestState(page);
  expect({ inference: after.inference, dictionary: after.dictionary, catalog: after.catalog })
    .toEqual({ inference: before.inference, dictionary: before.dictionary, catalog: before.catalog });
}

async function prepare(browser, origin, variant, recording = false) {
  const context = await browser.newContext({ ...devices['iPhone 13'], deviceScaleFactor: 1,
    viewport: { width: variant.width, height: variant.height }, colorScheme: variant.theme, reducedMotion: 'no-preference',
    ...(recording ? { recordVideo: { dir: path.join(output, '.recording'), size: { width: variant.width, height: variant.height } } } : {}) });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  const session = { ...variant, recording, errors: [], externalBlocked: [], networkRequests: 0 };
  report.sessions.push(session);
  page.on('pageerror', error => session.errors.push(error.message));
  page.on('request', () => { session.networkRequests++; });
  await context.route('**/*', route => {
    if (route.request().url().startsWith(`${origin}/`)) return route.continue();
    session.externalBlocked.push(route.request().url());
    return route.abort('blockedbyclient');
  });
  await page.route(`${origin}/x-english.user.js`, route => route.fulfill({ contentType: 'text/javascript; charset=utf-8', body: source }));
  await page.route(`${origin}/dev/mock.js`, route => route.fulfill({ contentType: 'text/javascript; charset=utf-8', body: mock }));
  // Keep the real mock/storage boundary. Replace only its automatic scene click
  // so menu, card and navigation actions are performed through the browser.
  await page.route(`${origin}/dev/scenario.js`, route => route.fulfill({ contentType: 'text/javascript; charset=utf-8',
    body: 'window.__xenglishPreview.applyMediaOverrides(); document.documentElement.dataset.previewReady="true";' }));
  return { context, page, session };
}

async function load(page, origin, variant, scene) {
  await page.goto(`${origin}/preview?scene=${scene}&theme=${variant.theme}&motion=system`);
  await expect(page.locator('html')).toHaveAttribute('data-preview-ready', 'true');
  await expect(launcher(page)).toBeVisible();
}

async function openWord(page) {
  // Give the real document-anchored card room below its source. This is native
  // page scrolling, not a different layout or an enlarged fake card.
  const sourceY = await page.locator('#tweet-a [data-testid="tweetText"]').evaluate(node => scrollY + node.getBoundingClientRect().top - 80);
  await scrollPage(page, sourceY);
  await selectText(page, 'contrition');
  await expect.poll(() => page.evaluate(() => {
    document.dispatchEvent(new Event('selectionchange'));
    return Boolean(document.querySelector('#xenglish-root').shadowRoot.querySelector('[data-xenglish-selection="contrition"]'));
  })).toBe(true);
  await page.getByRole('button', { name: '查询选中的 contrition', exact: true }).tap();
  await expect(dialog(page).locator('.entry-definition')).toHaveText(definition);
  await settle(page);
}

async function richWord(page) {
  await button(page, '换个语境').tap();
  await expect(dialog(page).getByText(example, { exact: true })).toBeVisible();
  await settle(page);
  await uiOnly(page, () => button(page, '更多学习操作').tap());
  await expect(button(page, '读原句')).toBeVisible();
  await dialog(page).getByText(example, { exact: true }).scrollIntoViewIfNeeded();
  await expect(dialog(page).getByText(example, { exact: true })).toBeInViewport();
}

async function settingsDisplay(page) {
  await uiOnly(page, () => button(page, '设置').tap());
  // The development placeholder is never a usable credential. Omit it even
  // from the unsaved form before capturing its real display controls.
  await page.getByLabel('API Key', { exact: true }).fill('');
  await page.getByLabel('API Key', { exact: true }).blur();
  await dialog(page).locator('.body').evaluate(body => {
    const heading = [...body.querySelectorAll('h3')].find(node => node.textContent === '词卡显示');
    body.scrollTop += heading.getBoundingClientRect().top - body.getBoundingClientRect().top - 16;
  });
  await page.getByLabel('显示音标', { exact: true }).waitFor();
}

async function capture(page, variant, scene, requireZeroRequests = false) {
  await settle(page);
  await page.evaluate(() => document.querySelector('#xenglish-root').shadowRoot.activeElement?.blur());
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
  const state = await dialog(page).evaluate(node => {
    const box = node.getBoundingClientRect(), body = node.querySelector('.body'), style = getComputedStyle(node);
    const rect = value => ({ x: value.x, y: value.y, width: value.width, height: value.height, right: value.right, bottom: value.bottom });
    const backdrop = value => value.backdropFilter || value.webkitBackdropFilter || 'none';
    return { bounds: rect(box), viewport: { width: innerWidth, height: innerHeight }, devicePixelRatio,
      scrollY, documentWidth: document.documentElement.scrollWidth,
      runtimeMetadata: { name: GM.info.script.name, version: GM.info.script.version },
      horizontalOverflow: Math.max(0, node.scrollWidth - node.clientWidth, body ? body.scrollWidth - body.clientWidth : 0),
      body: body ? { clientWidth: body.clientWidth, scrollWidth: body.scrollWidth, clientHeight: body.clientHeight, scrollHeight: body.scrollHeight, scrollTop: body.scrollTop } : null,
      className: node.className, background: style.background, backdrop: backdrop(style), borderRadius: style.borderRadius,
      glassLayers: [...node.querySelectorAll('*')].filter(child => backdrop(getComputedStyle(child)) !== 'none')
        .map(child => ({ className: child.className, backdrop: backdrop(getComputedStyle(child)) })),
      controls: [...node.querySelectorAll('button,input,select,textarea')].filter(child => child.getClientRects().length)
        .map(child => ({ name: child.getAttribute('aria-label') || child.textContent?.trim() || child.getAttribute('name'), bounds: rect(child.getBoundingClientRect()) })),
    };
  });
  const requests = await requestState(page);
  const name = `${variant.width}-${variant.theme}-${scene}`;
  const frame = { ...variant, scene, file: `${name}.png`, panelFile: `${name}-panel.png`, ...state, mockRequests: requests };
  report.screenshots.push(frame);
  await page.screenshot({ path: path.join(output, frame.file), scale: 'css', animations: 'allow' });
  await dialog(page).screenshot({ path: path.join(output, frame.panelFile), scale: 'css', animations: 'allow' });
  save();
  const { bounds } = state;
  if (bounds.x < -1 || bounds.right > variant.width + 1 || bounds.y < -1 || bounds.bottom > variant.height + 1 ||
      state.documentWidth > variant.width + 1 || state.horizontalOverflow > 1) throw new Error(`Capture overflow: ${name}: ${JSON.stringify(state)}`);
  if (requireZeroRequests) expect({ inference: requests.inference, dictionary: requests.dictionary, catalog: requests.catalog })
    .toEqual({ inference: 0, dictionary: 0, catalog: 0 });
}

async function matrix(browser, origin, variant) {
  const { context, page, session } = await prepare(browser, origin, variant);
  try {
    await load(page, origin, variant, 'word');
    await openWord(page); await richWord(page);
    await capture(page, variant, 'word-details');
    if (!variant.narrow) {
      await button(page, '查看 Sincere 的词义提示').tap();
      await expect(dialog(page).locator('.gloss-help')).toContainText('Expressing what you truly feel or believe.');
      await dialog(page).locator('.gloss-help').scrollIntoViewIfNeeded();
      await capture(page, variant, 'word-gloss');
    }
    await load(page, origin, variant, 'home'); await openHome(page);
    if (!variant.narrow) await capture(page, variant, 'reading-home', true);
    await settingsDisplay(page);
    await capture(page, variant, 'settings-display', true);
    if (!variant.narrow) {
      await load(page, origin, variant, 'saved');
      await openLauncherMenu(page);
      await page.getByRole('menuitem', { name: '收藏', exact: true }).tap();
      await expect(button(page, '查看收藏 contrition')).toBeVisible();
      await capture(page, variant, 'saved-library', true);
      await uiOnly(page, () => button(page, '查看收藏 contrition').tap());
      await expect(page.getByLabel('我的笔记', { exact: true })).toBeVisible();
      await capture(page, variant, 'saved-detail', true);
      await uiOnly(page, () => button(page, '返回收藏').tap());
      await uiOnly(page, () => button(page, '回想模式').tap());
      await uiOnly(page, () => button(page, '查看收藏 contrition').tap());
      await expect(button(page, '显示释义')).toBeVisible();
      await expect(dialog(page).getByText(definition, { exact: true })).toBeHidden();
      await capture(page, variant, 'recall', true);
      await load(page, origin, variant, 'home'); await enterPicking(page);
      await expect(dialog(page)).toHaveClass(/inline-mode/);
      await capture(page, variant, 'inline-picker', true);
    }
    session.finalRequests = await requestState(page);
    if (session.errors.length || session.externalBlocked.length) throw new Error(JSON.stringify(session));
  } finally { await context.close(); save(); }
}

async function contactSheet(browser) {
  const page = await browser.newPage({ viewport: { width: 1000, height: 1000 }, deviceScaleFactor: 1 });
  try {
    const cards = report.screenshots.map(frame => `<figure><figcaption>${frame.width} · ${frame.theme} · ${frame.scene}</figcaption><img src="data:image/png;base64,${fs.readFileSync(path.join(output, frame.file)).toString('base64')}"></figure>`).join('');
    const html = `<!doctype html><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;padding:20px;background:#e7e9ed;color:#161c25;font:12px Arial,sans-serif}h1{font-size:19px;margin:0 0 7px}p{margin:0 0 16px;font-size:10px}.grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px}figure{margin:0;background:#fff;padding:7px;align-self:start}figcaption{min-height:28px;font-size:11px;line-height:14px}img{display:block;width:100%;height:auto}</style><h1>X English ${metadata.version} · Actual UI review</h1><p>Desktop ${engine}; local original fixtures; unmodified UI screenshots. Source SHA-256: ${report.sourceSHA256}</p><div class="grid">${cards}</div>`;
    fs.writeFileSync(path.join(output, 'contact-sheet.html'), html);
    await page.setContent(html); await page.locator('img').last().waitFor();
    await page.evaluate(() => Promise.all([...document.images].map(img => img.decode())));
    await page.screenshot({ path: path.join(output, 'contact-sheet.png'), fullPage: true });
    report.contactSheet = { file: 'contact-sheet.png', note: 'Only the overview scales original viewport PNGs; individual screenshots and panel crops retain CSS-pixel resolution.' };
  } finally { await page.close(); }
}

async function record(browser, origin) {
  const variant = { width: 390, height: 844, theme: 'light' };
  const { context, page, session } = await prepare(browser, origin, variant, true);
  const video = page.video();
  const mark = async name => report.videoEvents.push({ name, at: await page.evaluate(() => performance.now()) });
  const pause = () => page.waitForTimeout(750);
  try {
    await load(page, origin, variant, 'saved');
    await openLauncherMenu(page); await page.getByRole('menuitem', { name: '收藏', exact: true }).tap();
    await settle(page); await pause(); await mark('library to detail');
    await uiOnly(page, () => button(page, '查看收藏 contrition').tap()); await pause();
    await mark('detail to library'); await uiOnly(page, () => button(page, '返回收藏').tap()); await pause();
    await mark('enable recall'); await uiOnly(page, () => button(page, '回想模式').tap());
    await uiOnly(page, () => button(page, '查看收藏 contrition').tap()); await pause();
    await mark('reveal saved answer'); await uiOnly(page, () => button(page, '显示释义').tap()); await pause();
    await uiOnly(page, () => button(page, '返回收藏').tap());
    await button(page, '关闭').tap();
    await mark('open reading control'); await openHome(page); await settle(page); await pause();
    await mark('open display settings'); await settingsDisplay(page); await settle(page); await pause();
    await uiOnly(page, () => button(page, '取消').tap()); await button(page, '关闭').tap();
    await mark('enter original text picking'); await enterPicking(page); await settle(page); await pause();
    await mark('lookup selected word'); await page.getByRole('button', { name: '选择 contrition', exact: true }).first().tap();
    await expect(dialog(page).locator('.entry-definition')).toHaveText(definition); await settle(page); await pause();
    await mark('generate example and expand secondary actions'); await richWord(page); await pause();
    await mark('open inline gloss'); await button(page, '查看 Sincere 的词义提示').tap();
    await expect(dialog(page).locator('.gloss-help')).toContainText('Expressing what you truly feel or believe.');
    await settle(page); await pause();
    session.finalRequests = await requestState(page);
    if (session.errors.length || session.externalBlocked.length) throw new Error(JSON.stringify(session));
  } finally {
    await context.close();
    await video.saveAs(path.join(output, 'navigation-real-speed.webm')); await video.delete();
    report.video = { file: 'navigation-real-speed.webm', originalSpeed: true, mockedRequests: session.finalRequests || null };
    const conversion = spawnSync(process.env.XENGLISH_FFMPEG_PATH || 'ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y',
      '-i', path.join(output, report.video.file), '-c:v', 'libx264', '-preset', 'fast', '-crf', '23', '-pix_fmt', 'yuv420p',
      '-movflags', '+faststart', path.join(output, 'navigation-real-speed.mp4')], { encoding: 'utf8' });
    if (conversion.status === 0) report.video.mp4 = 'navigation-real-speed.mp4';
    else report.video.conversionNote = 'MP4 conversion unavailable; the original normal-speed WebM remains usable.';
    save();
  }
}

(async () => {
  fs.mkdirSync(output, { recursive: true });
  fs.writeFileSync(path.join(output, 'captured-source.user.js'), source); save();
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  let browser;
  try {
    browser = engine === 'WebKit' ? await webkit.launch() : await chromium.launch(chromiumOptions(chromium));
    report.browserVersion = browser.version();
    for (const variant of [{ width: 390, height: 844, theme: 'light' }, { width: 390, height: 844, theme: 'dark' },
      { width: 320, height: 700, theme: 'light', narrow: true }]) await matrix(browser, origin, variant);
    await contactSheet(browser);
    if (!process.argv.includes('--no-video')) await record(browser, origin);
    report.sourceSHA256After = hash(fs.readFileSync(scriptPath));
    report.captureSourceSHA256 = hash(fs.readFileSync(path.join(output, 'captured-source.user.js')));
    expect(report.captureSourceSHA256).toBe(report.sourceSHA256);
    expect(report.sourceSHA256After, 'Source changed during capture; rerun on the final source').toBe(report.sourceSHA256);
    report.complete = true; save();
    console.log(JSON.stringify({ screenshots: report.screenshots.length, panelCrops: report.screenshots.length,
      sourceSHA256: report.sourceSHA256, output, contactSheet: report.contactSheet.file, video: report.video || null }));
  } catch (error) { report.error = error.message; save(); throw error; }
  finally {
    if (browser) await browser.close();
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
