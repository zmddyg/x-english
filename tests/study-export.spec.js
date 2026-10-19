const { test, expect } = require('@playwright/test');
const { mount, dialog, openLauncherMenu, DEFINITION, requestCount } = require('./helpers');

test('filtered study downloads retain trusted local IPA while JSON remains a full backup', async ({ page }) => {
  const now = Date.now();
  const records = ['a', 'b', 'c'].map((id, index) => {
    const context = `This is contrition context ${index}.`;
    return { id, term: 'contrition', context, start: 8, end: 18,
      source: { site: 'x', url: 'https://x.com/reader/status/42', title: 'Synthetic export' },
      definition: { ...DEFINITION, phonetic: '/UNTRUSTED/', partOfSpeech: 'noun', chineseNote: '' },
      example: null, note: index < 2 ? 'selected' : 'other', mastered: index === 1, createdAt: now, updatedAt: now };
  });
  await page.setViewportSize({ width: 320, height: 568 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await mount(page, { beforeInject: async current => {
    await current.evaluate(async ({ records, now }) => {
      await GM.setValue('xenglish.saved.v1', { version: 1, entries: records });
      await GM.setValue('xenglish.pronunciation.v1', { version: 1, entries: [{ word: 'contrition', status: 'found', provider: 'cambridge', checkedAt: now - 1000, expiresAt: now + 86400000,
        variants: [{ phonetic: '/kənˈtrɪʃən/', dialect: 'US', partsOfSpeech: ['noun'] }] }] });
      window.__studyFiles = [];
      const original = URL.createObjectURL;
      URL.createObjectURL = blob => { window.__studyFiles.push(blob.text()); return original.call(URL, blob); };
    }, { records, now });
  } });
  await openLauncherMenu(page);
  await page.getByRole('menuitem', { name: '收藏', exact: true }).tap();
  const panel = dialog(page);
  await expect(panel.locator('.saved-library')).toBeVisible();
  await expect(panel.getByRole('button', { name: '导出 CSV', exact: true })).toBeHidden();
  await panel.locator('input[type="search"]').fill('selected');
  await panel.locator('select').selectOption('mastered');
  await panel.locator('.saved-study-export summary').tap();
  await expect(panel.getByText(/仅导出当前搜索和状态筛选/)).toBeVisible();
  await panel.getByRole('button', { name: '导出 CSV', exact: true }).tap();
  await expect.poll(() => page.evaluate(() => window.__studyFiles.length)).toBe(1);
  await panel.getByRole('button', { name: '导出 Anki 文本', exact: true }).tap();
  await expect.poll(() => page.evaluate(() => window.__studyFiles.length)).toBe(2);
  await panel.getByRole('button', { name: '导出备份', exact: true }).tap();
  await expect.poll(() => page.evaluate(() => window.__studyFiles.length)).toBe(3);
  const [csv, anki, backup] = await page.evaluate(() => Promise.all(window.__studyFiles));
  expect(csv).toContain('"b","This is contrition context 1."');
  expect(csv).not.toContain('context 0');
  expect(csv).toContain('/kənˈtrɪʃən/');
  expect(csv).not.toContain('UNTRUSTED');
  expect(anki).toContain('\nb\tThis is <b>contrition</b> context 1.\t');
  expect(anki.trimEnd().split('\n')).toHaveLength(4);
  expect(JSON.parse(backup).entries).toHaveLength(3);
  expect(backup).not.toContain('kənˈtrɪʃən');
  expect(await requestCount(page)).toBe(0);
  expect(await page.evaluate(() => window.__gm.dictionaryRequests)).toHaveLength(0);
  expect(await panel.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
});
