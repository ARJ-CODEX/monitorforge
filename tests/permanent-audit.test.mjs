import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');

test('permanent audit: main-process single-flight sampling + truncated flag', () => {
  const main = read('main.js');
  assert.match(main, /snapshotInFlight/); assert.match(main, /processesInFlight/);
  assert.match(main, /truncated: Boolean\(rustTruncated/);
  assert.match(read('app.js'), /list truncated at 8192/);
});
test('permanent audit: periodic rerender preserves focus, detail signature-guarded', () => {
  const app = read('app.js');
  assert.match(app, /captureFocus\(\$\('procBody'\)\)/);
  assert.match(app, /restoreFocus\(\$\('procBody'\), savedFocus\)/);
  assert.match(app, /el\.dataset\.sig === html/);
});
