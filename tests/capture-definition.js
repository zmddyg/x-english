const fs = require('node:fs');
const path = require('node:path');
const { chromium, webkit, devices, expect } = require('@playwright/test');
const { MANUAL_CONFIG, dialog, openSettings } = require('./helpers');
const { mountArticle, articleEntry } = require('./article-helpers');

// These are product UI previews with simulated article markup and fixed model
// responses, not live X content, a model-quality evaluation, or iPhone captures.
// XENGLISH_CHROMIUM_PATH=/usr/bin/chromium enables rendered backdrop blur.
const DEFINITION = {
  certainty: 'clear',
  sense: 'an established way of thinking or working',
  definition: 'An established way of thinking about or doing something.',
  chinese: '范式',
  chineseNote: '这里指研究所用的基本思路和方法。',
  phonetic: '/ˈpærədaɪm/',
  partOfSpeech: 'noun'
};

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
      viewport: { width: innerWidth, height: innerHeight },
      contentWidth: content.clientWidth, contentScrollWidth: content.scrollWidth };
  }, selectors);
}

(async () => {
  const executablePath = process.env.XENGLISH_CHROMIUM_PATH;
  const renderer = executablePath ? 'Chromium' : 'WebKit';
  const browser = executablePath ? await chromium.launch({ executablePath }) : await webkit.launch();
  const destination = path.join(__dirname, '..', 'artifacts');
  fs.mkdirSync(destination, { recursive: true });
  const metadata = {
    renderer, version: '0.10.0', source: 'simulated article fixture', responses: 'mocked',
    deviceCapture: false, modelQualityEvaluation: false, captures: []
  };
  try {
    for (const [suffix, width, colorScheme] of [['light', 390, 'light'], ['dark', 390, 'dark'], ['320', 320, 'light']]) {
      const context = await browser.newContext({ ...devices['iPhone 13'],
        viewport: { width, height: 844 }, colorScheme, reducedMotion: 'reduce' });
      const page = await context.newPage();
      await mountArticle(page, {
        config: MANUAL_CONFIG, responses: { define: DEFINITION },
        beforeInject: async page => {
          await page.locator('#p-contrition').evaluate(paragraph => {
            paragraph.textContent = 'At the start of 2025, the LLM production process looked something like this:';
          });
          await page.locator('body > header').evaluate(header => {
            header.textContent = '←　文章';
            const label = document.createElement('span');
            label.textContent = '词卡预览';
            label.style.cssText = 'float:right;font-size:12px;font-weight:400;opacity:.5;line-height:29px';
            header.append(label);
          });
        }
      });

      const shot = async (name, selectors) => {
        await settle(page);
        const bounds = await measurements(page, selectors);
        const fits = box => box.x >= -1 && box.y >= -1 && box.x + box.width <= width + 1 && box.y + box.height <= 845;
        if (!fits(bounds.panel) || Object.values(bounds.elements).some(box => !fits(box)) ||
            bounds.documentWidth > width || bounds.contentScrollWidth > bounds.contentWidth + 1) {
          throw new Error(`${name}: preview overflows: ${JSON.stringify(bounds)}`);
        }
        const requests = await page.evaluate(() => window.__gm.requests.map(request => request.input.task));
        if (requests.length !== 1 || requests[0] !== 'define') throw new Error(`${name}: unexpected requests ${requests}`);
        await page.screenshot({ path: path.join(destination, `${name}.png`), caret: 'initial', animations: 'allow' });
        metadata.captures.push({ name, colorScheme, ...bounds, requests });
      };

      await articleEntry(page).tap();
      await page.getByRole('button', { name: '选择 paradigm', exact: true }).tap();
      await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
      await expect(dialog(page).locator('.word-phonetic')).toHaveText(DEFINITION.phonetic);
      await expect(dialog(page).locator('.word-pos')).toHaveText('n.');
      await dialog(page).getByRole('button', { name: '查看中文', exact: true }).tap();
      await expect(dialog(page).locator('.gloss-meaning')).toBeVisible();
      await expect(dialog(page).locator('.gloss-note')).toHaveText(DEFINITION.chineseNote);
      await shot(`definition-word-${suffix}`, ['.word-metadata', '.entry-definition', '.gloss-meaning', '.gloss-note']);

      if (width === 390) {
        await openSettings(page);
        await expect(dialog(page).getByRole('checkbox', { name: '显示音标', exact: true })).toBeChecked();
        await expect(dialog(page).getByRole('checkbox', { name: '显示词性', exact: true })).toBeChecked();
        await dialog(page).getByLabel('API Key', { exact: true }).evaluate(input => { input.value = ''; });
        await dialog(page).getByRole('heading', { name: '词卡显示', exact: true }).evaluate(heading => {
          heading.parentElement.scrollIntoView({ block: 'center' });
        });
        await shot(`definition-settings-${suffix}`, ['.display-option:first-of-type', '.display-option:last-of-type']);
      }
      await context.close();
    }
    fs.writeFileSync(path.join(destination, 'definition-preview-info.json'), `${JSON.stringify(metadata, null, 2)}\n`);
    console.log(`Saved ${metadata.captures.length} ${renderer} definition previews; all panels and key content fit. Article markup and API responses are simulated; one definition request per scenario.`);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
