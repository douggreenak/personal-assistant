import type { Ctx } from '../ctx.ts';
import { HttpError } from '../errors.ts';

/**
 * Claude Code usage from OTHER machines (a Mac, a Windows PC, a VM...). A small reporter there (scripts/claude-usage-report.mjs)
 * reads that machine's own conversation files and sends per-session, per-day, per-model token totals; they land in the same
 * table as this machine's usage, tagged with the machine's name, so the Usage page covers everything. Only totals and a
 * short session title travel: never message text.
 */
export interface RemoteUsageRow { session: string; day: string; model: string; project?: string; title?: string; input: number; output: number; cacheRead: number; cacheWrite: number; messages: number }

const num = (v: unknown): number => { const n = Math.floor(Number(v)); return Number.isFinite(n) && n > 0 ? Math.min(n, 1e12) : 0; };
const text = (v: unknown, max: number): string => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max);

/** Stores a batch. Totals only ever go up (MAX), so re-sending, or a trimmed transcript, never lowers history. */
export function ingestRemoteUsage(ctx: Ctx, body: Record<string, unknown>): { accepted: number } {
  const machine = text(body.machine, 40);
  if (!/^[\w][\w .-]{0,39}$/.test(machine)) throw new HttpError(400, 'machine must be a short name (letters, digits, space, dot, dash).');
  if (!Array.isArray(body.rows)) throw new HttpError(400, 'rows[] required.');
  const rows = body.rows.slice(0, 5000) as Record<string, unknown>[];
  const st = ctx.db.prepare(`INSERT INTO code_usage (session_id, day, model, project_id, project_name, session_title, input, output, cache_read, cache_write, messages, machine) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(session_id, day, model) DO UPDATE SET project_name = excluded.project_name, session_title = excluded.session_title, machine = excluded.machine,
      input = MAX(input, excluded.input), output = MAX(output, excluded.output), cache_read = MAX(cache_read, excluded.cache_read), cache_write = MAX(cache_write, excluded.cache_write), messages = MAX(messages, excluded.messages)`);
  let accepted = 0;
  try {
    ctx.db.exec('BEGIN');
    for (const r of rows) {
      const session = text(r.session, 80), day = text(r.day, 10), model = text(r.model, 80);
      if (!/^[\w-]{1,80}$/.test(session) || !/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
      st.run(`r:${machine}:${session}`, day, model, `r:${machine}`, text(r.project, 80), text(r.title, 120), num(r.input), num(r.output), num(r.cacheRead), num(r.cacheWrite), num(r.messages), machine); accepted++;
    }
    ctx.db.exec('COMMIT');
  } catch (e) { try { ctx.db.exec('ROLLBACK'); } catch { /* none open */ } throw e; }
  return { accepted };
}
