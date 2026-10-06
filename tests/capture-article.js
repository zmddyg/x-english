const fs = require('node:fs');
const path = require('node:path');
const { chromium, webkit, devices, expect } = require('@playwright/test');
const { DEFAULT_CONFIG, dialog } = require('./helpers');
const { mountArticle, articleEntry } = require('./article-helpers');

// A representative article fixture and mocked definitions, not a live X page
// or an iPhone device capture. Run with XENGLISH_CHROMIUM_PATH=/usr/bin/chromium
// to include Chromium's rendered backdrop blur in the previews.
const DEFINITION = {
  certainty: 'clear',
  sense: 'in terms of underlying ideas',
  definition: 'In terms of the underlying ideas.',
  chinese: '从概念或基本思路上来说。'
};

async function settle(page) {
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

(async () => {
  const executablePath = process.env.XENGLISH_CHROMIUM_PATH;
  const renderer = executablePath ? 'Chromium' : 'WebKit';
  const browser = executablePath ? await chromium.launch({ executablePath }) : await webkit.launch();
  try {
    const context = await browser.newContext({
      ...devices['iPhone 13'], viewport: { width: 390, height: 844 },
      colorScheme: 'light', reducedMotion: 'reduce'
    });
    const page = await context.newPage();
    const destination = path.join(__dirname, '..', 'artifacts');
    fs.mkdirSync(destination, { recursive: true });
    await mountArticle(page, {
      config: DEFAULT_CONFIG,
      responses: { select: { items: [] }, define: DEFINITION },
      beforeInject: async page => {
        // Keep the visible introductory excerpt coherent; the test fixture's
        // later paragraphs intentionally contain unrelated regression tokens.
        await page.locator('#p-contrition').evaluate(paragraph => {
          paragraph.textContent = 'At the start of 2025, the LLM production process looked something like this:';
        });
        await page.locator('body > header').evaluate(header => {
          header.textContent = '←　文章';
          const label = document.createElement('span');
          label.textContent = '交互预览';
          label.style.cssText = 'float:right;font-size:12px;font-weight:400;opacity:.5;line-height:29px';
          header.append(label);
        });
      }
    });
    const metadata = { renderer, viewport: { width: 390, height: 844 }, source: 'simulated article fixture', responses: 'mocked', captures: [] };
    const shot = async (name, checkPanel = false) => {
      await settle(page);
      if (checkPanel) {
        const bounds = await dialog(page).boundingBox();
        if (!bounds || bounds.x < -1 || bounds.x + bounds.width > 391 || bounds.y < -1 || bounds.y + bounds.height > 845) {
          throw new Error(`${name}: panel extends beyond the viewport: ${JSON.stringify(bounds)}`);
        }
        metadata.captures.push({ name, panel: bounds });
      } else metadata.captures.push({ name });
      await page.screenshot({ path: path.join(destination, `${name}.png`), caret: 'initial', animations: 'allow' });
    };

    await expect(articleEntry(page)).toBeVisible();
    await shot('article-reading-light');
    await articleEntry(page).tap();
    await expect(dialog(page)).toHaveClass(/inline-mode/);
    await page.getByRole('button', { name: '选择 conceptually', exact: true }).waitFor();
    await shot('article-picker-light', true);

    await page.getByRole('button', { name: '选择 conceptually', exact: true }).tap();
    await dialog(page).getByText(DEFINITION.definition, { exact: true }).waitFor();
    await shot('article-word-light', true);
    await page.emulateMedia({ colorScheme: 'dark' });
    await shot('article-word-dark', true);

    await page.emulateMedia({ colorScheme: 'light' });
    await dialog(page).getByRole('button', { name: '选词组', exact: true }).tap();
    await page.getByRole('button', { name: '选择 stood', exact: true }).tap();
    await expect(dialog(page).locator('[data-picker-selection]')).toHaveText('stood out to me conceptually');
    await shot('article-phrase-light', true);

    fs.writeFileSync(path.join(destination, 'article-preview-info.json'), `${JSON.stringify(metadata, null, 2)}\n`);
    console.log(`Saved ${metadata.captures.length} ${renderer} article previews. Article markup and API responses are simulated.`);
    await context.close();
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
