import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeCtx } from './helpers.ts';
import { readDraft, saveDraft } from '../src/drafts.ts';

test('a prompt box draft is shared: saved, read back, numbered by change, and cleared', () => {
  const { ctx } = makeCtx([], { env: { ASSISTANT_DATA: mkdtempSync(join(tmpdir(), 'drafts-')) } });
  assert.deepEqual(readDraft(ctx, 'code:abc'), { rev: 0, text: '', files: [] });
  const a = saveDraft(ctx, 'code:abc', 'hello', [{ path: '/w/.claude-uploads/a.png', name: 'a.png', type: 'image/png', size: 3 }, { name: 'still uploading' }]);
  assert.equal(a.rev, 1); assert.equal(a.files.length, 1); assert.deepEqual(readDraft(ctx, 'code:abc'), a);
  assert.equal(saveDraft(ctx, 'code:abc', 'hello', a.files).rev, 1);   // nothing changed
  assert.equal(saveDraft(ctx, 'code:abc', '', []).rev, 2);
  assert.equal(readDraft(ctx, 'home').rev, 0);   // each box is its own
  assert.throws(() => saveDraft(ctx, 'nonsense', 'x', []), /Unknown draft/);
  assert.throws(() => saveDraft(ctx, 'home', 'x'.repeat(100_001), []), /too long/);
});
