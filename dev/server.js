'use strict';

// Development only. Serve an explicit public allowlist, never the project root.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const SOURCE = path.join(ROOT, 'x-english.user.js');
const PUBLIC = new Map([
  ['/', ['dev/index.html', 'text/html; charset=utf-8']],
  ['/dev/playground.js', ['dev/playground.js', 'text/javascript; charset=utf-8']],
  ['/dev/mock.js', ['dev/mock.js', 'text/javascript; charset=utf-8']],
  ['/dev/scenario.js', ['dev/scenario.js', 'text/javascript; charset=utf-8']],
  ['/x-english.user.js', ['x-english.user.js', 'text/javascript; charset=utf-8']],
]);

function sourceInfo() {
  const source = fs.readFileSync(SOURCE, 'utf8');
  return { version: source.match(/^\/\/ @version\s+(\S+)/m)?.[1] || 'development', modified: fs.statSync(SOURCE).mtimeMs };
}

function previewPage() {
  const fixture = fs.readFileSync(path.join(ROOT, 'tests/fixture.html'), 'utf8');
  // Both fixtures are checked-in examples, never content from a user's X account.
  const article = fs.readFileSync(path.join(ROOT, 'tests/article-fixture.html'), 'utf8');
  return fixture.replace('<head>', `<head><meta name="xenglish-preview-version" content="${sourceInfo().version}">`)
    .replace('</body>', `<template id="article-fixture">${article}</template>
      <script src="/dev/mock.js"></script>
      <script src="/x-english.user.js"></script>
      <script src="/dev/scenario.js"></script>
    </body>`);
}

function createServer() {
  return http.createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    // No external model, telemetry, font or image requests can leave this preview.
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'");
    if (!['GET', 'HEAD'].includes(req.method)) {
      res.writeHead(405, { Allow: 'GET, HEAD' }); res.end('Method not allowed'); return;
    }
    let pathname;
    try { pathname = new URL(req.url, 'http://localhost').pathname; }
    catch (_) { res.writeHead(400); res.end('Bad request'); return; }
    try {
      let body;
      let type;
      if (pathname === '/preview') {
        body = previewPage(); type = 'text/html; charset=utf-8';
      } else if (pathname === '/__source') {
        body = JSON.stringify(sourceInfo()); type = 'application/json; charset=utf-8';
      } else if (PUBLIC.has(pathname)) {
        const [file, contentType] = PUBLIC.get(pathname);
        body = fs.readFileSync(path.join(ROOT, file)); type = contentType;
      } else {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Not found'); return;
      }
      res.writeHead(200, { 'Content-Type': type }); res.end(req.method === 'HEAD' ? undefined : body);
    } catch (error) {
      console.error(`Preview response failed (${error.code || error.name}).`);
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Preview file unavailable');
    }
  });
}

if (require.main === module) {
  const hostIndex = process.argv.indexOf('--host');
  const portIndex = process.argv.indexOf('--port');
  const host = (hostIndex >= 0 ? process.argv[hostIndex + 1] : process.env.HOST) || '127.0.0.1';
  const port = Number((portIndex >= 0 ? process.argv[portIndex + 1] : process.env.PORT) || 4173);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be an integer from 1 to 65535.');
  const server = createServer();
  server.on('error', error => { console.error(`Preview server failed (${error.code || error.name}).`); process.exitCode = 1; });
  server.listen(port, host, () => console.log(`X English local preview: http://${host.includes(':') ? `[${host}]` : host}:${port}`));
}

module.exports = { createServer };
