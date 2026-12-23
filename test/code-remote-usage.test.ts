import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { makeCtx } from './helpers.ts';
import { scanUsage } from '../src/code/transcript.ts';
import { ingestRemoteUsage } from '../src/code/remoteusage.ts';
import * as C from '../src/code/manager.ts';
// @ts-expect-error plain JS script shipped for other machines
import { aggregateFile } from '../scripts/claude-usage-report.mjs';

const dir = join(import.meta.dirname, 'fixtures', 'code');
const files = readdirSync(dir).filter((f) => f.endsWith('.jsonl')).map((f) => join(dir, f));
const key = (r: { day: string; model: string }) => r.day + '|' + r.model;

test('the reporter counts exactly like the server does', () => {
  assert.ok(files.length > 0);
  for (const f of files) {
    const mine = [...aggregateFile(f, 'America/Anchorage')].map(({ day, model, input, output, cacheRead, cacheWrite, messages }: Record<string, unknown>) => ({ day, model, input, output, cacheRead, cacheWrite, messages })).sort((a, b) => key(a as never).localeCompare(key(b as never)));
    const theirs = scanUsage(f, 'America/Anchorage').rows.map(({ day, model, input, output, cacheRead, cacheWrite, messages }) => ({ day, model, input, output, cacheRead, cacheWrite, messages })).sort((a, b) => key(a).localeCompare(key(b)));
    assert.deepEqual(mine, theirs, f);
  }
});

test('another machine\'s usage joins the totals and is grouped by machine', () => {
  const { ctx } = makeCtx();
  const rows = files.flatMap((f) => aggregateFile(f, 'America/Anchorage'));
  const before = C.usageOverview(ctx, 30).total;
  const r = ingestRemoteUsage(ctx, { machine: 'Work Mac', rows }); assert.equal(r.accepted, rows.length);
  const ov = C.usageOverview(ctx, 30);
  assert.ok(ov.total.output > before.output && ov.total.messages > before.messages);
  const m = ov.byMachine.find((x: { key: string }) => x.key === 'Work Mac'); assert.ok(m && m.output > 0);
  // sending the same report again never double-counts
  ingestRemoteUsage(ctx, { machine: 'Work Mac', rows }); assert.equal(C.usageOverview(ctx, 30).total.output, ov.total.output);
  // a second machine keeps its own sessions
  ingestRemoteUsage(ctx, { machine: 'PC', rows }); assert.equal(C.usageOverview(ctx, 30).byMachine.length, 2 + (before.messages ? 1 : 0));
});

test('bad reports are refused or skipped', () => {
  const { ctx } = makeCtx();
  assert.throws(() => ingestRemoteUsage(ctx, { machine: '../etc', rows: [] }), /machine/);
  assert.throws(() => ingestRemoteUsage(ctx, { machine: 'ok' }), /rows/);
  const r = ingestRemoteUsage(ctx, { machine: 'ok', rows: [{ session: 'bad id!', day: '2026-01-01', model: 'm' }, { session: 's1', day: 'nope', model: 'm' }, { session: 's1', day: '2026-01-01', model: 'm', input: -5, output: 'x', cacheRead: 1e30, cacheWrite: 3, messages: 2 }] });
  assert.equal(r.accepted, 1);
  const o = C.usageOverview(ctx, 30).total; assert.equal(o.input, 0); assert.equal(o.output, 0); assert.equal(o.cacheWrite, 3);
});
