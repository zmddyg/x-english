(() => {
  'use strict';
  const query = new URLSearchParams(location.search);
  const scene = query.get('scene') || 'word';
  const theme = ['light', 'dark'].includes(query.get('theme')) ? query.get('theme') : 'system';
  const reduced = query.get('motion') === 'reduce';
  const version = document.querySelector('meta[name="xenglish-preview-version"]').content;
  const config = {
    endpoint: 'https://preview.invalid/v1/chat/completions', model: 'local-fixture', apiKey: 'preview-only-not-a-real-key',
    automatic: scene === 'timeline', selectionProfile: 'balanced', autoPace: 'standard', autoDailyLimit: 100,
    showPhonetic: true, showPartOfSpeech: true, serviceProfiles: {},
  };
  const store = { 'xenglish.config.v1': config };
  const requests = [];
  const catalogRequests = [];
  const dictionaryRequests = [];
  const catalogURL = 'https://api.kilo.ai/api/gateway/models';
  const catalog = { data: ['openrouter/free', 'nvidia/nemotron-3-super-120b-a12b:free', 'local/general-language:free'].map(id => ({
    id, name: 'Local general-language fixture', isFree: true,
    pricing: { prompt: '0', completion: '0' },
    architecture: { input_modalities: ['text'], output_modalities: ['text'] },
    supported_parameters: ['response_format'],
  })) };
  const waiting = new Set();
  let notice = '';
  function report(next) {
    if (next !== undefined) notice = next;
    const state = { type: 'xenglish-preview-status', version, requests: requests.length, catalogRequests: catalogRequests.length, dictionaryRequests: dictionaryRequests.length, pending: waiting.size, notice };
    if (parent !== window) parent.postMessage(state, location.origin);
    document.documentElement.dataset.previewRequests = String(requests.length);
    document.documentElement.dataset.previewCatalogRequests = String(catalogRequests.length);
    document.documentElement.dataset.previewDictionaryRequests = String(dictionaryRequests.length);
  }

  // Keep forced preview preferences outside the production script. CSSOM and
  // matchMedia use the same values; real OS accessibility still needs device QA.
  const nativeMatchMedia = window.matchMedia.bind(window);
  const preferences = new Map();
  if (theme !== 'system') {
    preferences.set('(prefers-color-scheme: dark)', theme === 'dark');
    preferences.set('(prefers-color-scheme: light)', theme === 'light');
  }
  if (reduced) preferences.set('(prefers-reduced-motion: reduce)', true);
  const normalized = value => value.replace(/:\s*/g, ': ').trim();
  window.matchMedia = media => {
    const key = normalized(media);
    if (!preferences.has(key)) return nativeMatchMedia(media);
    const result = new EventTarget();
    Object.defineProperties(result, { matches: { value: preferences.get(key) }, media: { value: media } });
    result.onchange = null;
    result.addListener = listener => result.addEventListener('change', listener);
    result.removeListener = listener => result.removeEventListener('change', listener);
    return result;
  };
  function applyMediaOverrides() {
    const walk = rules => {
      for (const rule of rules) {
        if (rule.media && preferences.has(normalized(rule.media.mediaText))) {
          rule.media.mediaText = preferences.get(normalized(rule.media.mediaText)) ? 'all' : 'not all';
        }
        if (rule.cssRules) walk(rule.cssRules);
      }
    };
    const sheets = [...document.styleSheets, ...[...(document.getElementById('xenglish-root')?.shadowRoot.querySelectorAll('style') || [])].map(style => style.sheet)];
    for (const sheet of sheets) if (sheet) walk(sheet.cssRules);
    if (theme !== 'system') document.documentElement.style.colorScheme = theme;
  }

  const lexicon = {
    contrition: { definition: 'Sincere regret for something wrong you have done.', chinese: '悔意', phonetic: '/kənˈtrɪʃən/', partOfSpeech: 'noun', example: 'Her quiet admission showed more contrition than his elaborate apology.', exampleChinese: '她平静的认错比他精心措辞的道歉更显真诚悔意。' },
    'a sop to his critics': { definition: 'A small concession intended to appease the people criticizing him.', chinese: '安抚批评者的让步', phonetic: '', partOfSpeech: 'noun_phrase', example: 'The refund was a sop to his critics, not a change in policy.', exampleChinese: '退款是为安抚批评者而作的让步，并不意味着政策改变。' },
    paradigm: { definition: 'A basic model of ideas and methods that guides how people approach a subject.', chinese: '范式', chineseNote: '这里指研究所用的基本思路和方法。', phonetic: '/ˈpærədaɪm/', partOfSpeech: 'noun', example: 'The discovery challenged the prevailing paradigm in biology.', exampleChinese: '这项发现挑战了生物学中占主导地位的研究范式。' },
    inchoate: { definition: 'Only partly formed, with its shape or purpose still unclear.', chinese: '尚未成形的', phonetic: '/ɪnˈkoʊət/', partOfSpeech: 'adjective', example: 'The proposal grew out of an inchoate feeling that the old system was failing.', exampleChinese: '这个提案源于一种尚不清晰的感觉：旧制度正在失效。' },
    obdurate: { definition: 'Stubbornly refusing to change an opinion or decision.', chinese: '顽固的', phonetic: '/ˈɑbdərət/', partOfSpeech: 'adjective', example: 'The committee remained obdurate despite the new evidence.', exampleChinese: '尽管有了新证据，委员会依然固执己见。' },
  };
  // Dictionary-only fixtures do not widen the automatic recommendation list.
  const dictionaryEntries = {
    ...lexicon,
    method: { definition: 'A particular way of doing something.', chinese: '方法', phonetic: '/ˈmeθ.əd/', partOfSpeech: 'noun' },
    sincere: { definition: 'Expressing what you truly feel or believe.', chinese: '真诚的', phonetic: '/sɪnˈsɪr/', partOfSpeech: 'adjective' },
  };
  if (scene === 'saved') {
    const contexts = [
      ['contrition', 'His apology sounded less like contrition than a sop to his critics.', '真诚认错，与 regret 的宽泛后悔区分。', false],
      ['methods', 'The researchers compared several methods before choosing a practical approach.', '复数保留在原句里，积累时记 method。', false, 'method'],
      ['paradigm', 'The discovery challenged the prevailing paradigm in biology.', '', true],
    ];
    store['xenglish.saved.v1'] = { version: 1, entries: contexts.map(([term, context, note, mastered, lemma], index) => {
      const data = dictionaryEntries[lemma || term];
      const start = context.indexOf(term);
      const createdAt = Date.now() - (index + 1) * 86400000;
      return { id: `preview-saved-${index + 1}`, term, ...(lemma ? { lemma } : {}), context, start, end: start + term.length,
        source: { url: `https://x.com/preview/status/${1001 + index}`, title: 'Original local reading fixture', site: 'x' },
        definition: { certainty: 'clear', sense: data.definition, definition: data.definition, chinese: data.chinese,
          chineseNote: data.chineseNote || '', phonetic: '', partOfSpeech: data.partOfSpeech },
        example: index ? null : { example: data.example, chinese: data.exampleChinese },
        note, mastered, createdAt, updatedAt: createdAt };
    }) };
    // These represent already cached independent dictionary results. Merely
    // opening the collection must not manufacture a dictionary request.
    store['xenglish.pronunciation.v1'] = { version: 1, entries: contexts.map(([term, , , , lemma]) => {
      const word = lemma || term, entry = dictionaryEntries[word];
      return { word, status: 'found', provider: 'cambridge', checkedAt: Date.now() - 1000,
        expiresAt: Date.now() + 86400000,
        variants: [{ phonetic: entry.phonetic, dialect: 'US', partsOfSpeech: [entry.partOfSpeech] }] };
    }) };
  }
  function contentFor(input) {
    const entry = lexicon[input.term];
    if (input.task === 'select') return { items: Object.entries(lexicon).filter(([term]) => input.tweet?.includes(term)).slice(0, input.selection?.maxItems || 4).map(([term, data]) => ({ term, sense: data.definition, kind: term.includes(' ') ? 'phrase' : 'rare', scope: 'general', confidence: .97, value: 3, reason: term === 'paradigm' ? '描述研究中的基本思路和方法。' : '可用于不同语境的表达；此处为固定预览数据。' })) };
    if (input.task === 'define') {
      if (scene === 'unknown' || !entry) return { certainty: 'unknown' };
      return { certainty: 'clear', sense: entry.definition, chineseNote: '', ...entry };
    }
    if (input.task === 'example') return entry ? { example: entry.example, chinese: entry.exampleChinese } : { example: 'This is a local preview sentence.', chinese: '这是一条本地预览例句。' };
    if (input.task === 'sentence') {
      // Authored preview answers, never a local grammar parser or real model call.
      const known = {
        'His apology sounded less like contrition than a sop to his critics.': { certainty: 'clear', main: [{ text: 'His apology sounded less like contrition than a sop to his critics.' }], modifiers: [] },
        'The proposal grew out of an inchoate feeling that the old system was failing.': { certainty: 'clear', main: [{ text: 'The proposal grew out of an inchoate feeling' }], modifiers: [{ text: 'that the old system was failing', relation: 'Gives the content of the feeling.' }] },
      };
      return known[input.sentence] || { certainty: 'unknown' };
    }
    if (input.task === 'gloss') {
      const chinese = { sincere: '真诚的', regret: '悔意', wrongdoing: '不当行为', concession: '让步', appease: '安抚', prevailing: '占主导地位的', elaborate: '精心安排的', admission: '承认', opinion: '观点', approach: '处理、研究', subject: '课题' }[input.term.toLowerCase()];
      const entry = dictionaryEntries[input.term.toLowerCase()];
      return chinese ? { certainty: 'clear', chinese,
        ...(entry ? { definition: entry.definition, partOfSpeech: entry.partOfSpeech } : {}) } : { certainty: 'unknown' };
    }
    throw new Error(`Unsupported preview task: ${input.task}`);
  }
  function settle(request) {
    if (request.settled) return;
    request.settled = true;
    waiting.delete(request);
    const response = scene === 'error' ? {
      status: 429, responseHeaders: 'retry-after: 60\r\n', responseText: JSON.stringify({ error: { message: 'Requests per day limit reached (RPD). Local preview only.' } }),
    } : {
      status: 200,
      responseText: JSON.stringify({ choices: [{ message: { content: JSON.stringify(contentFor(request.input)) } }], usage: { prompt_tokens: 240, completion_tokens: 85, total_tokens: 325 } }),
    };
    request.options.onload?.(response);
    request.resolve(response);
    report();
  }
  function catalogRequest(options) {
    const request = { options, settled: false, aborted: false };
    catalogRequests.push(request);
    const promise = new Promise((resolve, reject) => { request.resolve = resolve; request.reject = reject; });
    promise.catch(() => {});
    // Public-directory metadata always resolves promptly, including the held
    // inference scene. Unknown URLs get a fixed local error, never a network call.
    const timer = setTimeout(() => {
      if (request.settled) return;
      request.settled = true;
      const response = options.url === catalogURL
        ? { status: 200, responseText: JSON.stringify(catalog) }
        : { status: 400, responseText: JSON.stringify({ error: { message: 'Unsupported local preview metadata endpoint.' } }) };
      options.onload?.(response);
      request.resolve(response);
      report();
    }, 25);
    promise.abort = () => {
      if (request.settled) return;
      request.settled = true; request.aborted = true; clearTimeout(timer);
      options.onabort?.(); request.reject(new Error('Preview metadata request aborted')); report();
    };
    report();
    return promise;
  }
  function dictionaryRequest(options) {
    const request = { options, settled: false, aborted: false };
    dictionaryRequests.push(request);
    const word = decodeURIComponent(new URL(options.url).pathname.split('/').at(-1));
    const entry = dictionaryEntries[word];
    const response = entry?.phonetic && options.url.startsWith('https://dictionary.cambridge.org/')
      ? { status: 200, responseText: '<div class="dictionary" data-id="cald4"><div class="entry-body__el"><div class="pos-header dpos-h">'
        + `<span class="hw dhw">${word}</span><span class="pos dpos">${entry.partOfSpeech}</span>`
        + `<span class="us dpron-i"><span class="ipa">${entry.phonetic.slice(1, -1)}</span></span></div></div></div>` }
      : { status: 404, responseText: '{"title":"No Definitions Found"}' };
    const promise = new Promise((resolve, reject) => { request.resolve = resolve; request.reject = reject; });
    promise.catch(() => {});
    const timer = setTimeout(() => {
      if (request.settled) return;
      request.settled = true; options.onload?.(response); request.resolve(response); report();
    }, 25);
    promise.abort = () => {
      if (request.settled) return;
      request.settled = true; request.aborted = true; clearTimeout(timer);
      options.onabort?.(); request.reject(new Error('Preview dictionary request aborted')); report();
    };
    report();
    return promise;
  }
  window.GM = {
    info: { script: { name: 'X English local preview', version } },
    async getValue(key, fallback) { return Object.prototype.hasOwnProperty.call(store, key) ? structuredClone(store[key]) : fallback; },
    async setValue(key, value) { store[key] = structuredClone(value); },
    xmlHttpRequest(options) {
      // This boundary has no fetch/XHR fallback, regardless of settings edits.
      if (String(options.method || 'POST').toUpperCase() === 'GET') {
        if (/^(?:https:\/\/dictionary\.cambridge\.org\/dictionary\/english\/|https:\/\/api\.dictionaryapi\.dev\/api\/v2\/entries\/en\/)/.test(options.url)) return dictionaryRequest(options);
        return catalogRequest(options);
      }
      const payload = JSON.parse(options.data);
      const input = JSON.parse(payload.messages.find(message => message.role === 'user').content);
      const request = { options, input, settled: false, aborted: false };
      requests.push(request);
      const promise = new Promise((resolve, reject) => { request.resolve = resolve; request.reject = reject; });
      promise.catch(() => {});
      const timer = scene === 'loading' ? null : setTimeout(() => settle(request), 380);
      promise.abort = () => {
        if (request.settled) return;
        request.settled = true; request.aborted = true; clearTimeout(timer); waiting.delete(request);
        options.onabort?.(); request.reject(new Error('Preview request aborted')); report();
      };
      if (scene === 'loading') waiting.add(request);
      report();
      return promise;
    },
  };
  window.__xenglishPreview = {
    scene, theme, reduced, requests, catalogRequests, dictionaryRequests, report, applyMediaOverrides,
    store() { return structuredClone(store); },
    resolve() { for (const request of [...waiting]) settle(request); },
  };
  // Example links must never accidentally navigate a designer away from the scene.
  document.addEventListener('click', event => {
    const anchor = event.composedPath().find(node => node instanceof HTMLAnchorElement && node.hasAttribute('href'));
    if (anchor && !anchor.hasAttribute('download')) event.preventDefault();
  });
  if (scene.startsWith('article')) {
    document.querySelector('main').replaceChildren(document.getElementById('article-fixture').content.cloneNode(true));
    document.querySelector('body > header').textContent = '←　文章 · 本地示例';
  } else {
    document.querySelector('body > header').textContent = 'For you · Local preview';
  }
  // Preserve production source validation: these fixtures represent X posts,
  // even though their preview page itself is served from localhost.
  for (const anchor of document.querySelectorAll('article[data-testid="tweet"] a[href]')) {
    if (!anchor.querySelector('time')) continue;
    const path = anchor.getAttribute('href');
    if (/^\/[A-Za-z0-9_]+\/status\/\d+$/.test(path)) anchor.href = 'https://x.com' + path;
  }
  applyMediaOverrides();
  report();
})();
