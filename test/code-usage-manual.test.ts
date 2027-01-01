import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../src/db.ts';
import { addManual, editManual, listManual, removeManual } from '../src/code/usagemanual.ts';
import { usageOverview } from '../src/code/manager.ts';

test('usage entered by hand: counted in the totals, editable and removable', () => {
  const dir = mkdtempSync(join(tmpdir(), 'man-')); const db = openDb(':memory:');
  const ctx = { db, cfg: { dataDir: dir, tz: 'UTC', code: { configDir: dir } } } as never;
  const day = new Date().toISOString().slice(0, 10);
  try {
    const a = addManual(ctx, { day, model: 'Opus', device: 'Laptop', input: 1_000_000, output: 500 });
    addManual(ctx, { day: '2020-01-01', model: 'Sonnet', cacheRead: 10 });
    let u = usageOverview(ctx);
    assert.equal(u.total.input + u.total.output + u.total.cacheRead, 1_000_510);
    assert.equal(u.today.input, 1_000_000); assert.equal(u.week.cacheRead, 0, 'an old entry only counts all time');
    assert.ok(u.total.cost > 15); assert.equal(u.days.at(-1)!.output, 500); assert.deepEqual(u.sessions, []);
    assert.deepEqual(u.byMachine.map((g) => g.key).sort(), ['Entered by hand', 'Laptop']);
    assert.equal(editManual(ctx, a.id, { day, model: 'Opus', device: 'Laptop', output: 7 }).input, 0);
    assert.equal(usageOverview(ctx).today.input, 0);
    for (const bad of [{ day }, { day: '2999-01-01', input: 1 }, { day: '2026-02-30', input: 1 }, { day, input: -1 }, { day, input: 1.5 }]) assert.throws(() => addManual(ctx, bad));
    removeManual(ctx, a.id); assert.equal(listManual(ctx).length, 1); assert.throws(() => removeManual(ctx, a.id), /no longer exists/);
    u = usageOverview(ctx); assert.equal(u.total.output, 0);
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
});
