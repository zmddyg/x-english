'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { webkit, chromium, devices, expect } = require('@playwright/test');
const { chromiumOptions } = require('../scripts/chromium-options');
const { mount, dialog, launcher, close, enterPicking, pickWord, MANUAL_CONFIG, DEFINITION, openHome } = require('./helpers');

// Run with: node tests/capture-iphone-glass.js
// Real installation-script rendering on fictional feed content, not screenshots
// from a phone or the user's X account. No downloaded images or live AI calls.
const root = path.join(__dirname, '..');
const scriptPath = path.join(root, 'x-english.user.js');
if (process.env.XENGLISH_TEST_SCRIPT && path.resolve(process.env.XENGLISH_TEST_SCRIPT) !== scriptPath) {
  throw new Error('This capture must load the installation script; unset XENGLISH_TEST_SCRIPT.');
}
const VERSION = require('../package.json').version;
const destination = path.join(root, 'artifacts', 'iphone-glass');
const sourceSHA256 = crypto.createHash('sha256').update(fs.readFileSync(scriptPath)).digest('hex');
const report = {
  version: VERSION, sourceSHA256, source: 'x-english.user.js, loaded by tests/helpers.mount',
  fixture: 'Fictional X-like text feed with built-in gray diagram and illustrated street media',
  deviceCapture: false, realAPIRequests: false, responses: 'mocked', complete: false,
  limitations: 'Desktop WebKit/Chromium mobile emulation; does not establish physical-iPhone blur, selection, scrolling performance, or model quality.',
  rasterization: 'Native DPR 1 and 3 PNGs; no downsampling, image filtering, browser-effect suppression, or userscript style overrides.',
  matrix: { browsers: ['webkit', 'chromium'], colorSchemes: ['light', 'dark'], deviceScaleFactors: [1, 3],
    viewports: [{ width: 390, height: 700, surfaces: ['picker', 'word'] },
      { width: 320, height: 700, surfaces: ['home', 'settings'] }],
    note: '32 frames: matched DPR pairs for every selected browser, theme, viewport and surface. This is a bounded review matrix, not every surface at every width.' },
  captures: []
};
const saveManifest = () => fs.writeFileSync(path.join(destination, 'manifest.json'), `${JSON.stringify(report, null, 2)}\n`);

async function decorate(page) {
  await page.evaluate(version => {
    window.GM.info.script.version = version;
    const sentence = document.querySelector('#tweet-a [data-testid="tweetText"]').innerHTML;
    document.body.innerHTML = `
      <header class="feed-header"><span>Following</span><strong>For you</strong></header>
      <main class="review-feed">
        <div class="review-label">SIMULATED FEED · UI REVIEW</div>
        <article class="context-post">
          <div class="author"><span class="avatar diagram-avatar">N</span><div><strong>Notebook studio</strong><small>@notebook_demo · 2h</small></div></div>
          <p>A simple way to explain the process: start with one observation, compare the possibilities, then review what changed.</p>
          <div class="gray-diagram" role="img" aria-label="Fictional gray process diagram">
            <div>OBSERVE</div><span>↓</span><div class="diagram-wide">COMPARE &amp; TEST</div><span>↓</span><div>REVIEW</div>
            <p>Small steps, clearer questions</p>
          </div>
          <div class="feed-actions" aria-hidden="true">◯ 12　 ↗ 8　 ♡ 64　 ▥ 1.2K</div>
        </article>
        <article data-testid="tweet" id="tweet-a">
          <div class="author" data-testid="User-Name"><span class="avatar reading-avatar">L</span><div><strong>Everyday language</strong><small>@reading_demo · <a href="/reading_demo/status/1001"><time>1h</time></a></small></div></div>
          <div data-testid="tweetText" lang="en">${sentence}</div>
          <div class="street-media" role="img" aria-label="Illustrated quiet street, built-in mock media, not a photograph">
            <svg viewBox="0 0 640 480" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
              <defs><linearGradient id="sky" x2="0" y2="1"><stop stop-color="#9caeb3"/><stop offset="1" stop-color="#d8d6c5"/></linearGradient><linearGradient id="road" x2="0" y2="1"><stop stop-color="#a39985"/><stop offset="1" stop-color="#686c67"/></linearGradient></defs>
              <rect width="640" height="480" fill="url(#sky)"/>
              <path d="M0 306L274 245H399L640 322V480H0Z" fill="url(#road)"/>
              <path d="M0 92L213 150V354L0 480Z" fill="#b18d67"/>
              <path d="M0 92L213 150L231 140L29 72Z" fill="#6f6259"/>
              <path d="M213 150L291 169V306L213 354Z" fill="#a59981"/>
              <path d="M435 138L640 89V450L435 326Z" fill="#888e83"/>
              <path d="M398 167L435 138V326L398 302Z" fill="#afb09b"/>
              <path d="M302 206H385V286H302Z" fill="#c8bd9e"/>
              <g fill="#484f4d"><path d="M28 143L68 153V212L28 209Z"/><path d="M110 165L153 176V226L110 219Z"/><path d="M28 258L72 258V328L28 350Z"/><path d="M115 263L155 258V304L115 326Z"/><path d="M478 177L511 169V223L478 228Z"/><path d="M562 156L612 144V213L562 219Z"/><path d="M488 266L535 270V339L488 310Z"/><path d="M571 274L617 280V391L571 362Z"/></g>
              <g fill="#b9b59b" opacity=".8"><path d="M34 149L45 152V204L34 203Z"/><path d="M116 172L125 175V214L116 212Z"/><path d="M569 161L581 158V206L569 208Z"/></g>
              <path d="M311 300L330 302L347 480H292Z" fill="#cbc4ad" opacity=".7"/>
              <g fill="#4f6153"><ellipse cx="411" cy="199" rx="32" ry="47"/><ellipse cx="408" cy="178" rx="23" ry="32"/><ellipse cx="238" cy="261" rx="27" ry="23"/></g>
              <path d="M408 228V306" stroke="#655e4d" stroke-width="6"/>
              <rect x="222" y="278" width="31" height="36" rx="3" fill="#876e58"/>
              <path d="M0 421L204 323L221 335L0 460Z" fill="#d4c4a6" opacity=".6"/>
            </svg>
            <span>Morning walk · illustrative mock media</span>
          </div>
          <div role="group" aria-label="Tweet actions" class="feed-actions"><span aria-hidden="true">◯ 4　 ↗ 3　 ♡ 28　 ▥ 806</span></div>
        </article>
        <article data-testid="tweet" id="tweet-b">
          <div class="author" data-testid="User-Name"><span class="avatar diary-avatar">D</span><div><strong>Daily observations</strong><small>@daily_demo · <a href="/daily_demo/status/1002"><time>3h</time></a></small></div></div>
          <div data-testid="tweetText" lang="en">I took a walk this morning and bought coffee on my way home. The streets were quiet, and the light kept changing between the buildings.</div>
          <div role="group" aria-label="Tweet actions" class="feed-actions"><span aria-hidden="true">◯ 2　 ↗ 1　 ♡ 19</span></div>
        </article>
        <div class="feed-tail">More fictional posts below<br><br>A short pause between the morning notes and the rest of the day.</div>
      </main>`;
    const style = document.createElement('style');
    // Feed styles stay outside the userscript's Shadow DOM. The glass itself is
    // exclusively the production script's CSS, including its real DPR behavior.
    style.textContent = `
      html { color-scheme: light dark; }
      body { margin:0; background:#fff; color:#0f1419; font:16px/1.45 -apple-system,BlinkMacSystemFont,Arial,sans-serif; }
      .feed-header { display:flex; justify-content:space-around; height:56px; padding:16px 12px; background:#fff; border-bottom:1px solid #eff3f4; }
      .feed-header span { color:#536471; } .feed-header strong { position:relative; }
      .feed-header strong::after { content:''; position:absolute; height:3px; background:#1d9bf0; bottom:-16px; left:0; right:0; border-radius:2px; }
      .review-label { padding:10px 16px; color:#536471; font-size:10px; letter-spacing:.1em; }
      .review-feed article { min-height:0; padding:14px 16px; background:#fff; border-bottom:1px solid #eff3f4; }
      .author, [data-testid="User-Name"] { display:flex; gap:10px; align-items:center; margin:0 0 10px; color:inherit; font-size:14px; }
      .author small { display:block; color:#536471; font-size:12px; } .author a { color:inherit; }
      .avatar { display:grid; place-items:center; flex:0 0 36px; height:36px; border-radius:50%; color:#fff; font-size:15px; font-weight:600; }
      .diagram-avatar { background:#777b7c; } .reading-avatar { background:#807167; } .diary-avatar { background:#657c70; }
      .context-post p { margin:0 0 12px; } .gray-diagram { height:232px; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:4px; border-radius:14px; border:1px solid #b8bdc0; background:#e4e7e9; color:#4c555b; font-size:10px; letter-spacing:.04em; }
      .gray-diagram div { width:126px; padding:8px; text-align:center; background:#f5f6f7; border:1px solid #a9b0b4; border-radius:4px; }
      .gray-diagram .diagram-wide { width:176px; } .gray-diagram p { margin:7px 0 0; font-size:10px; }
      .street-media { position:relative; margin-top:13px; height:286px; border-radius:14px; overflow:hidden; border:1px solid #c8cccb; background:#a8aaa0; }
      .street-media svg { display:block; width:100%; height:100%; object-fit:cover; }
      .street-media > span { position:absolute; bottom:8px; left:9px; padding:3px 5px; background:#151a18b3; color:#fff; border-radius:3px; font-size:9px; }
      .feed-actions { display:flex; align-items:center; justify-content:space-between; min-height:36px; margin-top:8px; color:#536471; font-size:12px; }
      .feed-tail { height:800px; padding:26px 16px; color:#536471; font-size:14px; }
      @media(prefers-color-scheme:dark) {
        body,.feed-header,.review-feed article { background:#000; color:#e7e9ea; border-color:#2f3336; }
        .feed-header span,.author small,.feed-actions,.review-label,.feed-tail { color:#8b98a5; }
        .gray-diagram { background:#33383c; color:#c8cccf; border-color:#5e666c; }
        .gray-diagram div { background:#454d52; border-color:#80878d; } .street-media { border-color:#3e4542; }
      }
    `;
    document.head.append(style);
  }, VERSION);
}

async function settle(page) {
  await expect(dialog(page)).toBeVisible();
  // Wait for ordinary scroll-settle handling without disabling the actual spring,
  // backdrop filter or shadows. DPR-specific rendering stays visible in output.
  await page.waitForTimeout(450);
  await expect.poll(() => dialog(page).evaluate(panel => panel.getAnimations({ subtree: true })
    .filter(animation => animation.playState === 'running').length), { timeout: 5000 }).toBe(0);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

async function scrollToSource(page, targetTop) {
  await page.locator('#tweet-a [data-testid="tweetText"]').evaluate((node, top) => {
    window.scrollTo(0, window.scrollY + node.getBoundingClientRect().top - top);
  }, targetTop);
  await page.waitForTimeout(450);
}

async function capture(page, scenario, kind, expectedTasks, networkRequests) {
  await settle(page);
  const state = await dialog(page).evaluate(panel => {
    const rect = panel.getBoundingClientRect();
    const body = panel.querySelector('.body');
    const style = getComputedStyle(panel);
    return {
      bounds: { x: rect.x, y: rect.y, width: rect.width, height: rect.height, right: rect.right, bottom: rect.bottom },
      viewport: { width: innerWidth, height: innerHeight }, devicePixelRatio,
      scrollY, documentWidth: document.documentElement.scrollWidth,
      bodyOverflowX: body.scrollWidth - body.clientWidth, bodyScrollY: body.scrollTop,
      activeAnimations: panel.getAnimations({ subtree: true }).filter(animation => animation.playState === 'running').length,
      material: { backgroundColor: style.backgroundColor, backgroundImage: style.backgroundImage,
        backdropFilter: style.backdropFilter || '', webkitBackdropFilter: style.webkitBackdropFilter || '',
        borderColor: style.borderColor, boxShadow: style.boxShadow },
      requestTasks: window.__gm.requests.map(request => request.input.task),
      mockVersion: window.GM.info.script.version
    };
  });
  const name = `${scenario.browser}-${scenario.colorScheme}-${scenario.width}x700-dpr${scenario.deviceScaleFactor}-${kind}`;
  if (state.bounds.x < -1 || state.bounds.y < -1 || state.bounds.right > state.viewport.width + 1 ||
      state.bounds.bottom > state.viewport.height + 1 || state.bounds.width <= 0 || state.bounds.height <= 0 ||
      state.documentWidth > state.viewport.width + 1 || state.bodyOverflowX > 1 || state.activeAnimations) {
    throw new Error(`Invalid layout in ${name}: ${JSON.stringify(state)}`);
  }
  expect(state.viewport).toEqual({ width: scenario.width, height: 700 });
  expect(state.devicePixelRatio).toBe(scenario.deviceScaleFactor);
  expect(state.mockVersion).toBe(VERSION);
  expect(state.requestTasks, `No extra API work for ${name}`).toEqual(expectedTasks);
  expect(networkRequests, `Only the fulfilled fixture document may load for ${name}`).toEqual(['https://x.com/home']);
  expect(await dialog(page).locator('input[name="apiKey"]').evaluateAll(nodes => nodes.some(node => node.value)),
    'Settings captures must not show even a mock credential').toBe(false);
  const png = await page.screenshot({ path: path.join(destination, `${name}.png`), scale: 'device', animations: 'allow' });
  const pixelSize = { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
  expect(pixelSize).toEqual({ width: scenario.width * scenario.deviceScaleFactor, height: 700 * scenario.deviceScaleFactor });
  report.captures.push({ name, file: `${name}.png`, kind, ...scenario, sourceSHA256, pixelSize, ...state });
  saveManifest();
}

(async () => {
  fs.mkdirSync(destination, { recursive: true });
  saveManifest();
  for (const [browserName, browserType] of [['webkit', webkit], ['chromium', chromium]]) {
    const browser = await browserType.launch(browserName === 'chromium' ? chromiumOptions(chromium) : {});
    try {
      for (const colorScheme of ['light', 'dark']) {
        for (const deviceScaleFactor of [1, 3]) {
          for (const width of [390, 320]) {
            const scenario = { browser: browserName, browserVersion: browser.version(), colorScheme, deviceScaleFactor, width, height: 700 };
            const context = await browser.newContext({ ...devices['iPhone 13'], viewport: { width, height: 700 },
              screen: { width, height: 700 }, deviceScaleFactor, colorScheme, reducedMotion: 'no-preference', serviceWorkers: 'block' });
            try {
              // helpers.mount handles x.com with a local HTML response. Any other
              // origin is blocked; the request log also rejects unexpected X URLs.
              await context.route('**/*', route => route.abort());
              const page = await context.newPage();
              const networkRequests = [];
              page.on('request', request => networkRequests.push(request.url()));
              await mount(page, { config: { ...MANUAL_CONFIG, apiKey: width === 390 ? 'mock-preview-key' : '' },
                responses: { define: { ...DEFINITION, phonetic: '/kənˈtrɪʃən/', partOfSpeech: 'noun' } }, beforeInject: decorate });
              // Scroll the real document before opening surfaces. Street media is
              // directly below the source and gray media/text remain above it.
              await scrollToSource(page, 218);
              if (width === 390) {
                await enterPicking(page);
                await scrollToSource(page, 194);
                await capture(page, scenario, 'picker', [], networkRequests);
                await pickWord(page, 'contrition').tap();
                await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
                await scrollToSource(page, 178);
                await capture(page, scenario, 'word', ['define'], networkRequests);
              } else {
                await openHome(page);
                await capture(page, scenario, 'home', [], networkRequests);
                await dialog(page).getByRole('button', { name: '设置', exact: true }).tap();
                // Clear explicitly even though this scenario starts without a key.
                await page.getByLabel('API Key', { exact: true }).fill('');
                await page.getByLabel('API Key', { exact: true }).evaluate(node => node.blur());
                await dialog(page).locator('.body').evaluate(node => { node.scrollTop = 0; });
                await capture(page, scenario, 'settings', [], networkRequests);
              }
              await close(page);
              await expect(dialog(page)).toBeHidden();
              expect(await page.evaluate(() => window.__gm.requests.map(request => request.input.task)))
                .toEqual(width === 390 ? ['define'] : []);
              report.captures.slice(-2).forEach(capture => { capture.closeTapVerified = true; });
              saveManifest();
            } finally { await context.close(); }
          }
        }
      }
    } finally { await browser.close(); }
  }
  expect(report.captures).toHaveLength(32);
  report.complete = true;
  saveManifest();
  console.log('Saved 32 native-DPR desktop WebKit/Chromium mock-feed previews in artifacts/iphone-glass; see manifest.json for scope and validation. These are not phone screenshots.');
})().catch(error => {
  report.error = error.message;
  if (fs.existsSync(destination)) saveManifest();
  console.error(error);
  process.exitCode = 1;
});
