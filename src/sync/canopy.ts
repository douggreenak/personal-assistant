import type { Ctx } from '../ctx.ts';
import { kvGet, kvSet } from '../db.ts';

/**
 * Two-way sync with Canopy. Reads use the read-only token.
 *  - Canopy tasks (entered by the user) due soon or overdue are mirrored as plain tasks (deduped by external key). They never nag: reminders exist only when the owner asks for one.
 *  - PowerSchool assignments never become items.
 *  - Exams and grade drops become alerts.
 *  - Things finished in Canopy close their local mirror and any pending due-reminder.
 */
export async function canopySync(ctx: Ctx): Promise<{ created: number; closed: number }> {
  const c = ctx.canopy; if (!c) return { created: 0, closed: 0 };
  let created = 0, closed = 0;
  const today = (await c.upcoming(2));
  const mk = (key: string, title: string, detail = '', priority = 'normal') => {
    const r = ctx.items.create({ kind: 'task', title, detail, priority, externalKey: key, backend: 'local' }, 'canopy-sync');
    if (r.created) created++;
  };

  // PowerSchool-synced assignments are deliberately NOT turned into items: only tasks the user entered
  // themselves (Canopy tasks) are mirrored. Leaving assignment ids out of `stillDue` also closes any
  // PowerSchool items created before this rule.
  const stillDue = new Set<string>();
  for (const t of today.tasks) { stillDue.add(t.id); mk(`canopy:due:${t.id}:${t.dueDate.slice(0, 10)}`, `Due ${t.dueDate.slice(0, 10)}: ${t.title}`); }
  for (const t of today.overdue.tasks) { stillDue.add(t.id); mk(`canopy:overdue:${t.id}`, `OVERDUE: ${t.title} (was due ${t.dueDate.slice(0, 10)})`, '', 'high'); }
  for (const e of today.exams) mk(`canopy:exam:${e.id}:${e.date.slice(0, 10)}`, `Exam ${e.date.slice(0, 10)}: ${e.title}`);

  // Anything with a due-reminder that is no longer upcoming/overdue was completed (or moved) in Canopy: stop nagging.
  const open = ctx.db.prepare("SELECT id, external_key FROM items WHERE state = 'open' AND (external_key LIKE 'canopy:due:%' OR external_key LIKE 'canopy:overdue:%' OR external_key LIKE 'canopy:missing:%' OR external_key LIKE 'canopy:psdue:%' OR external_key LIKE 'canopy:psoverdue:%')").all() as { id: string; external_key: string }[];
  for (const o of open) {
    const cid = o.external_key.split(':')[2];
    if (!stillDue.has(cid)) { ctx.items.patch(o.id, { state: 'done', nextNagAt: null }, 'canopy-sync', { type: 'completed', data: { reason: 'no longer due in Canopy' } }); closed++; }
  }

  // Tasks the assistant created that were completed on the Canopy side.
  const mirrors = ctx.db.prepare("SELECT id, backend_ref FROM items WHERE state = 'open' AND backend = 'canopy'").all() as { id: string; backend_ref: string }[];
  if (mirrors.length) {
    const doneIds = new Set((await c.tasks(true)).map((t) => t.id));
    for (const mi of mirrors) if (doneIds.has(mi.backend_ref)) { ctx.items.patch(mi.id, { state: 'done', nextNagAt: null }, 'canopy-sync', { type: 'completed', data: { reason: 'completed in Canopy' } }); closed++; }
  }

  // Grade drops: compare the newest snapshot per class with the last one we looked at.
  const names = new Map((await c.classes()).map((k) => [k.id, k.name]));
  const latest = new Map<string, { pct: number; at: string }>();
  for (const h of await c.gradeHistory()) {
    if (h.gradePercent == null) continue;
    const cur = latest.get(h.classId);
    if (!cur || h.capturedAt > cur.at) latest.set(h.classId, { pct: h.gradePercent, at: h.capturedAt });
  }
  for (const [classId, snap] of latest) {
    const key = `canopy.grade.${classId}`; const prev = kvGet(ctx.db, key);
    if (prev !== undefined && Number(prev) - snap.pct >= ctx.cfg.canopyGradeDropPct) {
      mk(`canopy:grade:${classId}:${snap.at}`, `Grade drop in ${names.get(classId) ?? 'a class'}: ${Number(prev).toFixed(1)}% → ${snap.pct.toFixed(1)}%`, '', 'high');
    }
    kvSet(ctx.db, key, String(snap.pct));
  }
  return { created, closed };
}
