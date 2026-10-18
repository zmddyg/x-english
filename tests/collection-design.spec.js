const { test, expect } = require('@playwright/test');
const {
  SENTENCE, DEFINITION, EXAMPLE, mount, dialog, launcherMenu,
  selectText, requestCount, close
} = require('./helpers');

const SAVED_KEY = 'xenglish.saved.v1';
const row = (page, term) => dialog(page).getByRole('button', { name: `查看收藏 ${term}`, exact: true });
const action = (page, name) => dialog(page).getByRole('button', { name, exact: true });
const settle = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
const network = page => page.evaluate(() => ({ inference: window.__gm.requests.length, dictionary: window.__gm.dictionaryRequests.length }));

function record(index = 0, extra = {}) {
  const term = index ? `expression${index}` : 'contrition';
  const context = index ? `The field report uses ${term} in a different context, giving the reader a useful example.` : SENTENCE;
  const start = context.indexOf(term);
  return { id: `design-record-${index}`, term, context, start, end: start + term.length,
    source: { url: `https://x.com/alex/status/${1001 + index}`, title: 'A reading context', site: 'x' },
    definition: { ...DEFINITION, chineseNote: '', phonetic: '', partOfSpeech: 'noun' },
    example: EXAMPLE, note: '', mastered: false, createdAt: 1700000000000 - index * 1000,
    updatedAt: 1700000000000 - index * 1000, ...extra };
}

async function openLibrary(page, entries = [record()], options = {}) {
  await mount(page, { ...options, beforeInject: async current => {
    await current.evaluate(async ({ key, entries }) => window.GM.setValue(key, { version: 1, entries }), { key: SAVED_KEY, entries });
    if (options.beforeInject) await options.beforeInject(current);
  } });
  await launcherMenu(page).tap();
  await page.getByRole('menuitem', { name: '收藏', exact: true }).tap();
  await expect(dialog(page).getByRole('heading', { name: '收藏', exact: true })).toBeVisible();
  await expect(dialog(page).getByLabel('搜索收藏', { exact: true })).toBeVisible();
}

async function assertContained(page) {
  const dimensions = await dialog(page).evaluate(node => {
    const box = node.getBoundingClientRect();
    const body = node.querySelector('.body');
    const close = node.querySelector('.close');
    return { left: box.left, right: box.right, top: box.top, bottom: box.bottom,
      width: innerWidth, height: innerHeight,
      overflow: Math.max(node.scrollWidth - node.clientWidth, body.scrollWidth - body.clientWidth),
      contentHeight: body.clientHeight,
      close: close ? { top: close.getBoundingClientRect().top, bottom: close.getBoundingClientRect().bottom } : null };
  });
  expect(dimensions.left).toBeGreaterThanOrEqual(-1);
  expect(dimensions.right).toBeLessThanOrEqual(dimensions.width + 1);
  expect(dimensions.top).toBeGreaterThanOrEqual(-1);
  expect(dimensions.bottom).toBeLessThanOrEqual(dimensions.height + 1);
  expect(dimensions.overflow).toBeLessThanOrEqual(1);
  expect(dimensions.contentHeight).toBeGreaterThanOrEqual(44);
  const button = action(page, '关闭');
  await expect(button).toBeInViewport();
  const bounds = await button.boundingBox();
  expect(bounds.width).toBeGreaterThanOrEqual(44);
  expect(bounds.height).toBeGreaterThanOrEqual(44);
}

for (const variant of [{ width: 390, height: 844, theme: 'light' }, { width: 320, height: 480, theme: 'dark' }]) {
  test(`${variant.width}px ${variant.theme} collection keeps long content and bottom actions reachable`, async ({ page }) => {
    await page.setViewportSize({ width: variant.width, height: variant.height });
    await page.emulateMedia({ colorScheme: variant.theme, reducedMotion: 'reduce' });
    const long = record(1, { term: 'an unexpectedly lengthy expression worth remembering',
      context: 'We found an unexpectedly lengthy expression worth remembering in this report. '.repeat(5),
      start: 9, end: 9 + 'an unexpectedly lengthy expression worth remembering'.length,
      note: 'This is a longer note that should wrap inside the available space. '.repeat(6) });
    await openLibrary(page, [record(), long]);
    await assertContained(page);
    for (const name of ['导出备份', '导入备份']) {
      await action(page, name).scrollIntoViewIfNeeded();
      await expect(action(page, name)).toBeInViewport();
      const bounds = await action(page, name).boundingBox();
      expect(bounds.width).toBeGreaterThanOrEqual(44);
      expect(bounds.height).toBeGreaterThanOrEqual(44);
    }
    await row(page, long.term).tap();
    await expect(dialog(page).getByRole('heading', { name: long.term, exact: true })).toBeVisible();
    await assertContained(page);
    for (const name of ['保存笔记', '标记熟悉', '移除收藏']) {
      await action(page, name).scrollIntoViewIfNeeded();
      await expect(action(page, name)).toBeInViewport();
      const bounds = await action(page, name).boundingBox();
      expect(bounds.width).toBeGreaterThanOrEqual(44);
      expect(bounds.height).toBeGreaterThanOrEqual(44);
    }
    await assertContained(page);
    await close(page);
    await expect(dialog(page)).toBeHidden();
    expect(await page.evaluate(() => document.body.inert)).toBe(false);
    expect(await network(page)).toEqual({ inference: 0, dictionary: 0 });
  });
}

test('returning from a saved use preserves search, filter, scroll position and originating focus without requests', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const entries = Array.from({ length: 25 }, (_, index) => record(index + 1, { mastered: index % 5 === 0 }));
  await openLibrary(page, entries);
  await dialog(page).getByLabel('搜索收藏', { exact: true }).fill('field');
  await dialog(page).getByLabel('收藏状态', { exact: true }).selectOption('learning');
  await expect(dialog(page).locator('.saved-row-main')).toHaveCount(20);
  await dialog(page).locator('.body').evaluate(node => { node.scrollTop = 500; });
  await settle(page);
  const origin = await dialog(page).locator('.body').evaluate(body => {
    const bounds = body.getBoundingClientRect();
    const target = [...body.querySelectorAll('.saved-row-main')].find(node => {
      const box = node.getBoundingClientRect();
      return box.top >= bounds.top + 10 && box.bottom < bounds.bottom - 10;
    });
    return { scroll: body.scrollTop, label: target?.getAttribute('aria-label') };
  });
  expect(origin.label).toBeTruthy();
  await dialog(page).getByRole('button', { name: origin.label, exact: true }).tap();
  await action(page, '返回收藏').tap();
  await expect(dialog(page).getByLabel('搜索收藏', { exact: true })).toHaveValue('field');
  await expect(dialog(page).getByLabel('收藏状态', { exact: true })).toHaveValue('learning');
  await expect.poll(() => dialog(page).locator('.body').evaluate(body => body.scrollTop)).toBeCloseTo(origin.scroll, 0);
  await expect(dialog(page).getByRole('button', { name: origin.label, exact: true })).toBeFocused();
  expect(await network(page)).toEqual({ inference: 0, dictionary: 0 });
});

test('recall conceals definitions, examples and personal translation notes until reveal, including after returning', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const original = record(0, { note: 'SECRET-NOTE: 真诚悔意，而非普通的道歉。' });
  await openLibrary(page, [original]);
  await action(page, '回想模式').tap();
  await expect(row(page, original.term)).not.toContainText(original.definition.chinese);
  await row(page, original.term).tap();
  await expect(dialog(page).getByText(SENTENCE, { exact: true })).toBeVisible();
  const concealed = async () => {
    await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeHidden();
    await expect(dialog(page).getByText(DEFINITION.chinese, { exact: true })).toBeHidden();
    await expect(dialog(page).getByText(EXAMPLE.example, { exact: true })).toBeHidden();
    await expect(dialog(page).getByLabel('我的笔记', { exact: true })).toBeHidden();
  };
  await concealed();
  await action(page, '显示释义').tap();
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  await expect(dialog(page).getByLabel('我的笔记', { exact: true })).toHaveValue(original.note);
  await expect(dialog(page).getByLabel('我的笔记', { exact: true })).toBeVisible();
  await action(page, '返回收藏').tap();
  await row(page, original.term).tap();
  await concealed();
  expect(await network(page)).toEqual({ inference: 0, dictionary: 0 });
});

test('reduced motion and increased contrast leave collection controls readable and no running transitions', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce', contrast: 'more' });
  await openLibrary(page, [record()]);
  await action(page, '回想模式').tap();
  await row(page, 'contrition').tap();
  await action(page, '显示释义').tap();
  await action(page, '返回收藏').tap();
  await settle(page);
  const state = await dialog(page).evaluate(node => {
    const style = getComputedStyle(node);
    return { running: node.getAnimations({ subtree: true }).filter(animation => animation.playState === 'running').length,
      backdrop: style.backdropFilter || style.webkitBackdropFilter || 'none',
      color: style.color, background: style.backgroundColor };
  });
  expect(state.running).toBe(0);
  expect(state.backdrop).toBe('none');
  expect(state.color).not.toBe(state.background);
  await dialog(page).getByLabel('搜索收藏', { exact: true }).focus();
  await expect(dialog(page).getByLabel('搜索收藏', { exact: true })).toBeFocused();
  await close(page);
  await expect(page.locator('#xenglish-root .motion-exit')).toHaveCount(0);
  expect(await network(page)).toEqual({ inference: 0, dictionary: 0 });
});

test('quick detail and back reversals keep only the current view and cannot leave a ghost modal', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await openLibrary(page, [record(), record(1)]);
  // Force only skips Playwright's wait for transforms to stop. The input is
  // still a browser touch, deliberately interrupting the production motion.
  for (const term of ['contrition', 'expression1', 'contrition']) {
    await row(page, term).tap({ force: true });
    await expect(dialog(page).getByRole('heading', { name: term, exact: true })).toBeVisible();
    await expect(dialog(page).locator('.saved-detail')).toHaveCount(1);
    await expect(dialog(page).locator('.saved-library')).toHaveCount(0);
    await action(page, '返回收藏').tap({ force: true });
    await expect(dialog(page).getByLabel('搜索收藏', { exact: true })).toBeVisible();
  }
  await row(page, 'expression1').tap({ force: true });
  await action(page, '关闭').tap({ force: true });
  await expect(dialog(page)).toBeHidden();
  await expect(page.locator('#xenglish-root .motion-exit')).toHaveCount(0);
  expect(await page.evaluate(() => document.body.inert)).toBe(false);
  await launcherMenu(page).tap();
  await page.getByRole('menuitem', { name: '收藏', exact: true }).tap();
  await expect(dialog(page).locator('.saved-library')).toHaveCount(1);
  await expect(dialog(page).locator('.saved-detail')).toHaveCount(0);
  expect(await network(page)).toEqual({ inference: 0, dictionary: 0 });
});

test('a delayed local return keeps the current surface sized and closing prevents a stale collection reopening', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openLibrary(page, [record()]);
  await row(page, 'contrition').tap();
  await expect(dialog(page).getByLabel('我的笔记', { exact: true })).toBeVisible();
  const before = await dialog(page).boundingBox();
  await page.evaluate(key => {
    const read = window.GM.getValue.bind(window.GM);
    window.GM.getValue = (name, fallback) => {
      if (name !== key) return read(name, fallback);
      return new Promise(resolve => {
        window.__finishCollectionRead = async () => {
          window.GM.getValue = read;
          resolve(await read(name, fallback));
        };
      });
    };
  }, SAVED_KEY);
  await action(page, '返回收藏').tap();
  await expect.poll(() => page.evaluate(() => typeof window.__finishCollectionRead)).toBe('function');
  // The retained layout is synchronous. Do not wait for a throttled background
  // WebKit animation frame while the deliberately unresolved storage clock runs.
  const pending = await dialog(page).boundingBox();
  expect(Math.abs(pending.height - before.height)).toBeLessThanOrEqual(1.5);
  await expect(action(page, '关闭')).toBeEnabled();
  await close(page);
  await page.evaluate(() => window.__finishCollectionRead());
  await settle(page);
  await expect(dialog(page)).toBeHidden();
  expect(await page.evaluate(() => document.body.inert)).toBe(false);
  await launcherMenu(page).tap();
  await page.getByRole('menuitem', { name: '收藏', exact: true }).tap();
  await expect(row(page, 'contrition')).toBeVisible();
  expect(await network(page)).toEqual({ inference: 0, dictionary: 0 });
});

test('saving with production motion animates feedback without moving or resizing the anchored word card', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await mount(page);
  await selectText(page, 'contrition');
  await page.getByRole('button', { name: '查询选中的 contrition', exact: true }).tap();
  await expect(dialog(page).locator('.entry-definition')).toBeVisible();
  await expect(action(page, '收藏这个用法')).toBeEnabled();
  await expect(dialog(page).locator('.word-phonetic')).toBeVisible();
  await dialog(page).evaluate(async node => {
    await Promise.allSettled(node.getAnimations({ subtree: true }).map(animation => animation.finished));
    // WebKit can report a finished animation before its final compositor frame
    // and disclosure cleanup are painted. Isolate saving from card entrance.
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  await expect.poll(() => dialog(page).evaluate(node => getComputedStyle(node).transform)).toBe('none');
  const beforeRequests = await network(page);
  await dialog(page).evaluate(node => {
    window.__collectionGeometry = [];
    window.__collectionGeometryDone = false;
    function frame() {
      const box = node.getBoundingClientRect();
      window.__collectionGeometry.push({ x: box.x, y: box.y, width: box.width, height: box.height,
        pageY: scrollY, transform: getComputedStyle(node).transform });
      if (!window.__collectionGeometryDone) requestAnimationFrame(frame);
    }
    frame();
  });
  await action(page, '收藏这个用法').tap();
  await expect(action(page, '取消收藏这个用法')).toHaveAttribute('aria-pressed', 'true');
  await page.waitForTimeout(720);
  const frames = await dialog(page).evaluate(node => {
    window.__collectionGeometryDone = true;
    const box = node.getBoundingClientRect();
    window.__collectionGeometry.push({ x: box.x, y: box.y, width: box.width, height: box.height,
      pageY: scrollY, transform: getComputedStyle(node).transform });
    return window.__collectionGeometry;
  });
  // A slow CI compositor may deliver few intermediate frames. Verify all
  // rendered samples plus both endpoints without asserting a device FPS.
  expect(frames.length).toBeGreaterThanOrEqual(2);
  for (const axis of ['x', 'y', 'width', 'height']) {
    const values = frames.map(frame => frame[axis]);
    expect(Math.max(...values) - Math.min(...values), `${axis} during bookmark feedback: ${JSON.stringify([frames[0], frames.at(-1)])}`).toBeLessThanOrEqual(1.5);
  }
  expect(await network(page)).toEqual(beforeRequests);
  expect(await requestCount(page)).toBe(1);
});

test('an empty search keeps recovery and backup actions available without replacing saved data', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 480 });
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await openLibrary(page, [record()]);
  const search = dialog(page).getByLabel('搜索收藏', { exact: true });
  await search.fill('absent-unrelated-expression');
  await expect(dialog(page).locator('.saved-row-main')).toHaveCount(0);
  await expect(dialog(page).getByText('没有找到匹配的收藏', { exact: true })).toBeVisible();
  await assertContained(page);
  await action(page, '导出备份').scrollIntoViewIfNeeded();
  await expect(action(page, '导出备份')).toBeEnabled();
  await expect(action(page, '导出备份')).toBeInViewport();
  await search.fill('');
  await expect(row(page, 'contrition')).toHaveCount(1);
  expect(await page.evaluate(key => window.__gm.store()[key].entries.length, SAVED_KEY)).toBe(1);
  expect(await network(page)).toEqual({ inference: 0, dictionary: 0 });
});


test('dirty notes return only after durable save and preserve input on failure', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openLibrary(page, [record()], { beforeInject: current => current.evaluate(() => {
    const write = GM.setValue;
    window.__allowNoteReturnWrite = false;
    GM.setValue = (key, value) => key === 'xenglish.saved.v1' && !window.__allowNoteReturnWrite
      ? Promise.reject(new Error('fixture write failure')) : write(key, value);
  }) });
  await row(page, 'contrition').click();
  const note = dialog(page).getByLabel('我的笔记', { exact: true });
  await note.fill('Keep this distinction.');
  const back = action(page, '保存笔记并返回');
  await back.click();
  await expect(dialog(page).getByRole('heading', { name: 'contrition', exact: true })).toBeVisible();
  await expect(note).toHaveValue('Keep this distinction.');
  await expect(back).toBeEnabled();
  await expect(dialog(page).locator('.saved-feedback')).toHaveAttribute('role', 'alert');
  await page.evaluate(() => { window.__allowNoteReturnWrite = true; });
  await back.click();
  await expect(dialog(page).getByRole('heading', { name: '收藏', exact: true })).toBeVisible();
  await row(page, 'contrition').click();
  await expect(note).toHaveValue('Keep this distinction.');
  await expect(action(page, '返回收藏')).toBeVisible();
  expect(await network(page)).toEqual({ inference: 0, dictionary: 0 });
});

test('narrow library keeps its toolbar on one row and search Enter respects composition', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openLibrary(page, [record(), record(1)]);
  const toolbar = dialog(page).locator('.saved-toolbar');
  await dialog(page).getByLabel('收藏状态', { exact: true }).selectOption('mastered');
  const dimensions = await toolbar.evaluate(node => ({
    width: node.clientWidth, scrollWidth: node.scrollWidth,
    boxes: [...node.children].map(child => {
      const box = child.getBoundingClientRect(); return { top: box.top, height: box.height, width: box.width };
    })
  }));
  expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.width);
  expect(Math.max(...dimensions.boxes.map(box => box.top)) - Math.min(...dimensions.boxes.map(box => box.top))).toBeLessThan(1);
  for (const box of dimensions.boxes) expect(box.height).toBeGreaterThanOrEqual(44);
  expect(dimensions.boxes[0].width).toBeGreaterThanOrEqual(86);
  await dialog(page).getByLabel('收藏状态', { exact: true }).selectOption('all');
  const search = dialog(page).getByLabel('搜索收藏', { exact: true });
  await expect(search).toHaveAttribute('enterkeyhint', 'search');
  await search.fill('contrition');
  await search.dispatchEvent('keydown', { key: 'Enter', isComposing: true });
  expect(await search.evaluate(node => node.getRootNode().activeElement === node)).toBe(true);
  await search.dispatchEvent('keydown', { key: 'Enter', keyCode: 229 });
  expect(await search.evaluate(node => node.getRootNode().activeElement === node)).toBe(true);
  await search.press('Enter');
  expect(await search.evaluate(node => node.getRootNode().activeElement === node)).toBe(false);
  await expect(dialog(page).locator('.saved-row-main')).toHaveCount(1);
  await expect(row(page, 'contrition')).toBeVisible();
  expect(await network(page)).toEqual({ inference: 0, dictionary: 0 });
});
