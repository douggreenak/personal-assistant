import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalize, pendingTyped } from '../src/code/transcript.ts';

const result = (toolUseResult: unknown, content = 'ok') => ({ type: 'user', uuid: 'u1', timestamp: 't', toolUseResult, message: { content: [{ type: 'tool_result', tool_use_id: 'tool1', content }] } });

test('an edit result carries the real diff with counts', () => {
  const [m] = normalize(result({ filePath: '/a/b.ts', structuredPatch: [{ oldStart: 3, oldLines: 2, newStart: 3, newLines: 3, lines: [' keep', '-old', '+new', '+more'] }] }));
  assert.equal(m.t, 'result'); if (m.t !== 'result') return;
  assert.equal(m.patch?.added, 2); assert.equal(m.patch?.removed, 1); assert.equal(m.patch?.hunks[0].newStart, 3);
});
test('read, sub-agent and interrupted results get a short note', () => {
  const r = normalize(result({ file: { filePath: '/x', startLine: 11, numLines: 20, totalLines: 100 } }))[0]; assert.ok(r.t === 'result' && r.meta === 'lines 11–30 of 100');
  const a = normalize(result({ status: 'completed', totalDurationMs: 41000, totalToolUseCount: 3, totalTokens: 12400 }))[0]; assert.ok(a.t === 'result' && a.meta === '3 tool uses · 12k tokens · 41s');
  const i = normalize(result({ interrupted: true, stdout: '', stderr: '' }))[0]; assert.ok(i.t === 'result' && i.interrupted === true);
});
test('long output says how long it really was', () => {
  const m = normalize(result({}, 'x'.repeat(7000)))[0]; assert.ok(m.t === 'result' && m.text.length === 6000 && m.truncated === 7000);
});
test('a line with several results does not borrow one structured result for all', () => {
  const e = { type: 'user', uuid: 'u', timestamp: 't', toolUseResult: { interrupted: true }, message: { content: [{ type: 'tool_result', tool_use_id: 'a', content: 'x' }, { type: 'tool_result', tool_use_id: 'b', content: 'y' }] } };
  assert.ok(normalize(e).every((m) => m.t === 'result' && !m.interrupted));
});

test('messages sent while Claude works, and Esc interrupts, show up in the chat', () => {
  const sent = (commandMode: string, origin?: object) => normalize({ type: 'attachment', uuid: 'q', attachment: { type: 'queued_command', prompt: 'also do the docs', commandMode, origin } });
  assert.deepEqual(sent('prompt', { kind: 'human' }).map((m) => [m.t, (m as { text: string }).text]), [['user', 'also do the docs']]);
  assert.deepEqual(sent('task-notification'), []);
  assert.deepEqual(sent('prompt', { kind: 'task-notification' }), []);
  const stop = normalize({ type: 'user', uuid: 'i', message: { content: [{ type: 'text', text: '[Request interrupted by user for tool use]' }] } });
  assert.deepEqual(stop.map((m) => [m.t, (m as { text: string }).text]), [['note', 'Interrupted']]);
});

test('messages typed in the terminal that Claude has not read yet are listed as waiting', () => {
  const f = join(mkdtempSync(join(tmpdir(), 'q-')), 's.jsonl');
  const op = (operation: string, content?: string) => JSON.stringify({ type: 'queue-operation', operation, content });
  writeFileSync(f, [op('enqueue', 'first'), op('enqueue', '<task-notification>x'), op('enqueue', 'second'), op('enqueue', 'third'), op('dequeue'), op('remove', 'third')].join('\n') + '\n');
  assert.deepEqual(pendingTyped(f), ['second']);
});
