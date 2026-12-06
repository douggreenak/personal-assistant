import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeCtx } from './helpers.ts';
import { storeMessage, processNext } from '../src/pipeline.ts';
import { nagTick } from '../src/nag.ts';
import { canopySync } from '../src/sync/canopy.ts';

const act = (o: Record<string, unknown>) => ({ confidence: 0.9, flags: [], why: 'test', ...o });
const NOW = new Date('2026-11-24T20:00:00Z');

test('no reminders on the assistant\'s own initiative: a reminder made without an owner request is stored as a plain task and never nags', async () => {
  const { ctx, notify } = makeCtx([], { now: NOW });
  const { item } = ctx.items.create({ kind: 'reminder', title: 'Do the thing', dueAt: NOW.toISOString() }, 'assistant');
  assert.equal(item.kind, 'task'); assert.equal(item.nextNagAt, null);
  assert.equal(await nagTick(ctx), 0); assert.equal(notify.sent.length, 0);
});

test('no reminders from the capture engine unless the owner asked for one in their own words', async () => {
  const { ctx } = makeCtx([
    { actions: [act({ op: 'create', kind: 'reminder', title: 'Pay the electric bill', dueAt: '2026-11-25T09:00' })] },
    { actions: [act({ op: 'create', kind: 'reminder', title: 'Pay the water bill', dueAt: '2026-11-25T09:00' })] },
    { actions: [act({ op: 'create', kind: 'reminder', title: 'Reply to Sam', dueAt: '2026-11-25T09:00' })] },
  ], { now: NOW });
  storeMessage(ctx, { source: 'voice', sourceId: 'a', sender: 'me', body: 'pay the electric bill tomorrow morning' });          // owner, but no request to be reminded
  storeMessage(ctx, { source: 'voice', sourceId: 'b', sender: 'me', body: 'remind me to pay the water bill tomorrow at 9' });   // explicit
  storeMessage(ctx, { source: 'email', sourceId: 'c', sender: 'sam@example.com', subject: 'please remind me', body: 'Please remind me to reply, thanks' });   // someone else's words
  while (await processNext(ctx)) { /* drain */ }
  const by = (t: string) => ctx.items.list({ state: 'all' }).find((i) => i.title === t)!;
  assert.equal(by('Pay the electric bill').kind, 'task'); assert.equal(by('Pay the electric bill').nextNagAt, null);
  assert.equal(by('Pay the water bill').kind, 'reminder'); assert.ok(by('Pay the water bill').nextNagAt);
  assert.equal(by('Reply to Sam')?.kind ?? 'task', 'task');
});

test('Canopy sync mirrors due tasks as plain tasks, never as nagging reminders', async () => {
  const { ctx, notify } = makeCtx([], { now: NOW });
  ctx.canopy = { upcoming: async () => ({ tasks: [{ id: 't1', title: 'Essay', dueDate: '2026-11-25T00:00:00Z' }], overdue: { tasks: [{ id: 't2', title: 'Lab', dueDate: '2026-11-20T00:00:00Z' }] }, exams: [{ id: 'e1', title: 'Midterm', date: '2026-11-26T00:00:00Z' }] }), tasks: async () => [], classes: async () => [], gradeHistory: async () => [] } as never;
  await canopySync(ctx);
  const items = ctx.items.list({ state: 'open' }); assert.ok(items.length >= 3);
  assert.ok(items.every((i) => i.kind !== 'reminder' && i.nextNagAt === null));
  assert.equal(await nagTick(ctx), 0); assert.equal(notify.sent.length, 0);
});
