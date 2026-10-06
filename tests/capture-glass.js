const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { chromium, devices, expect } = require('@playwright/test');
const { chromiumOptions } = require('../scripts/chromium-options');
const { MANUAL_CONFIG, dialog } = require('./helpers');
const { mountArticle, articleEntry, articleMenu } = require('./article-helpers');

// Browser-rendered UI previews. Article markup, cover artwork and API responses
// are simulated; these are not physical-iPhone captures or live model results.
const DEFINITION = {
  certainty: 'clear', sense: 'an established way of thinking or working',
  definition: 'An established way of thinking about or doing something.',
  chinese: '范式', chineseNote: '这里指研究所用的基本思路和方法。',
  phonetic: '/ˈpærədaɪm/', partOfSpeech: 'noun'
};
const MOCK_USAGE = { tasks: { automatic: 38, manualSelect: 1, define: 15, example: 2, gloss: 1 },
  tokens: { input: 28400, output: 4600, total: 33000 }, reported: 23, lastAutomaticAt: 0 };
const destination = path.join(__dirname, '..', 'artifacts');
const VERSION = require('../package.json').version;
const source = fs.readFileSync(path.join(__dirname, '..', 'x-english.user.js'));
const metadata = { version: VERSION, renderer: 'Chromium', source: 'simulated X article fixture and synthetic cover',
  sourceSHA256: crypto.createHash('sha256').update(source).digest('hex'),
  deviceScaleFactor: 1,
  rasterizationNote: 'DPR 1 previews avoid a local headless Chromium DPR 3 backdrop-filter edge artifact, also reproduced in a plain CSS control. CSS viewport remains mobile-sized; this is not an iPhone optical-effect validation.',
  deviceCapture: false, realAPIRequests: false, responses: 'mocked', mockUsage: MOCK_USAGE, captures: [] };

const settle = page => dialog(page).evaluate(async panel => {
  await Promise.allSettled(panel.getAnimations({ subtree: true }).map(animation => animation.finished));
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
});

async function decorate(page) {
  await page.locator('body > header').evaluate(header => {
    header.innerHTML = '←　文章 <span style="float:right;font-size:11px;font-weight:400;opacity:.5;line-height:29px">界面预览</span>';
  });
  await page.locator('#article-read .cover').evaluate(cover => {
    cover.style.cssText = 'height:184px;padding:0;overflow:hidden;border:0;';
    cover.innerHTML = `<svg viewBox="0 0 640 300" xmlns="http://www.w3.org/2000/svg" style="display:block;width:100%;height:100%;object-fit:cover" aria-label="Synthetic technology cover">
      <defs><linearGradient id="base" x2="1" y2="1"><stop stop-color="#192236"/><stop offset=".5" stop-color="#28456a"/><stop offset="1" stop-color="#172b3f"/></linearGradient>
      <radialGradient id="glow"><stop stop-color="#8ca8fc" stop-opacity=".75"/><stop offset="1" stop-color="#1c3656" stop-opacity="0"/></radialGradient></defs>
      <rect width="640" height="300" fill="url(#base)"/><ellipse cx="440" cy="120" rx="215" ry="150" fill="url(#glow)"/>
      <g stroke="#8cbccb" stroke-width="1.6" fill="none" opacity=".55">
      <path d="M0 27H119L150 59H248L282 94H356M0 47H87L114 78H212L248 111H334M0 235H137L192 185H277L319 143H415M640 35H540L513 65H428L391 102H344M640 267H527L486 225H402L355 179H291"/>
      <path d="M0 294H174L212 253H305L366 191M640 91H554L502 145H442L402 186M0 106H63L112 154H232M640 212H567L533 177H477"/>
      <circle cx="248" cy="59" r="5"/><circle cx="277" cy="185" r="5"/><circle cx="428" cy="65" r="5"/><circle cx="402" cy="225" r="5"/>
      </g><path d="M0 260L11 200L22 245L33 208L44 274L55 239L66 174L77 241L88 221L99 252L110 150L121 230L132 209L143 258L154 203L165 238L176 170L187 247L198 189L209 259L220 234L231 170L242 210L253 260L264 194L275 239L286 142L297 240L308 219L319 248L330 180L341 249L352 226L363 155L374 218L385 247L396 191L407 252L418 143L429 228L440 260L451 183L462 227L473 208L484 247L495 176L506 239L517 216L528 261L539 194L550 250L561 180L572 223L583 244L594 202L605 264L616 214L628 242L640 175" fill="none" stroke="#c08ecd" stroke-width="2" opacity=".65"/>
      <rect x="175" y="79" width="290" height="104" rx="16" fill="#15283e" fill-opacity=".7" stroke="#badbe6" stroke-opacity=".65"/>
      <text x="320" y="125" font-family="system-ui,sans-serif" font-size="30" fill="#edf5fa" text-anchor="middle" letter-spacing="2">LLM YEAR</text>
      <text x="320" y="155" font-family="system-ui,sans-serif" font-size="19" fill="#bddcea" text-anchor="middle" letter-spacing="5">IN REVIEW · 2025</text>
      </svg>`;
  });
  await page.evaluate(async usage => {
    const now = new Date();
    const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    await window.GM.setValue('xenglish.usage.v1', { day, ...usage });
  }, MOCK_USAGE);
}

async function capture(page, { kind, colorScheme, width, solid }) {
  await settle(page);
  const state = await dialog(page).evaluate(panel => {
    const rect = panel.getBoundingClientRect();
    const body = panel.querySelector('.body');
    const style = getComputedStyle(panel);
    return { bounds: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
      viewport: { width: innerWidth, height: innerHeight }, documentWidth: document.documentElement.scrollWidth,
      contentWidth: body.clientWidth, contentScrollWidth: body.scrollWidth,
      background: style.backgroundColor, backdrop: style.backdropFilter,
      contour: getComputedStyle(panel, '::before').display,
      requestTasks: window.__gm.requests.map(request => request.input.task) };
  });
  const bounds = state.bounds;
  if (bounds.x < -1 || bounds.y < -1 || bounds.x + bounds.width > width + 1 || bounds.y + bounds.height > 845 ||
      state.documentWidth > width || state.contentScrollWidth > state.contentWidth + 1) {
    throw new Error(`Preview overflow: ${JSON.stringify(state)}`);
  }
  const expectedTasks = kind === 'word' ? ['define'] : [];
  if (JSON.stringify(state.requestTasks) !== JSON.stringify(expectedTasks)) {
    throw new Error(`Unexpected simulated requests: ${JSON.stringify(state.requestTasks)}`);
  }
  const inputs = await dialog(page).locator('input[name="apiKey"]').evaluateAll(nodes => nodes.map(node => node.value));
  if (inputs.some(Boolean)) throw new Error('API keys must be blank in settings previews.');
  const name = `glass-v${VERSION}-${kind}-${colorScheme}${width === 320 ? '-320' : ''}${solid ? '-solid' : ''}`;
  await page.screenshot({ path: path.join(destination, `${name}.png`), animations: 'allow' });
  metadata.captures.push({ name, colorScheme, solid, ...state });
}

(async () => {
  fs.mkdirSync(destination, { recursive: true });
  const browser = await chromium.launch(chromiumOptions(chromium));
  try {
    const scenarios = [];
    for (const colorScheme of ['light', 'dark']) {
      for (const kind of ['home', 'settings', 'word']) scenarios.push({ colorScheme, width: 390, kind, solid: false });
    }
    scenarios.push({ colorScheme: 'dark', width: 320, kind: 'settings', solid: false },
      { colorScheme: 'light', width: 320, kind: 'word', solid: false },
      { colorScheme: 'light', width: 390, kind: 'word', solid: true });
    for (const scenario of scenarios) {
      const { colorScheme, width, kind, solid } = scenario;
      const context = await browser.newContext({ ...devices['iPhone 13'],
        viewport: { width, height: 844 }, deviceScaleFactor: 1, colorScheme, reducedMotion: 'reduce' });
      const page = await context.newPage();
      if (solid) {
        const cdp = await context.newCDPSession(page);
        await cdp.send('Emulation.setEmulatedMedia', { features: [
          { name: 'prefers-color-scheme', value: colorScheme },
          { name: 'prefers-reduced-motion', value: 'reduce' },
          { name: 'prefers-reduced-transparency', value: 'reduce' }
        ] });
      }
      await mountArticle(page, { config: { ...MANUAL_CONFIG, apiKey: kind === 'word' ? 'mock-preview-key' : '',
        autoPace: 'saving', autoDailyLimit: 100 }, responses: { define: DEFINITION }, beforeInject: decorate });
      if (kind === 'word') {
        await articleEntry(page).tap();
        await page.getByRole('button', { name: '选择 paradigm', exact: true }).tap();
        await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
        await dialog(page).getByRole('button', { name: '查看中文', exact: true }).tap();
        await expect(dialog(page).locator('.gloss-meaning')).toHaveText('范式');
      } else {
        await articleMenu(page).tap();
        if (kind === 'home') {
          await dialog(page).getByText('本机今日用量', { exact: true }).tap();
          await expect(dialog(page).locator('[data-usage-summary]')).toContainText('今日自动 38 次');
        } else {
          await dialog(page).getByRole('button', { name: '设置', exact: true }).tap();
        }
      }
      await capture(page, scenario);
      await dialog(page).getByRole('button', { name: '关闭', exact: true }).tap();
      await expect(dialog(page)).toBeHidden();
      metadata.captures.at(-1).closeTapVerified = true;
      await context.close();
    }
    fs.writeFileSync(path.join(destination, `glass-v${VERSION}-preview-info.json`), `${JSON.stringify(metadata, null, 2)}\n`);
    console.log(`Saved ${metadata.captures.length} Chromium glass previews; bounds, horizontal overflow and closing verified. All data and API responses simulated.`);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
