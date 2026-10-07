const fs = require('node:fs');
const path = require('node:path');
const { chromium, webkit, devices, expect } = require('@playwright/test');
const { MANUAL_CONFIG, mount, dialog, launcher, openHome } = require('./helpers');

// UI previews only: the timeline and usage counters are simulated. No provider
// account, real API key, live model response, or physical iPhone is involved.
// XENGLISH_CHROMIUM_PATH=/usr/bin/chromium enables rendered backdrop blur.
const CONFIG = { ...MANUAL_CONFIG, apiKey: '', autoPace: 'saving', autoDailyLimit: 100, serviceProfiles: {} };
const MOCK_USAGE = { tasks: { automatic: 72, manualSelect: 1, define: 26, example: 4, gloss: 3 },
  tokens: { input: 62000, output: 8000, total: 70000 }, reported: 34, lastAutomaticAt: 0 };
const settle = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));

async function measurements(page, selectors) {
  return dialog(page).evaluate((panel, selectors) => {
    const box = node => {
      const bounds = node.getBoundingClientRect();
      return { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height };
    };
    const content = panel.querySelector('.body');
    const elements = {};
    for (const selector of selectors) {
      const node = panel.querySelector(selector);
      if (!node) throw new Error(`Missing preview element: ${selector}`);
      elements[selector] = box(node);
    }
    return { panel: box(panel), elements, documentWidth: document.documentElement.scrollWidth,
      viewport: { width: innerWidth, height: innerHeight }, contentWidth: content.clientWidth,
      contentScrollWidth: content.scrollWidth, contentHeight: content.clientHeight, contentScrollHeight: content.scrollHeight };
  }, selectors);
}

(async () => {
  const executablePath = process.env.XENGLISH_CHROMIUM_PATH;
  const renderer = executablePath ? 'Chromium' : 'WebKit';
  const browser = executablePath ? await chromium.launch({ executablePath }) : await webkit.launch();
  const destination = path.join(__dirname, '..', 'artifacts');
  fs.mkdirSync(destination, { recursive: true });
  const metadata = { renderer, version: require('../package.json').version, source: 'simulated timeline fixture',
    usage: 'seeded mock counters; not real account usage or remaining quota',
    mockUsage: MOCK_USAGE, deviceCapture: false, realAPIRequests: false, captures: [] };
  try {
    for (const [suffix, width, colorScheme, kind] of [
      ['light', 390, 'light', 'settings'], ['dark', 390, 'dark', 'settings'],
      ['320-dark', 320, 'dark', 'budget'], ['light', 390, 'light', 'usage']
    ]) {
      const context = await browser.newContext({ ...devices['iPhone 13'],
        viewport: { width, height: 844 }, colorScheme, reducedMotion: 'reduce' });
      const page = await context.newPage();
      await mount(page, { config: CONFIG, beforeInject: async page => {
        await page.locator('body > header').evaluate(header => { header.textContent = '英文助读 · 模拟数据预览'; });
        await page.locator('.lead-space').evaluate(space => { space.textContent = '免费方案与本机用量 · 模拟页面'; });
        if (kind === 'usage') {
          await page.evaluate(async usage => {
            const now = new Date();
            const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
            await window.GM.setValue('xenglish.usage.v1', { day, ...usage });
          }, MOCK_USAGE);
        }
      } });
      await openHome(page);

      const shot = async (name, selectors) => {
        await settle(page);
        await expect(dialog(page).getByRole('button', { name: '关闭', exact: true })).toBeVisible();
        const bounds = await measurements(page, ['.header', ...selectors]);
        const closeButton = await dialog(page).getByRole('button', { name: '关闭', exact: true }).boundingBox();
        const fits = box => box && box.x >= -1 && box.y >= -1 && box.x + box.width <= width + 1 && box.y + box.height <= 845;
        if (!fits(bounds.panel) || !fits(closeButton) || Object.values(bounds.elements).some(box => !fits(box)) ||
            bounds.documentWidth > width || bounds.contentScrollWidth > bounds.contentWidth + 1) {
          throw new Error(`${name}: preview overflows: ${JSON.stringify(bounds)}`);
        }
        const requests = await page.evaluate(() => window.__gm.requests.length);
        if (requests !== 0) throw new Error(`${name}: preview issued ${requests} unexpected API requests`);
        const keys = await dialog(page).locator('input[name="apiKey"]').evaluateAll(inputs => inputs.map(input => input.value));
        if (keys.some(Boolean)) throw new Error(`${name}: API Key must remain empty`);
        await page.screenshot({ path: path.join(destination, `${name}.png`), caret: 'initial', animations: 'allow' });
        metadata.captures.push({ name, colorScheme, ...bounds, closeButton, requests });
      };

      if (kind === 'usage') {
        await dialog(page).getByText('本机今日用量', { exact: true }).tap();
        await expect(dialog(page).locator('[data-usage-summary]')).toContainText('今日自动 72 次');
        await expect(dialog(page).locator('[data-usage-summary]')).toContainText('主动 34 次');
        await expect(dialog(page).locator('[data-usage-summary]')).toContainText('70,000');
        await expect(dialog(page).locator('[data-usage-summary]')).toContainText('34 次响应');
        await dialog(page).locator('[data-usage-summary]').evaluate(summary => summary.parentElement.scrollIntoView({ block: 'center' }));
        await shot(`free-plan-usage-${suffix}`, ['[data-usage-summary]']);
      } else {
        await dialog(page).getByRole('button', { name: '设置', exact: true }).tap();
        await dialog(page).getByRole('combobox', { name: 'AI 服务', exact: true }).selectOption('zhipu');
        await expect(dialog(page).getByLabel('API Key', { exact: true })).toHaveValue('');
        await expect(dialog(page).getByLabel('模型', { exact: true })).toHaveValue('glm-4.7-flash');
        await expect(dialog(page).getByRole('combobox', { name: '自动标记节奏', exact: true })).toHaveValue('saving');
        await expect(dialog(page).getByRole('combobox', { name: '每日自动标记上限', exact: true })).toHaveValue('100');
        await expect(dialog(page).locator('.control-group > h3')).toHaveText(['连接你的 AI 服务', '把额度留给查词', '词卡显示', '发现值得学的表达']);
        if (kind === 'settings') {
          await shot(`free-plan-settings-${suffix}`, ['select[aria-label="AI 服务"]', 'input[name="model"]', 'input[name="apiKey"]']);
        }
        if (kind === 'budget' || colorScheme === 'light') {
          await dialog(page).getByRole('heading', { name: '把额度留给查词', exact: true }).evaluate(heading => {
            heading.parentElement.scrollIntoView({ block: 'center' });
          });
          await shot(`free-plan-budget-${suffix}`, ['.control-group:nth-of-type(2)']);
        }
      }
      await dialog(page).getByRole('button', { name: '关闭', exact: true }).tap();
      await expect(dialog(page)).toBeHidden();
      metadata.captures.filter(capture => capture.name.endsWith(suffix) && capture.viewport.width === width)
        .forEach(capture => { capture.closeTapVerified = true; });
      await context.close();
    }
    fs.writeFileSync(path.join(destination, 'free-plan-preview-info.json'), `${JSON.stringify(metadata, null, 2)}\n`);
    console.log(`Saved ${metadata.captures.length} ${renderer} free-plan previews; bounds, horizontal overflow, blank keys, and close-button taps verified. Usage is seeded mock data. No API requests issued.`);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
