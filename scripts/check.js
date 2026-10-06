#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const pkg = JSON.parse(read('package.json'));
const lock = JSON.parse(read('package-lock.json'));
const userscript = read('x-english.user.js');
const metadata = userscript.match(/^\/\/ ==UserScript==\r?\n([\s\S]*?)^\/\/ ==\/UserScript==/m)?.[1];
const versions = {
  'userscript metadata': metadata?.match(/^\/\/\s+@version\s+(\S+)/m)?.[1],
  'userscript runtime': userscript.match(/\bconst VERSION = ['"]([^'"]+)['"];/)?.[1],
  'package-lock.json': lock.version,
  'package-lock.json root package': lock.packages?.['']?.version,
  'test userscript metadata': read('tests/helpers.js').match(/info:\s*\{\s*script:\s*\{[^}]*version:\s*['"]([^'"]+)['"]/)?.[1],
};

if (!/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(pkg.version)) {
  throw new Error(`Invalid package version: ${pkg.version}`);
}
for (const [name, version] of Object.entries(versions)) {
  if (version !== pkg.version) throw new Error(`${name} version ${version ?? '(missing)'} does not match package.json ${pkg.version}`);
}

const excluded = new Set([
  '.git', 'node_modules', 'artifacts', 'releases', 'test-results',
  'playwright-report', 'coverage', 'dist', '.cache',
]);
function javascriptFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    if (excluded.has(entry.name) || entry.isSymbolicLink()) return [];
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) return javascriptFiles(absolute);
    return /\.(?:js|cjs|mjs)$/.test(entry.name) ? [absolute] : [];
  });
}

const files = javascriptFiles(root).sort();
for (const file of files) execFileSync(process.execPath, ['--check', file], { stdio: 'inherit' });

function markdownFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    if (excluded.has(entry.name) || entry.isSymbolicLink()) return [];
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) return markdownFiles(absolute);
    return /\.md$/i.test(entry.name) ? [absolute] : [];
  });
}
let linksChecked = 0;
for (const file of markdownFiles(root)) {
  const markdown = fs.readFileSync(file, 'utf8').replace(/^```[^\n]*\n[\s\S]*?^```\s*$/gm, '');
  for (const match of markdown.matchAll(/!?\[[^\]]*\]\(\s*(<[^>]+>|[^\s)]+)(?:\s+["'][^)]*)?\s*\)/g)) {
    const target = match[1].replace(/^<|>$/g, '');
    if (/^(?:[a-z][a-z\d+.-]*:|#|\/\/)/i.test(target)) continue;
    const pathname = decodeURIComponent(target.split(/[?#]/, 1)[0]);
    if (!pathname) continue;
    const absolute = pathname.startsWith('/') ? path.join(root, pathname) : path.resolve(path.dirname(file), pathname);
    if (path.relative(root, absolute).startsWith('..') || !fs.existsSync(absolute)) {
      throw new Error(`Broken local link in ${path.relative(root, file)}: ${target}`);
    }
    linksChecked++;
  }
}
console.log(`Checked ${files.length} JavaScript files and ${linksChecked} local documentation links; all release versions match ${pkg.version}.`);
