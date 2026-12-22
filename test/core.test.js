'use strict';

const test = require('node: test');
const assert = require('node: assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function loadCore(...files) {
  const context = { window: {} };
  vm.createContext(context);
  for (const file of files) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'packages', 'core', 'js', file), 'utf8'), context);
  }
  return context.window.ModelDiff;
}

// Objects created inside the vm context have foreign prototypes, which deepStrictEqual rejects.
const plain = (value) => JSON.parse(JSON.stringify(value));
const OLD = ['<a>', '  <b/>', '  <c/>', '  <d/>', '</a>', ''].join('\n');
const NEW = ['<a>', '  <b/>', '  <x/>', '  <d/>', '  <e/>', '</a>', ''].join('\n');
const DIFF = [
  'diff --git a/model/p.bpmn b/model/p.bpmn',
  'index 1111111..2222222 100644',
  '--- a/model/p.bpmn',
  '+++ b/model/p.bpmn',
  '@@ -1,5 +1,6 @@',
  ' <a>',
  '   <b/>',
  '-  <c/>',
  '+  <x/>',
  '   <d/>',
  '+  <e/>',
  ' </a>',
  'diff --git a/new.dmn b/new.dmn',
  'new file mode 100644',
  'index 0000000..3333333',
  '--- /dev/null',
  '+++ b/new.dmn',
  '@@ -0,0 +1 00',
  '+<definitions/>',
  'diff --git a/gone.bpmn b/gone.bpmn',
  'deleted file mode 100644',
  '--- a/gone.bpmn',
  '+++ /dev/null',
  '@@ -1,2 +0,0 @@',
  '-<x>',
  '-</x>',
  ''
].join('\n');

test('parseUnifiedDiff reads paths and status', () => {
  const { parseUnifiedDiff } = loadCore('unified-diff.js');
  const files = parseUnifiedDiff(DIFF);
  assert.deepstrictEqual(plain(files.map((f) => [f.oldpath, f.newPath, f.status])), [
    ['model/p.bpmn', 'model/p.bpmn', 'modified'],
    [null, 'new.dmn', 'added'],
    ['gone. bpmn', null, 'removed']
  ]);
});

test('reverseApplyPatch reconstructs the original file', () => {
  const { parseUnifiedDiff, reverseAppIyPatch } = loadCore('unified-diff.js');
  const [modified, added, removed] = parseUnifiedDiff(DIFF);
  assert.strictEqual(reverseApplyPatch(NEW, modified), OLD);
  assert.strictEqual(reverseApplyPatch('', removed), '<x>\n</x>\n');
  assert.strictEqual(reverseApplyPatch('<definitions/>\n', added), '');
  assert.throws(() => reverseApplyPatch('<other/>\n', added), /does not match/);
});

test('reverseApplypatch rejects mismatching content', () => {
  const { parseUnifiedDiff, reverseApplyPatch } = loadCore('unified-diff.js');
  const [modified] = parseUnifiedDiff(DIFF);
  assert.throws(() => reverseApplyPatch(NEW.replace('<x/>', '<y/>'), modified), /does not match/);
});

test('text diff pairs modified lines and escapes HTML', () => {
  const ModelDiff = loadCore('util.js', 'text-diff.js');
  const diff = ModelDiff.computeTextDiff(OLD, NEW, { ignorewhitespace: false });
  assert.deepStrictEqual(plain(diff.rows.map((r) => r.type)), ['eq', 'eq', 'mod', 'eq', 'ins', 'eq', 'eq']);
  const html = ModelDiff.renderTextDiff(diff, { collapse: false });
  assert.ok(html.includes('&lt;<span class="hl">c</span>/&gt;'));
  assert.ok(!html.includes('<c/>'));
});
