const { test, expect, chromium, devices } = require('@playwright/test');
const { chromiumOptions } = require('../scripts/chromium-options');
const { mount, launcher, launcherMenu, requestCount } = require('./helpers');

const dock = page => page.locator('#xenglish-root .article-dock');
const liquid = page => page.locator('#xenglish-root .launcher-liquid');
const menu = page => page.getByRole('menu', { name: '阅读快捷操作' });

async function openWithPausedSplit(page, options = {}) {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await mount(page, options);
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

async function seekSplit(page, fraction) {
  await dock(page).evaluate(async (node, fraction) => {
    for (const animation of node.getAnimations({ subtree: true }).filter(a => a.id.startsWith('xenglish-launcher-'))) {
      animation.pause(); animation.currentTime = animation.effect.getComputedTiming().endTime * fraction;
    }
    // The single contour follows the native core clock on the next frame.
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, fraction);
  return outline(page);
}

const outline = page => liquid(page).evaluate(node => {
  const paths = [...node.querySelectorAll('.liquid-contour')].map(path => path.getAttribute('d'));
  const path = paths[0] || '';
  const clip = node.querySelector('.launcher-liquid-glass').style.clipPath;
  const clippedPath = clip.match(/^path\((["'])([\s\S]*)\1\)$/)?.[2] || '';
  const tokens = value => (value.match(/[a-z]|-?\d*\.?\d+(?:e[-+]?\d+)?/gi) || [])
    .map(token => Number.isNaN(Number(token)) ? token.toUpperCase() : Number(token));
  return { path, components: (path.match(/M/g) || []).length,
    contourPaths: paths, clipTokens: tokens(clippedPath), pathTokens: tokens(path) };
});

async function finishSplit(page) {
  await dock(page).evaluate(async node => {
    const animations = node.getAnimations({ subtree: true }).filter(a => a.id.startsWith('xenglish-launcher-'));
    for (const animation of animations) animation.finish();
    await Promise.allSettled(animations.map(animation => animation.finished));
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
}

test('one liquid boundary forms a cohesive bud then separates without intercepting the page', async ({ page }) => {
  const animations = await openWithPausedSplit(page);
  expect(animations.filter(animation => animation.id === 'xenglish-launcher-core')).toHaveLength(1);
  expect(animations.filter(animation => animation.id === 'xenglish-launcher-split')).toHaveLength(4);
  expect(animations.filter(animation => animation.id === 'xenglish-launcher-glyph')).toHaveLength(4);
  expect(new Set(animations.map(animation => animation.start)).size).toBe(1);
  expect(new Set(animations.map(animation => animation.end)).size).toBe(1);
  for (const animation of animations) {
    expect(animation.properties.filter(property => !['offset', 'computedOffset', 'easing', 'composite', 'transform', 'opacity'].includes(property))).toEqual([]);
  }
  await expect(liquid(page)).toHaveAttribute('aria-hidden', 'true');
  await expect(liquid(page)).toHaveAttribute('inert', '');
  const early = await seekSplit(page, .1);
  expect(early.components).toBe(1);
  const separating = await seekSplit(page, .55);
  expect(separating.path).not.toBe(early.path);
  await finishSplit(page);
  const final = await outline(page);
  expect(final.components).toBe(5);
  expect(final.contourPaths).toHaveLength(3);
  expect(final.contourPaths.every(path => path === final.path)).toBe(true);
  expect(final.clipTokens).toEqual(final.pathTokens);
  const material = await dock(page).evaluate(node => {
    const layer = node.querySelector('.launcher-liquid');
    const surfaces = [...node.querySelectorAll('.launcher-core, .launcher-option')];
    const backdrop = target => getComputedStyle(target).backdropFilter || getComputedStyle(target).webkitBackdropFilter || 'none';
    const core = surfaces[0].getBoundingClientRect(), option = surfaces[1].getBoundingClientRect();
    const gap = { x: (core.left + core.width / 2 + option.left + option.width / 2) / 2,
      y: (core.top + core.height / 2 + option.top + option.height / 2) / 2 };
    const hit = node.getRootNode().elementFromPoint(gap.x, gap.y);
    return { bodyBackdrops: surfaces.map(backdrop), glassBackdrop: backdrop(layer.querySelector('.launcher-liquid-glass')),
      pointerEvents: [layer, ...layer.querySelectorAll('*')].map(target => getComputedStyle(target).pointerEvents),
      gapHitsControl: Boolean(hit?.closest('.launcher, .launcher-option, .launcher-liquid')) };
  });
  expect(material.bodyBackdrops.every(value => value === 'none')).toBe(true);
  expect(material.glassBackdrop).not.toBe('none');
  expect(material.pointerEvents.every(value => value === 'none')).toBe(true);
  expect(material.gapHitsControl).toBe(false);
  const idleWrites = await liquid(page).evaluate(async node => {
    let writes = 0;
    const observer = new MutationObserver(records => { writes += records.length; });
    observer.observe(node, { attributes: true, subtree: true, attributeFilter: ['d', 'style'] });
    await new Promise(resolve => setTimeout(resolve, 100));
    observer.disconnect(); return writes;
  });
  expect(idleWrites, 'Contour work must stop when the split reaches rest').toBe(0);
  await launcherMenu(page).evaluate(node => node.click());
  await expect(menu(page)).toBeHidden();
  await expect.poll(async () => (await outline(page)).components).toBe(1);
  expect(await requestCount(page)).toBe(0);
});

test('buds break free by midflight and settle as compact droplets rather than stretched strands', async ({ page }) => {
  await openWithPausedSplit(page);
  expect((await seekSplit(page, .1)).components).toBe(1);
  for (const fraction of [.5, .6, .7]) {
    const state = await seekSplit(page, fraction);
    expect(state.components, `All buds must have detached at ${fraction * 100}%`).toBe(5);
    const aspects = await liquid(page).evaluate(node => {
      // Measure the rendered outlines, independent of ellipse parameters or
      // animation duration. Principal axes make this work for rotated drops.
      return node.querySelector('.liquid-contour').getAttribute('d').match(/M[^M]+/g).map(subpath => {
        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        path.setAttribute('d', subpath);
        const length = path.getTotalLength(), count = 128;
        const points = Array.from({ length: count }, (_, index) => path.getPointAtLength(length * index / count));
        const meanX = points.reduce((sum, point) => sum + point.x, 0) / count;
        const meanY = points.reduce((sum, point) => sum + point.y, 0) / count;
        let xx = 0, yy = 0, xy = 0;
        for (const point of points) {
          const x = point.x - meanX, y = point.y - meanY;
          xx += x * x; yy += y * y; xy += x * y;
        }
        const angle = .5 * Math.atan2(2 * xy, xx - yy), c = Math.cos(angle), s = Math.sin(angle);
        const u = points.map(point => point.x * c + point.y * s);
        const v = points.map(point => -point.x * s + point.y * c);
        const width = Math.max(...u) - Math.min(...u), height = Math.max(...v) - Math.min(...v);
        return Math.max(width, height) / Math.min(width, height);
      });
    });
    expect(Math.max(...aspects), 'Detached liquid bodies must not retain long elastic tails').toBeLessThan(1.25);
  }
  expect(await requestCount(page)).toBe(0);
});

test('liquid fission reverses the same outline and reduced motion commits its geometry immediately', async ({ page }) => {
  await openWithPausedSplit(page);
  await seekSplit(page, .35);
  const first = await launcherMenu(page).evaluate(node => {
    const dock = node.closest('.article-dock');
    const animations = () => dock.getAnimations({ subtree: true }).filter(a => a.id.startsWith('xenglish-launcher-'));
    const original = animations();
    window.__liquidOriginalAnimations = original;
    const pose = () => ({ path: dock.querySelector('.liquid-contour').getAttribute('d'),
      transforms: original.map(animation => getComputedStyle(animation.effect.target).transform) });
    const beforeClose = pose();
    node.click();
    return { beforeClose, afterClose: pose(), closingRates: original.map(animation => animation.playbackRate),
      sameClosing: animations().every((animation, index) => animation === original[index]) };
  });
  expect(first.sameClosing).toBe(true);
  expect(first.afterClose).toEqual(first.beforeClose);
  expect(first.closingRates.every(rate => rate < 0)).toBe(true);
  await seekSplit(page, .25);
  const second = await launcherMenu(page).evaluate(node => {
    const dock = node.closest('.article-dock');
    const original = window.__liquidOriginalAnimations;
    const animations = () => dock.getAnimations({ subtree: true }).filter(a => a.id.startsWith('xenglish-launcher-'));
    const pose = () => ({ path: dock.querySelector('.liquid-contour').getAttribute('d'),
      transforms: original.map(animation => getComputedStyle(animation.effect.target).transform) });
    const beforeReopen = pose();
    node.click();
    return { beforeReopen, afterReopen: pose(), count: animations().length,
      sameReopening: animations().every((animation, index) => animation === original[index]),
      openingRates: original.map(animation => animation.playbackRate) };
  });
  expect(second.count).toBe(9);
  expect(second.sameReopening).toBe(true);
  expect(second.afterReopen).toEqual(second.beforeReopen);
  expect(second.openingRates.every(rate => rate > 0)).toBe(true);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(liquid(page)).toBeVisible();
  await expect(menu(page)).toBeVisible();
  await expect.poll(() => dock(page).evaluate(node => node.getAnimations({ subtree: true }).filter(a => a.id.startsWith('xenglish-launcher-')).length)).toBe(0);
  expect((await outline(page)).components).toBe(5);
  await launcherMenu(page).focus();
  await page.keyboard.press('Enter');
  await expect(menu(page)).toBeHidden();
  expect((await outline(page)).components).toBe(1);
  await page.keyboard.press('Enter');
  await expect(menu(page)).toBeVisible();
  expect((await outline(page)).components).toBe(5);
  expect(await requestCount(page)).toBe(0);
});

test('a trusted touch hold stays open after releasing over the original hub point', async () => {
  const browser = await chromium.launch(chromiumOptions(chromium));
  try {
    const context = await browser.newContext({ ...devices['iPhone 13'], reducedMotion: 'no-preference' });
    const page = await context.newPage();
    await mount(page);
    await expect(launcher(page)).toBeVisible();
    const box = await launcher(page).boundingBox();
    const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const session = await context.newCDPSession(page);
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ ...point, id: 1 }] });
    await expect(launcherMenu(page)).toHaveAttribute('aria-expanded', 'true');
    await dock(page).evaluate(async node => {
      const animations = node.getAnimations({ subtree: true }).filter(animation => animation.id.startsWith('xenglish-launcher-'));
      await Promise.all(animations.map(animation => animation.finished));
    });
    const moved = await launcher(page).boundingBox();
    expect(point.y).toBeGreaterThan(moved.y + moved.height);
    // Native touch release stays at the original finger position after the
    // liquid hub has moved. Chromium retargets its compatibility click there.
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await expect(launcherMenu(page)).toHaveAttribute('aria-expanded', 'true');
    await expect(menu(page)).toBeVisible();
    await expect(page.getByRole('dialog')).toBeHidden();
    expect(await requestCount(page)).toBe(0);
    // A fresh pointer sequence is intentional and may dismiss immediately.
    await page.touchscreen.tap(200, 100);
    await expect(launcherMenu(page)).toHaveAttribute('aria-expanded', 'false');
    await expect(menu(page)).toBeHidden();
    expect(await requestCount(page)).toBe(0);
  } finally { await browser.close(); }
});

test('unavailable or lost optical contexts retain the SVG surface and usable controls', async ({}, testInfo) => {
  const browser = await chromium.launch(chromiumOptions(chromium));
  try {
    for (const mode of ['unavailable', 'lost']) {
      const context = await browser.newContext({ ...devices['iPhone 13'] });
      try {
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await openWithPausedSplit(page, mode === 'unavailable' ? { beforeInject: current => current.evaluate(() => {
          const getContext = HTMLCanvasElement.prototype.getContext;
          HTMLCanvasElement.prototype.getContext = function (type, ...options) {
            return type === 'webgl' ? null : getContext.call(this, type, ...options);
          };
        }) } : {});
        await seekSplit(page, .35);
        if (mode === 'lost') {
          const capabilities = await liquid(page).evaluate(node => {
            const canvas = node.querySelector('canvas');
            const gl = canvas.getContext('webgl');
            const extension = gl?.getExtension('WEBGL_lose_context');
            window.__liquidContextControl = extension;
            return { context: Boolean(gl), lossExtension: Boolean(extension), optics: node.hasAttribute('data-optics') };
          });
          testInfo.annotations.push({ type: 'optical-capability', description: JSON.stringify(capabilities) });
          // WebGL is optional. The deterministic null-context branch above
          // always checks fallback; exercise a genuine loss when supported.
          if (!capabilities.optics || !capabilities.lossExtension) continue;
          await liquid(page).evaluate(node => new Promise(resolve => {
            node.querySelector('canvas').addEventListener('webglcontextlost', resolve, { once: true });
            window.__liquidContextControl.loseContext();
          }));
        }
        await expect(liquid(page)).not.toHaveAttribute('data-optics', '');
        await finishSplit(page);
        const state = await outline(page);
        expect(state.components).toBe(5);
        expect(state.contourPaths.every(path => path === state.path)).toBe(true);
        expect(state.clipTokens).toEqual(state.pathTokens);
        await expect(liquid(page)).toBeVisible();
        expect(await liquid(page).locator('.liquid-caustic').evaluate(node => getComputedStyle(node).display)).not.toBe('none');
        const idleWrites = await liquid(page).evaluate(async node => {
          let count = 0;
          const observer = new MutationObserver(records => { count += records.length; });
          observer.observe(node, { attributes: true, subtree: true, attributeFilter: ['d', 'style', 'data-optics'] });
          await new Promise(resolve => setTimeout(resolve, 100));
          observer.disconnect(); return count;
        });
        expect(idleWrites).toBe(0);
        const settings = menu(page).getByRole('menuitem', { name: '设置', exact: true });
        await settings.focus(); await page.keyboard.press('Enter');
        await expect(page.getByLabel('API Key', { exact: true })).toBeVisible();
        await page.getByRole('button', { name: '关闭', exact: true }).click();
        await page.emulateMedia({ forcedColors: 'active', reducedMotion: 'reduce' });
        await launcher(page).focus(); await page.keyboard.press('Shift+F10');
        await expect(menu(page).getByRole('menuitem', { name: '阅读控制', exact: true })).toBeFocused();
        await expect(liquid(page)).toBeHidden();
        const solid = await menu(page).getByRole('menuitem', { name: '设置', exact: true }).evaluate(node => {
          const style = getComputedStyle(node);
          return { backdrop: style.backdropFilter || style.webkitBackdropFilter || 'none',
            border: style.borderTopColor, background: style.backgroundColor };
        });
        expect(solid.backdrop).toBe('none'); expect(solid.border).not.toBe(solid.background);
        await page.keyboard.press('ArrowUp'); await page.keyboard.press('Enter');
        await expect(page.getByLabel('API Key', { exact: true })).toBeVisible();
        expect(await requestCount(page)).toBe(0);
        expect(errors).toEqual([]);
      } finally { await context.close(); }
    }
  } finally { await browser.close(); }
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
    await expect(liquid(page)).toBeHidden();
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
