import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { makeCtx } from './helpers.ts';
import { importTickets, ensureNumbers } from '../src/unify.ts';
import { createWorkflow, updateWorkflow, deleteWorkflow, cleanFieldValues, getWorkflow, WorkflowError } from '../src/workflows.ts';

test('a task is light; a stage or partial progress turns it into a ticket; 100% finishes a task', () => {
  const { ctx } = makeCtx([]); const it = ctx.items;
  const a = it.create({ kind: 'task', title: 'Plain task' }).item;
  assert.equal(a.kind, 'task'); assert.equal(a.pipelineId, null); assert.equal(a.stageId, null); assert.ok(a.number >= 1);
  assert.equal(it.setProgress(a.id, 0).kind, 'task');
  const p = it.setProgress(a.id, 40);   // partly done → a ticket in "In progress"
  assert.equal(p.kind, 'ticket'); assert.equal(p.pipelineId, 'work'); assert.equal(p.stageId, 'in_progress'); assert.equal(p.progress, 40); assert.equal(p.state, 'open');
  const b = it.create({ kind: 'task', title: 'Another' }).item;
  const s = it.setStage(b.id, 'review');   // given a stage → a ticket
  assert.equal(s.kind, 'ticket'); assert.equal(s.stageLabel, 'Review');
  const done = it.setStage(b.id, 'done'); assert.equal(done.state, 'done'); assert.ok(done.closedAt);   // last stage = closed
  assert.equal(it.setStage(b.id, 'todo').state, 'open'); assert.equal(it.get(b.id)!.closedAt, null);       // leaving it reopens
  const c = it.create({ kind: 'task', title: 'Quick one' }).item;
  const f = it.setProgress(c.id, 100); assert.equal(f.state, 'done'); assert.equal(f.kind, 'task'); assert.equal(f.pipelineId, null);   // done, not promoted
  const t = it.create({ kind: 'ticket', title: 'Broken' }).item;   // tickets start in the default workflow's first stage
  assert.equal(t.pipelineId, 'it'); assert.equal(t.stageId, 'reported'); assert.equal(it.setProgress(t.id, 100).state, 'open', 'a ticket is closed by its stage, not by its percentage');
  assert.throws(() => it.setStage(t.id, 'nonsense'), WorkflowError);
});

test('items can be found by number, comments and edits are recorded, and the same message never files two tickets', () => {
  const { ctx } = makeCtx([]); const it = ctx.items;
  const a = it.create({ kind: 'task', title: 'First' }).item, b = it.create({ kind: 'task', title: 'Second' }).item;
  assert.equal(b.number, a.number + 1); assert.equal(it.find('#' + a.number)!.id, a.id); assert.equal(it.find(String(b.number))!.id, b.id);
  it.comment(a.id, 'a note'); it.update(a.id, { title: 'First!', tags: ['x', 'x', 'y'], assignee: 'Sam' });
  const d = it.detail(a.id); assert.deepEqual(d.item.tags, ['x', 'y']); assert.deepEqual(d.events.map((e) => e.type), ['created', 'comment', 'updated']);
  assert.throws(() => it.comment(a.id, '  '), WorkflowError); assert.throws(() => it.update(a.id, { priority: 'asap' }), WorkflowError);
  assert.deepEqual(it.list({ q: 'first' }).map((x) => x.id), [a.id]); assert.deepEqual(it.list({ tag: 'y' }).map((x) => x.id), [a.id]); assert.equal(it.list({ q: '#' + b.number }).length, 1);
});

test('workflows: edit stages and fields; a stage in use needs somewhere to go; the last stage closes', () => {
  const { ctx } = makeCtx([]); const db = ctx.db; const it = ctx.items;
  const wf = createWorkflow(db, { name: 'Purchase', stages: [{ label: 'Quote' }, { label: 'Ordered' }, { label: 'Received' }], fields: [{ label: 'Vendor', type: 'text' }, { label: 'Cost', type: 'number' }, { label: 'Rush', type: 'checkbox' }, { label: 'Kind', type: 'select', options: ['AV', 'IT'] }] });
  assert.deepEqual(wf.stages.map((s) => s.id), ['quote', 'ordered', 'received']); assert.deepEqual(wf.fields.map((f) => f.id), ['vendor', 'cost', 'rush', 'kind']);
  const x = it.create({ kind: 'ticket', title: 'SDI card', pipelineId: wf.id, fields: { vendor: 'B&H', cost: '149.5', rush: true } }).item;
  assert.equal(x.stageId, 'quote'); assert.deepEqual(x.fields, { vendor: 'B&H', cost: 149.5, rush: true });
  assert.throws(() => cleanFieldValues(wf, { kind: 'Plumbing' }), WorkflowError); assert.throws(() => cleanFieldValues(wf, { cost: 'lots' }), WorkflowError);
  it.setStage(x.id, 'ordered');
  assert.throws(() => updateWorkflow(db, wf.id, { stages: [{ id: 'quote', label: 'Quote' }, { id: 'received', label: 'Received' }] }), /Choose where they should go/);   // "ordered" has an item in it
  const up = updateWorkflow(db, wf.id, { name: 'Purchases', stages: [{ id: 'quote', label: 'Get a quote' }, { id: 'received', label: 'Received' }, { id: 'paid', label: 'Paid' }], moveStages: { ordered: 'received' } });
  assert.equal(up.name, 'Purchases'); const m = it.get(x.id)!; assert.equal(m.stageId, 'received'); assert.equal(m.state, 'open', '"received" is no longer the last stage');
  it.setStage(x.id, 'paid'); assert.equal(it.get(x.id)!.state, 'done');
  assert.throws(() => deleteWorkflow(db, wf.id), /still use this workflow/);
  it.setWorkflow(x.id, 'it'); assert.equal(it.get(x.id)!.pipelineId, 'it'); assert.equal(it.get(x.id)!.stageId, 'reported'); assert.equal(it.get(x.id)!.state, 'open');
  deleteWorkflow(db, wf.id); assert.throws(() => getWorkflow(db, wf.id), WorkflowError);
});

// The old ticket tracker's database, exactly as it was written (data/tickets.db).
function oldTicketsDb(path: string, f: (db: DatabaseSync) => void): void {
  const db = new DatabaseSync(path);
  db.exec(`CREATE TABLE pipelines (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, stages TEXT NOT NULL, is_default INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE tickets (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', pipeline_id TEXT NOT NULL, stage_id TEXT NOT NULL, priority TEXT NOT NULL DEFAULT 'normal', assignee TEXT NOT NULL DEFAULT '', requester TEXT NOT NULL DEFAULT '', category TEXT NOT NULL DEFAULT '', tags TEXT NOT NULL DEFAULT '[]', due_at TEXT, source TEXT NOT NULL DEFAULT '', external_ref TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, closed_at TEXT);
    CREATE TABLE events (id INTEGER PRIMARY KEY AUTOINCREMENT, ticket_id INTEGER NOT NULL, at TEXT NOT NULL, actor TEXT NOT NULL, type TEXT NOT NULL, data TEXT NOT NULL DEFAULT '{}');`);
  f(db); db.close();
}

test('importing the old ticket tracker: numbers kept, mirrored items merged not duplicated, history and comments carried over, runs once', () => {
  const { ctx } = makeCtx([]); const db = ctx.db; const dir = mkdtempSync(join(tmpdir(), 'tk-')); const path = join(dir, 'tickets.db');
  const stages = JSON.stringify([{ id: 'reported', label: 'Reported' }, { id: 'diagnosing', label: 'Diagnosing' }, { id: 'closed', label: 'Closed' }]);
  // an item the assistant had created from a message, mirrored to ticket 7; and a plain task
  const mirror = ctx.items.create({ kind: 'ticket', title: 'Encoder', backend: 'ticketing', backendRef: '7', externalKey: 'ticketing:7', stageId: 'reported', stageLabel: 'Reported', sourceMessageId: null }).item;
  const task = ctx.items.create({ kind: 'task', title: 'Order cables' }).item;
  oldTicketsDb(path, (t) => {
    t.prepare('INSERT INTO pipelines VALUES (?,?,?,1)').run('it', 'IT ticket', stages);
    t.prepare("INSERT INTO pipelines VALUES ('av','AV',?,0)").run(stages);
    const ins = t.prepare("INSERT INTO tickets (id, title, description, pipeline_id, stage_id, priority, assignee, tags, created_at, updated_at, closed_at, source) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)");
    ins.run(7, 'Encoder dropping frames', 'SDI card?', 'it', 'diagnosing', 'high', 'Sam', '["av"]', '2026-01-01T00:00:00.000Z', '2026-01-02T00:00:00.000Z', null, 'assistant');
    ins.run(3, 'Old closed one', '', 'av', 'closed', 'normal', '', '[]', '2025-12-01T00:00:00.000Z', '2025-12-02T00:00:00.000Z', '2025-12-02T00:00:00.000Z', 'ui');
    const ev = t.prepare('INSERT INTO events (ticket_id, at, actor, type, data) VALUES (?,?,?,?,?)');
    ev.run(7, '2026-01-01T00:00:00.000Z', 'assistant', 'created', '{}'); ev.run(7, '2026-01-02T00:00:00.000Z', 'ui', 'stage_changed', '{"from":"reported","to":"diagnosing"}'); ev.run(7, '2026-01-02T01:00:00.000Z', 'ui', 'comment', '{"body":"Swapped the cable"}');
  });
  db.exec('UPDATE items SET number = NULL');
  const r = importTickets(db, path); assert.deepEqual(r, { imported: 1, merged: 1 });
  ensureNumbers(db);
  const e = ctx.items.get(mirror.id)!;   // the mirrored item IS ticket #7 now
  assert.equal(e.number, 7); assert.equal(e.title, 'Encoder dropping frames'); assert.equal(e.stageId, 'diagnosing'); assert.equal(e.stageLabel, 'Diagnosing'); assert.equal(e.assignee, 'Sam'); assert.deepEqual(e.tags, ['av']); assert.equal(e.backend, 'local'); assert.equal(e.backendRef, null);
  assert.equal(ctx.items.list({ state: 'all', kind: 'ticket' }).length, 2, 'no duplicate for the mirrored ticket');
  const old = ctx.items.byNumber(3)!; assert.equal(old.state, 'done'); assert.equal(old.pipelineId, 'av'); assert.ok(old.closedAt);
  assert.deepEqual(ctx.items.events(e.id).map((x) => x.type), ['created', 'stage', 'comment']);
  assert.ok(ctx.items.get(task.id)!.number > 7, 'other items are numbered after the imported tickets'); assert.equal(new Set(ctx.items.list({ state: 'all' }).map((i) => i.number)).size, 3);
  assert.ok(ctx.db.prepare("SELECT 1 FROM pipelines WHERE id = 'av'").get(), 'the old workflows come across');
  assert.equal(importTickets(db, path), null, 'runs only once');
});

test('importing with no old tracker file is harmless', () => {
  const { ctx } = makeCtx([]); ctx.items.create({ kind: 'task', title: 'x' });
  assert.equal(importTickets(ctx.db, join(tmpdir(), 'does-not-exist.db')), null); assert.equal(ensureNumbers(ctx.db), 0);
});
