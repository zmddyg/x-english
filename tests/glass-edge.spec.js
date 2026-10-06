const { test, expect, chromium, devices } = require('@playwright/test');
const { chromiumOptions } = require('../scripts/chromium-options');
const { mount, launcher, dialog, close, selectText, DEFINITION, requestCount, scrollPage } = require('./helpers');
const { readPNG, meanDifference, readableGlyphPixels } = require('./glass-edge-pixels');

const settle = page => dialog(page).evaluate(async panel => {
  await Promise.allSettled(panel.getAnimations({ subtree: true }).map(animation => animation.finished));
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
});

async function openWord(page) {
  await selectText(page, 'apology');
  await page.getByRole('button', { name: '查询选中的 apology', exact: true }).tap();
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  await settle(page);
}

async function state(page) {
  return dialog(page).evaluate(panel => {
    const box = panel.getBoundingClientRect(); const body = panel.querySelector('.body');
    const pseudo = which => {
      const style = getComputedStyle(panel, which);
      return { visible: style.display !== 'none' && !['none', 'normal'].includes(style.content), pointerEvents: style.pointerEvents };
    };
    const filters = [...[panel], ...panel.querySelectorAll('*')].flatMap(node => [null, '::before', '::after'].flatMap(which => {
      const style = getComputedStyle(node, which);
      const backdrop = style.backdropFilter || style.webkitBackdropFilter || 'none';
      return backdrop !== 'none' || (style.filter && style.filter !== 'none') ? [`${node === panel ? 'sheet' : node.className}${which || ''}`] : [];
    }));
    return { bounds: { x: box.x, y: box.y, width: box.width, height: box.height, bottom: box.bottom },
      viewport: { width: innerWidth, height: innerHeight }, documentWidth: document.documentElement.scrollWidth,
      overflow: body.scrollWidth - body.clientWidth, position: getComputedStyle(panel).position,
      placement: panel.getAttribute('data-placement'), before: pseudo('::before'), after: pseudo('::after'), filters,
      running: panel.getAnimations({ subtree: true }).filter(animation => animation.playState === 'running').length,
      indefinite: panel.getAnimations({ subtree: true }).filter(animation => animation.effect.getTiming().iterations === Infinity).length };
  });
}

function fits(sample) {
  expect(sample.bounds.x).toBeGreaterThanOrEqual(0);
  expect(sample.bounds.y).toBeGreaterThanOrEqual(0);
  expect(sample.bounds.x + sample.bounds.width).toBeLessThanOrEqual(sample.viewport.width + 1);
  expect(sample.bounds.bottom).toBeLessThanOrEqual(sample.viewport.height + 1);
  expect(sample.documentWidth).toBeLessThanOrEqual(sample.viewport.width);
  expect(sample.overflow).toBeLessThanOrEqual(1);
}

async function assertLayers(page) {
  const sample = await state(page);
  fits(sample);
  expect(sample.filters).toEqual(['sheet']);
  expect(sample.before).toEqual({ visible: true, pointerEvents: 'none' });
  expect(sample.after.visible, 'One continuous glass surface must not add an inner reading plate').toBe(false);
  expect(sample.indefinite).toBe(0);
  expect(sample.running).toBe(0);
  return sample;
}

async function probeBackdrop(page, color) {
  await page.evaluate(color => {
    let probe = document.getElementById('glass-edge-probe');
    if (!probe) {
      probe = document.createElement('div'); probe.id = 'glass-edge-probe';
      probe.setAttribute('aria-hidden', 'true');
      probe.style.cssText = 'position:fixed;inset:0;z-index:2147483646;pointer-events:none;';
      document.body.append(probe);
    }
    probe.style.background = color;
  }, color);
  await settle(page);
  return readPNG(await page.screenshot({ scale: 'css' }));
}

async function assertRenderedUniformity(page, testInfo, colorScheme) {
  await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
  await mount(page);
  await openWord(page);
  const sample = await assertLayers(page);
  const dark = await probeBackdrop(page, '#000');
  const light = await probeBackdrop(page, '#fff');
  expect(light.width).toBe(sample.viewport.width);
  const box = sample.bounds;
  // Sample straight sides outside rounded corners and before the real 18px
  // text inset. Both positions should show the same continuous glass rather
  // than a clear rim surrounding a denser inset plate.
  const strip = inset => ({ x: Math.floor(box.x) + inset, y: box.y + 36, width: 1, height: box.height - 72 });
  const perimeterChange = meanDifference(dark, light, strip(2));
  const interiorChange = meanDifference(dark, light, strip(13));
  expect(perimeterChange, 'The perimeter must materially transmit the backdrop').toBeGreaterThan(50);
  expect(interiorChange, 'Transparency must continue through the interior').toBeGreaterThan(50);
  expect(Math.abs(perimeterChange - interiorChange), 'The rim and interior must have comparable transmission').toBeLessThan(18);

  // Hide only definition glyphs, retaining their layout and the complete glass
  // surface. Check actual rendered strokes against their painted background on
  // both extremes; computed text colors alone cannot establish legibility.
  const definitionBounds = await dialog(page).locator('.entry-definition').boundingBox();
  await dialog(page).evaluate(panel => {
    const style = document.createElement('style'); style.id = 'glass-hide-glyphs';
    style.textContent = '.entry-definition, .entry-definition * { color: transparent !important; text-shadow: none !important; }';
    panel.getRootNode().append(style);
  });
  const noGlyphsLight = await probeBackdrop(page, '#fff');
  const noGlyphsDark = await probeBackdrop(page, '#000');
  const glyphs = {
    whiteBackdrop: readableGlyphPixels(light, noGlyphsLight, definitionBounds),
    blackBackdrop: readableGlyphPixels(dark, noGlyphsDark, definitionBounds)
  };
  for (const [backdrop, result] of Object.entries(glyphs)) {
    expect(result.changed, `The real definition should visibly render over ${backdrop}`).toBeGreaterThan(100);
    expect(result.readable, `Full glyph strokes need at least 4.5:1 actual contrast over ${backdrop}`).toBeGreaterThan(50);
  }
  await testInfo.attach(`glass-transmission-${colorScheme}.json`, { body: JSON.stringify({ perimeterChange, interiorChange, glyphs, bounds: box }, null, 2), contentType: 'application/json' });
  expect(await requestCount(page)).toBe(1);
}

for (const colorScheme of ['light', 'dark']) {
  test(`${colorScheme} rendered glass stays uniformly transparent with readable definition glyphs`, async ({ page }, testInfo) => {
    await assertRenderedUniformity(page, testInfo, colorScheme);
  });

  test(`${colorScheme} narrow touch controls remain usable through continuous glass`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await mount(page);
    await openWord(page);
    const original = await assertLayers(page);
    expect(original.position).toBe('absolute');
    await dialog(page).getByRole('button', { name: '查看中文', exact: true }).tap();
    await expect(dialog(page).getByText(DEFINITION.chinese, { exact: true })).toBeVisible();
    const expanded = await assertLayers(page);
    expect(expanded.placement).toBe(original.placement);
    expect(expanded.bounds.width).toBeCloseTo(original.bounds.width, 1);
    const anchorEdge = original.placement === 'above' ? 'bottom' : 'y';
    expect(expanded.bounds[anchorEdge]).toBeCloseTo(original.bounds[anchorEdge], 1);
    await dialog(page).getByRole('button', { name: '收起中文', exact: true }).tap();
    await expect(dialog(page).getByText(DEFINITION.chinese, { exact: true })).toBeHidden();
    const collapsed = await state(page);
    expect(collapsed.bounds.height).toBeCloseTo(original.bounds.height, 1);
    const origin = await page.evaluate(() => scrollY);
    await scrollPage(page, origin + 24);
    await settle(page);
    const scrolled = await state(page);
    expect(original.bounds.y - scrolled.bounds.y).toBeCloseTo(24, 1);
    expect(scrolled.bounds.height).toBeCloseTo(original.bounds.height, 1);
    expect(scrolled.placement).toBe(original.placement);
    await dialog(page).getByRole('button', { name: '设置', exact: true }).tap();
    await expect(page.getByLabel('API Key', { exact: true })).toBeVisible();
    await settle(page);
    await assertLayers(page);
    const toggle = page.getByLabel('显示音标', { exact: true });
    await toggle.scrollIntoViewIfNeeded();
    await expect(toggle).toBeChecked();
    await toggle.tap();
    await expect(toggle).not.toBeChecked();
    const closeButton = dialog(page).getByRole('button', { name: '关闭', exact: true });
    const touch = await closeButton.boundingBox();
    expect(touch.width).toBeGreaterThanOrEqual(44);
    expect(touch.height).toBeGreaterThanOrEqual(44);
    await closeButton.tap();
    await expect(dialog(page)).toBeHidden();
    await launcher(page).tap();
    await settle(page);
    await assertLayers(page);
    await close(page);
    await expect(dialog(page)).toBeHidden();
    expect(await requestCount(page)).toBe(1);
  });

  test(`${colorScheme} increased contrast makes continuous glass opaque without reflowing the word card`, async ({ page }) => {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await mount(page);
    await openWord(page);
    const original = await assertLayers(page);
    await page.emulateMedia({ contrast: 'more' });
    await settle(page);
    const solid = await state(page);
    expect(solid.before.visible).toBe(false);
    expect(solid.after.visible).toBe(false);
    expect(solid.filters).toEqual([]);
    for (const dimension of ['x', 'y', 'width', 'height']) expect(solid.bounds[dimension]).toBeCloseTo(original.bounds[dimension], 1);
    const dark = await probeBackdrop(page, '#000');
    const light = await probeBackdrop(page, '#fff');
    expect(meanDifference(dark, light, { x: solid.bounds.x + 13, y: solid.bounds.y + 36, width: 1, height: solid.bounds.height - 72 })).toBeLessThan(1);
    await dialog(page).getByRole('button', { name: '查看中文', exact: true }).tap();
    await expect(dialog(page).getByText(DEFINITION.chinese, { exact: true })).toBeVisible();
    expect(await requestCount(page)).toBe(1);
  });
}

test('Chromium independently renders uniformly transparent glass and readable content in both themes', async ({}, testInfo) => {
  test.setTimeout(40_000);
  const browser = await chromium.launch(chromiumOptions(chromium));
  try {
    for (const colorScheme of ['light', 'dark']) {
      const context = await browser.newContext({ ...devices['iPhone 13'], deviceScaleFactor: 1 });
      try { await assertRenderedUniformity(await context.newPage(), testInfo, colorScheme); }
      finally { await context.close(); }
    }
  } finally { await browser.close(); }
});

test('reduced transparency makes glass opaque independently of contrast and preserves touch', async () => {
  const browser = await chromium.launch(chromiumOptions(chromium));
  try {
    const context = await browser.newContext({ ...devices['iPhone 13'], deviceScaleFactor: 1, reducedMotion: 'reduce' });
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setEmulatedMedia', { features: [
      { name: 'prefers-reduced-transparency', value: 'reduce' },
      { name: 'prefers-contrast', value: 'no-preference' },
      { name: 'prefers-reduced-motion', value: 'reduce' }
    ] });
    await mount(page);
    expect(await page.evaluate(() => matchMedia('(prefers-reduced-transparency: reduce)').matches)).toBe(true);
    expect(await page.evaluate(() => matchMedia('(prefers-contrast: more)').matches)).toBe(false);
    await openWord(page);
    const solid = await state(page);
    expect(solid.before.visible).toBe(false);
    expect(solid.after.visible).toBe(false);
    expect(solid.filters).toEqual([]);
    const dark = await probeBackdrop(page, '#000');
    const light = await probeBackdrop(page, '#fff');
    expect(meanDifference(dark, light, { x: solid.bounds.x + 13, y: solid.bounds.y + 36, width: 1, height: solid.bounds.height - 72 })).toBeLessThan(1);
    await dialog(page).getByRole('button', { name: '查看中文', exact: true }).tap();
    await expect(dialog(page).getByText(DEFINITION.chinese, { exact: true })).toBeVisible();
    expect((await state(page)).running).toBe(0);
    await close(page);
    await expect(dialog(page)).toBeHidden();
    expect(await requestCount(page)).toBe(1);
  } finally { await browser.close(); }
});
