const fs = require('node:fs');
const path = require('node:path');
const { expect } = require('@playwright/test');

const CONFIG_KEY = 'xenglish.config.v1';
const DEFAULT_CONFIG = {
  endpoint: 'https://api.groq.com/openai/v1/chat/completions',
  model: 'openai/gpt-oss-20b', apiKey: 'test-key', automatic: true, selectionProfile: 'balanced', autoPace: 'standard', autoDailyLimit: 100, autoFallback: false
};
const MANUAL_CONFIG = { ...DEFAULT_CONFIG, automatic: false };
const SENTENCE = 'His apology sounded less like contrition than a sop to his critics.';
const SELECTION = { items: [
  { term: 'contrition', sense: 'sincere remorse for wrongdoing', kind: 'rare', scope: 'general', confidence: 0.97, value: 3, reason: '表达真诚悔意，比一般的 regret 更具体。' },
  { term: 'a sop to his critics', sense: 'a small concession intended to appease critics', kind: 'phrase', scope: 'general', confidence: 0.96, value: 2, reason: 'sop 在这里不是食物，而是为平息批评作出的让步。' }
] };
const DEFINITION = { certainty: 'clear', sense: 'genuine remorse for a wrongdoing', definition: 'Sincere regret for something wrong you have done.', chinese: '对过错的真诚悔意。' };
const EXAMPLE = { example: 'Her quiet admission showed more contrition than his elaborate apology.', chinese: '她平静的认错比他精心措辞的道歉更显真诚悔意。' };

async function mount(page, { config = MANUAL_CONFIG, autoRespond = true, responses = {}, beforeInject = null, fixture: customFixture = null, url = 'https://x.com/home' } = {}) {
  const fixture = customFixture || fs.readFileSync(path.join(__dirname, 'fixture.html'), 'utf8');
  await page.route(`${new URL(url).origin}/**`, route => route.fulfill({ contentType: 'text/html', body: fixture }));
  await page.addInitScript(({ config, autoRespond, responses, defaults, key }) => {
    const localKey = '__xenglish_test_store';
    if (!localStorage.getItem(localKey)) localStorage.setItem(localKey, JSON.stringify(config ? { [key]: config } : {}));
    const pending = [];
    const requests = [];
    const dictionaryRequests = [];
    const dictionary = {
      contrition: ['/kənˈtrɪʃən/', 'noun'], paradigm: ['/ˈpærədaɪm/', 'noun'],
      method: ['/ˈmeθəd/', 'noun'], another: ['/əˈnʌðɚ/', 'determiner']
    };
    const dictionaryRequest = options => {
      const record = { url: options.url, headers: options.headers, data: options.data, aborted: false };
      dictionaryRequests.push(record);
      const word = decodeURIComponent(new URL(options.url).pathname.split('/').at(-1));
      const entry = dictionary[word];
      const response = entry && options.url.startsWith('https://dictionary.cambridge.org/')
        ? { status: 200, responseText: '<div class="dictionary" data-id="cald4"><div class="entry-body__el"><div class="pos-header dpos-h">'
          + `<span class="hw dhw">${word}</span><span class="pos dpos">${entry[1]}</span>`
          + `<span class="us dpron-i"><span class="ipa">${entry[0].slice(1, -1)}</span></span></div></div></div>` }
        : { status: 404, responseText: '{"title":"No Definitions Found"}' };
      let settled = false, timer, rejectRequest;
      const promise = new Promise((resolve, reject) => {
        rejectRequest = reject;
        timer = setTimeout(() => { settled = true; options.onload?.(response); resolve(response); }, 25);
      });
      promise.catch(() => {});
      promise.abort = () => {
        if (settled) return;
        settled = true; record.aborted = true; clearTimeout(timer);
        options.onabort?.(); rejectRequest(new Error('Dictionary fixture request aborted'));
      };
      return promise;
    };
    const readStore = () => JSON.parse(localStorage.getItem(localKey) || '{}');
    const responseValue = content => ({ status: 200, responseText: JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] }) });
    const readRequest = data => {
      try {
        const body = JSON.parse(data);
        return JSON.parse(body.messages.find(message => message.role === 'user').content);
      } catch (_) { return {}; }
    };
    const contentFor = index => {
      const input = requests[index]?.input || {};
      if (Object.prototype.hasOwnProperty.call(responses, input.task)) return responses[input.task];
      if (input.task === 'select') return input.tweet?.includes('contrition') ? defaults.select : { items: [] };
      return defaults[input.task] || { items: [] };
    };
    const respond = (index, response) => {
      const request = pending[index];
      if (!request || request.settled) return;
      request.settled = true;
      request.options.onload?.(response);
      request.resolve(response);
    };
    window.__gm = {
      requests,
      dictionaryRequests,
      respond(index, content) { respond(index, responseValue(content === undefined ? contentFor(index) : content)); },
      respondRaw(index, response) { respond(index, response); },
      fail(index) {
        const request = pending[index];
        if (!request || request.settled) return;
        request.settled = true;
        request.options.onerror?.({ status: 0, error: 'offline' });
        request.reject(new Error('offline'));
      },
      store: readStore
    };
    window.GM = {
      info: { script: { name: 'X English', version: '0.31.0' } },
      async getValue(name, fallback) {
        const values = readStore();
        return Object.prototype.hasOwnProperty.call(values, name) ? values[name] : fallback;
      },
      async setValue(name, value) {
        const values = readStore(); values[name] = value;
        localStorage.setItem(localKey, JSON.stringify(values));
      },
      xmlHttpRequest(options) {
        if (String(options.method || 'POST').toUpperCase() === 'GET' &&
          /^(?:https:\/\/dictionary\.cambridge\.org\/dictionary\/english\/|https:\/\/api\.dictionaryapi\.dev\/api\/v2\/entries\/en\/)/.test(options.url)) {
          return dictionaryRequest(options);
        }
        const index = requests.length;
        requests.push({ url: options.url, data: options.data, input: readRequest(options.data), headers: options.headers, aborted: false });
        const promise = new Promise((resolve, reject) => { pending[index] = { options, resolve, reject, settled: false }; });
        promise.catch(() => {});
        promise.abort = () => { requests[index].aborted = true; };
        if (autoRespond) setTimeout(() => respond(index, responseValue(contentFor(index))), 25);
        return promise;
      }
    };
  }, { config, autoRespond, responses, defaults: { select: SELECTION, define: DEFINITION, example: EXAMPLE }, key: CONFIG_KEY });
  await page.goto(url);
  if (beforeInject) await beforeInject(page);
  await inject(page);
}

async function inject(page) {
  const script = process.env.XENGLISH_TEST_SCRIPT || path.join(__dirname, '..', 'x-english.user.js');
  await page.addScriptTag({ content: fs.readFileSync(script, 'utf8') });
}
const launcher = page => page.locator('#xenglish-root .launcher');
const launcherMenu = page => page.locator('#xenglish-root .article-menu');
async function openLauncherMenu(page) {
  await launcher(page).focus();
  await page.keyboard.press('Shift+F10');
}
async function openHome(page) {
  await openLauncherMenu(page);
  // Complete the supported keyboard interaction that opened this menu. A
  // pointer action introduces stability waits while reload geometry settles.
  await expect(page.getByRole('menuitem', { name: '阅读控制', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog(page).getByRole('heading', { name: '英文助读', exact: true })).toBeVisible();
}
async function enterPicking(page, id = 'tweet-a') {
  const text = page.locator(`#${id} [data-testid="tweetText"]`).first();
  const source = await text.count() ? text : page.locator(`#${id} [lang="en"][dir="auto"]`).first();
  const y = await source.evaluate(node => {
    const box = node.getBoundingClientRect();
    return Math.max(0, Math.round(scrollY + box.top + box.height / 2 - innerHeight * .45));
  });
  await scrollPage(page, y);
  await launcher(page).tap();
}
async function analyzeTweet(page, id = 'tweet-a') {
  await enterPicking(page, id);
  await page.getByRole('dialog', { name: '推文助读' }).getByRole('button', { name: '检查词汇', exact: true }).click();
}
const dialog = page => page.getByRole('dialog', { name: '推文助读' });
async function openSettings(page) {
  const settings = dialog(page).getByRole('button', { name: '设置', exact: true });
  if (!await settings.isVisible()) {
    if (await dialog(page).evaluate(el => el.classList.contains('inline-mode'))) {
      await close(page);
      await openHome(page);
    }
  }
  await settings.click();
}
const termButton = (page, term = 'contrition') => page.getByRole('button', { name: `查看 ${term}`, exact: true }).first();
const recommendationTerms = page => page.locator('[data-xenglish-mark]').evaluateAll(nodes => [...new Set(nodes.map(node => node.dataset.xenglishMark))]);
const pickWord = (page, word) => page.getByRole('button', { name: `选择 ${word}`, exact: true }).first();
const marks = page => page.locator('[data-xenglish-mark]');
const requestCount = page => page.evaluate(() => window.__gm.requests.length);
const requests = page => page.evaluate(() => window.__gm.requests);
const close = page => page.getByRole('button', { name: '关闭', exact: true }).click();
const ZERO = '这条没有需要特意标记的表达。';

// Exercise the browser's native Selection/Range and an actual touch on the
// resulting launcher. Creating the selection does not emulate iOS's system menu.
async function selectText(page, text, { selector = '#tweet-a [data-testid="tweetText"]', last = false } = {}) {
  return page.locator(selector).evaluate((root, { text, last }) => {
    const source = root.textContent;
    const start = last ? source.lastIndexOf(text) : source.indexOf(text);
    if (start < 0) throw new Error(`Missing fixture selection: ${text}`);
    const end = start + text.length;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    let node; let cursor = 0; let didStart = false;
    while ((node = walker.nextNode())) {
      const next = cursor + node.data.length;
      if (!didStart && start >= cursor && start < next) { range.setStart(node, start - cursor); didStart = true; }
      if (didStart && end > cursor && end <= next) { range.setEnd(node, end - cursor); break; }
      cursor = next;
    }
    const selection = window.getSelection();
    selection.removeAllRanges(); selection.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
    return { start, end, text: source };
  }, { text, last });
}


// Exercise native page scrolling while touch lifecycle events are active. This
// models the script's input handling; it is not a device-level iOS swipe.
async function gestureScroll(page, selector, dy = 50, ghostClick = false) {
  return page.evaluate(async ({ selector, dy, ghostClick }) => {
    const host = document.querySelector('#xenglish-root');
    const node = host.shadowRoot.querySelector(selector);
    if (!node) throw new Error(`Missing gesture target: ${selector}`);
    const read = () => {
      const current = host.shadowRoot.querySelector(selector);
      const box = node.getBoundingClientRect();
      const style = getComputedStyle(node);
      return { same: current === node, connected: node.isConnected,
        visible: box.width > 0 && box.height > 0 && style.visibility !== 'hidden' && style.display !== 'none',
        x: box.x, y: box.y, width: box.width, height: box.height,
        pageReceivesInput: document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) !== host,
        pressed: node.getAttribute('aria-pressed') };
    };
    const before = read();
    const samples = [];
    const origin = scrollY;
    document.dispatchEvent(new Event('touchstart', { bubbles: true }));
    for (let step = 1; step <= 3; step += 1) {
      document.dispatchEvent(new Event('touchmove', { bubbles: true }));
      await new Promise(resolve => {
        window.addEventListener('scroll', resolve, { once: true });
        window.scrollTo(0, origin + Math.round(dy * step / 3));
      });
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      samples.push(read());
    }
    document.dispatchEvent(new Event('touchend', { bubbles: true }));
    if (ghostClick) {
      const last = samples.at(-1);
      node.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true, detail: 1, clientX: last.x + last.width / 2, clientY: last.y + last.height / 2 }));
    }
    return { before, samples };
  }, { selector, dy, ghostClick });
}

async function scrollPage(page, y) {
  await page.evaluate(y => new Promise(resolve => {
    const maximum = Math.max(0, document.scrollingElement.scrollHeight - innerHeight);
    y = Math.max(0, Math.min(y, maximum));
    if (Math.abs(scrollY - y) < 1) { window.dispatchEvent(new Event('scroll')); resolve(); return; }
    window.addEventListener('scroll', resolve, { once: true });
    window.scrollTo(0, y);
  }), y);
}

module.exports = { CONFIG_KEY, DEFAULT_CONFIG, MANUAL_CONFIG, SENTENCE, SELECTION, DEFINITION, EXAMPLE, ZERO, mount, inject, enterPicking, openHome, openLauncherMenu, dialog, launcher, launcherMenu, termButton, marks, requestCount, requests, close, selectText, analyzeTweet, openSettings, recommendationTerms, pickWord, gestureScroll, scrollPage };
