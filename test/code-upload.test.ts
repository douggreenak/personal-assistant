import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { UPLOAD_MAX, writeUpload } from '../src/code/manager.ts';

const chunks = (n: number, size = 1024 * 1024) => Readable.from((function* () { const c = Buffer.alloc(size, 7); for (let i = 0; i < n; i++) yield c; })());

test('an upload is streamed to disk, past the old 50 MB limit; a broken or empty one leaves nothing behind', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'up-'));
  try {
    const file = await writeUpload(dir, { stream: chunks(80), length: 80 * 1024 * 1024 }, '../Big Video.MOV');
    assert.equal(statSync(file).size, 80 * 1024 * 1024); assert.match(file, /\/\d+-Big_Video\.mov$/);
    rmSync(file);
    await assert.rejects(writeUpload(dir, { stream: chunks(1), length: UPLOAD_MAX + 1 }, 'huge.bin'), /up to 2 GB/);
    await assert.rejects(writeUpload(dir, { stream: Readable.from([]) }, 'empty.bin'), /empty/);
    const broken = Readable.from((function* () { yield Buffer.alloc(10); throw new Error('the connection dropped'); })());
    await assert.rejects(writeUpload(dir, { stream: broken }, 'half.bin'), /did not finish/);
    assert.deepEqual(readdirSync(dir), []);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
