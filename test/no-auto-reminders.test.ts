import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeCtx, legacyReminder } from './helpers.ts';
import { storeMessage, processNext } from '../src/pipeline.ts';
import { nagTick } from '../src/nag.ts';
import { canopySync } from '../src/sync/canopy.ts';

const act = (o: Record<string, unknown>) => ({ confidence: 0.9, flags: [], why: 'test', ...o });
const NOW = new Date('2026-11-24T20:00:00Z');

test('no reminders exist any more: whatever asks for one (code, AI, web UI) gets a plain task that never nags', async () => {
  const { ctx, notify } = makeCtx([
    { actions: [act({ op: 'create', kind: 'reminder', title: 'Pay the water bill', dueAt: '2026-11-25T09:00' })] },
    { actions: [act({ op: 'create', kind: 'reminder', title: 'Reply to Sam', dueAt: '2026-11-25T09:00' })] },
  ], { now: NOW });
  const direct = ctx.items.create({ kind: 'reminder', title: 'Do the thing', dueAt: NOW.toISOString() }, 'owner').item;
  storeMessage(ctx, { source: 'voice', sourceId: 'b', sender: 'me', body: 'remind me to pay the water bill tomorrow at 9' });
  storeMessage(ctx, { source: 'email', sourceId: 'c', sender: 'sam@example.com', subject: 'please remind me', body: 'Please remind me to reply, thanks' });
  while (await processNext(ctx)) { /* drain */ }
  const all = ctx.items.list({ state: 'all' });
  assert.ok(all.length >= 2); assert.ok(all.every((i) => i.kind !== 'reminder' && i.nextNagAt === null));
  assert.equal(direct.kind, 'task'); assert.equal(all.find((i) => i.title === 'Pay the water bill')!.dueAt, '2026-11-25T18:00:00.000Z');
  assert.equal(await nagTick(ctx), 0); assert.equal(notify.sent.filter((m) => /Reminder|reminder/.test(m.text ?? String(m))).length, 0);
});

test('old reminders are turned into plain tasks at startup and stop nagging', () => {
  const { ctx } = makeCtx([], { now: NOW });
  const r = legacyReminder(ctx, { title: 'Old one', dueAt: NOW.toISOString() }); assert.equal(r.kind, 'reminder');
  assert.equal(ctx.items.retireReminders(), 1);
  const after = ctx.items.get(r.id)!; assert.equal(after.kind, 'task'); assert.equal(after.nextNagAt, null); assert.equal(ctx.items.retireReminders(), 0);
});

test('Canopy sync mirrors due tasks as plain tasks, never as nagging reminders', async () => {
  const { ctx, notify } = makeCtx([], { now: NOW });
  ctx.canopy = { upcoming: async () => ({ tasks: [{ id: 't1', title: 'Essay', dueDate: '2026-11-25T00:00:00Z' }], overdue: { tasks: [{ id: 't2', title: 'Lab', dueDate: '2026-11-20T00:00:00Z' }] }, exams: [{ id: 'e1', title: 'Midterm', date: '2026-11-26T00:00:00Z' }] }), tasks: async () => [], classes: async () => [], gradeHistory: async () => [] } as never;
  await canopySync(ctx);
  const items = ctx.items.list({ state: 'open' }); assert.ok(items.length >= 3);
  assert.ok(items.every((i) => i.kind !== 'reminder' && i.nextNagAt === null));
  assert.equal(await nagTick(ctx), 0); assert.equal(notify.sent.length, 0);
});
