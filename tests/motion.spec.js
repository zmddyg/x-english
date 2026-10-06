const { test, expect } = require('@playwright/test');
const {
  DEFINITION, EXAMPLE, mount, trigger, dialog, launcher, pickWord,
  requestCount, requests, close, openSettings, scrollPage, analyzeTweet, termButton
} = require('./helpers');

// Exercise native WebKit animations, including their finish/cancel lifecycle.
// A paused animation makes races deterministic without simulating frame rate.
async function mountWithMotion(page, { hold = false, disable = false, reducedMotion = 'no-preference', beforeInject = null, ...options } = {}) {
  await page.emulateMedia({ reducedMotion });
  await mount(page, {
    ...options,
    beforeInject: async page => {
      if (beforeInject) await beforeInject(page);
      await page.evaluate(({ hold, disable }) => {
        window.__motionLog = [];
        window.__holdMotion = hold;
        const nativeAnimate = Element.prototype.animate;
        if (disable) {
          Object.defineProperty(Element.prototype, 'animate', { configurable: true, value: undefined });
          return;
        }
        Element.prototype.animate = function (frames, options) {
          const animation = nativeAnimate.call(this, frames, options);
          window.__motionLog.push({ node: this, className: this.className, animation });
          if (window.__holdMotion) animation.pause();
          return animation;
        };
      }, { hold, disable });
    }
  });
}

const motionLog = page => page.evaluate(() => window.__motionLog.map(record => ({
  id: record.animation.id,
  className: record.className,
  state: record.animation.playState,
  connected: record.node.isConnected,
  isSheet: record.node.matches('.sheet'),
  isTextTarget: record.node.matches('#xenglish-root, .markers, .mark, .inline-hit, [data-xenglish-active-word]')
})));
const sheetMotions = async page => (await motionLog(page)).filter(record => record.isSheet);
const motionsOfKind = async (page, kind) => (await motionLog(page)).filter(record => record.id === `xenglish-${kind}`);
const holdMotion = page => page.evaluate(() => { window.__holdMotion = true; });

async function finishMotion(page) {
  await page.evaluate(async () => {
    window.__holdMotion = false;
    // Finishing one disclosure may start a content reveal. Drain those finite
    // animations as well; never touch the independent CSS pending indicator.
    for (let pass = 0; pass < 3; pass += 1) {
      for (const { animation } of window.__motionLog) {
        if (animation.playState !== 'idle' && animation.playState !== 'finished') animation.finish();
      }
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }
  });
}

async function finishContentMotion(page) {
  await dialog(page).evaluate(async sheet => {
    // Content unfolding changes layout height by design. Complete only that
    // independent lane, retaining the paused card entrance for anchor checks.
    for (let pass = 0; pass < 2; pass += 1) {
      for (const animation of sheet.getAnimations({ subtree: true })) {
        if (animation.effect?.target !== sheet && Number.isFinite(animation.effect?.getComputedTiming().endTime)) animation.finish();
      }
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }
  });
}

async function settleMotion(page) {
  await expect.poll(async () => (await motionLog(page)).filter(record => !['idle', 'finished'].includes(record.state)).length).toBe(0);
}

async function openWord(page) {
  await trigger(page).tap();
  await pickWord(page, 'apology').tap();
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
}

async function activate(locator) {
  // Immediate DOM activation deliberately tests interruption while an animation
  // is paused; other tests use real touch and check source coordinates.
  await locator.evaluate(node => node.click());
}

async function sampleMotion(page, kind, fraction = 0.5) {
  return page.evaluate(async ({ kind, fraction }) => {
    const record = window.__motionLog.filter(item => item.animation.id === `xenglish-${kind}`).at(-1);
    if (!record) return null;
    record.animation.currentTime = Number(record.animation.effect.getTiming().duration) * fraction;
    await new Promise(resolve => requestAnimationFrame(resolve));
    const style = getComputedStyle(record.node);
    return { opacity: Number(style.opacity), transform: style.transform, state: record.animation.playState };
  }, { kind, fraction });
}

test('home, settings, inline picker and word card visibly enter and settle without moving their layout anchors', async ({ page }) => {
  await mountWithMotion(page, { hold: true });
  await launcher(page).tap();
  expect((await sheetMotions(page)).at(-1).state).toBe('paused');
  const homeSample = await sampleMotion(page, 'panel', 0.2);
  expect(homeSample.opacity).toBeGreaterThan(0);
  expect(homeSample.opacity).toBeLessThan(1);
  expect(homeSample.transform).not.toBe('none');
  await finishMotion(page);
  await expect(dialog(page)).toHaveCSS('transform', 'none');
  await openSettings(page);
  await expect(page.getByLabel('API Key', { exact: true })).toBeVisible();
  await settleMotion(page);
  await expect(dialog(page)).toHaveCSS('transform', 'none');
  await close(page);
  await settleMotion(page);

  await holdMotion(page);
  await trigger(page).tap();
  await expect(dialog(page)).toHaveClass(/inline-mode/);
  const entering = await dialog(page).boundingBox();
  expect(entering.x + entering.width / 2).toBeCloseTo(195, 0);
  expect(entering.x).toBeGreaterThanOrEqual(10);
  expect(entering.x + entering.width).toBeLessThanOrEqual(380);
  await finishMotion(page);
  const centered = await dialog(page).boundingBox();
  expect(centered.x + centered.width / 2).toBeCloseTo(195, 0);
  await holdMotion(page);
  await pickWord(page, 'apology').tap();
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  await finishContentMotion(page);
  expect((await sheetMotions(page)).at(-1).state).toBe('paused');
  const enteringWord = await dialog(page).evaluate(node => ({ top: node.style.top, bottom: node.style.bottom, height: node.offsetHeight }));
  const wordSample = await sampleMotion(page, 'word', 0.15);
  expect(wordSample.opacity).toBeGreaterThan(0);
  expect(wordSample.opacity).toBeLessThan(1);
  expect(wordSample.transform).not.toBe('none');
  await finishMotion(page);
  await page.evaluate(async () => {
    window.dispatchEvent(new Event('resize'));
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  const settledWord = await dialog(page).evaluate(node => ({ top: node.style.top, bottom: node.style.bottom, height: node.offsetHeight }));
  expect(settledWord.top).toBe(enteringWord.top);
  expect(settledWord.bottom).toBe(enteringWord.bottom);
  expect(settledWord.height).toBe(enteringWord.height);
  await expect(dialog(page)).toHaveCSS('transform', 'none');
  const records = await motionLog(page);
  for (const kind of ['panel', 'toolbar', 'word']) expect(records.some(record => record.id === `xenglish-${kind}`)).toBe(true);
  expect(records.every(record => record.id.startsWith('xenglish-'))).toBe(true);
  expect(records.some(record => record.isTextTarget)).toBe(false);
  expect(await dialog(page).evaluate(node => node.getAnimations().length)).toBe(0);
  expect((await requests(page)).map(call => call.input.task)).toEqual(['define']);
});

for (const width of [390, 320]) {
  for (const placement of ['above', 'below']) {
    test(`the ${placement} word-card spring stays anchored and inside a ${width}px viewport`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await mountWithMotion(page, {
        hold: true,
        beforeInject: page => page.locator('.lead-space').evaluate((node, placement) => {
          node.style.height = placement === 'above' ? '220px' : '0px';
        }, placement)
      });
      await trigger(page).tap();
      await finishMotion(page);
      await holdMotion(page);
      await pickWord(page, 'apology').tap();
      await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
      await finishContentMotion(page);
      await expect(dialog(page)).toHaveAttribute('data-placement', placement);
      expect((await sheetMotions(page)).at(-1).state).toBe('paused');
      const resting = await dialog(page).evaluate(node => ({
        width: node.offsetWidth, height: node.offsetHeight,
        left: node.style.left, top: node.style.top, bottom: node.style.bottom
      }));
      const source = await page.locator('#tweet-a [data-testid="tweetText"]').evaluate(node => {
        const range = document.createRange();
        const start = node.firstChild.textContent.indexOf('apology');
        range.setStart(node.firstChild, start);
        range.setEnd(node.firstChild, start + 7);
        const bounds = range.getBoundingClientRect();
        return { top: bounds.top, bottom: bounds.bottom };
      });
      const samples = [];
      // Sample the actual browser animation across its whole curve. This checks
      // the visible overshoot without tying the spring to one keyframe offset.
      for (let step = 0; step <= 20; step += 1) {
        await sampleMotion(page, 'word', step / 20);
        const frame = await dialog(page).evaluate(node => {
          const bounds = node.getBoundingClientRect();
          return { x: bounds.x, y: bounds.y, right: bounds.right, bottom: bounds.bottom,
            width: bounds.width, height: bounds.height,
            left: node.style.left, top: node.style.top, pinnedBottom: node.style.bottom,
            placement: node.getAttribute('data-placement') };
        });
        samples.push(frame);
        expect(frame.x).toBeGreaterThanOrEqual(0);
        expect(frame.right).toBeLessThanOrEqual(width);
        expect(frame.y).toBeGreaterThanOrEqual(0);
        expect(frame.bottom).toBeLessThanOrEqual(844);
        expect(frame.placement).toBe(placement);
        expect([frame.left, frame.top, frame.pinnedBottom]).toEqual([resting.left, resting.top, resting.bottom]);
        if (placement === 'above') {
          expect(frame.bottom).toBeLessThan(source.top);
          expect(frame.bottom).toBeCloseTo(samples[0].bottom, 1);
        } else {
          expect(frame.y).toBeGreaterThan(source.bottom);
          expect(frame.y).toBeCloseTo(samples[0].y, 1);
        }
      }
      const widest = Math.max(...samples.map(frame => frame.width / resting.width));
      const tallest = Math.max(...samples.map(frame => frame.height / resting.height));
      expect(Math.max(widest, tallest)).toBeGreaterThan(1.003);
      expect(widest).toBeLessThanOrEqual(1.035);
      expect(tallest).toBeLessThanOrEqual(1.04);
      await finishMotion(page);
      await expect(dialog(page)).toHaveCSS('transform', 'none');
      const bounds = await dialog(page).boundingBox();
      expect(bounds.width).toBeCloseTo(resting.width, 1);
      expect(Math.abs(bounds.height - resting.height)).toBeLessThan(1);
      expect(bounds.x).toBeGreaterThanOrEqual(8);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(width - 8);
      expect(await dialog(page).evaluate(node => node.getAnimations().length)).toBe(0);
      expect(await requestCount(page)).toBe(1);
    });
  }
}

test('scroll cancels word entry without animating source marks or replaying entry when the source returns', async ({ page }) => {
  await mountWithMotion(page, { hold: true, autoRespond: false });
  await trigger(page).tap();
  await finishMotion(page);
  await holdMotion(page);
  await pickWord(page, 'apology').tap();
  await expect.poll(() => requestCount(page)).toBe(1);
  const beforeMotions = await sheetMotions(page);
  expect(beforeMotions.at(-1).state).toBe('paused');
  const mark = page.locator('[data-xenglish-active-word="apology"]').first();
  const before = await mark.boundingBox();
  await scrollPage(page, 64);
  await expect.poll(async () => (await sheetMotions(page)).at(-1).state).toBe('idle');
  const after = await mark.boundingBox();
  expect(before.y - after.y).toBeCloseTo(64, 0);
  await expect(mark).toHaveCSS('transform', 'none');
  await page.evaluate(() => window.__gm.respond(0));
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  await scrollPage(page, 950);
  await expect(dialog(page)).toBeHidden();
  await scrollPage(page, 0);
  await expect(dialog(page).locator('.entry-definition')).toBeVisible();
  expect((await sheetMotions(page)).length).toBe(beforeMotions.length);
  expect((await motionLog(page)).some(record => record.isTextTarget)).toBe(false);
  expect(await requestCount(page)).toBe(1);
});

test('reduced motion keeps controls, lookup and expandable aids usable with no animation or exit snapshot', async ({ page }) => {
  await mountWithMotion(page, {
    reducedMotion: 'reduce',
    responses: { gloss: { certainty: 'clear', chinese: '真诚的' } }
  });
  await launcher(page).tap();
  const usage = dialog(page).getByText('本机今日用量', { exact: true });
  await usage.tap();
  await expect(dialog(page).locator('[data-usage-summary]')).toBeVisible();
  await usage.press('Enter');
  await expect(dialog(page).locator('[data-usage-summary]')).toBeHidden();
  await expect(usage).toHaveAttribute('aria-expanded', 'false');
  await openSettings(page);
  await expect(page.getByLabel('API Key', { exact: true })).toBeVisible();
  await close(page);
  await openWord(page);
  await dialog(page).getByRole('button', { name: '查看中文', exact: true }).tap();
  await expect(dialog(page).getByText(DEFINITION.chinese, { exact: true })).toBeVisible();
  await dialog(page).getByRole('button', { name: '收起中文', exact: true }).tap();
  await expect(dialog(page).getByText(DEFINITION.chinese, { exact: true })).toBeHidden();
  await dialog(page).getByRole('button', { name: '查看 Sincere 的简短中文提示', exact: true }).tap();
  await expect(dialog(page).locator('.gloss-help')).toContainText('真诚的');
  await dialog(page).getByRole('button', { name: '收起词内提示', exact: true }).tap();
  await expect(dialog(page).locator('.gloss-help')).toBeHidden();
  expect(await motionLog(page)).toEqual([]);
  expect(await dialog(page).evaluate(node => node.getAnimations({ subtree: true }).length)).toBe(0);
  await close(page);
  await expect(page.locator('.motion-exit')).toHaveCount(0);
  expect((await requests(page)).map(call => call.input.task)).toEqual(['define', 'gloss']);
});

test('enabling reduced motion immediately settles an entering panel and removes a departing snapshot', async ({ page }) => {
  await mountWithMotion(page, { hold: true });
  await launcher(page).tap();
  expect((await sheetMotions(page)).at(-1).state).toBe('paused');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect.poll(async () => (await sheetMotions(page)).at(-1).state).toBe('idle');
  await expect(dialog(page)).toHaveCSS('transform', 'none');
  const count = (await motionLog(page)).length;
  await openSettings(page);
  await expect(page.getByLabel('API Key', { exact: true })).toBeVisible();
  expect((await motionLog(page)).length).toBe(count);
  await close(page);
  await expect(dialog(page)).toBeHidden();
  await expect(page.locator('.motion-exit')).toHaveCount(0);

  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await launcher(page).tap();
  await finishMotion(page);
  await holdMotion(page);
  await close(page);
  await expect(page.locator('.motion-exit')).toHaveCount(1);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(page.locator('.motion-exit')).toHaveCount(0);
  await expect(dialog(page)).toBeHidden();
  await expect(launcher(page)).toBeVisible();
});

test('translations, examples and one-level word aids animate both expansion and collapse without extra requests', async ({ page }) => {
  await mountWithMotion(page, { responses: { gloss: { certainty: 'clear', chinese: '真诚的' } } });
  await openWord(page);
  await settleMotion(page);
  const sheetCount = (await sheetMotions(page)).length;
  let expanded = (await motionsOfKind(page, 'expand')).length;
  let collapsed = (await motionsOfKind(page, 'collapse')).length;
  await dialog(page).getByRole('button', { name: '查看中文', exact: true }).tap();
  await expect(dialog(page).getByText(DEFINITION.chinese, { exact: true })).toBeVisible();
  expect((await motionsOfKind(page, 'expand')).length).toBeGreaterThan(expanded);
  await settleMotion(page);
  await dialog(page).getByRole('button', { name: '收起中文', exact: true }).tap();
  await expect(dialog(page).getByText(DEFINITION.chinese, { exact: true })).toBeHidden();
  expect((await motionsOfKind(page, 'collapse')).length).toBeGreaterThan(collapsed);
  await dialog(page).getByRole('button', { name: '换个语境', exact: true }).tap();
  await expect(dialog(page).locator('.example-text')).toHaveText(EXAMPLE.example);
  await settleMotion(page);
  expanded = (await motionsOfKind(page, 'expand')).length;
  await dialog(page).getByRole('button', { name: '查看例句中文', exact: true }).tap();
  await expect(dialog(page).getByText(EXAMPLE.chinese, { exact: true })).toBeVisible();
  expect((await motionsOfKind(page, 'expand')).length).toBeGreaterThan(expanded);
  await dialog(page).getByRole('button', { name: '收起例句中文', exact: true }).tap();
  await expect(dialog(page).getByText(EXAMPLE.chinese, { exact: true })).toBeHidden();
  await dialog(page).getByRole('button', { name: '查看 Sincere 的简短中文提示', exact: true }).tap();
  await expect(dialog(page).locator('.gloss-help')).toContainText('真诚的');
  await settleMotion(page);
  collapsed = (await motionsOfKind(page, 'collapse')).length;
  await dialog(page).getByRole('button', { name: '收起词内提示', exact: true }).tap();
  await expect(dialog(page).locator('.gloss-help')).toBeHidden();
  expect((await motionsOfKind(page, 'collapse')).length).toBeGreaterThan(collapsed);
  await expect(dialog(page).locator('.gloss-help .gloss-word')).toHaveCount(0);
  expect((await sheetMotions(page)).length).toBe(sheetCount);
  expect((await requests(page)).map(call => call.input.task)).toEqual(['define', 'example', 'gloss']);
});

test('pressing a disclosure holds its arrow row still and touch expansion rotates without a sideways jump', async ({ page }) => {
  // Multiple real touch flows and frame samples share this test budget. Keep
  // each assertion's timeout unchanged; loaded CI runners can exceed 20s total.
  test.setTimeout(40_000);
  await mountWithMotion(page);
  await launcher(page).tap();
  await settleMotion(page);
  const summary = dialog(page).getByText('本机今日用量', { exact: true });
  const before = await summary.boundingBox();
  const pageScroll = await page.evaluate(() => scrollY);
  // Keep a real press held long enough to expose an :active movement. A click
  // alone can miss the brief sideways nudge that was visible on an iPhone.
  await page.mouse.move(before.x + 6, before.y + before.height / 2);
  await page.mouse.down();
  const pressed = await summary.evaluate(async node => {
    const start = performance.now();
    const frames = [];
    do {
      await new Promise(resolve => requestAnimationFrame(resolve));
      const { x, y } = node.getBoundingClientRect();
      frames.push({ x, y });
    } while (performance.now() - start < 180);
    return frames;
  });
  await page.mouse.up();
  for (const frame of pressed) {
    expect(Math.abs(frame.x - before.x)).toBeLessThan(.3);
    expect(Math.abs(frame.y - before.y)).toBeLessThan(.3);
  }
  await expect(summary).toHaveAttribute('aria-expanded', 'true');
  await settleMotion(page);
  await summary.tap();
  await settleMotion(page);

  await summary.evaluate(node => {
    // Pause the browser's real transition after a real touch. Sample its own
    // timeline below; a loaded headless machine is not an iPhone FPS meter.
    node.getRootNode().addEventListener('click', () => {
      getComputedStyle(node, '::before').transform;
      window.__disclosureMotions = node.parentElement.getAnimations({ subtree: true });
      window.__disclosureMotions.forEach(animation => animation.pause());
    }, { once: true });
  });
  const collapsed = await summary.boundingBox();
  await page.touchscreen.tap(collapsed.x + 6, collapsed.y + collapsed.height / 2);
  expect(await summary.evaluate(node => window.__disclosureMotions.some(animation =>
    animation.effect.target === node && animation.effect.pseudoElement === '::before'
  ))).toBe(true);
  const frames = [];
  for (const fraction of [0, .05, .18, .35, .6, .85, 1]) {
    frames.push(await summary.evaluate(async (node, fraction) => {
      for (const animation of window.__disclosureMotions) {
        animation.currentTime = Number(animation.effect.getTiming().duration) * fraction;
      }
      await new Promise(resolve => requestAnimationFrame(resolve));
      const { x, y } = node.getBoundingClientRect();
      const icon = new DOMMatrixReadOnly(getComputedStyle(node, '::before').transform);
      return { x, y, angle: Math.atan2(icon.b, icon.a) * 180 / Math.PI };
    }, fraction));
  }
  expect(frames[0].angle).toBeCloseTo(0, 0);
  expect(frames.some(frame => frame.angle > 1 && frame.angle < 89)).toBe(true);
  expect(frames.at(-1).angle).toBeCloseTo(90, 0);
  for (let index = 1; index < frames.length; index += 1) {
    // The naturally sized sheet may grow upward; it must not bounce downward
    // or move the hit target sideways as the arrow turns.
    expect(Math.abs(frames[index].x - collapsed.x)).toBeLessThan(.3);
    expect(frames[index].y - frames[index - 1].y).toBeLessThan(.6);
    expect(frames[index].angle + .3).toBeGreaterThanOrEqual(frames[index - 1].angle);
  }
  await page.evaluate(() => window.__disclosureMotions.forEach(animation => animation.finish()));
  await expect(summary).toHaveAttribute('aria-expanded', 'true');
  await expect(dialog(page).locator('[data-usage-summary]')).toBeVisible();
  expect(await page.evaluate(() => scrollY)).toBe(pageScroll);
  expect(await requestCount(page)).toBe(0);
});

test('usage and direct recommendation reason expose reversible expansion without extra requests', async ({ page }) => {
  // Multiple real touch flows and frame samples share this test budget. Keep
  // each assertion's timeout unchanged; loaded CI runners can exceed 20s total.
  test.setTimeout(40_000);
  await mountWithMotion(page);
  await launcher(page).tap();
  await settleMotion(page);
  let expanded = (await motionsOfKind(page, 'expand')).length;
  let collapsed = (await motionsOfKind(page, 'collapse')).length;
  const summary = dialog(page).getByText('本机今日用量', { exact: true });
  await summary.tap();
  await expect(dialog(page).locator('[data-usage-summary]')).toBeVisible();
  await expect.poll(async () => (await motionsOfKind(page, 'expand')).length).toBeGreaterThan(expanded);
  await settleMotion(page);
  await expect(summary).toHaveCSS('transform', 'none');
  await summary.tap();
  await expect(dialog(page).locator('[data-usage-summary]')).toBeHidden();
  expect((await motionsOfKind(page, 'collapse')).length).toBeGreaterThan(collapsed);
  await close(page);
  await analyzeTweet(page);
  await termButton(page).tap();
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  await settleMotion(page);
  expanded = (await motionsOfKind(page, 'expand')).length;
  collapsed = (await motionsOfKind(page, 'collapse')).length;
  const more = dialog(page).getByText('为什么标记', { exact: true });
  await more.tap();
  await expect(dialog(page).locator('.word-reason .hint')).toBeVisible();
  expect((await motionsOfKind(page, 'expand')).length).toBeGreaterThan(expanded);
  await more.tap();
  await expect(dialog(page).locator('.word-reason .hint')).toBeHidden();
  expect((await motionsOfKind(page, 'collapse')).length).toBeGreaterThan(collapsed);
  expect(await requestCount(page)).toBe(2);
});

test('a deferred native details toggle cannot undo a quick open then close', async ({ page }) => {
  await mountWithMotion(page);
  await launcher(page).tap();
  await settleMotion(page);
  const summary = dialog(page).getByText('本机今日用量', { exact: true });
  await holdMotion(page);
  // Native details coalesces its toggle notification into a later task. Both
  // user intentions must survive that notification arriving during collapse.
  await summary.evaluate(node => { node.click(); node.click(); });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await finishMotion(page);
  await expect(summary).toHaveAttribute('aria-expanded', 'false');
  await expect(dialog(page).locator('[data-usage-summary]')).toBeHidden();
  expect(await summary.evaluate(node => node.parentElement.open)).toBe(false);
  await summary.tap();
  await expect(dialog(page).locator('[data-usage-summary]')).toBeVisible();
  await settleMotion(page);
  await expect(summary).toHaveAttribute('aria-expanded', 'true');
  expect(await requestCount(page)).toBe(0);
});

test('rapidly reopening a collapsing translation keeps the final requested state and removes temporary height styles', async ({ page }) => {
  await mountWithMotion(page);
  await openWord(page);
  await settleMotion(page);
  const chinese = dialog(page).getByText(DEFINITION.chinese, { exact: true });
  await holdMotion(page);
  await activate(dialog(page).getByRole('button', { name: '查看中文', exact: true }));
  await activate(dialog(page).getByRole('button', { name: '收起中文', exact: true }));
  expect((await motionsOfKind(page, 'collapse')).at(-1).state).toBe('paused');
  await activate(dialog(page).getByRole('button', { name: '查看中文', exact: true }));
  await finishMotion(page);
  await expect(chinese).toBeVisible();
  await expect(dialog(page).getByRole('button', { name: '收起中文', exact: true })).toHaveAttribute('aria-expanded', 'true');
  expect(await chinese.evaluate(node => ({ height: node.style.height, overflow: node.style.overflow, inert: node.inert }))).toEqual({ height: '', overflow: '', inert: false });
  await dialog(page).getByRole('button', { name: '收起中文', exact: true }).tap();
  await expect(chinese).toBeHidden();
  expect(await requestCount(page)).toBe(1);
});

test('reusing a collapsing word-aid slot cancels its old clear callback and ignores a late answer', async ({ page }) => {
  await mountWithMotion(page, { autoRespond: false });
  await trigger(page).tap();
  await pickWord(page, 'apology').tap();
  await expect.poll(() => requestCount(page)).toBe(1);
  await page.evaluate(() => window.__gm.respond(0));
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  await dialog(page).getByRole('button', { name: '查看 Sincere 的简短中文提示', exact: true }).tap();
  await expect.poll(() => requestCount(page)).toBe(2);
  await settleMotion(page);
  await holdMotion(page);
  await activate(dialog(page).getByRole('button', { name: '收起词内提示', exact: true }));
  expect((await motionsOfKind(page, 'collapse')).at(-1).state).toBe('paused');
  await activate(dialog(page).getByRole('button', { name: '查看 regret 的简短中文提示', exact: true }));
  await expect(dialog(page).locator('.gloss-help')).toContainText('regret · 查询中');
  expect(await requestCount(page)).toBe(2);
  await page.evaluate(() => window.__gm.respond(1, { certainty: 'clear', chinese: '过时的回答' }));
  await expect.poll(() => requestCount(page)).toBe(3);
  await expect(dialog(page).locator('.gloss-help')).toContainText('regret · 查询中');
  await expect(dialog(page).locator('.gloss-help')).not.toContainText('过时的回答');
  await page.evaluate(() => window.__gm.respond(2, { certainty: 'clear', chinese: '悔意' }));
  await expect(dialog(page).locator('.gloss-help')).toContainText('regret · 悔意');
  await finishMotion(page);
  const help = dialog(page).locator('.gloss-help');
  await expect(help).toHaveCount(1);
  await expect(help).toBeVisible();
  await expect(help).toContainText('regret · 悔意');
  await expect(help).not.toContainText('过时的回答');
  await expect(dialog(page).getByRole('button', { name: '查看 Sincere 的简短中文提示', exact: true })).toHaveAttribute('aria-pressed', 'false');
  await expect(dialog(page).getByRole('button', { name: '查看 regret 的简短中文提示', exact: true })).toHaveAttribute('aria-pressed', 'true');
  expect(await help.evaluate(node => node.inert)).toBe(false);
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  expect((await requests(page)).map(call => call.input.task)).toEqual(['define', 'gloss', 'gloss']);
});

test('close shows a noninteractive animated echo while retiring the real dialog and all sensitive inputs immediately', async ({ page }) => {
  await mountWithMotion(page);
  await launcher(page).tap();
  await openSettings(page);
  await expect(page.getByLabel('API Key', { exact: true })).toBeVisible();
  await settleMotion(page);
  await holdMotion(page);
  await activate(dialog(page).getByRole('button', { name: '关闭', exact: true }));
  await expect(dialog(page)).toBeHidden();
  await expect(page.getByLabel('API Key', { exact: true })).toHaveCount(0);
  const exit = page.locator('.motion-exit');
  await expect(exit).toHaveCount(1);
  await expect(exit).toHaveAttribute('aria-hidden', 'true');
  expect(await exit.evaluate(node => node.inert)).toBe(true);
  await expect(exit.locator('input, textarea, select, [role="dialog"]')).toHaveCount(0);
  expect(await exit.evaluate(node => node.textContent.includes('test-key') || node.innerHTML.includes('value="test-key"'))).toBe(false);
  const sample = await sampleMotion(page, 'exit', 0.5);
  expect(sample.opacity).toBeGreaterThan(0);
  expect(sample.opacity).toBeLessThan(1);
  expect(sample.transform).not.toBe('none');
  await finishMotion(page);
  await expect(exit).toHaveCount(0);
  await expect(launcher(page)).toBeVisible();
  expect(await requestCount(page)).toBe(0);
});

test('a new word cancels an old exit snapshot and old animation callbacks or responses cannot close or overwrite it', async ({ page }) => {
  await mountWithMotion(page, { autoRespond: false });
  await trigger(page).tap();
  await pickWord(page, 'apology').tap();
  await expect.poll(() => requestCount(page)).toBe(1);
  await settleMotion(page);
  await holdMotion(page);
  await activate(dialog(page).getByRole('button', { name: '关闭', exact: true }));
  await expect(dialog(page)).toBeHidden();
  await expect(page.locator('.motion-exit')).toHaveCount(1);
  await trigger(page).tap();
  await expect(page.locator('.motion-exit')).toHaveCount(0);
  await pickWord(page, 'contrition').tap();
  await expect(dialog(page).getByRole('heading', { name: 'contrition', exact: true })).toBeVisible();
  expect(await requestCount(page)).toBe(1);
  await page.evaluate(() => window.__gm.respond(0, { certainty: 'clear', sense: 'old', definition: 'Obsolete answer.', chinese: '旧结果' }));
  await expect.poll(() => requestCount(page)).toBe(2);
  await expect(dialog(page).getByRole('heading', { name: 'contrition', exact: true })).toBeVisible();
  await expect(dialog(page).getByText('Obsolete answer.', { exact: true })).toHaveCount(0);
  await page.evaluate(() => window.__gm.respond(1));
  await expect(dialog(page).getByRole('heading', { name: 'contrition', exact: true })).toBeVisible();
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  await finishMotion(page);
  await expect(dialog(page).getByRole('heading', { name: 'contrition', exact: true })).toBeVisible();
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  await expect(dialog(page).getByText('Obsolete answer.', { exact: true })).toHaveCount(0);
  expect((await motionLog(page)).every(record => ['idle', 'finished'].includes(record.state))).toBe(true);
  expect((await requests(page)).map(call => [call.input.task, call.input.term])).toEqual([['define', 'apology'], ['define', 'contrition']]);
});

test('continuous source lookup has content feedback without replaying the card or letting an older result replace the new word', async ({ page }) => {
  await mountWithMotion(page, { autoRespond: false });
  await trigger(page).tap();
  await pickWord(page, 'apology').tap();
  await expect.poll(() => requestCount(page)).toBe(1);
  await settleMotion(page);
  const sheetCount = (await sheetMotions(page)).length;
  const switchCount = (await motionsOfKind(page, 'switch')).length;
  await pickWord(page, 'contrition').tap();
  await expect(dialog(page).getByRole('heading', { name: 'contrition', exact: true })).toBeVisible();
  expect(await requestCount(page)).toBe(1);
  expect((await motionsOfKind(page, 'switch')).length).toBeGreaterThan(switchCount);
  expect((await sheetMotions(page)).length).toBe(sheetCount);
  await page.evaluate(() => window.__gm.respond(0, { certainty: 'clear', sense: 'old', definition: 'Obsolete answer.', chinese: '旧结果' }));
  await expect.poll(() => requestCount(page)).toBe(2);
  await expect(dialog(page).getByRole('heading', { name: 'contrition', exact: true })).toBeVisible();
  await expect(dialog(page).getByText('Obsolete answer.', { exact: true })).toHaveCount(0);
  expect((await sheetMotions(page)).length).toBe(sheetCount);
  await page.evaluate(() => window.__gm.respond(1));
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  await settleMotion(page);
  await expect(dialog(page).getByRole('heading', { name: 'contrition', exact: true })).toBeVisible();
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  await expect(dialog(page).getByText('Obsolete answer.', { exact: true })).toHaveCount(0);
  expect((await motionLog(page)).some(record => record.isTextTarget)).toBe(false);
  expect((await requests(page)).map(call => [call.input.task, call.input.term])).toEqual([['define', 'apology'], ['define', 'contrition']]);
});

test('browsers without Element.animate still open, close and toggle meanings without leaving a snapshot', async ({ page }) => {
  await mountWithMotion(page, { disable: true });
  await launcher(page).tap();
  await openSettings(page);
  await expect(page.getByLabel('API Key', { exact: true })).toBeVisible();
  await close(page);
  await openWord(page);
  await dialog(page).getByRole('button', { name: '查看中文', exact: true }).tap();
  await expect(dialog(page).getByText(DEFINITION.chinese, { exact: true })).toBeVisible();
  await dialog(page).getByRole('button', { name: '收起中文', exact: true }).tap();
  await expect(dialog(page).getByText(DEFINITION.chinese, { exact: true })).toBeHidden();
  await close(page);
  await expect(dialog(page)).toBeHidden();
  await expect(page.locator('.motion-exit')).toHaveCount(0);
  expect(await requestCount(page)).toBe(1);
});

test('changing selection mode and extending a phrase animate the controls while original-text targets stay still', async ({ page }) => {
  await mountWithMotion(page);
  await trigger(page).tap();
  await settleMotion(page);
  const sheetCount = (await sheetMotions(page)).length;
  const switchCount = (await motionsOfKind(page, 'switch')).length;
  await dialog(page).getByRole('button', { name: '选词组', exact: true }).tap();
  expect((await motionsOfKind(page, 'switch')).length).toBeGreaterThan(switchCount);
  const selection = dialog(page).locator('[data-picker-selection]');
  await expect(selection).toHaveText('还没有选词');
  const before = await pickWord(page, 'sop').boundingBox();
  await pickWord(page, 'sop').tap();
  await pickWord(page, 'critics').tap();
  await expect(selection).toHaveText('sop to his critics');
  expect(await selection.evaluate(node => window.__motionLog.filter(record => record.node === node && record.animation.id === 'xenglish-feedback').length)).toBeGreaterThanOrEqual(2);
  const after = await pickWord(page, 'sop').boundingBox();
  expect(after).toEqual(before);
  await expect(pickWord(page, 'sop')).toHaveCSS('transform', 'none');
  expect((await motionLog(page)).some(record => record.isTextTarget)).toBe(false);
  expect((await sheetMotions(page)).length).toBe(sheetCount);
  expect(await requestCount(page)).toBe(0);
  await dialog(page).getByRole('button', { name: '查看词义', exact: true }).tap();
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  expect((await requests(page)).map(call => [call.input.task, call.input.term])).toEqual([['define', 'sop to his critics']]);
});

test('loading, failure and retry feedback stop when work settles and never issue requests by themselves', async ({ page }) => {
  await mountWithMotion(page, { autoRespond: false });
  await trigger(page).tap();
  await dialog(page).getByRole('button', { name: '检查词汇', exact: true }).tap();
  await expect.poll(() => requestCount(page)).toBe(1);
  const pending = dialog(page).locator('.inline-status');
  await expect(pending).toHaveAttribute('data-loading', '');
  expect(await pending.evaluate(node => getComputedStyle(node, '::before').animationName)).toBe('xenglish-wait');
  await expect(dialog(page).getByRole('button', { name: '检查词汇', exact: true })).toBeDisabled();
  await page.evaluate(() => window.__gm.fail(0));
  await expect(pending).toContainText('连接失败');
  await expect(pending).not.toHaveAttribute('data-loading', '');
  await expect(dialog(page).locator('[data-loading]')).toHaveCount(0);
  expect((await motionsOfKind(page, 'error')).length).toBeGreaterThan(0);
  await settleMotion(page);
  expect(await requestCount(page)).toBe(1);
  await dialog(page).getByRole('button', { name: '重试', exact: true }).tap();
  await expect.poll(() => requestCount(page)).toBe(2);
  await expect(pending).toHaveAttribute('data-loading', '');
  await page.evaluate(() => window.__gm.respond(1));
  await expect(pending).toBeHidden();
  await expect(dialog(page).locator('[data-loading]')).toHaveCount(0);
  await settleMotion(page);
  await expect(dialog(page).locator('[data-picker-selection]')).toContainText('标出 2 处');
  expect((await requests(page)).map(call => call.input.task)).toEqual(['select', 'select']);
  expect((await motionLog(page)).some(record => record.isTextTarget)).toBe(false);
});

for (const colorScheme of ['light', 'dark']) {
  test(`${colorScheme} control glass stays in the word-card color family and settings fit a 320px viewport`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 844 });
    await page.emulateMedia({ colorScheme });
    await mountWithMotion(page, { reducedMotion: 'reduce' });
    await launcher(page).tap();
    const control = await dialog(page).evaluate(node => {
      const style = getComputedStyle(node);
      const accent = getComputedStyle(node.querySelector('.primary')).backgroundColor.match(/[\d.]+/g).map(Number);
      const glass = style.getPropertyValue('--glass-panel').trim().match(/[\d.]+/g).map(Number);
      const face = getComputedStyle(node, '::after');
      return { accent, glass, background: style.backgroundColor, face: face.display === 'none' ? 'rgba(0, 0, 0, 0)' : face.backgroundColor };
    });
    // Blue/purple channels exceed green, rejecting the old green control theme.
    expect(control.accent[2]).toBeGreaterThan(control.accent[1]);
    expect(control.glass[2]).toBeGreaterThanOrEqual(control.glass[1]);
    expect(control.background).toMatch(/^rgba\(/);
    await openSettings(page);
    await expect(page.getByLabel('API Key', { exact: true })).toBeVisible();
    const overflow = await dialog(page).evaluate(node => ({ width: node.clientWidth, content: node.scrollWidth }));
    expect(overflow.content).toBeLessThanOrEqual(overflow.width + 1);
    for (const label of ['标记偏好', 'API 地址', '模型', 'API Key']) {
      const field = page.getByLabel(label, { exact: true });
      await field.scrollIntoViewIfNeeded();
      const bounds = await field.boundingBox();
      expect(bounds.x).toBeGreaterThanOrEqual(0);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(320);
      expect(await field.evaluate(node => parseFloat(getComputedStyle(node).fontSize))).toBeGreaterThanOrEqual(16);
    }
    await close(page);
    await openWord(page);
    const wordGlass = await dialog(page).evaluate(node => {
      const face = getComputedStyle(node, '::after');
      return { background: getComputedStyle(node).backgroundColor, face: face.display === 'none' ? 'rgba(0, 0, 0, 0)' : face.backgroundColor };
    });
    const opacity = color => Number(color.match(/,\s*([\d.]+)\)$/)?.[1] ?? 1);
    // Read the composed material: the clear perimeter and reading face now
    // have separate paint layers; controls still shield more than word cards.
    const readingOpacity = surface => 1 - (1 - opacity(surface.background)) * (1 - opacity(surface.face));
    expect(readingOpacity(wordGlass)).toBeLessThan(readingOpacity(control));
  });
}

for (const reducedMotion of ['no-preference', 'reduce']) {
  test(`large-sheet button material preserves pending save feedback and retry (${reducedMotion})`, async ({ page }) => {
    await mountWithMotion(page, { reducedMotion });
    await launcher(page).tap();
    await openSettings(page);
    const save = dialog(page).getByRole('button', { name: '保存并返回', exact: true });
    await save.scrollIntoViewIfNeeded();
    const idleGradient = await save.evaluate(node => getComputedStyle(node).backgroundImage);
    await page.evaluate(() => {
      const original = window.GM.setValue;
      window.GM.setValue = async (key, value) => {
        if (key !== 'xenglish.config.v1') return original(key, value);
        await new Promise((resolve, reject) => { window.__rejectSave = reject; });
      };
    });
    for (let attempt = 0; attempt < 2; attempt++) {
      await save.tap();
      await expect(save).toBeDisabled();
      await expect(save).toHaveAttribute('aria-busy', 'true');
      const busy = await save.evaluate(node => {
        const style = getComputedStyle(node);
        return { gradient: style.backgroundImage, animation: style.animationName };
      });
      expect(busy.gradient, 'The pending-save sheen must remain distinct from the resting material').not.toBe(idleGradient);
      if (reducedMotion === 'reduce') expect(busy.animation).toBe('none');
      else expect(busy.animation).not.toBe('none');
      await page.evaluate(() => window.__rejectSave(new Error('simulated save failure')));
      await expect(save).toBeEnabled();
      await expect(save).toHaveAttribute('aria-busy', 'false');
      await expect(dialog(page).getByRole('alert')).toContainText('保存失败');
      expect(await save.evaluate(node => getComputedStyle(node).backgroundImage)).toBe(idleGradient);
    }
    expect(await requestCount(page)).toBe(0);
  });
}
