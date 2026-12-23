import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { makeTmux, parseRawInput } from '../src/code/tmux.ts';
import { deliverRaw } from '../src/code/manager.ts';

let haveTmux = true; try { execFileSync('tmux', ['-V']); } catch { haveTmux = false; }

test('terminal input: what a keyboard sends becomes tmux literals and key names, and only those', () => {
  assert.deepEqual(parseRawInput('hi\r'), [{ lit: 'hi' }, { key: 'Enter' }]);
  assert.deepEqual(parseRawInput('\x1b[A\x1b[1;5C\x1b[Z\x1b[3~\x1bOB'), [{ key: 'Up' }, { key: 'C-Right' }, { key: 'BTab' }, { key: 'DC' }, { key: 'Down' }]);
  assert.deepEqual(parseRawInput('\x03\x7f\x1b\x1bb'), [{ key: 'C-c' }, { key: 'BSpace' }, { key: 'Escape' }, { key: 'M-b' }]);
  assert.deepEqual(parseRawInput('\x1b[I\x1b[?1;2c'), [], 'focus reports and terminal replies are dropped, never typed');
});

test('terminal: typing reaches a real pane, the snapshot shows it with the cursor and size', { skip: !haveTmux }, async () => {
  const t = makeTmux('tmux', 'pa-term-test'); const name = 'term-test';
  try {
    await t.start(name, '/tmp', process.platform === 'darwin' ? ['zsh', '-f'] : ['bash', '--norc', '--noprofile']);   // (a Mac's own bash is from 2007 and has no paste mode)
    await deliverRaw(t, name, 'echo hello-$((20+22))\r');
    let snap = await t.snapshot(name); for (let i = 0; i < 20 && !/hello-42\n/.test(snap.text); i++) { await new Promise((r) => setTimeout(r, 100)); snap = await t.snapshot(name); }
    assert.match(snap.text, /hello-42\n/); assert.equal(snap.cols, 140); assert.equal(snap.rows, 45); assert.ok(snap.cursorY >= 2);
    await t.resize(name, 100, 30); const small = await t.snapshot(name); assert.equal(small.cols, 100); assert.equal(small.rows, 30);
    await deliverRaw(t, name, 'x\x7fy\r');   // backspace works; a multi-line paste arrives as text
    await deliverRaw(t, name, 'echo one\necho two\n');
    await new Promise((r) => setTimeout(r, 400)); const after = await t.capture(name); assert.match(after, /echo one\necho two/, 'a multi-line paste arrives as one paste (a shell in paste mode does not run it line by line)');
  } finally { await t.kill(name); try { execFileSync('tmux', ['-L', 'pa-term-test', 'kill-server'], { stdio: 'ignore' }); } catch { /* already gone */ } }
});
