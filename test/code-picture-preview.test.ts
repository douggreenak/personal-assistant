import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeCtx } from './helpers.ts';
import { uploadedFile } from '../src/code/routes.ts';
import { thumbnail } from '../src/code/media.ts';

const base = mkdtempSync(join(tmpdir(), 'pic-')); const root = join(base, 'ws'); mkdirSync(join(root, 'demo'), { recursive: true }); mkdirSync(join(base, 'outside'));
const { ctx } = makeCtx([], { env: { ASSISTANT_DATA: join(base, 'data'), CODE_ROOT: root } });
writeFileSync(join(root, 'demo', 'shot.png'), 'x'); writeFileSync(join(root, 'demo', 'notes.txt'), 'x'); writeFileSync(join(base, 'outside', 'secret.png'), 'x');
symlinkSync(join(base, 'outside', 'secret.png'), join(root, 'demo', 'link.png'));

test('files inside the projects folder can be previewed; private, hidden and outside files cannot', () => {
  assert.equal(uploadedFile(ctx, join(root, 'demo', 'shot.png')).type, 'image/png');
  assert.equal(uploadedFile(ctx, join(root, 'demo', 'notes.txt')).type, 'text/plain; charset=utf-8');
  mkdirSync(join(root, '.ssh')); writeFileSync(join(root, '.ssh', 'notes.txt'), 'x'); writeFileSync(join(root, 'demo', 'credentials.md'), 'x'); writeFileSync(join(root, 'demo', 'server.pem'), 'x');
  for (const f of [join(root, '.ssh', 'notes.txt'), join(root, 'demo', 'credentials.md'), join(root, 'demo', 'server.pem')]) assert.throws(() => uploadedFile(ctx, f), /Not an uploaded file/);
  assert.throws(() => uploadedFile(ctx, join(base, 'outside', 'secret.png')), /Not an uploaded file/);
  assert.throws(() => uploadedFile(ctx, join(root, 'demo', 'link.png')), /Not an uploaded file/);   // a link out of the folder is followed, then refused
  assert.throws(() => uploadedFile(ctx, join(root, 'demo', 'missing.png')), /No such file/);
});

test('thumbnails: the start of a text file, and nothing but existence for the rest', async () => {
  writeFileSync(join(root, 'demo', 'long.md'), 'a'.repeat(5000)); writeFileSync(join(root, 'demo', 'sheet.xlsx'), 'x');
  assert.equal((await thumbnail(ctx, join(root, 'demo', 'long.md'))).data.length, 700);
  assert.equal((await thumbnail(ctx, join(root, 'demo', 'sheet.xlsx'))).data.length, 0);
  await assert.rejects(thumbnail(ctx, join(base, 'outside', 'secret.png')), /Not an uploaded file/);
});
