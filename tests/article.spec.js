const { test, expect } = require('@playwright/test');
const { DEFAULT_CONFIG, SENTENCE, DEFINITION, dialog, launcher, openHome, pickWord, requestCount, requests, close, selectText, scrollPage } = require('./helpers');
const { ARTICLE_URL, articleEntry, articleMenu, articleText, mountArticle, centerArticleParagraph } = require('./article-helpers');

const lookup = (page, term) => page.getByRole('button', { name: `查询选中的 ${term}`, exact: true });
const selectedPhrase = page => dialog(page).locator('[data-picker-selection]');
const advance = (page, milliseconds = 1700) => page.clock.runFor(milliseconds);

// Touch the original glyphs, not the extension's transparent buttons. This
// catches gaps between article hit maps and the source the user actually sees.
async function tapArticleWord(page, selector, term) {
  await page.waitForTimeout(180); // Let a preceding scroll gesture settle.
  const point = await page.locator(selector).evaluate((root, term) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes = [];
    let text = '';
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      nodes.push({ node, start: text.length }); text += node.textContent;
    }
    const start = text.indexOf(term); const end = start + term.length;
    if (start < 0) throw new Error(`Missing original word: ${term}`);
    const first = nodes.find(entry => entry.start + entry.node.length > start);
    const last = nodes.find(entry => entry.start + entry.node.length >= end);
    const range = document.createRange();
    range.setStart(first.node, start - first.start); range.setEnd(last.node, end - last.start);
    const rect = [...range.getClientRects()].find(rect => rect.width > 0 && rect.height > 0);
    if (!rect) throw new Error(`Word has no rendered glyphs: ${term}`);
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  }, term);
  expect(point.x).toBeGreaterThan(0); expect(point.x).toBeLessThan(390);
  expect(point.y).toBeGreaterThan(60); expect(point.y).toBeLessThan(650);
  await page.touchscreen.tap(point.x, point.y);
}

async function automaticArticle(page, extra = {}) {
  const beforeInject = extra.beforeInject;
  await mountArticle(page, { ...extra, config: DEFAULT_CONFIG, beforeInject: async page => {
    if (beforeInject) await beforeInject(page);
    await centerArticleParagraph(page, 'p-contrition');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const now = new Date('2026-10-05T12:00:00Z');
    // Start before the freeze target so transport latency cannot overtake it.
    await page.clock.install({ time: new Date(now.getTime() - 60_000) });
    await page.clock.pauseAt(now);
  } });
}

for (const testid of ['twitterArticleRichTextView', 'longformRichTextComponent']) {
  test(`recognizes ${testid} paragraphs with one article entry and no repeated source controls`, async ({ page }) => {
    await mountArticle(page, { beforeInject: async page => {
      await page.locator('#article-body').evaluate((el, value) => el.dataset.testid = value, testid);
      await centerArticleParagraph(page, 'p-contrition');
    } });
    await expect(articleEntry(page)).toBeVisible();
    await expect(articleMenu(page)).toBeVisible();
    await expect(page.locator('#article-read [data-xenglish-trigger]')).toHaveCount(0);
    await expect(page.locator('[data-xenglish-trigger]')).toHaveCount(0);
    expect(await requestCount(page)).toBe(0);
    const before = await page.locator('#p-contrition').innerHTML();
    await articleEntry(page).tap();
    await expect(dialog(page)).toHaveClass(/inline-mode/);
    await expect(dialog(page).locator('.picker-copy, .source')).toHaveCount(0);
    await pickWord(page, 'contrition').tap();
    await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
    const calls = await requests(page);
    expect(calls.map(call => call.input.task)).toEqual(['define']);
    expect(calls[0].input).toMatchObject({ tweet: SENTENCE, term: 'contrition', start: SENTENCE.indexOf('contrition') });
    expect(calls[0].input.tweet).not.toContain('Reinforcement Learning');
    expect(await page.locator('#p-contrition').innerHTML()).toBe(before);
    await close(page);
    await centerArticleParagraph(page, 'comment');
    await articleEntry(page).tap();
    await pickWord(page, 'thoughtful').tap();
    await expect(dialog(page).getByRole('heading', { name: 'thoughtful', exact: true })).toBeVisible();
    expect((await requests(page))[1].input).toMatchObject({ term: 'thoughtful', tweet: 'A thoughtful article gives us plenty to discuss afterwards.' });
  });
}

test('the article overflow entry opens controls without making a lookup request', async ({ page }) => {
  await mountArticle(page);
  await expect(articleMenu(page)).toBeVisible();
  await openHome(page);
  await expect(dialog(page)).toBeVisible();
  await expect(dialog(page).getByRole('button', { name: '设置', exact: true })).toBeVisible();
  await expect(dialog(page)).toContainText('文章');
  await expect(page.locator('.inline-hit')).toHaveCount(0);
  expect(await requestCount(page)).toBe(0);
  await close(page);
  await expect(articleEntry(page)).toBeVisible();
});

test('a long article waits for one paragraph dwell and never requests the whole document or prefetches adjacent paragraphs', async ({ page }) => {
  await automaticArticle(page, { beforeInject: page => page.locator('#article-body [data-contents]').evaluate(root => {
    for (let index = 0; index < 90; index += 1) {
      const p = document.createElement('div'); p.dataset.block = 'true';
      p.textContent = `Section ${index}: This additional paragraph makes the article longer than a single request should ever be. Reading one part should not send the entire essay for analysis.`;
      root.append(p);
    }
  }) });
  expect((await page.locator('#article-body').textContent()).length).toBeGreaterThan(12000);
  await advance(page, 1000);
  expect(await requestCount(page)).toBe(0);
  await advance(page, 700);
  expect((await requests(page)).map(call => call.input.task)).toEqual(['select']);
  expect((await requests(page))[0].input.tweet).toBe(SENTENCE);
  await expect(page.getByRole('button', { name: '查看 contrition', exact: true }).first()).toBeVisible();
  await expect(dialog(page)).toBeHidden();
  await advance(page, 5000);
  expect(await requestCount(page)).toBe(1);
});

test('moving to another paragraph restarts dwell and a cached return does not request it again', async ({ page }) => {
  await automaticArticle(page, { responses: { select: { items: [] } } });
  await advance(page);
  expect((await requests(page))[0].input.tweet).toBe(SENTENCE);
  await centerArticleParagraph(page, 'p-obdurate');
  await advance(page, 900);
  expect(await requestCount(page)).toBe(1);
  await advance(page, 800);
  expect(await requestCount(page)).toBe(2);
  expect((await requests(page))[1].input.tweet).toBe(await articleText(page, 'p-obdurate'));
  await centerArticleParagraph(page, 'p-contrition');
  await advance(page, 3000);
  expect(await requestCount(page)).toBe(2);
  await expect(dialog(page)).toBeHidden();
});

test('article quick picking follows visible paragraphs and each tap sends only its own paragraph context', async ({ page }) => {
  await mountArticle(page, { beforeInject: page => centerArticleParagraph(page, 'p-contrition') });
  await articleEntry(page).tap();
  await pickWord(page, 'contrition').tap();
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  await centerArticleParagraph(page, 'p-obdurate');
  await expect(pickWord(page, 'obdurate')).toBeVisible();
  await pickWord(page, 'obdurate').tap();
  await expect(dialog(page).getByRole('heading', { name: 'obdurate', exact: true })).toBeVisible();
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  const calls = await requests(page);
  expect(calls.map(call => call.input.task)).toEqual(['define', 'define']);
  expect(calls[0].input.tweet).toBe(SENTENCE);
  expect(calls[1].input.tweet).toBe(await articleText(page, 'p-obdurate'));
  expect(calls[1].input.start).toBe(3);
  await expect(page.getByRole('button', { name: '选择 contrition', exact: true })).toHaveCount(0);
});

test('article phrase mode expands directly in one original paragraph without selecting neighbouring paragraphs', async ({ page }) => {
  await mountArticle(page, { beforeInject: page => centerArticleParagraph(page, 'p-contrition') });
  await articleEntry(page).tap();
  await dialog(page).getByRole('button', { name: '选词组', exact: true }).tap();
  await pickWord(page, 'sop').tap();
  await pickWord(page, 'critics').tap();
  await expect(selectedPhrase(page)).toHaveText('sop to his critics');
  await pickWord(page, 'contrition').tap();
  await expect(selectedPhrase(page)).toHaveText('contrition than a sop to his critics');
  // A phrase is contained in its own paragraph; other visible paragraphs
  // remain available for starting the next selection.
  await expect(pickWord(page, 'inchoate')).toBeVisible();
  expect(await requestCount(page)).toBe(0);
  await dialog(page).getByRole('button', { name: '查看词义', exact: true }).tap();
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  expect((await requests(page))[0].input).toMatchObject({ task: 'define', tweet: SENTENCE, term: 'contrition than a sop to his critics' });
});

test('native selection resolves repeated article words to their exact paragraph occurrence', async ({ page }) => {
  await mountArticle(page, { beforeInject: page => centerArticleParagraph(page, 'p-repeat') });
  const selected = await selectText(page, 'bank', { selector: '#p-repeat', last: true });
  await expect(lookup(page, 'bank')).toBeVisible();
  await lookup(page, 'bank').tap();
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  expect((await requests(page))[0].input).toMatchObject({ task: 'define', tweet: selected.text, term: 'bank', start: selected.start, end: selected.end });
  expect((await requests(page))[0].input.occurrence.before).toMatch(/river $/);
});

test('native selections crossing paragraph boundaries are not silently queried as another phrase', async ({ page }) => {
  await mountArticle(page, { beforeInject: page => centerArticleParagraph(page, 'p-contrition') });
  await page.evaluate(() => {
    const first = document.querySelector('#p-contrition [data-text]');
    const second = document.querySelector('#p-inchoate [data-text]');
    const range = document.createRange();
    range.setStart(first.lastChild, Math.max(0, first.lastChild.textContent.length - 8));
    range.setEnd(second.firstChild, 10);
    const selection = getSelection(); selection.removeAllRanges(); selection.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
  });
  await expect(articleEntry(page)).toBeVisible();
  await expect(page.locator('[data-xenglish-selection]')).toHaveCount(0);
  expect(await requestCount(page)).toBe(0);
});

test('code, embedded posts, preview cards, author metadata, and links do not become article lookup targets', async ({ page }) => {
  await mountArticle(page, { beforeInject: page => centerArticleParagraph(page, 'p-inline-code') });
  await articleEntry(page).tap();
  for (const term of ['technicalToken', 'opaqueFunction', 'extraneousToken', 'PromotionalCard', 'EmbeddedAuthor', 'Andrej', 'reference']) {
    await expect(page.getByRole('button', { name: `选择 ${term}`, exact: true })).toHaveCount(0);
  }
  await expect(page.locator('#embedded-tweet [data-xenglish-trigger]')).toHaveCount(0);
  await close(page);
  for (const [selector, term] of [['#article-code', 'technicalToken'], ['#p-inline-code', 'opaqueFunction'], ['#article-read > [data-testid="User-Name"]', 'Andrej']]) {
    await selectText(page, term, { selector });
    await expect(page.locator('[data-xenglish-selection]')).toHaveCount(0);
  }
  expect(await requestCount(page)).toBe(0);
});

test('article source links retain their own handlers while nearby prose remains selectable', async ({ page }) => {
  await mountArticle(page, { beforeInject: async page => {
    await centerArticleParagraph(page, 'p-inchoate');
    await page.locator('#p-inchoate a').evaluate(link => {
      window.__articleLink = link;
      link.addEventListener('click', event => { event.preventDefault(); window.__articleLinkClicks = (window.__articleLinkClicks || 0) + 1; });
    });
  } });
  await articleEntry(page).tap();
  await expect(page.getByRole('button', { name: '选择 reference', exact: true })).toHaveCount(0);
  await pickWord(page, 'inchoate').tap();
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  expect((await requests(page))[0].input.term).toBe('inchoate');
  // Wait for the actual pop animation, then touch the visible close button.
  // locator.click() can scroll this document-anchored overlay to page zero
  // while WebKit considers two early animation frames temporarily stable.
  await dialog(page).evaluate(async sheet => {
    await Promise.all(sheet.getAnimations({ subtree: true }).map(animation => animation.finished.catch(() => {})));
  });
  const closeBox = await dialog(page).getByRole('button', { name: '关闭', exact: true }).boundingBox();
  expect(closeBox).not.toBeNull();
  expect(closeBox.y).toBeGreaterThan(0);
  expect(closeBox.y + closeBox.height).toBeLessThan(844);
  const readingScroll = await page.evaluate(() => scrollY);
  await page.touchscreen.tap(closeBox.x + closeBox.width / 2, closeBox.y + closeBox.height / 2);
  await expect(dialog(page)).toBeHidden();
  expect(await page.evaluate(() => scrollY)).toBe(readingScroll);
  await articleEntry(page).tap();
  await page.locator('#p-inchoate a').tap();
  expect(await page.evaluate(() => window.__articleLinkClicks)).toBe(1);
  expect(await page.locator('#p-inchoate a').evaluate(link => link === window.__articleLink)).toBe(true);
});

test('semantic article paragraphs, lists and quotes work without Draft wrappers; headings support explicit selection', async ({ page }) => {
  await mountArticle(page, { beforeInject: async page => {
    await page.locator('#article-body').evaluate(el => {
      el.innerHTML = '<p id="p-semantic">An assiduous reader notices changes in meaning across contexts.</p><blockquote><p id="p-quote">A judicious comparison separates the shared sense from incidental details.</p></blockquote><ul><li id="p-list">A trenchant observation can be concise without being simplistic.</li></ul>';
    });
    await centerArticleParagraph(page, 'p-semantic');
  } });
  for (const [id, term] of [['p-semantic', 'assiduous'], ['p-quote', 'judicious'], ['p-list', 'trenchant']]) {
    await centerArticleParagraph(page, id);
    await selectText(page, term, { selector: `#${id}` });
    await lookup(page, term).tap();
    await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
    expect((await requests(page)).at(-1).input.tweet).toBe(await articleText(page, id));
    await close(page);
  }
  await scrollPage(page, 0);
  await selectText(page, 'Year in Review', { selector: '#article-title' });
  await lookup(page, 'Year in Review').tap();
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  expect((await requests(page)).at(-1).input.tweet).toBe('2025 LLM Year in Review');
});

test('a read view nested inside a status wrapper is not also treated as a tweet', async ({ page }) => {
  await mountArticle(page, { beforeInject: async page => {
    await page.locator('#article-read').evaluate(el => {
      const wrapper = document.createElement('article'); wrapper.dataset.testid = 'tweet'; wrapper.id = 'status-wrapper';
      el.replaceWith(wrapper); wrapper.append(el);
      const author = document.createElement('div'); author.lang = 'en'; author.dir = 'auto'; author.textContent = 'Outside Article Author';
      wrapper.prepend(author);
    });
    await centerArticleParagraph(page, 'p-contrition');
  } });
  await expect(articleEntry(page)).toBeVisible();
  await expect(page.locator('#status-wrapper [data-xenglish-trigger]')).toHaveCount(0);
  await articleEntry(page).tap();
  await expect(page.getByRole('button', { name: '选择 Outside', exact: true })).toHaveCount(0);
  await pickWord(page, 'contrition').tap();
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  expect((await requests(page))[0].input.tweet).toBe(SENTENCE);
});

test('recycling an article paragraph discards its pending card but keeps original-text picking active', async ({ page }) => {
  await mountArticle(page, { autoRespond: false, beforeInject: page => centerArticleParagraph(page, 'p-contrition') });
  await articleEntry(page).tap();
  await pickWord(page, 'contrition').tap();
  await expect.poll(() => requestCount(page)).toBe(1);
  await page.locator('#p-contrition').evaluate(el => { const block = el.closest('[data-block]'); block.replaceWith(block.cloneNode(true)); });
  await expect(dialog(page)).toBeVisible();
  await expect(dialog(page)).toHaveClass(/inline-mode/);
  await page.evaluate(() => window.__gm.respond(0));
  await expect(dialog(page)).toHaveClass(/inline-mode/);
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toHaveCount(0);
  await expect(articleEntry(page)).toBeHidden();
  await tapArticleWord(page, '#p-contrition', 'contrition');
  await expect(dialog(page).getByRole('heading', { name: 'contrition', exact: true })).toBeVisible();
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  // The old result cannot open itself, but identical text and offsets may
  // reuse it after an explicit new tap rather than spending another request.
  expect(await requestCount(page)).toBe(1);
});

test('navigating from an article ends its session and the unified launcher can start timeline picking', async ({ page }) => {
  await mountArticle(page, { beforeInject: page => centerArticleParagraph(page, 'p-contrition') });
  expect(page.url()).toBe(ARTICLE_URL);
  await articleEntry(page).tap();
  const replacement = 'The reviewer gave a trenchant response after reading the full discussion.';
  await page.locator('main').evaluate((el, text) => {
    history.pushState({}, '', '/home');
    el.innerHTML = `<article id="tweet-a" data-testid="tweet"><div data-testid="tweetText" lang="en">${text}</div></article><div style="height:1400px"></div>`;
  }, replacement);
  await scrollPage(page, 0);
  await expect(dialog(page)).toBeHidden();
  await expect(page.locator('.inline-hit')).toHaveCount(0);
  await expect(page.locator('[data-xenglish-trigger]')).toHaveCount(0);
  expect(await requestCount(page)).toBe(0);
  await page.locator('.launcher').tap();
  await expect(dialog(page)).toHaveClass(/inline-mode/);
  await pickWord(page, 'trenchant').tap();
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  expect((await requests(page))[0].input).toMatchObject({ tweet: replacement, term: 'trenchant' });
});

test('the first phrase tap chooses its visible paragraph while other paragraphs stay available', async ({ page }) => {
  await mountArticle(page, { beforeInject: page => centerArticleParagraph(page, 'p-contrition') });
  await articleEntry(page).tap();
  await dialog(page).getByRole('button', { name: '选词组', exact: true }).tap();
  await expect(pickWord(page, 'contrition')).toBeVisible();
  // The central paragraph is contrition; this first tap deliberately chooses
  // the adjacent paragraph, so the user does not need to preselect a section.
  await pickWord(page, 'inchoate').tap();
  await pickWord(page, 'method').tap();
  await expect(selectedPhrase(page)).toHaveText('inchoate idea gradually became a workable method');
  await expect(pickWord(page, 'contrition')).toBeVisible();
  await dialog(page).getByRole('button', { name: '查看词义', exact: true }).tap();
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  expect((await requests(page))[0].input).toMatchObject({ tweet: await articleText(page, 'p-inchoate'), term: 'inchoate idea gradually became a workable method' });
});

test('every visible short paragraph can be selected, including those outside the central three', async ({ page }) => {
  await mountArticle(page, { beforeInject: async page => {
    await page.locator('#article-body').evaluate(root => {
      root.innerHTML = Array.from({ length: 30 }, (_, i) => `<p id="short-${i}" style="margin:0 0 2px">Passage${i} stays concise.</p>`).join('');
    });
    await centerArticleParagraph(page, 'short-12');
  } });
  await articleEntry(page).tap();
  await tapArticleWord(page, '#short-5', 'Passage5');
  await expect(dialog(page).getByRole('heading', { name: 'Passage5', exact: true })).toBeVisible();
  expect((await requests(page))[0].input).toMatchObject({ term: 'Passage5', tweet: 'Passage5 stays concise.' });
  await tapArticleWord(page, '#short-16', 'Passage16');
  await expect(dialog(page).getByRole('heading', { name: 'Passage16', exact: true })).toBeVisible();
  expect((await requests(page))[1].input).toMatchObject({ term: 'Passage16', tweet: 'Passage16 stays concise.' });
  // The entire article need not produce offscreen transparent tap boxes.
  await expect(page.getByRole('button', { name: '选择 Passage29', exact: true })).toHaveCount(0);
});

test('the public SSR layout from the supplied URL works without any article data-testid attributes', async ({ page }) => {
  await mountArticle(page, { beforeInject: async page => {
    await page.locator('#article-read').evaluate(root => {
      root.removeAttribute('data-testid');
      const article = document.createElement('article'); article.id = 'ssr-article';
      root.replaceWith(article); article.append(root);
      const title = root.querySelector('#article-title');
      title.removeAttribute('data-testid'); title.lang = 'en'; title.dir = 'auto';
      root.querySelector('.article-author').removeAttribute('data-testid');
      const body = root.querySelector('#article-body');
      body.removeAttribute('data-testid'); body.className = 'x-article-body';
      body.innerHTML = '<div class="contents"><p id="p-ssr">An assiduous reader checks the evidence before adopting a fashionable explanation.</p><ol><li id="p-ssr-list"><p>A trenchant observation can clarify an otherwise vague debate.</p></li></ol></div>';
    });
    await centerArticleParagraph(page, 'p-ssr');
  } });
  await expect(articleEntry(page)).toBeVisible();
  await expect(page.locator('#ssr-article [data-xenglish-trigger]')).toHaveCount(0);
  await articleEntry(page).tap();
  await pickWord(page, 'assiduous').tap();
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  expect((await requests(page))[0].input).toMatchObject({ tweet: await articleText(page, 'p-ssr'), term: 'assiduous' });
  await close(page);
  await selectText(page, 'trenchant', { selector: '#p-ssr-list p' });
  await lookup(page, 'trenchant').tap();
  await expect(dialog(page).getByText(DEFINITION.definition, { exact: true })).toBeVisible();
  expect((await requests(page))[1].input.tweet).toBe(await articleText(page, 'p-ssr-list'));
});

test('article editors are excluded from read-only paragraph recognition', async ({ page }) => {
  await mountArticle(page, { beforeInject: page => page.locator('#article-read').evaluate(root => { root.contentEditable = 'true'; }) });
  await expect(launcher(page)).toBeVisible();
  await expect(articleMenu(page)).toBeVisible();
  await expect(page.locator('#article-read [data-xenglish-trigger]')).toHaveCount(0);
  await selectText(page, 'contrition', { selector: '#p-contrition' });
  await expect(page.locator('[data-xenglish-selection]')).toHaveCount(0);
  await openHome(page);
  await expect(dialog(page).getByText('识别到 1 条英文正文', { exact: true })).toBeVisible();
  await expect(dialog(page).getByText(/识别到 \d+ 段文章正文/)).toHaveCount(0);
  expect(await requestCount(page)).toBe(0);
});

test('scrolling through images and beyond article text preserves picking until explicit exit', async ({ page }) => {
  await mountArticle(page, { beforeInject: async page => {
    await page.locator('#p-obdurate').evaluate(el => {
      const gap = document.createElement('figure'); gap.id = 'article-image-gap';
      gap.setAttribute('aria-label', 'A large article image');
      gap.style.cssText = 'height:1400px;margin:0;background:linear-gradient(#dce5ef,#e8dded)';
      el.closest('[data-block]').before(gap);
    });
    await centerArticleParagraph(page, 'p-contrition');
  } });
  await articleEntry(page).tap();
  await centerArticleParagraph(page, 'article-image-gap');
  await page.waitForTimeout(600); // Read the image beyond the scroll-settle window.
  // The article is still being read even though this viewport contains an
  // image rather than a paragraph. Scrolling must not end the picking session.
  await expect(dialog(page)).toHaveClass(/inline-mode/);
  await expect(dialog(page)).toBeVisible();
  await centerArticleParagraph(page, 'article-after');
  await expect(dialog(page)).toBeVisible();
  await expect(dialog(page)).toHaveClass(/inline-mode/);
  await centerArticleParagraph(page, 'p-contrition');
  await dialog(page).getByRole('button', { name: '选词组', exact: true }).tap();
  await pickWord(page, 'sop').tap();
  await centerArticleParagraph(page, 'article-after');
  await expect(selectedPhrase(page)).toHaveText('sop');
  await expect(dialog(page)).toBeVisible();
  await centerArticleParagraph(page, 'p-contrition');
  // Wait for the target to return to its actual text, rather than allowing
  // Playwright's auto-scroll to chase a not-yet-refreshed offscreen overlay.
  await expect.poll(() => page.evaluate(() => {
    const word = document.querySelector('#p-contrition [data-text]').lastChild;
    const start = word.textContent.indexOf('critics');
    const range = document.createRange(); range.setStart(word, start); range.setEnd(word, start + 7);
    const actual = range.getBoundingClientRect();
    const hit = document.querySelector('#xenglish-root').shadowRoot.querySelector('[aria-label="选择 critics"]');
    if (!hit) return false;
    const box = hit.getBoundingClientRect();
    return Math.abs(box.x - actual.x) <= 3 && Math.abs(box.y - actual.y) <= 3;
  })).toBe(true);
  await pickWord(page, 'critics').tap();
  await expect(selectedPhrase(page)).toHaveText('sop to his critics');
  expect(await requestCount(page)).toBe(0);
});

test('a paragraph moved outside the rich body cannot be queried before the next rescan', async ({ page }) => {
  await mountArticle(page, { beforeInject: page => centerArticleParagraph(page, 'p-contrition') });
  await expect(articleEntry(page)).toBeVisible();
  const immediateLookup = await page.evaluate(() => {
    const block = document.querySelector('#p-contrition').closest('[data-block]');
    document.querySelector('#article-body').after(block);
    const textNode = block.querySelector('[data-text]').firstChild;
    const start = textNode.textContent.indexOf('apology');
    const range = document.createRange(); range.setStart(textNode, start); range.setEnd(textNode, start + 7);
    const selection = getSelection(); selection.removeAllRanges(); selection.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
    // Read synchronously: waiting for a locator here would let the debounced
    // scan clean up stale ownership and conceal the actual race.
    return document.querySelector('#xenglish-root').shadowRoot.querySelector('[data-xenglish-selection]')?.getAttribute('data-xenglish-selection') || null;
  });
  expect(immediateLookup).toBeNull();
  await expect(page.locator('[data-xenglish-selection]')).toHaveCount(0);
  expect(await requestCount(page)).toBe(0);
});

test('paragraphs inside ordinary link previews are excluded from both automatic analysis and original-text picking', async ({ page }) => {
  await automaticArticle(page, { responses: { select: { items: [] } }, beforeInject: page => page.locator('#p-contrition').evaluate(el => {
    const previews = document.createElement('div');
    previews.dataset.block = 'true';
    previews.innerHTML = '<a href="/advert"><p id="linked-preview" style="min-height:220px">SponsoredVocabulary appears inside a promotional preview, whose text is unrelated to the author’s article.</p></a><div role="link" tabindex="0"><p id="rolelink-preview" style="min-height:220px">RecommendedVocabulary appears inside another preview and must not be offered as article prose.</p></div>';
    el.closest('[data-block]').after(previews);
  }) });
  await advance(page);
  for (const id of ['linked-preview', 'rolelink-preview']) {
    await centerArticleParagraph(page, id);
    await advance(page);
  }
  const calls = await requests(page);
  expect(calls.every(call => !/SponsoredVocabulary|RecommendedVocabulary/.test(call.input.tweet || ''))).toBe(true);
  await centerArticleParagraph(page, 'p-contrition');
  await advance(page, 200);
  await articleEntry(page).tap();
  await advance(page, 100); // Release the paused paint frame for the new picker.
  await expect(pickWord(page, 'contrition')).toBeVisible();
  await expect(page.getByRole('button', { name: '选择 SponsoredVocabulary', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '选择 RecommendedVocabulary', exact: true })).toHaveCount(0);
});

test('a complete rich-text body inside a preview link is not treated as an opened article', async ({ page }) => {
  await automaticArticle(page, { beforeInject: page => page.locator('#article-read').evaluate(root => {
    const preview = document.createElement('a'); preview.href = '/i/article/preview';
    root.replaceWith(preview); preview.append(root);
    document.querySelector('#comment').remove();
  }) });
  await advance(page, 2500);
  await expect(launcher(page)).toBeVisible();
  await expect(articleMenu(page)).toBeVisible();
  await openHome(page);
  await expect(dialog(page).getByText('还没找到正文。页面加载后可重新识别。', { exact: true })).toBeVisible();
  expect(await requestCount(page)).toBe(0);
});

test('a display-contents article scope does not end picking after scrolling to its next paragraph', async ({ page }) => {
  await mountArticle(page, { beforeInject: async page => {
    await page.locator('#article-read').evaluate(root => { root.style.display = 'contents'; });
    await centerArticleParagraph(page, 'p-contrition');
  } });
  await articleEntry(page).tap();
  await centerArticleParagraph(page, 'p-obdurate');
  await page.waitForTimeout(300);
  await expect(dialog(page)).toHaveClass(/inline-mode/);
  await expect(dialog(page)).toBeVisible();
  await tapArticleWord(page, '#p-obdurate', 'obdurate');
  await expect(dialog(page).getByRole('heading', { name: 'obdurate', exact: true })).toBeVisible();
  expect((await requests(page))[0].input.tweet).toBe(await articleText(page, 'p-obdurate'));
});

test('sibling rich-text sections belong to the same continuous article picking session', async ({ page }) => {
  await mountArticle(page, { beforeInject: async page => {
    await page.locator('#article-body').evaluate(root => {
      root.innerHTML = '<div data-testid="longformRichTextComponent"><p id="section-first">An assiduous reader follows the argument through the article.</p></div><figure style="height:800px;margin:0"></figure><div data-testid="longformRichTextComponent"><p id="section-second">A trenchant observation sharpens the argument in this later section.</p></div>';
    });
    await centerArticleParagraph(page, 'section-first');
  } });
  await articleEntry(page).tap();
  await tapArticleWord(page, '#section-first', 'assiduous');
  await expect(dialog(page).getByRole('heading', { name: 'assiduous', exact: true })).toBeVisible();
  await centerArticleParagraph(page, 'section-second');
  await tapArticleWord(page, '#section-second', 'trenchant');
  await expect(dialog(page).getByRole('heading', { name: 'trenchant', exact: true })).toBeVisible();
  const calls = await requests(page);
  expect(calls.map(call => call.input.term)).toEqual(['assiduous', 'trenchant']);
  expect(calls[1].input.tweet).toBe(await articleText(page, 'section-second'));
});

for (const change of ['remove', 'replace']) {
  test(`an article session survives ${change} of its starting paragraph while reading a later paragraph`, async ({ page }) => {
    await mountArticle(page, { beforeInject: page => centerArticleParagraph(page, 'p-contrition') });
    await articleEntry(page).tap();
    await centerArticleParagraph(page, 'p-obdurate');
    await page.locator('#p-contrition').evaluate((el, change) => {
      const block = el.closest('[data-block]');
      if (change === 'replace') block.replaceWith(block.cloneNode(true));
      else block.remove();
    }, change);
    // Re-centre after layout compensation, just as a reader continues scrolling.
    await centerArticleParagraph(page, 'p-obdurate');
    await page.waitForTimeout(300);
    await expect(dialog(page)).toBeVisible();
    await expect(dialog(page)).toHaveClass(/inline-mode/);
    await tapArticleWord(page, '#p-obdurate', 'obdurate');
    await expect(dialog(page).getByRole('heading', { name: 'obdurate', exact: true })).toBeVisible();
    expect((await requests(page))[0].input.term).toBe('obdurate');
  });
}

test('article text whitespace does not exit picking or issue a lookup', async ({ page }) => {
  await mountArticle(page, { beforeInject: page => centerArticleParagraph(page, 'p-contrition') });
  await articleEntry(page).tap();
  await page.waitForTimeout(200);
  const point = await page.locator('#p-contrition').evaluate(el => {
    const box = el.getBoundingClientRect();
    return { x: box.left + box.width / 2, y: box.bottom + 10 };
  });
  await page.touchscreen.tap(point.x, point.y);
  // Also exercise a real click path: touch event synthesis varies across iOS.
  await page.mouse.click(point.x, point.y);
  await expect(dialog(page)).toHaveClass(/inline-mode/);
  await expect(dialog(page)).toBeVisible();
  expect(await requestCount(page)).toBe(0);
  await tapArticleWord(page, '#p-contrition', 'contrition');
  await expect(dialog(page).getByRole('heading', { name: 'contrition', exact: true })).toBeVisible();
});

test('phrase mode can start a new paragraph range directly and stays in phrase mode after scrolling', async ({ page }) => {
  await mountArticle(page, { beforeInject: page => centerArticleParagraph(page, 'p-contrition') });
  await articleEntry(page).tap();
  await dialog(page).getByRole('button', { name: '选词组', exact: true }).tap();
  await tapArticleWord(page, '#p-contrition', 'sop');
  await tapArticleWord(page, '#p-contrition', 'critics');
  await expect(selectedPhrase(page)).toHaveText('sop to his critics');
  await centerArticleParagraph(page, 'p-obdurate');
  await tapArticleWord(page, '#p-obdurate', 'obdurate');
  await expect(dialog(page)).toHaveClass(/inline-mode/);
  await expect(dialog(page).getByRole('heading', { name: '选词组', exact: true })).toBeVisible();
  await expect(selectedPhrase(page)).toHaveText('obdurate');
  await tapArticleWord(page, '#p-obdurate', 'reviewer');
  await expect(selectedPhrase(page)).toHaveText('obdurate reviewer');
  expect(await requestCount(page)).toBe(0);
  await dialog(page).getByRole('button', { name: '查看词义', exact: true }).tap();
  await expect(dialog(page).getByRole('heading', { name: 'obdurate reviewer', exact: true })).toBeVisible();
  expect((await requests(page))[0].input).toMatchObject({ term: 'obdurate reviewer', tweet: await articleText(page, 'p-obdurate') });
});

test('replacing the whole article body keeps its session but retires the old paragraph targets', async ({ page }) => {
  await mountArticle(page, { beforeInject: page => centerArticleParagraph(page, 'p-contrition') });
  await articleEntry(page).tap();
  await page.locator('#article-body').evaluate(root => { root.replaceWith(root.cloneNode(true)); });
  await page.waitForTimeout(350);
  await expect(dialog(page)).toBeVisible();
  await expect(dialog(page)).toHaveClass(/inline-mode/);
  await tapArticleWord(page, '#p-contrition', 'contrition');
  await expect(dialog(page).getByRole('heading', { name: 'contrition', exact: true })).toBeVisible();
  expect((await requests(page))[0].input.tweet).toBe(SENTENCE);
  await expect(dialog(page).locator('.entry-definition')).toHaveText(DEFINITION.definition);
  await dialog(page).evaluate(async panel => {
    await Promise.allSettled(panel.getAnimations({ subtree: true }).map(animation => animation.finished));
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  // The close button is already on screen. Use the real touch point instead
  // of locator.click's scroll-into-view heuristic on a zero-height Shadow host.
  // Check the hit target first; this is not a forced or programmatic click.
  const point = await dialog(page).getByRole('button', { name: '关闭', exact: true }).evaluate(button => {
    const r = button.getBoundingClientRect(); const x = r.left + r.width / 2; const y = r.top + r.height / 2;
    const hit = button.getRootNode().elementFromPoint(x, y);
    return { x, y, receivesTouch: hit === button || button.contains(hit), scroll: scrollY };
  });
  expect(point.receivesTouch).toBe(true);
  expect(point.x).toBeGreaterThan(0); expect(point.x).toBeLessThan(390);
  expect(point.y).toBeGreaterThan(0); expect(point.y).toBeLessThan(844);
  await page.touchscreen.tap(point.x, point.y);
  await expect(dialog(page)).toBeHidden();
  expect(await page.evaluate(() => scrollY)).toBeCloseTo(point.scroll, 0);
  await expect(articleEntry(page)).toBeVisible();
  await expect(page.locator('.inline-hit')).toHaveCount(0);
});
