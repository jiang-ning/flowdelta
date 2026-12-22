#!/usr/bin/env node
'use strict';

// Downloads the pinned bpmn-js viewer bundle into packages/core/vendor (no npm install needed).

const fs = require('fs');
const path = require('path');

const VERSION = '17.11.1';
const BASE_URL = `https://unpkg.com/bpmn-js@${VERSION}`;
const FILES = {
  'dist/bpmn-navigated-viewer.production.min.js' : 'bpmn-navigated-viewer.production.min.js',
  'dist/assets/diagram-js.css' : 'diagram-js.css',
  'dist/assets/bpmn-js.css' : 'bpmn-js.css',
  'LICENSE' : 'LICENSE'
};
const TARGET_DIR = path.join(__dirname, '..', 'packages', 'core', 'vendor', 'bpmn-js');

async function main() {
  fs.mkdirSync(TARGET_DIR, { recursive: true });
  for (const [source, target] of Object.entries(FILES)) {
    const url = `${BASE_URL}/${source}`;
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
    fs.writeFileSync(path.join(TARGET_DIR, target), Buffer.from(await response.arrayBuffer()));
    console.log(`downloaded ${source}`);
  }
  fs.writeFileSync(path.join(TARGET_DIR, 'VERSION'), `${VERSION}\n`);
  console.log(`bpmn-js ${VERSION} -> ${path.relative(process.cwd(), TARGET_DIR)}`);
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
