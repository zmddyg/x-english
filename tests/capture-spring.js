const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { chromium, devices, expect } = require('@playwright/test');
const { chromiumOptions } = require('../scripts/chromium-options');
const { mount, dialog, DEFAULT_CONFIG, launcher, enterPicking, termButton, openHome, scrollPage } = require('./helpers');

// The real userscript is rendered on a simulated X post. All service responses
// are mocked, including the phrase taken from the reported visual issue.
const VERSION = require('../package.json').version;
const PHRASE = 'ahead of the curve';
const DEFINITION = { certainty: 'clear', sense: 'anticipating change before others',
  definition: 'More advanced than others in anticipating or adapting to change.',
  chinese: '领先一步', chineseNote: '这里指提前投入，走在变化前面。', partOfSpeech: 'phrase' };
const SELECTION = { items: [{ term: PHRASE, sense: DEFINITION.sense, kind: 'phrase', scope: 'general',
  confidence: .98, value: 3, reason: '指比别人更早预见或适应变化。' }] };
const destination = path.join(__dirname, '..', 'artifacts');
const temporary = path.join(destination, '.spring-recording');
const source = fs.readFileSync(path.join(__dirname, '..', 'x-english.user.js'));
const metadata = { version: VERSION, renderer: 'Chromium', source: 'simulated X post and mocked API responses',
  sourceSHA256: crypto.createHash('sha256').update(source).digest('hex'),
  deviceScaleFactor: 1, deviceCapture: false, realAPIRequests: false,
  note: 'DPR 1 avoids a local Chromium backdrop rasterization defect. Production animation durations are unchanged. This does not measure iPhone frame rate or native Liquid Glass rendering.',
  captures: [] };

async function decorate(page) {
  await page.addStyleTag({ content: `
    body { background:#fff;color:#131419;font-size:18px;line-height:1.48; }
    header { height:62px;display:flex;align-items:center;font-size:17px;background:transparent; }
    .lead-space { height:220px;padding:14px 18px;color:#858590;font-size:11px;letter-spacing:.08em; }
    article { background:transparent;padding:18px;border-color:#e9e9ef;min-height:0; }
    [data-testid="User-Name"] { display:flex;align-items:center;gap:11px;font-size:15px;line-height:1.35;margin-bottom:20px;color:inherit; }
    .preview-avatar { width:38px;height:38px;flex:none;border-radius:50%;background:linear-gradient(135deg,#617494,#b9a6c7);display:grid;place-items:center;color:white;font-size:15px;font-weight:600; }
    .preview-handle { display:block;color:#8a8992;font-size:13px;font-weight:400; }
    [data-testid="tweetText"] { white-space:pre-line; }
    .preview-meta { font-size:12px;color:#83818d;margin-top:22px; }
    #tweet-b { padding-top:24px;font-size:16px;opacity:.68; }
    .filler { color:#9894a3;font-size:13px; }
    @media (prefers-color-scheme:dark) {
      body { background:#09090c;color:#f0eff4; }
      header,article { background:transparent;border-color:#29262f; }
    }
  ` });
  await page.locator('body > header').evaluate(node => { node.innerHTML = '← <span style="margin-left:22px">Post</span>'; });
  await page.locator('.lead-space').evaluate(node => { node.textContent = '界面预览 · 模拟推文与释义'; });
  await page.locator('#tweet-a [data-testid="User-Name"]').evaluate(node => {
    node.innerHTML = '<span class="preview-avatar" aria-hidden="true">T</span><span><strong>Reading preview</strong><span class="preview-handle">@reading · UI demo</span></span>';
  });
  await page.locator('#tweet-a [data-testid="tweetText"]').evaluate(node => {
    node.textContent = 'All right, feedback heard. The team has worked for months on new ideas and we are making things simpler.\n\nSometimes you have to invest ahead of the curve, but feedback is clear that you all want things to get simpler. On it.';
  });
  await page.locator('#tweet-a [role="group"]').evaluate(node => {
    const metadata = document.createElement('div'); metadata.className = 'preview-meta';
    metadata.textContent = '12:59 PM · Oct 4, 2026 · Preview'; node.append(metadata);
  });
  await page.locator('#tweet-b [data-testid="User-Name"]').evaluate(node => { node.textContent = 'Mia · @mia'; });
  await page.locator('.filler').evaluate(node => { node.textContent = '继续阅读 · Continue reading'; });
}

async function prepare(page) {
  await mount(page, { config: DEFAULT_CONFIG, responses: { select: SELECTION, define: DEFINITION }, beforeInject: async page => {
    await decorate(page);
    // Removing repeated post controls changes which post starts closest to the
    // viewport centre. Read the intended post before waiting for its real dwell.
    const y = await page.locator('#tweet-a [data-testid="tweetText"]').evaluate(node => {
      const rect = node.getBoundingClientRect();
      return Math.max(0, Math.round(scrollY + rect.top + rect.height / 2 - innerHeight * .45));
    });
    await scrollPage(page, y);
  } });
  await expect(termButton(page, PHRASE)).toBeVisible();
}

const settle = page => dialog(page).evaluate(async panel => {
  await Promise.allSettled(panel.getAnimations({ subtree: true }).map(animation => animation.finished));
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
});

async function capture(browser, colorScheme, width) {
  const context = await browser.newContext({ ...devices['iPhone 13'], viewport: { width, height: 844 },
    deviceScaleFactor: 1, colorScheme, reducedMotion: 'no-preference' });
  try {
    const page = await context.newPage(); await prepare(page);
    await termButton(page, PHRASE).tap();
    await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
    await settle(page);
    const state = await dialog(page).evaluate(panel => {
      const rect = panel.getBoundingClientRect(); const body = panel.querySelector('.body');
      const style = getComputedStyle(panel); const face = getComputedStyle(panel, '::after');
      return { bounds: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
        viewport: { width: innerWidth, height: innerHeight }, documentWidth: document.documentElement.scrollWidth,
        contentWidth: body.clientWidth, contentScrollWidth: body.scrollWidth,
        placement: panel.getAttribute('data-placement'), background: style.backgroundColor, backdrop: style.backdropFilter,
        readingPlane: { visible: !['none', 'normal'].includes(face.content) && face.display !== 'none',
          top: parseFloat(face.top), left: parseFloat(face.left), width: parseFloat(face.width), height: parseFloat(face.height),
          pointerEvents: face.pointerEvents, clipPath: face.clipPath, transform: face.transform },
        requestTasks: window.__gm.requests.map(request => request.input.task),
        activeAnimations: panel.getAnimations({ subtree: true }).filter(animation => animation.playState === 'running').length };
    });
    const bounds = state.bounds;
    const plane = state.readingPlane;
    // A noninteractive inset reading face is valid. Reject decoration that
    // escapes the card like the former pointer, rather than forbidding ::after.
    const planeFits = !plane.visible || (plane.top >= 0 && plane.left >= 0 &&
      plane.left + plane.width <= bounds.width && plane.top + plane.height <= bounds.height &&
      plane.pointerEvents === 'none' && plane.clipPath === 'none' && plane.transform === 'none');
    if (bounds.x < -1 || bounds.y < -1 || bounds.x + bounds.width > width + 1 || bounds.y + bounds.height > 845 ||
      state.documentWidth > width || state.contentScrollWidth > state.contentWidth + 1 || state.activeAnimations !== 0 ||
      !planeFits) throw new Error(`Invalid preview: ${JSON.stringify(state)}`);
    const name = `spring-v${VERSION}-word-${colorScheme}${width === 320 ? '-320' : ''}`;
    await page.screenshot({ path: path.join(destination, `${name}.png`), animations: 'allow' });
    await dialog(page).getByRole('button', { name: '关闭', exact: true }).tap();
    await expect(dialog(page)).toBeHidden();
    metadata.captures.push({ name, colorScheme, ...state, closeTapVerified: true });
  } finally { await context.close(); }
}

async function record(browser) {
  const context = await browser.newContext({ ...devices['iPhone 13'], viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1, colorScheme: 'dark', reducedMotion: 'no-preference',
    recordVideo: { dir: temporary, size: { width: 390, height: 844 } } });
  const page = await context.newPage(); const video = page.video();
  await prepare(page);
  const started = Date.now();
  const at = async time => { const remaining = started + time - Date.now(); if (remaining > 0) await page.waitForTimeout(remaining); };
  await at(400); await termButton(page, PHRASE).tap();
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  await at(2200); await dialog(page).getByRole('button', { name: '关闭', exact: true }).tap();
  await at(3200); await openHome(page);
  await at(4500); await dialog(page).getByText('本机今日用量', { exact: true }).tap();
  await at(5500); await dialog(page).getByText('本机今日用量', { exact: true }).tap();
  await at(6400); await dialog(page).getByRole('button', { name: '关闭', exact: true }).tap();
  await at(7300); await enterPicking(page);
  await at(8700); await dialog(page).getByRole('button', { name: '关闭', exact: true }).tap();
  await at(9500); await termButton(page, PHRASE).tap();
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  await at(11200); await dialog(page).getByRole('button', { name: '关闭', exact: true }).tap();
  await at(12000);
  const requestTasks = await page.evaluate(() => window.__gm.requests.map(request => request.input.task));
  await context.close();
  const basename = `spring-v${VERSION}-motion`;
  const webm = path.join(destination, `${basename}.webm`); await video.saveAs(webm); await video.delete();
  const mp4 = path.join(destination, `${basename}.mp4`);
  const conversion = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', webm,
    '-c:v', 'libx264', '-preset', 'fast', '-crf', '24', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4], { encoding: 'utf8' });
  if (conversion.status !== 0) throw new Error(conversion.error?.message || conversion.stderr);
  const contact = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', mp4,
    '-vf', 'fps=1,scale=195:422,tile=7x2', '-frames:v', '1', path.join(destination, `${basename}-contact.png`)], { encoding: 'utf8' });
  if (contact.status !== 0) throw new Error(contact.error?.message || contact.stderr);
  metadata.recording = { name: basename, productionAnimationSpeed: true, interactionsDurationMs: 12000,
    includesInitialFixtureSetup: true, requestTasks, includes: ['word', 'control panel', 'disclosure', 'inline selection toolbar', 'cached word reopening'] };
}

(async () => {
  fs.mkdirSync(temporary, { recursive: true });
  const browser = await chromium.launch(chromiumOptions(chromium));
  try {
    for (const scenario of [['light', 390], ['dark', 390], ['dark', 320]]) await capture(browser, ...scenario);
    await record(browser);
    fs.writeFileSync(path.join(destination, `spring-v${VERSION}-preview-info.json`), `${JSON.stringify(metadata, null, 2)}\n`);
    fs.rmSync(temporary, { recursive: true, force: true });
    console.log(`Saved ${metadata.captures.length} pointer-free word previews and real-time motion recording. Responses mocked; no real API requests.`);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
