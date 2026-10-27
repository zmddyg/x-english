const { test, expect } = require('@playwright/test');
const {
  CONFIG_KEY, DEFAULT_CONFIG, mount, launcher, launcherMenu,
  dialog, close, pickWord, requestCount, selectText
} = require('./helpers');

const menu = page => page.getByRole('menu', { name: '阅读快捷操作' });
const item = (page, name) => page.getByRole('menuitem', { name, exact: true });
const host = page => page.locator('#xenglish-root');

async function toggleMenu(page) {
  await launcherMenu(page).focus();
  await page.keyboard.press('Enter');
}

async function ready(page, options = {}) {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await mount(page, options);
  await expect(launcher(page)).toBeVisible();
}

async function settleMenu(page) {
  await host(page).evaluate(async node => {
    const animations = [...node.shadowRoot.querySelectorAll('.launcher-core, .launcher-option')]
      .flatMap(surface => surface.getAnimations()).filter(animation => animation.id.startsWith('xenglish-launcher-'));
    await Promise.all(animations.map(animation => animation.finished.catch(() => {})));
  });
}

async function expectClosed(page) {
  await expect(launcherMenu(page)).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('#xenglish-root .launcher-menu')).toBeHidden();
  await expect(page.locator('#xenglish-root .launcher-menu')).toHaveAttribute('inert', '');
}

test('the single reading dock enters original-text picking without per-tweet controls or a request', async ({ page }) => {
  await ready(page);
  await expect(launcher(page)).toHaveCount(1);
  await expect(page.locator('[data-xenglish-trigger]')).toHaveCount(0);
  await launcher(page).tap();
  await expect(dialog(page)).toHaveClass(/inline-mode/);
  await expect(pickWord(page, 'contrition')).toBeVisible();
  expect(await requestCount(page)).toBe(0);
});

test('the menu keeps one round home button and a fresh tap collapses without entering picking', async ({ page }) => {
  await ready(page);
  for (let turn = 0; turn < 3; turn++) {
    await toggleMenu(page);
    await expect(launcherMenu(page)).toHaveAttribute('aria-expanded', 'true');
    await expect(menu(page).getByRole('menuitem')).toHaveCount(4);
    await expect(launcher(page)).toHaveAccessibleName('收起阅读操作');
    await launcher(page).tap();
    await expectClosed(page);
  }
  await page.waitForTimeout(500);
  await expectClosed(page);
  await expect(dialog(page)).toBeHidden();
  expect(await requestCount(page)).toBe(0);
});

test('ordinary menu taps reach settings and reading controls without querying prose', async ({ page }) => {
  await ready(page);
  await toggleMenu(page);
  await item(page, '设置').tap();
  await expect(page.getByLabel('API Key', { exact: true })).toBeVisible();
  await expectClosed(page);
  await close(page);
  await toggleMenu(page);
  await item(page, '阅读控制').tap();
  await expect(dialog(page).getByRole('heading', { name: '英文助读', exact: true })).toBeVisible();
  await expectClosed(page);
  expect(await requestCount(page)).toBe(0);
});

test('holding opens the menu without letting its release choose reading or a menu action', async ({ page }) => {
  await ready(page);
  const box = await launcher(page).boundingBox();
  // WebKit's public automation API has touch taps but no touch-hold primitive.
  // A trusted mouse pointer covers the shared press timer and release click.
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await expect(launcherMenu(page)).toHaveAttribute('aria-expanded', 'true');
  // Keep holding until the fluid hub has moved away from the original point.
  // Its release can land on the page instead of the moving home hit target.
  await settleMenu(page);
  await page.mouse.up();
  // Safari can retarget a compatibility click to a newly revealed surface.
  // The original hold must not become a Settings click just because it moved
  // under the finger. A fresh intentional touch remains immediately usable.
  await item(page, '设置').evaluate(node => node.dispatchEvent(new MouseEvent('click', {
    bubbles: true, composed: true, cancelable: true, detail: 1
  })));
  await settleMenu(page);
  await expect(menu(page)).toBeVisible();
  await expect(dialog(page)).toBeHidden();
  expect(await requestCount(page)).toBe(0);
  await item(page, '设置').tap();
  await expect(page.getByLabel('API Key', { exact: true })).toBeVisible();
  await close(page);
  // A new deliberate touch must work even inside the old compatibility-click
  // suppression window; it is a different press, not the release above.
  await launcher(page).tap();
  await expect(dialog(page)).toHaveClass(/inline-mode/);
  expect(await requestCount(page)).toBe(0);
});

test('a touch that moves beyond tap tolerance cancels long press and its compatibility click', async ({ page }) => {
  await ready(page);
  await launcher(page).evaluate(node => {
    const rect = node.getBoundingClientRect();
    const init = { bubbles: true, composed: true, pointerId: 42, pointerType: 'touch', isPrimary: true, button: 0,
      clientX: rect.x + rect.width / 2, clientY: rect.y + rect.height / 2 };
    // Exercise Safari's pointer/compatibility-click lifecycle. These scripted
    // events supplement real touch taps; they do not emulate a device swipe.
    node.dispatchEvent(new PointerEvent('pointerdown', init));
    node.dispatchEvent(new PointerEvent('pointermove', { ...init, clientY: init.clientY + 12 }));
    node.dispatchEvent(new PointerEvent('pointerup', { ...init, clientY: init.clientY + 12 }));
    node.dispatchEvent(new MouseEvent('click', { ...init, detail: 1, cancelable: true }));
  });
  await page.waitForTimeout(500);
  await expectClosed(page);
  await expect(dialog(page)).toBeHidden();
  expect(await requestCount(page)).toBe(0);
  await launcher(page).tap();
  await expect(dialog(page)).toHaveClass(/inline-mode/);
});

test('a second finger cancels a pending long press without leaving the launcher stuck', async ({ page }) => {
  await ready(page);
  await launcher(page).evaluate(node => {
    node.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true, pointerId: 42,
      pointerType: 'touch', isPrimary: true, button: 0, clientX: 50, clientY: 600 }));
    const event = new Event('touchstart', { bubbles: true, composed: true });
    Object.defineProperty(event, 'touches', { value: [{ identifier: 42 }, { identifier: 43 }] });
    node.dispatchEvent(event);
  });
  await page.waitForTimeout(500);
  await expectClosed(page);
  await expect(dialog(page)).toBeHidden();
  await launcher(page).tap();
  await expect(dialog(page)).toHaveClass(/inline-mode/);
  expect(await requestCount(page)).toBe(0);
});

test('an outside touch dismisses the menu without activating the page underneath', async ({ page }) => {
  await ready(page);
  await page.evaluate(() => {
    const button = document.createElement('button');
    button.textContent = 'Fixture page action';
    button.style.cssText = 'position:fixed;top:100px;right:12px;width:180px;height:48px';
    button.addEventListener('click', () => { window.__outsideClicks = (window.__outsideClicks || 0) + 1; });
    document.body.append(button);
  });
  await toggleMenu(page);
  await page.getByRole('button', { name: 'Fixture page action', exact: true }).tap();
  await expectClosed(page);
  expect(await page.evaluate(() => window.__outsideClicks || 0)).toBe(0);
  await page.getByRole('button', { name: 'Fixture page action', exact: true }).tap();
  expect(await page.evaluate(() => window.__outsideClicks)).toBe(1);
  expect(await requestCount(page)).toBe(0);
});

test('menu hit targets share a clock and settle together without animating page coordinates', async ({ page }) => {
  await ready(page);
  const result = await launcherMenu(page).evaluate(node => {
    node.click();
    const root = node.getRootNode();
    return [...root.querySelectorAll('.launcher-core, .launcher-option')].flatMap(surface => surface.getAnimations())
      .filter(animation => animation.id.startsWith('xenglish-launcher-'))
      .map(animation => ({ start: animation.startTime, end: animation.effect.getComputedTiming().endTime,
        properties: [...new Set(animation.effect.getKeyframes().flatMap(frame => Object.keys(frame)))],
        frames: animation.effect.getKeyframes().length }));
  });
  expect(result).toHaveLength(5);
  expect(new Set(result.map(animation => animation.start)).size).toBe(1);
  expect(new Set(result.map(animation => animation.end)).size).toBe(1);
  expect(result[0].end).toBeGreaterThan(0);
  for (const animation of result) {
    expect(animation.frames).toBeGreaterThan(2);
    expect(animation.properties.filter(property => !['offset', 'computedOffset', 'easing', 'composite', 'transform', 'opacity'].includes(property))).toEqual([]);
  }
  await settleMenu(page);
  await expect(menu(page)).toBeVisible();
  expect(await requestCount(page)).toBe(0);
});

test('rapid open-close-open reverses the same animations without resetting their visible pose', async ({ page }) => {
  await ready(page);
  const result = await launcherMenu(page).evaluate(node => {
    node.click();
    const surfaces = [...node.getRootNode().querySelectorAll('.launcher-core, .launcher-option')];
    const animations = () => surfaces.flatMap(surface => surface.getAnimations()).filter(animation => animation.id.startsWith('xenglish-launcher-'));
    const original = animations();
    const sample = () => surfaces.map(surface => {
      const style = getComputedStyle(surface);
      return { transform: style.transform, opacity: style.opacity };
    });
    original.forEach(animation => { animation.pause(); animation.currentTime = 180; });
    const beforeClose = sample();
    node.click();
    const afterClose = sample();
    const closingRates = original.map(animation => animation.playbackRate);
    const sameClosing = animations().every((animation, index) => animation === original[index]);
    original.forEach(animation => { animation.pause(); animation.currentTime = 120; });
    const beforeReopen = sample();
    node.click();
    return { beforeClose, afterClose, closingRates, sameClosing, beforeReopen, afterReopen: sample(),
      sameReopening: animations().every((animation, index) => animation === original[index]),
      openingRates: original.map(animation => animation.playbackRate) };
  });
  expect(result.sameClosing).toBe(true);
  expect(result.sameReopening).toBe(true);
  expect(result.afterClose).toEqual(result.beforeClose);
  expect(result.afterReopen).toEqual(result.beforeReopen);
  expect(result.closingRates.every(rate => rate < 0)).toBe(true);
  expect(result.openingRates.every(rate => rate > 0)).toBe(true);
  await settleMenu(page);
  await expect(menu(page)).toBeVisible();
  await toggleMenu(page);
  await expectClosed(page);
});

test('reduced motion settles an in-progress split immediately and keeps later toggles animation-free', async ({ page }) => {
  await ready(page);
  await launcherMenu(page).evaluate(node => {
    node.click();
    for (const surface of node.getRootNode().querySelectorAll('.launcher-core, .launcher-option')) {
      for (const animation of surface.getAnimations()) {
        if (!animation.id.startsWith('xenglish-launcher-')) continue;
        animation.pause(); animation.currentTime = 140;
      }
    }
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(menu(page)).toBeVisible();
  const count = () => host(page).evaluate(node => [...node.shadowRoot.querySelectorAll('.launcher-core, .launcher-option')]
    .flatMap(surface => surface.getAnimations()).filter(animation => animation.id.startsWith('xenglish-launcher-')).length);
  await expect.poll(count).toBe(0);
  await toggleMenu(page);
  await expectClosed(page);
  await toggleMenu(page);
  await expect(menu(page)).toBeVisible();
  expect(await count()).toBe(0);
  expect(await requestCount(page)).toBe(0);
});

test('keyboard arrows navigate the options, Escape restores focus and Tab can leave the menu', async ({ page }) => {
  await ready(page);
  await page.evaluate(() => {
    const button = document.createElement('button');
    button.textContent = 'After reading dock';
    button.style.cssText = 'position:fixed;top:20px;right:10px';
    document.documentElement.append(button);
  });
  await launcherMenu(page).focus();
  await page.keyboard.press('Enter');
  await expect(item(page, '阅读控制')).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(item(page, '设置')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(item(page, '阅读控制')).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(item(page, '设置')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(item(page, '阅读控制')).toBeFocused();
  await page.keyboard.press('Escape');
  await expectClosed(page);
  await expect(launcherMenu(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await expect(item(page, '设置')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(item(page, '恢复自动标记')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(item(page, '收藏')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'After reading dock', exact: true })).toBeFocused();
  await expectClosed(page);
  expect(await requestCount(page)).toBe(0);
});

test('the open menu suspends automatic dwell and pausing from it saves without an API request', async ({ page }) => {
  await ready(page, { config: DEFAULT_CONFIG });
  await toggleMenu(page);
  await page.waitForTimeout(2200);
  expect(await requestCount(page)).toBe(0);
  await item(page, '暂停自动标记').tap();
  await expectClosed(page);
  expect(await page.evaluate(key => window.__gm.store()[key].automatic, CONFIG_KEY)).toBe(false);
  await toggleMenu(page);
  await expect(item(page, '恢复自动标记')).toBeVisible();
  expect(await requestCount(page)).toBe(0);
});

test('a pending automatic-mode save stays locked through page rescans and menu reopening', async ({ page }) => {
  await ready(page, { beforeInject: async currentPage => {
    const now = new Date('2026-10-27T00:00:00Z');
    await currentPage.clock.install({ time: new Date(now.getTime() - 60_000) });
    await currentPage.clock.pauseAt(now);
    await currentPage.evaluate(() => {
      const original = window.GM.setValue;
      window.__pendingConfigWrites = [];
      window.GM.setValue = (key, value) => {
        if (key !== 'xenglish.config.v1') return original(key, value);
        return new Promise((resolve, reject) => {
          window.__pendingConfigWrites.push(async () => {
            try { await original(key, value); resolve(); } catch (error) { reject(error); }
          });
        });
      };
    });
  } });
  // This regression concerns persistence and rescan locking, not spring timing;
  // control the rescan clock without expiring the held storage write under CI load.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await toggleMenu(page);
  await item(page, '恢复自动标记').tap();
  const toggle = page.locator('#xenglish-root .launcher-option').nth(2);
  await expect(toggle).toBeDisabled();
  expect(await page.evaluate(() => window.__pendingConfigWrites.length)).toBe(1);
  await page.evaluate(() => {
    window.__pendingMenuResyncs = 0;
    const toggle = document.querySelector('#xenglish-root').shadowRoot.querySelectorAll('.launcher-option')[2];
    new MutationObserver(() => { window.__pendingMenuResyncs++; }).observe(toggle,
      { attributes: true, attributeFilter: ['disabled'] });
    const update = document.createElement('span');
    update.textContent = 'An unrelated page update.';
    document.body.append(update);
  });
  // A rescan synchronizes availability without replacing unchanged glyphs.
  // The preference and pending-save lock survive that synchronization.
  await page.clock.runFor(180);
  await expect.poll(() => page.evaluate(() => window.__pendingMenuResyncs)).toBeGreaterThan(0);
  await expect(toggle).toHaveText('恢复自动标记');
  await expect(toggle).toBeDisabled();
  await toggleMenu(page);
  await expectClosed(page);
  await toggleMenu(page);
  await expect(toggle).toBeDisabled();
  // Also exercise the handler guard directly: a duplicated dispatched action
  // must not create an out-of-order second write even if UI state is refreshed.
  await toggle.evaluate(node => node.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true })));
  expect(await page.evaluate(() => window.__pendingConfigWrites.length)).toBe(1);
  expect(await requestCount(page)).toBe(0);
  await toggleMenu(page);
  await expectClosed(page);
  await page.evaluate(() => {
    const input = document.createElement('input');
    input.id = 'native-reply';
    input.setAttribute('aria-label', 'Fixture reply');
    input.style.cssText = 'position:fixed;top:80px;left:20px;width:200px;height:44px';
    document.body.append(input);
  });
  const reply = page.getByRole('textbox', { name: 'Fixture reply', exact: true });
  await reply.tap();
  await expect(reply).toBeFocused();
  await page.evaluate(async () => window.__pendingConfigWrites[0]());
  await expectClosed(page);
  await expect(reply).toBeFocused();
  await toggleMenu(page);
  await expect(item(page, '暂停自动标记')).toBeEnabled();
  expect(await page.evaluate(key => window.__gm.store()[key].automatic, CONFIG_KEY)).toBe(true);
  expect(await page.evaluate(() => window.__pendingConfigWrites.length)).toBe(1);
  expect(await requestCount(page)).toBe(0);
});

test('compact liquid-menu targets stay separated within thumb reach and avoid site chrome', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 430 });
  await ready(page);
  const restingCore = await launcher(page).boundingBox();
  await toggleMenu(page);
  await settleMenu(page);
  const geometry = await menu(page).getByRole('menuitem').evaluateAll(nodes => nodes.map(node => {
    const bounds = node.getBoundingClientRect();
    const label = node.querySelector('.launcher-option-label').getBoundingClientRect();
    return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2,
      width: bounds.width, height: bounds.height, radius: getComputedStyle(node).borderRadius,
      labelWidth: label.width, labelHeight: label.height };
  }));
  const core = await launcher(page).boundingBox();
  expect(core.y).toBeLessThan(restingCore.y);
  const touchCircles = [{ x: core.x + core.width / 2, y: core.y + core.height / 2, width: core.width }, ...geometry];
  for (const [index, shape] of geometry.entries()) {
    expect(shape.width).toBe(shape.height);
    expect(shape.radius).toBe('50%');
    expect(shape.labelWidth).toBeLessThanOrEqual(1);
    expect(shape.labelHeight).toBeLessThanOrEqual(1);
    expect(Math.hypot(shape.x - (core.x + core.width / 2), shape.y - (core.y + core.height / 2))).toBeLessThan(85);
    for (const other of touchCircles.slice(0, index + 1)) {
      expect(Math.hypot(shape.x - other.x, shape.y - other.y), 'Round touch targets need an unambiguous gap')
        .toBeGreaterThanOrEqual((shape.width + other.width) / 2 + 4);
    }
  }
  for (const control of [launcher(page), launcherMenu(page), item(page, '阅读控制'), item(page, '设置'), item(page, '恢复自动标记'), item(page, '收藏')]) {
    const box = await control.boundingBox();
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(320);
    expect(box.y + box.height).toBeLessThanOrEqual(430);
  }
  // A shorter article viewport with fixed edge chrome must keep full-sized
  // controls visible; this uses the existing site-edge adapter, not a new scan.
  await launcher(page).tap();
  await expectClosed(page);
  await page.setViewportSize({ width: 320, height: 300 });
  await mount(page, { url: 'https://en.wikipedia.org/wiki/Reading_demo',
    config: { ...DEFAULT_CONFIG, automatic: false, wikipediaEnabled: true },
    beforeInject: current => current.evaluate(() => {
      const header = document.createElement('header'); header.className = 'header-container';
      header.style.cssText = 'position:fixed;left:0;top:0;width:100%;height:64px;background:white';
      const footer = document.createElement('footer'); footer.id = 'footer';
      footer.style.cssText = 'position:fixed;left:0;bottom:0;width:100%;height:80px;background:white';
      document.body.append(header, footer);
    }) });
  await toggleMenu(page);
  await settleMenu(page);
  for (const control of [launcher(page), ...['阅读控制', '设置', '恢复自动标记', '收藏'].map(name => item(page, name))]) {
    const box = await control.boundingBox();
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(64);
    expect(box.x + box.width).toBeLessThanOrEqual(320);
    expect(box.y + box.height).toBeLessThanOrEqual(220);
  }
  expect(await requestCount(page)).toBe(0);
});


test('the round launcher keeps its geometry for native selection and supports Shift+F10', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 430 });
  await ready(page);
  const initial = await launcher(page).boundingBox();
  expect(initial.width).toBe(52);
  expect(initial.height).toBe(52);
  await selectText(page, 'contrition');
  await expect(launcher(page)).toHaveAttribute('aria-label', '查询选中的 contrition');
  const selected = await launcher(page).boundingBox();
  expect(selected.width).toBe(initial.width);
  expect(selected.height).toBe(initial.height);
  await launcher(page).focus();
  await page.keyboard.press('Shift+F10');
  await expect(item(page, '阅读控制')).toBeFocused();
  await settleMenu(page);
  await page.screenshot({ path: 'artifacts/round-launcher-agent/webkit-320-expanded.png' });
  expect(await requestCount(page)).toBe(0);
});
