import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addPicture, listPictures, removePicture } from '../src/code/usagepics.ts';
import { allowedFile } from '../src/code/media.ts';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

test('usage pictures: kept, listed newest first, readable back, removable; anything else is refused', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pics-')); const ctx = { cfg: { dataDir: dir } } as never;
  try {
    assert.deepEqual(listPictures(ctx), []);
    const a = addPicture(ctx, PNG, '../../My laptop.jpeg'), b = addPicture(ctx, PNG, 'My laptop.png');
    assert.equal(a.name, 'My_laptop.png'); assert.notEqual(a.id, b.id);
    assert.deepEqual(listPictures(ctx).map((p) => p.id), [b.id, a.id]);
    assert.deepEqual(readFileSync(allowedFile(ctx, a.path).file), PNG);
    assert.throws(() => addPicture(ctx, Buffer.from('<svg/>'), 'x.svg'), /not a PNG/);
    assert.throws(() => removePicture(ctx, '../settings.json'), /No such picture/);
    removePicture(ctx, a.id); assert.deepEqual(listPictures(ctx).map((p) => p.id), [b.id]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
