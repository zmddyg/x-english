const fs = require('node:fs');
const path = require('node:path');
const { webkit, chromium, devices, expect } = require('@playwright/test');
const { mount, dialog, DEFAULT_CONFIG, MANUAL_CONFIG, DEFINITION, EXAMPLE, launcher, close, trigger, selectText, openWordMore } = require('./helpers');

async function startPhrasePicker(page) {
  await trigger(page).tap();
  await dialog(page).getByRole('button', { name: '选词组', exact: true }).tap();
}

async function captureInteractionPreviews(context, destination, renderer) {
  for (const [suffix, width, colorScheme] of [
    ['light', 390, 'light'], ['dark', 390, 'dark'], ['320', 320, 'light']
  ]) {
    const page = await context.newPage();
    await page.setViewportSize({ width, height: 844 });
    await page.emulateMedia({ colorScheme });
    await mount(page, {
      config: MANUAL_CONFIG,
      responses: { gloss: { certainty: 'clear', chinese: '真诚的悔意' } },
      beforeInject: page => page.locator('.lead-space').evaluate((el, renderer) => {
        el.textContent = `原文查词预览 · ${renderer} 模拟页面与释义`;
      }, renderer)
    });
    const shot = async name => {
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      await page.screenshot({ path: path.join(destination, `mobile-${name}-${suffix}.png`), caret: 'initial', animations: 'allow' });
    };
    await trigger(page).tap();
    await shot('quick-entry');
    await page.getByRole('button', { name: '选择 contrition', exact: true }).first().tap();
    await dialog(page).getByText(DEFINITION.definition, { exact: true }).waitFor();
    await shot('quick-word');
    await dialog(page).getByRole('button', { name: '查看 regret 的简短中文提示', exact: true }).tap();
    await expect(dialog(page).locator('.gloss-help')).toContainText('真诚的悔意');
    await shot('gloss');
    await dialog(page).getByRole('button', { name: '选词组', exact: true }).tap();
    for (const word of ['critics', 'sop', 'critics']) {
      await page.getByRole('button', { name: `选择 ${word}`, exact: true }).first().tap();
    }
    await expect(dialog(page).locator('[data-picker-selection]')).toHaveText('contrition than a sop to his critics');
    await page.getByRole('button', { name: '选择 than', exact: true }).first().tap();
    await page.getByRole('button', { name: '选择 sop', exact: true }).first().tap();
    await expect(dialog(page).locator('[data-picker-selection]')).toHaveText('sop to his critics');
    await shot('phrase-adjusted');
    const measurements = await page.evaluate(() => {
      const panel = document.querySelector('#xenglish-root').shadowRoot.querySelector('[role="dialog"]');
      const bounds = panel.getBoundingClientRect();
      return { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height, documentWidth: document.documentElement.scrollWidth, viewportWidth: innerWidth };
    });
    console.log(`${renderer} ${suffix} phrase bounds: ${JSON.stringify(measurements)}`);
    await page.close();
  }
}

async function capturePickerPreviews(context, destination, renderer) {
  for (const [name, width, colorScheme] of [
    ['mobile-picker', 390, 'light'], ['mobile-picker-dark', 390, 'dark'], ['mobile-picker-320', 320, 'light']
  ]) {
    const page = await context.newPage();
    await page.setViewportSize({ width, height: 844 });
    await page.emulateMedia({ colorScheme });
    await mount(page, {
      config: MANUAL_CONFIG,
      beforeInject: page => page.locator('.lead-space').evaluate((el, renderer) => {
        el.textContent = `原文选词预览 · ${renderer} 模拟页面`;
      }, renderer)
    });
    await startPhrasePicker(page);
    await page.getByRole('button', { name: '选择 sop', exact: true }).first().tap();
    await page.getByRole('button', { name: '选择 critics', exact: true }).first().tap();
    await expect(dialog(page).locator('[data-picker-selection]')).toHaveText('sop to his critics');
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await page.screenshot({ path: path.join(destination, `${name}.png`), caret: 'initial', animations: 'allow' });
    await page.close();
  }
}

async function captureControlPreviews(context, destination, renderer) {
  for (const [suffix, width, colorScheme] of [
    ['light', 390, 'light'], ['dark', 390, 'dark'],
    ['320', 320, 'light'], ['320-dark', 320, 'dark']
  ]) {
    const page = await context.newPage();
    await page.setViewportSize({ width, height: 844 });
    await page.emulateMedia({ colorScheme });
    await mount(page, {
      config: DEFAULT_CONFIG,
      beforeInject: page => page.locator('.lead-space').evaluate((el, renderer) => {
        el.textContent = `控制界面预览 · ${renderer} 模拟页面`;
      }, renderer)
    });
    await launcher(page).tap();
    for (const view of ['home', 'settings']) {
      if (view === 'settings') {
        await dialog(page).getByRole('button', { name: '设置', exact: true }).tap();
        // Omit even the test credential from preview screenshots.
        await page.getByLabel('API Key', { exact: true }).fill('');
        await page.getByLabel('API Key', { exact: true }).evaluate(el => el.blur());
      }
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      await page.screenshot({ path: path.join(destination, `mobile-control-${view}-${suffix}.png`), caret: 'initial', animations: 'allow' });
      const measurements = await dialog(page).evaluate(panel => {
        const bounds = panel.getBoundingClientRect();
        const content = panel.querySelector('.body');
        return { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height,
          documentWidth: document.documentElement.scrollWidth, viewportWidth: innerWidth,
          scrollWidth: content?.scrollWidth, clientWidth: content?.clientWidth };
      });
      console.log(`${renderer} ${suffix} control ${view}: ${JSON.stringify(measurements)}`);
      if (measurements.x < 0 || measurements.x + measurements.width > width + 1 || measurements.documentWidth > width) {
        throw new Error(`Control preview overflows ${suffix} ${view}`);
      }
    }
    await page.close();
  }
}

(async () => {
  const chromiumPath = process.env.XENGLISH_CHROMIUM_PATH;
  const pickersOnly = process.argv.includes('--pickers-only');
  const controlsOnly = process.argv.includes('--controls-only');
  const browser = (pickersOnly || controlsOnly) && chromiumPath
    ? await chromium.launch({ executablePath: chromiumPath })
    : await webkit.launch();
  let glassBrowser = null;
  try {
    const context = await browser.newContext({ ...devices['iPhone 13'], viewport: { width: 390, height: 844 }, colorScheme: 'light', reducedMotion: 'reduce' });
    const destination = path.join(__dirname, '..', 'artifacts');
    fs.mkdirSync(destination, { recursive: true });
    if (controlsOnly) {
      const renderer = chromiumPath ? 'Chromium' : 'WebKit';
      await captureControlPreviews(context, destination, renderer);
      console.log(`Saved 8 ${renderer} control previews. API responses mocked.`);
      return;
    }
    if (pickersOnly) {
      const renderer = chromiumPath ? 'Chromium' : 'WebKit';
      await capturePickerPreviews(context, destination, renderer);
      await captureInteractionPreviews(context, destination, renderer);
      console.log(`Saved 15 ${renderer} original-text picker and interaction previews. API responses mocked.`);
      return;
    }
    const page = await context.newPage();
    await mount(page, { config: DEFAULT_CONFIG });
    // Capture a painted layout after content has changed; do not snapshot the
    // loading-to-definition frame before ResizeObserver/rAF has settled.
    const settle = target => target.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const shot = async name => {
      await settle(page);
      return page.screenshot({ path: path.join(destination, `${name}.png`), caret: 'initial', animations: 'allow' });
    };
    await page.getByRole('button', { name: '查看 contrition', exact: true }).first().waitFor();
    await shot('mobile-timeline');
    await page.getByRole('button', { name: '查看 contrition', exact: true }).first().tap();
    await dialog(page).getByText(DEFINITION.definition, { exact: true }).waitFor();
    await expect(dialog(page).getByText(DEFINITION.chinese, { exact: true })).toBeHidden();
    await shot('mobile-word');
    const popupBounds = await dialog(page).boundingBox();
    const sourceBounds = await page.locator('#tweet-a [data-testid="tweetText"]').boundingBox();
    const clipTop = Math.max(0, Math.floor(popupBounds.y - 12));
    const clipBottom = Math.min(844, Math.ceil(Math.max(popupBounds.y + popupBounds.height, sourceBounds.y + sourceBounds.height) + 12));
    await page.screenshot({
      path: path.join(destination, 'mobile-popover-detail.png'),
      clip: { x: 0, y: clipTop, width: 390, height: clipBottom - clipTop },
      caret: 'initial', animations: 'allow'
    });
    await openWordMore(page);
    await dialog(page).getByText('为什么标记', { exact: true }).click();
    await shot('mobile-why');
    await dialog(page).getByText('为什么标记', { exact: true }).click();
    await dialog(page).getByText('更多', { exact: true }).click();
    await page.getByRole('button', { name: '换个语境', exact: true }).click();
    await dialog(page).getByText(EXAMPLE.example, { exact: true }).waitFor();
    await shot('mobile-example');
    await page.emulateMedia({ colorScheme: 'dark' });
    await shot('mobile-example-dark');
    await close(page);
    await page.emulateMedia({ colorScheme: 'light' });
    await startPhrasePicker(page);
    await page.getByRole('button', { name: '选择 sop', exact: true }).first().tap();
    await page.getByRole('button', { name: '选择 critics', exact: true }).first().tap();
    await shot('mobile-picker');
    await page.emulateMedia({ colorScheme: 'dark' });
    await shot('mobile-picker-dark');
    await page.emulateMedia({ colorScheme: 'light' });
    await close(page);
    await selectText(page, 'apology');
    await page.getByRole('button', { name: '查询选中的 apology', exact: true }).waitFor();
    await shot('mobile-selection');
    await page.evaluate(() => { window.getSelection().removeAllRanges(); document.dispatchEvent(new Event('selectionchange')); });
    await page.emulateMedia({ colorScheme: 'dark' });
    await launcher(page).click();
    await page.getByRole('button', { name: '暂停自动标记', exact: true }).waitFor();
    await shot('mobile-home-dark');
    await page.emulateMedia({ colorScheme: 'light' });
    await shot('mobile-home');
    await page.getByRole('button', { name: '设置', exact: true }).click();
    await page.getByLabel('API Key', { exact: true }).fill('');
    await page.getByLabel('API Key', { exact: true }).evaluate(el => el.blur());
    await shot('mobile-settings');
    for (const [name, width, topWord] of [['mobile-word-320', 320, false], ['mobile-word-top', 390, true]]) {
      const variant = await context.newPage();
      await variant.setViewportSize({ width, height: 844 });
      await mount(variant, {
        config: MANUAL_CONFIG,
        beforeInject: topWord ? page => page.locator('.lead-space').evaluate(el => { el.style.height = '0px'; }) : null
      });
      await selectText(variant, 'contrition');
      await variant.getByRole('button', { name: '查询选中的 contrition', exact: true }).tap();
      await dialog(variant).getByText(DEFINITION.definition, { exact: true }).waitFor();
      await settle(variant);
      await variant.screenshot({ path: path.join(destination, `${name}.png`), caret: 'initial', animations: 'allow' });
      await variant.close();
    }
    const narrowPicker = await context.newPage();
    await narrowPicker.setViewportSize({ width: 320, height: 844 });
    await mount(narrowPicker, { config: MANUAL_CONFIG });
    await startPhrasePicker(narrowPicker);
    await narrowPicker.getByRole('button', { name: '选择 sop', exact: true }).first().tap();
    await narrowPicker.getByRole('button', { name: '选择 critics', exact: true }).first().tap();
    await settle(narrowPicker);
    await narrowPicker.screenshot({ path: path.join(destination, 'mobile-picker-320.png'), caret: 'initial', animations: 'allow' });
    await narrowPicker.close();
    // Only the test page background changes here. The floating card, launcher,
    // and all product styles are the real userscript without screenshot overrides.
    let glassContext = context;
    if (chromiumPath) {
      glassBrowser = await chromium.launch({ executablePath: chromiumPath });
      glassContext = await glassBrowser.newContext({ ...devices['iPhone 13'], viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
    }
    const glassRenderer = glassBrowser ? 'Chromium' : 'WebKit';
    for (const colorScheme of ['light', 'dark']) {
      const glass = await glassContext.newPage();
      await glass.emulateMedia({ colorScheme });
      await mount(glass, {
        config: MANUAL_CONFIG,
        beforeInject: page => page.locator('.lead-space').evaluate((el, { mode, renderer }) => {
          el.textContent = `玻璃材质预览 · ${renderer} 测试背景`;
          el.style.background = mode === 'dark'
            ? 'radial-gradient(ellipse at 12% 75%, #69536d 0%, transparent 55%), linear-gradient(120deg, #293b61, #365d66 58%, #4e5272)'
            : 'radial-gradient(ellipse at 12% 75%, #efd2c2 0%, transparent 55%), linear-gradient(120deg, #e1d9f4, #aacfe6 58%, #d8e5d3)';
          el.style.color = mode === 'dark' ? '#ecedf5' : '#514b64';
        }, { mode: colorScheme, renderer: glassRenderer })
      });
      await selectText(glass, 'contrition');
      await glass.getByRole('button', { name: '查询选中的 contrition', exact: true }).tap();
      await dialog(glass).getByText(DEFINITION.definition, { exact: true }).waitFor();
      await settle(glass);
      await glass.screenshot({ path: path.join(destination, `mobile-glass-${colorScheme}.png`), caret: 'initial', animations: 'allow' });
      await glass.close();
    }
    if (glassBrowser) await capturePickerPreviews(glassContext, destination, glassRenderer);
    await captureInteractionPreviews(glassContext, destination, glassRenderer);
    await captureControlPreviews(glassContext, destination, glassRenderer);
    for (const certainty of ['tentative', 'unknown']) {
      const preview = await glassContext.newPage();
      await preview.emulateMedia({ colorScheme: 'light' });
      await mount(preview, {
        config: MANUAL_CONFIG,
        responses: { define: certainty === 'tentative' ? {
          certainty, sense: 'possible pessimism about an unspecified topic',
          definition: 'Here, it may mean expressing pessimism about whatever “SI” refers to in this discussion.',
          chinese: '这里可能是对“SI”所指的话题感到悲观，但缩写含义不明确。'
        } : { certainty } },
        beforeInject: page => page.evaluate(renderer => {
          document.querySelector('.lead-space').textContent = `释义状态预览 · ${renderer} 模拟响应`;
          document.querySelector('#tweet-a [data-testid="tweetText"]').textContent = 'People are SI dooming again, but nobody explained what SI means here.';
        }, glassRenderer)
      });
      await selectText(preview, 'SI dooming');
      await preview.getByRole('button', { name: '查询选中的 SI dooming', exact: true }).tap();
      await dialog(preview).locator('.entry-definition').waitFor();
      await expect(dialog(preview).getByRole('button', { name: '换个语境', exact: true })).toHaveCount(0);
      await settle(preview);
      await preview.screenshot({ path: path.join(destination, `mobile-word-${certainty}.png`), caret: 'initial', animations: 'allow' });
      await preview.close();
    }
    console.log(`Saved ${glassBrowser ? 12 : 15} WebKit UI previews plus ${glassBrowser ? 27 : 24} ${glassRenderer} picker/glass/definition-state/interaction/control previews on labeled test pages. API responses mocked.`);
    if (!glassBrowser) console.log('This software WebKit environment may not render backdrop blur; use XENGLISH_CHROMIUM_PATH for the picker and glass previews.');
  } finally { await browser.close(); if (glassBrowser) await glassBrowser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
