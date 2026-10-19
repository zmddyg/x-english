const { test, expect } = require('@playwright/test');
const { DEFINITION, EXAMPLE, mount, inject, dialog, selectText, requests, requestCount, close } = require('./helpers');

const glossWord = (page, term) => dialog(page).getByRole('button', { name: `查看 ${term} 的词义提示`, exact: true });
const help = page => dialog(page).locator('.gloss-help');
const response = chinese => ({ certainty: 'clear', chinese });
async function open(page, term = 'apology') {
  await selectText(page, term);
  await page.getByRole('button', { name: `查询选中的 ${term}`, exact: true }).tap();
}
async function respond(page, index, result) {
  await page.evaluate(({ index, result }) => window.__gm.respond(index, result), { index, result });
}
async function ready(page) {
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
}

test('definition words show English first and Chinese disclosure adds no requests', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await mount(page, { responses: { gloss: { ...response('真诚的；发自内心的'), definition: 'honest and genuinely felt', partOfSpeech: 'adjective' } } });
  await open(page);
  await ready(page);
  await expect(help(page)).toBeHidden();
  expect((await requests(page)).map(call => call.input.task)).toEqual(['define']);
  const styles = await glossWord(page, 'Sincere').evaluate(word => {
    const style = getComputedStyle(word);
    const parent = getComputedStyle(word.parentElement);
    return { font: style.fontSize, parentFont: parent.fontSize, line: style.lineHeight, parentLine: parent.lineHeight, background: style.backgroundColor, border: style.borderTopWidth, decoration: style.textDecorationLine, display: style.display };
  });
  expect(styles).toMatchObject({ font: styles.parentFont, line: styles.parentLine, background: 'rgba(0, 0, 0, 0)', border: '0px', decoration: 'none', display: 'inline' });
  await glossWord(page, 'Sincere').tap();
  await expect(help(page).locator('.gloss-help-meaning')).toHaveText('Sincere · honest and genuinely felt');
  await expect(help(page).locator('.gloss-help-meaning')).toHaveAttribute('lang', 'en');
  const chinese = help(page).locator('.gloss-help-chinese');
  await expect(chinese).toBeHidden();
  const toggle = help(page).locator('.gloss-chinese-toggle');
  await expect(toggle).toHaveText('');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  expect(await toggle.getAttribute('aria-controls')).toBe(await chinese.getAttribute('id'));
  const toggleBox = await toggle.boundingBox();
  expect(toggleBox.height).toBeGreaterThanOrEqual(44);
  expect(toggleBox.width).toBeGreaterThanOrEqual(44);
  const aidBox = await help(page).boundingBox();
  expect(aidBox.x).toBeGreaterThanOrEqual(0);
  expect(aidBox.x + aidBox.width).toBeLessThanOrEqual(320);
  const layout = await help(page).evaluate(node => {
    const text = node.querySelector('.gloss-help-text').getBoundingClientRect();
    const controls = node.querySelector('.gloss-controls').getBoundingClientRect();
    return { aidWidth: node.getBoundingClientRect().width, textWidth: text.width,
      textBottom: text.bottom, controlsTop: controls.top,
      order: [...node.querySelector('.gloss-help-text').children].map(child => child.className) };
  });
  expect(layout.textWidth).toBeCloseTo(layout.aidWidth, 0);
  expect(layout.controlsTop).toBeGreaterThanOrEqual(layout.textBottom);
  expect(layout.order.indexOf('gloss-metadata')).toBeLessThan(layout.order.indexOf('gloss-help-chinese'));
  const calls = await requestCount(page);
  await help(page).getByRole('button', { name: '查看 Sincere 的中文提示', exact: true }).tap();
  await expect(chinese).toBeVisible();
  await expect(chinese).toHaveText('真诚的；发自内心的');
  await expect(chinese).toHaveAttribute('lang', 'zh-CN');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await help(page).getByRole('button', { name: '收起 Sincere 的中文提示', exact: true }).tap();
  await expect(chinese).toBeHidden();
  expect(await requestCount(page)).toBe(calls);
  const mainTranslation = dialog(page).locator('.word-tools .translation-toggle');
  await expect(mainTranslation).toHaveText('');
  await mainTranslation.tap();
  const mainChinese = dialog(page).locator('#' + await mainTranslation.getAttribute('aria-controls'));
  await expect(mainChinese).toBeVisible();
  await expect(mainTranslation).toHaveAccessibleName('收起中文');
  await dialog(page).getByRole('button', { name: '换个语境', exact: true }).tap();
  const exampleTranslation = dialog(page).locator('.example .translation-toggle');
  await expect(exampleTranslation).toHaveText('');
  const afterExample = await requestCount(page);
  await exampleTranslation.tap();
  await expect(exampleTranslation).toHaveAccessibleName('收起例句中文');
  expect(await exampleTranslation.getAttribute('aria-controls')).not.toBe(await mainTranslation.getAttribute('aria-controls'));
  expect(await requestCount(page)).toBe(afterExample);
  await expect(dialog(page).getByRole('heading', { name: 'apology', exact: true })).toBeVisible();
  await ready(page);
  await expect(help(page).locator('.gloss-word')).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(1);
  const call = (await requests(page))[1].input;
  expect(call).toEqual({ task: 'gloss', context: DEFINITION.definition, term: 'Sincere', start: 0, end: 7,
    occurrence: { before: '', selected: 'Sincere', after: DEFINITION.definition.slice(7) } });
  expect(call).not.toHaveProperty('tweet');
});

test('example and definition share exactly one aid slot and use their own sentence context', async ({ page }) => {
  await mount(page, { responses: { gloss: response('精心安排的；复杂的') } });
  await open(page);
  await ready(page);
  await glossWord(page, 'Sincere').tap();
  await expect(help(page)).toContainText('Sincere');
  expect(await help(page).evaluate(node => node.previousElementSibling.className)).toBe('entry-definition');
  await dialog(page).getByRole('button', { name: '换个语境', exact: true }).tap();
  await expect(dialog(page).locator('.example-text')).toHaveText(EXAMPLE.example);
  expect((await requests(page)).map(call => call.input.task)).toEqual(['define', 'gloss', 'example']);
  await glossWord(page, 'elaborate').tap();
  await expect(help(page)).toContainText('elaborate · 精心安排的；复杂的');
  expect(await help(page).evaluate(node => node.previousElementSibling.className)).toBe('example-text');
  await expect(help(page)).toHaveCount(1);
  await expect(glossWord(page, 'Sincere')).toHaveAttribute('aria-pressed', 'false');
  await expect(glossWord(page, 'elaborate')).toHaveAttribute('aria-pressed', 'true');
  const call = (await requests(page)).at(-1).input;
  expect(call.context).toBe(EXAMPLE.example);
  expect(call.start).toBe(EXAMPLE.example.indexOf('elaborate'));
  expect(call.occurrence.before + call.term + call.occurrence.after).toBe(EXAMPLE.example);
  expect(call).not.toHaveProperty('tweet');
  await ready(page);
  await glossWord(page, 'Sincere').tap();
  await expect(help(page)).toContainText('Sincere');
  expect(await help(page).evaluate(node => node.previousElementSibling.className)).toBe('entry-definition');
  await expect(help(page)).toHaveCount(1);
  expect(await requestCount(page)).toBe(4);
});

test('late answers cannot overwrite a newer tapped word, and completed taps reuse the cache', async ({ page }) => {
  await mount(page, { autoRespond: false });
  await open(page);
  await expect.poll(() => requestCount(page)).toBe(1);
  await respond(page, 0, DEFINITION);
  await ready(page);
  await glossWord(page, 'Sincere').tap();
  await expect.poll(() => requestCount(page)).toBe(2);
  await glossWord(page, 'regret').tap();
  await expect(help(page)).toContainText('regret · 查询中');
  expect(await requestCount(page)).toBe(2);
  await respond(page, 1, response('真诚的'));
  await expect.poll(() => requestCount(page)).toBe(3);
  await expect(help(page)).toContainText('regret · 查询中');
  await expect(help(page)).not.toContainText('真诚的');
  await respond(page, 2, response('悔意'));
  await expect(help(page)).toContainText('regret · 悔意');
  await expect(help(page)).not.toContainText('真诚的');
  await glossWord(page, 'Sincere').tap();
  await expect(help(page)).toContainText('Sincere · 真诚的');
  expect(await requestCount(page)).toBe(3);
  await glossWord(page, 'Sincere').tap();
  await expect(help(page)).toContainText('Sincere · 真诚的');
  expect(await requestCount(page)).toBe(3);
});

test('closing a pending aid keeps late results hidden and preserves the main definition', async ({ page }) => {
  await mount(page, { autoRespond: false });
  await open(page);
  await expect.poll(() => requestCount(page)).toBe(1);
  await respond(page, 0, DEFINITION);
  await ready(page);
  await glossWord(page, 'Sincere').tap();
  await expect.poll(() => requestCount(page)).toBe(2);
  await dialog(page).getByRole('button', { name: '收起词内提示', exact: true }).tap();
  await respond(page, 1, response('真诚的'));
  await expect(help(page)).toBeHidden();
  await expect(glossWord(page, 'Sincere')).toHaveAttribute('aria-pressed', 'false');
  await ready(page);
  await glossWord(page, 'Sincere').tap();
  await expect(help(page)).toContainText('真诚的');
  expect(await requestCount(page)).toBe(2);
});

test('leaving the main word makes an old aid response unable to change the next card', async ({ page }) => {
  await mount(page, { autoRespond: false });
  await open(page);
  await expect.poll(() => requestCount(page)).toBe(1);
  await respond(page, 0, DEFINITION);
  await ready(page);
  await glossWord(page, 'Sincere').tap();
  await expect.poll(() => requestCount(page)).toBe(2);
  await close(page);
  await open(page, 'contrition');
  await expect(dialog(page).getByRole('heading', { name: 'contrition', exact: true })).toBeVisible();
  expect(await requestCount(page)).toBe(2);
  await respond(page, 1, response('旧词的提示'));
  await expect.poll(() => requestCount(page)).toBe(3);
  await expect(help(page)).toBeHidden();
  await expect(dialog(page).getByText('旧词的提示')).toHaveCount(0);
  await expect(dialog(page).getByRole('heading', { name: 'contrition', exact: true })).toBeVisible();
  await respond(page, 2, DEFINITION);
  await ready(page);
  await expect(help(page)).toBeHidden();
  await expect(dialog(page).getByText('旧词的提示')).toHaveCount(0);
  await expect(dialog(page).getByRole('heading', { name: 'contrition', exact: true })).toBeVisible();
});

test('failed aids retry only on request and uncertainty never displays an invented gloss', async ({ page }) => {
  await mount(page, { autoRespond: false });
  await open(page);
  await expect.poll(() => requestCount(page)).toBe(1);
  await respond(page, 0, DEFINITION);
  await ready(page);
  await glossWord(page, 'Sincere').tap();
  await expect.poll(() => requestCount(page)).toBe(2);
  await page.evaluate(() => window.__gm.fail(1));
  await expect(help(page)).toContainText('连接失败');
  await ready(page);
  expect(await requestCount(page)).toBe(2);
  await help(page).getByRole('button', { name: '重试', exact: true }).tap();
  await expect.poll(() => requestCount(page)).toBe(3);
  await respond(page, 2, { certainty: 'unknown', chinese: '肯定是虚构的词义' });
  await expect(help(page)).toContainText('仅凭这句话，暂时无法确定词义。');
  await expect(help(page)).not.toContainText('肯定是虚构的词义');
  await expect(help(page).getByRole('button', { name: '重试', exact: true })).toHaveCount(0);
  await expect(help(page).locator('.gloss-word')).toHaveCount(0);
  expect(await requestCount(page)).toBe(3);
});

test('repeated definition words pass exact occurrence offsets and malformed English-only aids can be retried', async ({ page }) => {
  const definition = 'To regret a remark without the deep regret of contrition.';
  await mount(page, { responses: { define: { ...DEFINITION, definition }, gloss: { certainty: 'clear', chinese: 'remorse' } } });
  await open(page);
  await expect(dialog(page).locator('.entry-definition')).toHaveText(definition);
  await glossWord(page, 'regret').last().tap();
  await expect(help(page)).toContainText('这次结果缺少必要内容');
  const call = (await requests(page)).at(-1).input;
  expect(call.start).toBe(definition.lastIndexOf('regret'));
  expect(call.end).toBe(call.start + 'regret'.length);
  expect(call.occurrence.before).toBe('To regret a remark without the deep ');
  await expect(help(page).getByRole('button', { name: '重试', exact: true })).toBeVisible();
});


test('Chinese-only cached aids stay immediately usable without an English upgrade request', async ({ page }) => {
  await mount(page, { responses: { gloss: response('真诚的') } });
  await open(page);
  await ready(page);
  await glossWord(page, 'Sincere').tap();
  await expect(help(page).locator('.gloss-help-meaning')).toHaveText('Sincere · 真诚的');
  await expect(help(page).locator('.gloss-help-meaning')).toHaveAttribute('lang', 'zh-CN');
  await expect(help(page)).toContainText('此条仅有中文提示');
  await expect(help(page).locator('.gloss-chinese-toggle')).toHaveCount(0);
  await help(page).getByRole('button', { name: '收起词内提示', exact: true }).tap();
  await glossWord(page, 'Sincere').tap();
  await expect(help(page).locator('.gloss-help-meaning')).toHaveText('Sincere · 真诚的');
  expect(await requestCount(page)).toBe(2);
});

test('complete fixed expressions highlight their exact words and save the complete occurrence without extra requests', async ({ page }) => {
  const definition = 'They take issue with the decision, then take issue with the delay.';
  const start = definition.lastIndexOf('take issue with');
  const expression = { term: 'take issue with', contextBefore: definition.slice(0, start), contextAfter: definition.slice(start + 15) };
  await mount(page, { responses: { define: { ...DEFINITION, definition }, gloss: {
    certainty: 'clear', chinese: '对……提出异议', definition: 'to disagree with something', partOfSpeech: 'verb', lemma: 'take', expression,
  } } });
  await open(page);
  await glossWord(page, 'issue').last().tap();
  await expect(help(page).locator('.gloss-help-term')).toHaveText('take issue with · ');
  await expect(dialog(page).locator('.gloss-expression-active')).toHaveText(['take', 'issue', 'with']);
  await expect(help(page).locator('.gloss-word')).toHaveCount(0);
  await help(page).getByRole('button', { name: '收藏词内查询的 take issue with', exact: true }).tap();
  await expect(help(page)).toContainText('已收藏');
  const saved = await page.evaluate(() => window.__gm.store()['xenglish.saved.v1'].entries[0]);
  expect(saved).toMatchObject({ term: 'take issue with', context: definition, start, end: start + 15 });
  expect(saved.lemma).toBeFalsy();
  await help(page).getByRole('button', { name: '收起词内提示', exact: true }).tap();
  await expect(dialog(page).locator('.gloss-expression-active')).toHaveCount(0);
  await glossWord(page, 'issue').last().tap();
  await expect(help(page).locator('.gloss-help-term')).toHaveText('take issue with · ');
  expect(await requestCount(page)).toBe(2);
  await page.reload();
  await inject(page);
  await open(page);
  await glossWord(page, 'issue').last().tap();
  await expect(help(page).locator('.gloss-help-term')).toHaveText('take issue with · ');
  await expect(help(page).getByRole('button', { name: '取消收藏词内查询的 take issue with', exact: true })).toHaveAttribute('aria-pressed', 'true');
  expect(await requestCount(page)).toBe(0);
});

for (const bad of ['other occurrence', 'excludes click', 'partial word', 'too long']) {
  test(`invalid expression ${bad} never attaches phrase meaning to a word`, async ({ page }) => {
    const definition = 'They take issue with the decision, then take issue with the delay.';
    const term = bad === 'partial word' ? 'ake issue with' : bad === 'too long' ? 'take '.repeat(31) : 'take issue with';
    const start = bad === 'other occurrence' ? definition.indexOf('take') : bad === 'partial word' ? definition.lastIndexOf('take') + 1 : definition.lastIndexOf('take');
    const expression = { term, contextBefore: definition.slice(0, start), contextAfter: definition.slice(start + term.length) };
    await mount(page, { responses: { define: { ...DEFINITION, definition }, gloss: {
      certainty: 'clear', chinese: '词组义不得套给单词', definition: 'phrase meaning', expression,
    } } });
    await open(page);
    await glossWord(page, bad === 'excludes click' ? 'delay' : 'issue').last().tap();
    await expect(help(page)).toContainText('暂时无法确定词义');
    await expect(help(page)).not.toContainText('phrase meaning');
    await expect(dialog(page).locator('.gloss-expression-active')).toHaveCount(0);
  });
}
