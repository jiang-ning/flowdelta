#!/usr/bin/env node
'use strict';

// Assembles the unpacked extension in dist/extension from apps/extension + packages/core.
// Pass --production to minify JS and CSS.

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const CORE = path.join(ROOT, 'packages', 'core');
const OUT = path.join(ROOT, 'dist', 'extension');
const PRODUCTION = process.argv.includes('--production');

fs.rmSync(OUT, { recursive: true, force: true });
fs.cpSync(path.join(ROOT, 'apps', 'extension'), OUT, { recursive: true });

for (const dir of ['js', 'css', 'vendor']) {
  const source = path.join(CORE, dir);
  if (!fs.existsSync(source)) continue;
  fs.cpSync(source, path.join(OUT, 'core', dir), { recursive: true });
}

/** Minifies every .js/.css file under dir in place; vendor files are already minified. */
function minifyDir(dir) {
  const esbuild = require('esbuild');
  let before = 0;
  let after = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true, recursive: true })) {
    const file = path.join(entry.parentPath || entry.path, entry.name);
    const loader = path.extname(entry.name).slice(1);
    if (!entry.isFile() || !['js', 'css'].includes(loader) || file.includes(`${path.sep}vendor${path.sep}`))
      continue;
    const source = fs.readFileSync(file, 'utf8');
    // Files are classic scripts sharing globals (e.g. ModelDiff), so top-level names are kept as-is.
    const { code } = esbuild.transformSync(source, { loader, minify: true, legalComments: 'none', target: 'chrome114' });
    fs.writeFileSync(file, code);
    before += Buffer.byteLength(source);
    after += Buffer.byteLength(code);
  }
  console.log(`minified JS/CSS: ${(before / 1024).toFixed(1)} KB -> ${(after / 1024).toFixed(1)} KB`);
}

if (PRODUCTION) minifyDir(OUT);

if (!fs.existsSync(path.join(CORE, 'vendor', 'bpmn-js', 'bpmn-navigated-viewer.production.min.js'))) {
  console.warn('warning: bpmn-js is missing, the Diagram tab will be unavailable. Run "npm run vendor" first.');
}

console.log(`extension built -> ${path.relative(process.cwd(), OUT)}`);
console.log('Load it via chrome://extensions or edge://extensions > Developer mode > Load unpacked.');
