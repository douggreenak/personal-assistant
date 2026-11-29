import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scanUsage } from '../src/code/transcript.ts';

const reply = (n: number, input: number, cacheRead: number) => JSON.stringify({ type: 'assistant', uuid: 'a' + n, timestamp: '2026-11-27T00:00:00Z', message: { id: 'm' + n, model: 'claude-sonnet-5-5', usage: { input_tokens: input, cache_read_input_tokens: cacheRead, cache_creation_input_tokens: 0, output_tokens: 5 }, content: [{ type: 'text', text: 'hi' }] } });
const compact = (post: number) => JSON.stringify({ type: 'system', subtype: 'compact_boundary', content: 'Conversation compacted', compactMetadata: { trigger: 'manual', preTokens: 150000, postTokens: post } });

test('context: /compact drops the context to the summary size right away, then the next reply measures it', () => {
  const f = join(mkdtempSync(join(tmpdir(), 'ctx-')), 's.jsonl');
  writeFileSync(f, [reply(1, 10, 140000), compact(12000)].join('\n') + '\n');
  assert.equal(scanUsage(f).lastContext, 12000);                       // right after the compact, before any new reply
  writeFileSync(f, [reply(1, 10, 140000), compact(12000), reply(2, 5, 13000)].join('\n') + '\n');
  assert.equal(scanUsage(f).lastContext, 13005);                       // the next reply's real usage takes over
  assert.equal(scanUsage(f).rows[0].messages, 2);                      // token totals are unaffected
});
