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
    if (scene === 'launcher') {
      shadow.querySelector('.article-menu').click();
    } else if (['home', 'settings', 'saved'].includes(scene)) {
      shadow.querySelector('.article-menu').click();
      const label = scene === 'saved' ? '收藏' : scene === 'settings' ? '设置' : '阅读控制';
      const action = await waitFor(() => [...shadow.querySelectorAll('[role="menuitem"]')].find(button => !button.hidden && button.textContent === label), label);
      action.click();
    } else if (scene === 'article') {
      document.getElementById('p-intro').scrollIntoView({ block: 'center' });
      const launcher = await waitFor(() => shadow.querySelector('.launcher'), 'article entry');
      launcher.click();
    } else if (scene === 'timeline') {
      document.getElementById('tweet-a').scrollIntoView({ block: 'center' });
    } else {
      const root = scene === 'article-word' ? document.getElementById('p-intro') : document.querySelector('#tweet-a [data-testid="tweetText"]');
      const term = scene === 'article-word' ? 'paradigm' : scene === 'phrase' ? 'a sop to his critics' : 'contrition';
      root.scrollIntoView({ block: 'center' });
      selectText(root, term);
      const launcher = await waitFor(() => {
        // Source discovery may still be settling after navigation. Re-announce
        // the real selection, without depending on removed per-post buttons.
        document.dispatchEvent(new Event('selectionchange'));
        return shadow.querySelector(`[data-xenglish-selection="${term}"]`);
      }, 'selected word');
      launcher.click();
    }
    preview.report(preview.reduced ? '减少动态效果为开发模拟' : '可交互');
    document.documentElement.dataset.previewReady = 'true';
  }
  void run().catch(error => { preview.report(error.message); console.error(error); });
})();
