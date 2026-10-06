(() => {
  'use strict';
  const preview = window.__xenglishPreview;
  const host = document.getElementById('xenglish-root');
  const shadow = host.shadowRoot;
  preview.applyMediaOverrides();
  async function waitFor(read, description) {
    const started = performance.now();
    while (performance.now() - started < 5000) {
      const value = read();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 40));
    }
    throw new Error(`Preview setup timed out: ${description}`);
  }
  function selectText(root, text) {
    const start = root.textContent.indexOf(text);
    if (start < 0) throw new Error('Preview word is absent from fixture.');
    const end = start + text.length;
    const range = document.createRange();
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node; let cursor = 0; let didStart = false;
    while ((node = walker.nextNode())) {
      const next = cursor + node.data.length;
      if (!didStart && start >= cursor && start < next) { range.setStart(node, start - cursor); didStart = true; }
      if (didStart && end > cursor && end <= next) { range.setEnd(node, end - cursor); break; }
      cursor = next;
    }
    getSelection().removeAllRanges(); getSelection().addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
  }
  async function run() {
    await waitFor(() => shadow.querySelector('.launcher'), 'launcher');
    const scene = preview.scene;
    if (['home', 'settings'].includes(scene)) {
      shadow.querySelector('.launcher').click();
      if (scene === 'settings') {
        const settings = await waitFor(() => [...shadow.querySelectorAll('button')].find(button => !button.hidden && button.textContent === '设置'), 'settings');
        settings.click();
      }
    } else if (scene === 'article') {
      document.getElementById('p-intro').scrollIntoView({ block: 'center' });
      const launcher = await waitFor(() => shadow.querySelector('[aria-label="在文章原文中选词"]'), 'article entry');
      launcher.click();
    } else if (scene === 'timeline') {
      document.getElementById('tweet-a').scrollIntoView({ block: 'center' });
    } else {
      const root = scene === 'article-word' ? document.getElementById('p-intro') : document.querySelector('#tweet-a [data-testid="tweetText"]');
      const term = scene === 'article-word' ? 'paradigm' : scene === 'phrase' ? 'a sop to his critics' : 'contrition';
      root.scrollIntoView({ block: 'center' });
      await waitFor(() => document.querySelector('[data-xenglish-trigger]') || shadow.querySelector('[aria-label="在文章原文中选词"]'), 'recognized source');
      selectText(root, term);
      const launcher = await waitFor(() => shadow.querySelector(`[data-xenglish-selection="${term}"]`), 'selected word');
      launcher.click();
    }
    preview.report(preview.reduced ? '减少动态效果为开发模拟' : '可交互');
    document.documentElement.dataset.previewReady = 'true';
  }
  void run().catch(error => { preview.report(error.message); console.error(error); });
})();
