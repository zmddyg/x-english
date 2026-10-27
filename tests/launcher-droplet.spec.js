const { test, expect, chromium, devices } = require('@playwright/test');
const { chromiumOptions } = require('../scripts/chromium-options');
const { mount, launcher, launcherMenu, requestCount } = require('./helpers');

const dock = page => page.locator('#xenglish-root .article-dock');
const necks = page => page.locator('#xenglish-root .launcher-necks');
const menu = page => page.getByRole('menu', { name: '阅读快捷操作' });

async function openWithPausedSplit(page) {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await mount(page);
  await expect(launcher(page)).toBeVisible();
  return launcherMenu(page).evaluate(node => {
    node.click();
    const dock = node.closest('.article-dock');
    const animations = dock.getAnimations({ subtree: true }).filter(a => a.id.startsWith('xenglish-launcher-'));
    animations.forEach(animation => animation.pause());
    return animations.map(animation => ({ id: animation.id, start: animation.startTime,
      end: animation.effect.getComputedTiming().endTime,
      properties: [...new Set(animation.effect.getKeyframes().flatMap(frame => Object.keys(frame)))] }));
  });
}

test('water necks join the split clock, pinch away and never become hit targets', async ({ page }) => {
  const animations = await openWithPausedSplit(page);
  const neckAnimations = animations.filter(animation => animation.id === 'xenglish-launcher-neck');
  expect(neckAnimations).toHaveLength(4);
  expect(new Set(animations.map(animation => animation.start)).size).toBe(1);
  expect(new Set(animations.map(animation => animation.end)).size).toBe(1);
  for (const animation of neckAnimations) {
    expect(animation.properties.filter(property => !['offset', 'computedOffset', 'easing', 'composite', 'transform', 'opacity'].includes(property))).toEqual([]);
  }
  await expect(necks(page)).toHaveAttribute('aria-hidden', 'true');
  const samples = await dock(page).evaluate(dock => {
    const animations = dock.getAnimations({ subtree: true }).filter(a => a.id.startsWith('xenglish-launcher-'));
    const neckAnimations = animations.filter(a => a.id === 'xenglish-launcher-neck');
    const root = dock.getRootNode();
    const samples = [];
    for (const fraction of [.15, .3, .5, 1]) {
      for (const animation of animations) animation.currentTime = animation.effect.getComputedTiming().endTime * fraction;
      samples.push(neckAnimations.map(animation => {
        const target = animation.effect.target;
        const style = getComputedStyle(target);
        const box = target.getBoundingClientRect();
        const hit = root.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        return { opacity: Number(style.opacity), hitNeck: Boolean(hit?.closest('.launcher-necks')) };
      }));
    }
    return { samples, pointerEvents: [...dock.querySelectorAll('.launcher-necks, .launcher-necks *')].map(node => getComputedStyle(node).pointerEvents) };
  });
  expect(samples.samples.slice(0, -1).some(sample => sample.some(neck => neck.opacity > 0))).toBe(true);
  expect(samples.samples.at(-1).every(neck => neck.opacity === 0)).toBe(true);
  expect(samples.samples.flat().every(neck => !neck.hitNeck)).toBe(true);
  expect(samples.pointerEvents.every(value => value === 'none')).toBe(true);
  await launcherMenu(page).evaluate(node => node.click());
  await expect(menu(page)).toBeHidden();
  await expect(necks(page)).toBeHidden();
  expect(await requestCount(page)).toBe(0);
});

test('water fission reverses its current pose and reduced motion removes the connecting layer', async ({ page }) => {
  await openWithPausedSplit(page);
  const reversal = await launcherMenu(page).evaluate(node => {
    const dock = node.closest('.article-dock');
    const animations = () => dock.getAnimations({ subtree: true }).filter(a =>
      ['xenglish-launcher-neck', 'xenglish-launcher-glyph'].includes(a.id));
    const original = animations();
    const pose = () => original.map(animation => {
      const style = getComputedStyle(animation.effect.target);
      return { opacity: style.opacity, transform: style.transform };
    });
    original.forEach(animation => { animation.pause(); animation.currentTime = 110; });
    const beforeClose = pose();
    node.click();
    const afterClose = pose();
    const closingRates = original.map(animation => animation.playbackRate);
    const sameClosing = animations().every((animation, index) => animation === original[index]);
    original.forEach(animation => { animation.pause(); animation.currentTime = 85; });
    const beforeReopen = pose();
    node.click();
    return { beforeClose, afterClose, beforeReopen, afterReopen: pose(), sameClosing, count: animations().length,
      sameReopening: animations().every((animation, index) => animation === original[index]),
      closingRates, openingRates: original.map(animation => animation.playbackRate) };
  });
  expect(reversal.count).toBe(8);
  expect(reversal.sameClosing).toBe(true);
  expect(reversal.sameReopening).toBe(true);
  expect(reversal.afterClose).toEqual(reversal.beforeClose);
  expect(reversal.afterReopen).toEqual(reversal.beforeReopen);
  expect(reversal.closingRates.every(rate => rate < 0)).toBe(true);
  expect(reversal.openingRates.every(rate => rate > 0)).toBe(true);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(necks(page)).toBeHidden();
  await expect(menu(page)).toBeVisible();
  await expect.poll(() => dock(page).evaluate(node => node.getAnimations({ subtree: true }).filter(a => a.id.startsWith('xenglish-launcher-')).length)).toBe(0);
  await launcherMenu(page).focus();
  await page.keyboard.press('Enter');
  await expect(menu(page)).toBeHidden();
  await expect(necks(page)).toBeHidden();
  await page.keyboard.press('Enter');
  await expect(menu(page)).toBeVisible();
  await expect(necks(page)).toBeHidden();
  expect(await requestCount(page)).toBe(0);
});

test('system colors keep the glass dock distinguishable and keyboard actions available', async () => {
  const browser = await chromium.launch(chromiumOptions(chromium));
  try {
    const context = await browser.newContext({ ...devices['iPhone 13'], forcedColors: 'active', reducedMotion: 'reduce' });
    const page = await context.newPage();
    await mount(page);
    await expect(launcher(page)).toBeVisible();
    await launcherMenu(page).focus();
    await page.keyboard.press('Enter');
    await expect(menu(page).getByRole('menuitem', { name: '阅读控制', exact: true })).toBeFocused();
    const surfaces = await dock(page).evaluate(node => [...node.querySelectorAll('.launcher-core, .launcher-option')].map(surface => {
      const style = getComputedStyle(surface);
      return { backdrop: style.backdropFilter || style.webkitBackdropFilter || 'none',
        image: style.backgroundImage, border: style.borderTopColor, background: style.backgroundColor,
        contour: getComputedStyle(surface, '::before').display };
    }));
    expect(surfaces).toHaveLength(5);
    for (const surface of surfaces) {
      expect(surface.backdrop).toBe('none');
      expect(surface.image).toBe('none');
      expect(surface.border).not.toBe(surface.background);
      expect(surface.contour).toBe('none');
    }
    await page.keyboard.press('ArrowUp');
    await expect(menu(page).getByRole('menuitem', { name: '设置', exact: true })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByLabel('API Key', { exact: true })).toBeVisible();
    expect(await requestCount(page)).toBe(0);
  } finally { await browser.close(); }
});
