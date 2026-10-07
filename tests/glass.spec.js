const { test, expect, chromium, devices } = require('@playwright/test');
const { chromiumOptions } = require('../scripts/chromium-options');
const { mount, launcher, dialog, close, selectText, DEFINITION, requestCount, openHome } = require('./helpers');

const settle = page => dialog(page).evaluate(async panel => {
  await Promise.allSettled(panel.getAnimations({ subtree: true }).map(animation => animation.finished));
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
});

async function surface(page) {
  return dialog(page).evaluate(panel => {
    const style = getComputedStyle(panel);
    const body = panel.querySelector('.body');
    const box = panel.getBoundingClientRect();
    const filteredDescendants = [...panel.querySelectorAll('*')].flatMap(node =>
      [null, '::before', '::after'].filter(pseudo => {
        const childStyle = getComputedStyle(node, pseudo);
        return (childStyle.backdropFilter && childStyle.backdropFilter !== 'none') ||
          (childStyle.webkitBackdropFilter && childStyle.webkitBackdropFilter !== 'none') ||
          (childStyle.filter && childStyle.filter !== 'none');
      }).map(pseudo => `${node.tagName}.${node.className}${pseudo || ''}`));
    return {
      background: style.backgroundColor,
      image: style.backgroundImage,
      backdrop: style.backdropFilter || style.webkitBackdropFilter || 'none',
      contourVisible: getComputedStyle(panel, '::before').display !== 'none' &&
        !['none', 'normal'].includes(getComputedStyle(panel, '::before').content),
      filteredDescendants,
      indefiniteAnimations: panel.getAnimations({ subtree: true }).filter(animation =>
        animation.effect.getTiming().iterations === Infinity).length,
      bounds: { x: box.x, y: box.y, width: box.width, height: box.height },
      viewport: { width: innerWidth, height: innerHeight },
      documentWidth: document.documentElement.scrollWidth,
      bodyWidth: body.clientWidth,
      bodyScrollWidth: body.scrollWidth,
      textColors: [...panel.querySelectorAll('h2, h3, .hint, .entry-definition, .gloss-meaning')]
        .filter(node => node.getBoundingClientRect().height > 0)
        .map(node => ({ text: node.textContent.slice(0, 50), color: getComputedStyle(node).color }))
    };
  });
}

function assertFits(result) {
  expect(result.bounds.x).toBeGreaterThanOrEqual(0);
  expect(result.bounds.y).toBeGreaterThanOrEqual(0);
  expect(result.bounds.x + result.bounds.width).toBeLessThanOrEqual(result.viewport.width + 1);
  expect(result.bounds.y + result.bounds.height).toBeLessThanOrEqual(result.viewport.height + 1);
  expect(result.documentWidth).toBeLessThanOrEqual(result.viewport.width);
  expect(result.bodyScrollWidth).toBeLessThanOrEqual(result.bodyWidth + 1);
}

function color(css) {
  const values = css.match(/[\d.]+/g).map(Number);
  return { channels: values.slice(0, 3), alpha: values.length === 4 ? values[3] : 1 };
}

function contrast(a, b) {
  const luminance = css => color(css).channels.reduce((sum, channel, index) => {
    const n = channel / 255;
    return sum + (n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4) * [.2126, .7152, .0722][index];
  }, 0);
  const values = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (values[0] + .05) / (values[1] + .05);
}

function assertSolid(result) {
  expect(result.backdrop).toBe('none');
  expect(result.image).toBe('none');
  expect(color(result.background).alpha).toBe(1);
  expect(result.contourVisible).toBe(false);
  for (const text of result.textColors) {
    expect(contrast(text.color, result.background), text.text).toBeGreaterThanOrEqual(4.5);
  }
}

async function openDefinition(page) {
  await selectText(page, 'contrition');
  await page.getByRole('button', { name: '查询选中的 contrition', exact: true }).tap();
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  await settle(page);
}

for (const colorScheme of ['light', 'dark']) {
  test(`${colorScheme} glass keeps narrow controls and word content within the screen with one filtered surface`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 844 });
    await page.emulateMedia({ colorScheme, reducedMotion: 'no-preference' });
    await mount(page);
    await openHome(page);
    await dialog(page).getByText('本机今日用量', { exact: true }).tap();
    await settle(page);
    const home = await surface(page);
    assertFits(home);
    expect(home.backdrop).not.toBe('none');
    expect(home.filteredDescendants).toEqual([]);
    expect(home.indefiniteAnimations).toBe(0);
    await dialog(page).getByRole('button', { name: '设置', exact: true }).tap();
    await settle(page);
    const settings = await surface(page);
    assertFits(settings);
    expect(settings.filteredDescendants).toEqual([]);
    expect(settings.indefiniteAnimations).toBe(0);
    const closeBounds = await dialog(page).getByRole('button', { name: '关闭', exact: true }).boundingBox();
    expect(closeBounds.width).toBeGreaterThanOrEqual(44);
    expect(closeBounds.height).toBeGreaterThanOrEqual(44);
    expect(await requestCount(page)).toBe(0);
    await close(page);
    await openDefinition(page);
    const word = await surface(page);
    assertFits(word);
    expect(word.backdrop).not.toBe('none');
    expect(word.filteredDescendants).toEqual([]);
    expect(word.indefiniteAnimations).toBe(0);
    expect(await requestCount(page)).toBe(1);
  });

  test(`${colorScheme} increased contrast removes glass and keeps text readable`, async ({ page }) => {
    await page.emulateMedia({ colorScheme, contrast: 'more', reducedMotion: 'reduce' });
    await mount(page);
    expect(await page.evaluate(() => matchMedia('(prefers-contrast: more)').matches)).toBe(true);
    await openHome(page);
    assertSolid(await surface(page));
    await dialog(page).getByRole('button', { name: '设置', exact: true }).tap();
    assertSolid(await surface(page));
    await close(page);
    await openDefinition(page);
    assertSolid(await surface(page));
  });
}

test('reduced transparency uses opaque accessible surfaces independently of increased contrast', async () => {
  const browser = await chromium.launch(chromiumOptions(chromium));
  try {
    const context = await browser.newContext({ ...devices['iPhone 13'], reducedMotion: 'reduce' });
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
    const launcherStyle = await page.locator('.launcher-core').evaluate(node => {
      const style = getComputedStyle(node);
      return { background: style.backgroundColor, backdrop: style.backdropFilter, image: style.backgroundImage,
        contour: getComputedStyle(node, '::before').display };
    });
    expect(color(launcherStyle.background).alpha).toBe(1);
    expect(launcherStyle.backdrop).toBe('none');
    expect(launcherStyle.image).toBe('none');
    expect(launcherStyle.contour).toBe('none');
    await openHome(page);
    assertSolid(await surface(page));
    await dialog(page).getByRole('button', { name: '设置', exact: true }).tap();
    assertSolid(await surface(page));
    await close(page);
    await openDefinition(page);
    assertSolid(await surface(page));
    expect(await requestCount(page)).toBe(1);
  } finally { await browser.close(); }
});
