const { test, expect } = require('@playwright/test');
const { DEFAULT_CONFIG, DEFINITION, mount, enterPicking, dialog, pickWord, termButton, requests, requestCount } = require('./helpers');

async function ready(page, phrase = false) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await mount(page);
  await enterPicking(page);
  if (phrase) await dialog(page).getByRole('button', { name: '选词组', exact: true }).tap();
  await expect(pickWord(page, 'contrition')).toBeVisible();
}

// Browser TouchEvent data exercises movement and Safari's compatibility-click
// retargeting. This is not a device-level simulation of an iOS gesture.
async function gesture(page, term, { dx = 0, dy = 0, blank = false, cancel = false, recommended = false } = {}) {
  await (recommended ? termButton(page, term) : pickWord(page, term)).evaluate((hit, { dx, dy, blank, cancel }) => {
    const box = hit.getBoundingClientRect();
    const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const point = blank ? { x: 6, y: center.y } : center;
    const target = blank ? document.querySelector('#tweet-a') : hit;
    const dispatch = (type, x, y, ended = false) => {
      const touch = { identifier: 42, target, clientX: x, clientY: y, pageX: x + scrollX, pageY: y + scrollY };
      const event = new Event(type, { bubbles: true, composed: true, cancelable: true });
      Object.defineProperties(event, {
        touches: { value: ended ? [] : [touch] }, targetTouches: { value: ended ? [] : [touch] },
        changedTouches: { value: [touch] },
      });
      target.dispatchEvent(event);
    };
    dispatch('touchstart', point.x, point.y);
    if (dx || dy) dispatch('touchmove', point.x + dx, point.y + dy);
    dispatch(cancel ? 'touchcancel' : 'touchend', point.x + dx, point.y + dy, true);
    hit.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true, cancelable: true, detail: 1,
      clientX: blank ? center.x : point.x + dx, clientY: blank ? center.y : point.y + dy }));
  }, { dx, dy, blank, cancel });
}

test('a tweet word tap tolerates small finger jitter without issuing duplicate requests', async ({ page }) => {
  await ready(page);
  await gesture(page, 'contrition', { dx: 2, dy: 2 });
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  expect((await requests(page)).map(call => call.input.term)).toEqual(['contrition']);
});

test('small finger jitter can adjust a phrase in the original tweet', async ({ page }) => {
  await ready(page, true);
  await gesture(page, 'contrition', { dx: 2, dy: 2 });
  await gesture(page, 'critics', { dx: -2, dy: 1 });
  await expect(dialog(page).locator('[data-picker-selection]')).toHaveText('contrition than a sop to his critics');
  expect(await requestCount(page)).toBe(0);
});

test('a Safari click retargeted from blank tweet space cannot query its nearby word', async ({ page }) => {
  await ready(page);
  await gesture(page, 'contrition', { blank: true });
  await page.waitForTimeout(100);
  expect(await requestCount(page)).toBe(0);
  await expect(dialog(page)).toHaveClass(/inline-mode/);
  await pickWord(page, 'contrition').tap();
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  expect((await requests(page)).map(call => call.input.term)).toEqual(['contrition']);
});

test('automatic tweet marks use the same finger tolerance and reject retargeted blank-space clicks', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await mount(page, { config: DEFAULT_CONFIG });
  await expect(termButton(page, 'contrition')).toBeVisible();
  await gesture(page, 'contrition', { blank: true, recommended: true });
  await page.waitForTimeout(100);
  expect((await requests(page)).map(call => call.input.task)).toEqual(['select']);
  await gesture(page, 'contrition', { dx: 2, dy: 2, recommended: true });
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  expect((await requests(page)).map(call => [call.input.task, call.input.term])).toEqual([['select', undefined], ['define', 'contrition']]);
});

for (const [name, input] of [['drag', { dy: 25 }], ['cancelled touch', { cancel: true }]]) {
  test(`a tweet ${name} cannot select a word through its compatibility click`, async ({ page }) => {
    await ready(page);
    await gesture(page, 'contrition', input);
    await page.waitForTimeout(100);
    expect(await requestCount(page)).toBe(0);
    await expect(dialog(page)).toHaveClass(/inline-mode/);
  });
}
