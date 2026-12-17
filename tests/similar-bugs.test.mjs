import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const root = path.join(import.meta.dirname, '..');
const { runChild } = require('../run-child.js');

/* Similar-bugs audit 2026-12-17 (GameBoostForge MiniMax patterns). */

async function assertDead(pid) {
  for (let i = 0; i < 40; i++) {
    try { process.kill(pid, 0); } catch { return; }
    await new Promise(r => setTimeout(r, 50));
  }
  assert.fail(`grandchild ${pid} is still alive (orphaned)`);
}
const GRANDCHILD = `
  const { spawn } = require('child_process');
  const g = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 10000)'], { stdio: 'inherit' });
  console.log(g.pid);
`;

test('spawn: timeout kills the whole tree, grandchild holding pipes cannot hang the wrapper', async () => {
  const started = Date.now();
  const r = await runChild(process.execPath, ['-e', GRANDCHILD + 'setTimeout(() => {}, 10000);'],
    { timeoutMs: 3000 });
  assert.ok(Date.now() - started < 9000, 'wrapper settled promptly');
  assert.ok(Number(r.out.trim()) > 1, `grandchild pid reported: ${r.out}`);
  assert.equal(r.timedOut, true);
  assert.equal(r.code, -1);
  await assertDead(Number(r.out.trim()));
});

test('spawn: parent exit with grandchild holding stdout settles and kills the grandchild', async () => {
  const started = Date.now();
  const r = await runChild(process.execPath,
    ['-e', GRANDCHILD + 'g.unref();'], { timeoutMs: 15000 });
  assert.ok(Date.now() - started < 9000, 'did not wait for the grandchild pipe');
  assert.equal(r.code, 0);
  await assertDead(Number(r.out.trim()));
});

test('spawn: normal output and exit code are preserved', async () => {
  const r = await runChild(process.execPath, ['-e', 'console.log("hello"); process.exit(3);'],
    { timeoutMs: 5000 });
  assert.equal(r.code, 3);
  assert.equal(r.out, 'hello\n');
});

test('CSP: style-src self stays strict and no inline style attributes remain', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.match(html, /style-src 'self'/);
  assert.doesNotMatch(html, /unsafe-inline/);
  for (const f of ['app.js', 'guide.js', 'index.html']) {
    const text = fs.readFileSync(path.join(root, f), 'utf8');
    assert.doesNotMatch(text, /\sstyle="/, `${f} must not use inline style attributes (blocked by CSP)`);
  }
});

test('CSP bars: width comes from a CSSOM custom property, not an inline style', () => {
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'style.css'), 'utf8');
  assert.match(app, /data-pct=/);
  assert.match(app, /style\.setProperty\('--pct'/);
  assert.match(css, /\.bar>i\{[^}]*width:var\(--pct,0%\)/);
});

test('timer: a refresh requested while busy is queued, not silently dropped', () => {
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  assert.match(app, /refreshQueued = true/);
  assert.match(app, /if \(refreshQueued\)/);
});

test('pending record: settings saves use a unique exclusive temp file', () => {
  const main = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
  assert.match(main, /settingsPath\(\)\}\.tmp-\$\{process\.pid\}-/);
  assert.match(main, /flag: 'wx'/);
  assert.doesNotMatch(main, /settingsPath\(\) \+ '\.tmp'/);
});
