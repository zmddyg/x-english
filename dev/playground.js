(() => {
  'use strict';
  const frame = document.getElementById('preview');
  const status = document.getElementById('status');
  const inputs = ['scene', 'theme', 'width', 'motion'].map(id => document.getElementById(id));
  const initial = new URLSearchParams(location.search);
  for (const input of inputs) if ([...input.options].some(option => option.value === initial.get(input.id))) input.value = initial.get(input.id);
  let version = '';
  let modified = null;
  let requests = 0;
  let pending = 0;
  let notice = '';
  const updateStatus = () => { status.textContent = `${version ? `v${version} · ` : ''}本场景 ${requests} 次模拟请求${pending ? ` · ${pending} 次等待中` : ''}${notice ? ` · ${notice}` : ''}`; };
  function restart() {
    const query = new URLSearchParams(inputs.map(input => [input.id, input.value]));
    frame.style.width = `${document.getElementById('width').value}px`;
    frame.style.colorScheme = document.getElementById('theme').value === 'system' ? 'normal' : document.getElementById('theme').value;
    const url = `/preview?${query}`;
    document.getElementById('standalone').href = url;
    history.replaceState(null, '', `/?${query}`);
    requests = 0; pending = 0; notice = '载入中'; updateStatus();
    document.getElementById('resolve').hidden = true;
    frame.src = url;
  }
  for (const input of inputs) input.addEventListener('change', restart);
  document.getElementById('restart').addEventListener('click', restart);
  // Same-origin dev frame: direct invocation avoids WebKit's inconsistent
  // MessageEvent.source identity for parent-to-child postMessage calls.
  document.getElementById('resolve').addEventListener('click', () => frame.contentWindow.__xenglishPreview?.resolve());
  window.addEventListener('message', event => {
    if (event.origin !== location.origin || event.source !== frame.contentWindow || event.data?.type !== 'xenglish-preview-status') return;
    version = event.data.version; requests = event.data.requests; pending = event.data.pending; notice = event.data.notice || '';
    document.getElementById('resolve').hidden = !pending;
    updateStatus();
  });
  restart();
  async function checkSource() {
    if (document.hidden) return;
    try {
      const response = await fetch('/__source', { cache: 'no-store' });
      if (!response.ok) return;
      const source = await response.json();
      version = source.version;
      if (modified !== null && modified !== source.modified && document.getElementById('auto-reload').checked) restart();
      modified = source.modified;
      updateStatus();
    } catch (_) { /* A stopped dev server should not interrupt a loaded preview. */ }
  }
  void checkSource();
  setInterval(() => { void checkSource(); }, 1200);
})();
