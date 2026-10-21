const { test, expect } = require('@playwright/test');
const { mount, dialog, launcher, close, selectText, enterPicking, analyzeTweet, termButton, pickWord, requestCount, DEFINITION, SELECTION, openHome } = require('./helpers');

async function lookup(page, term = 'contrition') {
  await selectText(page, term);
  await page.getByRole('button', { name: `查询选中的 ${term}`, exact: true }).tap();
  await expect(dialog(page).locator('.entry-definition')).toBeVisible();
}
const near = (a, b, label) => expect(Math.abs(a - b), label).toBeLessThanOrEqual(1);

for (const width of [320, 390]) {
  test(`${width}px word text shares one leading edge and metadata shares an actual baseline`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await mount(page, { responses: { define: { ...DEFINITION, phonetic: '/kənˈtrɪʃən/', partOfSpeech: 'noun' } } });
    await lookup(page);
    await expect(dialog(page).locator('.word-phonetic')).toBeVisible();
    const result = await dialog(page).evaluate(panel => {
      const left = selector => panel.querySelector(selector).getBoundingClientRect().left;
      const baselines = ['.word-dialect', '.word-phonetic', '.word-pos'].map(selector => {
        const marker = document.createElement('span');
        marker.style.cssText = 'display:inline-block;width:0;height:0;padding:0;margin:0;vertical-align:baseline;';
        panel.querySelector(selector).append(marker);
        const top = marker.getBoundingClientRect().top; marker.remove(); return top;
      });
      return { title: left('h2'), metadata: left('.word-metadata'), definition: left('.entry-definition'), actions: left('.word-tools'), baselines,
        overflow: panel.querySelector('.body').scrollWidth - panel.querySelector('.body').clientWidth };
    });
    for (const key of ['metadata', 'definition', 'actions']) near(result[key], result.title, key);
    for (const baseline of result.baselines) near(baseline, result.baselines[0], 'dialect / IPA / POS baseline');
    expect(result.overflow).toBeLessThanOrEqual(1);
    await expect(dialog(page).getByText('点原文可继续查词', { exact: true })).toHaveCount(0);
    await expect(dialog(page).getByRole('button', { name: '更多', exact: true })).toHaveCount(0);
    await expect(dialog(page).getByRole('button', { name: '自由选词', exact: true })).toHaveCount(0);
    await expect(dialog(page).getByRole('button', { name: '设置', exact: true })).toBeVisible();
    expect(await requestCount(page)).toBe(1);
    await close(page);
    await lookup(page, 'less like contrition than a sop to his critics');
    const header = await dialog(page).evaluate(panel => {
      const h = panel.querySelector('h2'); const range = document.createRange(); range.selectNodeContents(h);
      return { text: [...range.getClientRects()].map(r => ({ left: r.left, right: r.right })),
        controls: [...panel.querySelectorAll('.header button')].filter(n => !n.hidden).map(n => {
          const r = n.getBoundingClientRect(); return { left: r.left, right: r.right, width: r.width, height: r.height };
        }), viewport: innerWidth };
    });
    expect(header.controls).toHaveLength(3);
    for (const control of header.controls) { expect(control.width).toBeGreaterThanOrEqual(44); expect(control.height).toBeGreaterThanOrEqual(44); expect(control.right).toBeLessThanOrEqual(width); }
    for (const line of header.text) { expect(line.left).toBeGreaterThanOrEqual(0); expect(line.right).toBeLessThanOrEqual(header.controls[0].left + 1); }
    for (let index = 1; index < header.controls.length; index++) {
      expect(header.controls[index - 1].right).toBeLessThanOrEqual(header.controls[index].left);
    }
  });

  test(`${width}px settings groups, labels and controls remain aligned with regular-weight values`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await mount(page); await openHome(page);
    await dialog(page).getByRole('button', { name: '设置', exact: true }).tap();
    await page.getByLabel('API Key', { exact: true }).waitFor();
    const layout = await dialog(page).evaluate(panel => {
      const titleLeft = panel.querySelector('h2').getBoundingClientRect().left;
      const groups = [...panel.querySelectorAll('.control-group')].map(group => {
        const heading = group.querySelector('h3'); const groupRect = group.getBoundingClientRect();
        return { left: groupRect.left, right: groupRect.right, headingLeft: heading.getBoundingClientRect().left,
          fields: [...group.querySelectorAll('.field')].map(label => {
            const input = label.querySelector('input,select'); const range = document.createRange(); range.selectNodeContents(label.firstChild);
            const style = getComputedStyle(input);
            return { labelLeft: range.getBoundingClientRect().left, inputLeft: input.getBoundingClientRect().left, inputRight: input.getBoundingClientRect().right,
              fontSize: parseFloat(style.fontSize), weight: Number(style.fontWeight), labelWeight: Number(getComputedStyle(label).fontWeight) };
          }) };
      });
      return { titleLeft, groups, overflow: panel.scrollWidth - panel.clientWidth };
    });
    for (const group of layout.groups) {
      near(group.left, layout.titleLeft, 'panel title / section edge');
      expect(group.right).toBeLessThanOrEqual(width);
      for (const field of group.fields) {
        near(field.labelLeft, group.headingLeft, 'section heading / label');
        near(field.inputLeft, group.headingLeft, 'section heading / input');
        expect(field.inputRight).toBeLessThan(group.right);
        expect(field.fontSize).toBeGreaterThanOrEqual(16);
        expect(field.weight).toBeLessThan(field.labelWeight);
      }
    }
    expect(layout.overflow).toBeLessThanOrEqual(1);
    await expect(dialog(page).getByText('如何筛选', { exact: true })).toHaveCount(0);
    expect(await requestCount(page)).toBe(0);
  });
}

test('direct settings and phrase actions preserve context without a menu or new model request', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' }); await mount(page); await lookup(page);
  await dialog(page).getByRole('button', { name: '设置', exact: true }).tap();
  await expect(page.getByLabel('API Key', { exact: true })).toBeVisible();
  expect(await requestCount(page)).toBe(1);
  await close(page); await lookup(page);
  await dialog(page).getByRole('button', { name: '选词组', exact: true }).tap();
  await expect(dialog(page)).toHaveClass(/inline-mode/);
  await expect(dialog(page).locator('[data-picker-selection]')).toHaveText('contrition');
  await expect(dialog(page).getByRole('button', { name: '查看词义', exact: true })).toBeEnabled();
  expect(await requestCount(page)).toBe(1);
});

test('recommended words expose a reason through more learning actions and manual lookup still has none', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' }); await mount(page);
  await analyzeTweet(page); await termButton(page).tap();
  const reason = dialog(page).getByText(SELECTION.items[0].reason, { exact: true });
  const toggle = dialog(page).getByRole('button', { name: '更多学习操作', exact: true });
  await expect(reason).toBeHidden(); await toggle.tap(); await expect(reason).toBeVisible();
  await toggle.tap(); await expect(reason).toBeHidden();
  expect(await requestCount(page)).toBe(2);
  await close(page); await lookup(page, 'apology');
  await expect(dialog(page).getByText('为什么标记', { exact: true })).toHaveCount(0);
});

test('paused home has a truthful status instead of a permanent started badge or reading promise', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' }); await mount(page); await openHome(page);
  await expect(dialog(page).locator('[data-detection-hint]')).toContainText('自动标记已暂停');
  await expect(dialog(page).locator('[data-detection-hint]')).not.toContainText('秒后筛选');
  await expect(dialog(page).getByText('已启动', { exact: true })).toHaveCount(0);
  await expect(dialog(page).getByText('跟着好奇心读下去。', { exact: true })).toHaveCount(0);
  await expect(dialog(page).getByRole('button', { name: '恢复自动标记', exact: true })).toBeVisible();
  expect(await requestCount(page)).toBe(0);
});
