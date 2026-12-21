import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeCtx } from './helpers.ts';
import { uploadedFile } from '../src/code/routes.ts';

const base = mkdtempSync(join(tmpdir(), 'pic-')); const root = join(base, 'ws'); mkdirSync(join(root, 'demo'), { recursive: true }); mkdirSync(join(base, 'outside'));
const { ctx } = makeCtx([], { env: { ASSISTANT_DATA: join(base, 'data'), CODE_ROOT: root } });
writeFileSync(join(root, 'demo', 'shot.png'), 'x'); writeFileSync(join(root, 'demo', 'notes.txt'), 'x'); writeFileSync(join(base, 'outside', 'secret.png'), 'x');
symlinkSync(join(base, 'outside', 'secret.png'), join(root, 'demo', 'link.png'));

test('pictures inside the projects folder can be previewed; other files and anything outside cannot', () => {
  assert.equal(uploadedFile(ctx, join(root, 'demo', 'shot.png')).type, 'image/png');
  assert.throws(() => uploadedFile(ctx, join(root, 'demo', 'notes.txt')), /Not an uploaded file/);
  assert.throws(() => uploadedFile(ctx, join(base, 'outside', 'secret.png')), /Not an uploaded file/);
  assert.throws(() => uploadedFile(ctx, join(root, 'demo', 'link.png')), /Not an uploaded file/);   // a link out of the folder is followed, then refused
  assert.throws(() => uploadedFile(ctx, join(root, 'demo', 'missing.png')), /No such file/);
});
