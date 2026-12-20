import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { kvGet, kvSet, nowIso, type Db } from './db.ts';
import { seedWorkflows } from './workflows.ts';

type Row = Record<string, unknown>;
const FLAG = 'unified.tickets.v1';

/** Gives every item without one a number (#1, #2 …), oldest first, continuing after the highest number in use. */
export function ensureNumbers(db: Db): number {
  const missing = db.prepare('SELECT id FROM items WHERE number IS NULL ORDER BY created_at, rowid').all() as { id: string }[];
  if (!missing.length) return 0;
  let n = ((db.prepare('SELECT MAX(number) AS m FROM items').get() as { m: number | null }).m ?? 0);
  const up = db.prepare('UPDATE items SET number = ? WHERE id = ?');
  const own = !db.isTransaction; if (own) db.exec('BEGIN');
  try { for (const r of missing) up.run(++n, r.id); if (own) db.exec('COMMIT'); } catch (e) { if (own) { try { db.exec('ROLLBACK'); } catch { /* none open */ } } throw e; }
  return missing.length;
}

/** One-time merge of the old ticket tracker (data/tickets.db) into the main database.
 *  - Every ticket becomes an item that keeps its number (ticket #7 stays #7); tickets the assistant had mirrored as items are the same record, not duplicated.
 *  - Workflows, tags, assignee, comments and history come across. tickets.db itself is left untouched, as a backup.
 *  - Runs once (a flag in the kv table), all in one transaction: if anything fails nothing is changed and the next start tries again. */
export function importTickets(db: Db, ticketsDbPath: string): { imported: number; merged: number } | null {
  if (kvGet(db, FLAG)) return null;
  if (!existsSync(ticketsDbPath)) { kvSet(db, FLAG, nowIso() + ' (no tickets.db)'); return null; }
  const src = new DatabaseSync(ticketsDbPath, { readOnly: true });
  let imported = 0, merged = 0;
  try {
    const has = (src.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'tickets'").get()) as Row | undefined;
    if (!has) { kvSet(db, FLAG, nowIso() + ' (empty)'); return { imported: 0, merged: 0 }; }
    const pipes = src.prepare('SELECT * FROM pipelines').all() as Row[];
    const tickets = src.prepare('SELECT * FROM tickets ORDER BY id').all() as Row[];
    const events = src.prepare('SELECT * FROM events ORDER BY id').all() as Row[];
    db.exec('BEGIN');
    try {
      seedWorkflows(db);
      for (const p of pipes) {   // keep any workflow that isn't already here; the default one stays the default
        if (db.prepare('SELECT 1 FROM pipelines WHERE id = ?').get(p.id as string)) continue;
        const sort = ((db.prepare('SELECT MAX(sort) AS m FROM pipelines').get() as { m: number | null }).m ?? 0) + 1;
        try { db.prepare('INSERT INTO pipelines (id, name, stages, fields, is_default, sort) VALUES (?,?,?,?,0,?)').run(p.id as string, p.name as string, p.stages as string, '[]', sort); }
        catch { db.prepare('INSERT INTO pipelines (id, name, stages, fields, is_default, sort) VALUES (?,?,?,?,0,?)').run(p.id as string, `${p.name as string} (imported)`, p.stages as string, '[]', sort); }
      }
      const stagesOf = new Map<string, { id: string; label: string }[]>();
      for (const p of db.prepare('SELECT id, stages FROM pipelines').all() as { id: string; stages: string }[]) stagesOf.set(p.id, JSON.parse(p.stages));
      db.exec('UPDATE items SET number = NULL');   // numbers are new: ticket numbers are assigned first so they keep their old ones
      const itemOf = new Map<number, string>();
      for (const t of tickets) {
        const tid = t.id as number; const stages = stagesOf.get(t.pipeline_id as string) ?? []; const st = stages.find((s) => s.id === t.stage_id);
        const closed = (t.closed_at as string | null) ?? null;
        // The assistant mirrored each ticket it made as an item (backend 'ticketing', backend_ref = ticket id): that item IS the ticket now.
        const mirror = db.prepare("SELECT id, state FROM items WHERE (backend = 'ticketing' AND backend_ref = ?) OR external_key = ?").get(String(tid), `ticketing:${tid}`) as { id: string; state: string } | undefined;
        const id = mirror?.id ?? randomUUID();
        const state = mirror?.state === 'dropped' ? 'dropped' : closed ? 'done' : 'open';
        const vals = [t.title, (t.description as string) ?? '', 'ticket', t.pipeline_id, t.stage_id, st?.label ?? t.stage_id, state, t.priority, t.assignee ?? '', t.requester ?? '', t.category ?? '', t.tags ?? '[]', t.due_at ?? null, closed, t.updated_at, tid] as (string | number | null)[];
        if (mirror) {
          db.prepare(`UPDATE items SET title=?, detail=?, kind=?, pipeline_id=?, stage_id=?, stage_label=?, state=?, priority=?, assignee=?, requester=?, category=?, tags=?, due_at=?, closed_at=?, updated_at=?, number=?, backend='local', backend_ref=NULL WHERE id = ?`).run(...vals, id);
          merged++;
        } else {
          db.prepare(`INSERT INTO items (title, detail, kind, pipeline_id, stage_id, stage_label, state, priority, assignee, requester, category, tags, due_at, closed_at, updated_at, number, id, created_at, backend, external_key) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?, 'local', ?)`)
            .run(...vals, id, t.created_at as string, `ticketing:${tid}`);
          db.prepare('INSERT INTO item_events (item_id, at, actor, type, data) VALUES (?,?,?,?,?)').run(id, t.created_at as string, (t.source as string) || 'ui', 'created', JSON.stringify({ kind: 'ticket', backend: 'local' }));
          imported++;
        }
        itemOf.set(tid, id);
        if (t.closed_at) db.prepare('UPDATE items SET progress = 100 WHERE id = ?').run(id);
      }
      const have = db.prepare('SELECT COUNT(*) AS n FROM item_events WHERE item_id = ? AND at = ? AND type = ? AND data = ?');
      for (const e of events) {   // comments and history; "created" is already recorded
        const id = itemOf.get(e.ticket_id as number); if (!id || e.type === 'created') continue;
        const type = e.type === 'stage_changed' ? 'stage' : (e.type as string);
        if ((have.get(id, e.at as string, type, e.data as string) as { n: number }).n) continue;
        db.prepare('INSERT INTO item_events (item_id, at, actor, type, data) VALUES (?,?,?,?,?)').run(id, e.at as string, e.actor as string, type, e.data as string);
      }
      ensureNumbers(db);
      kvSet(db, FLAG, `${nowIso()} (${imported} imported, ${merged} merged)`);
      db.exec('COMMIT');
    } catch (e) { try { db.exec('ROLLBACK'); } catch { /* none open */ } throw e; }
  } finally { src.close(); }
  return { imported, merged };
}
