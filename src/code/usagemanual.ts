// Token usage typed in by hand on the Usage page (what another device shows, say). Counted in the totals next to what is read from transcripts.
import { CodeError } from './manager.ts';
import type { Ctx } from '../ctx.ts';

export interface ManualUsage { id: number; day: string; model: string; device: string; input: number; output: number; cacheRead: number; cacheWrite: number }
const SELECT = 'SELECT id, day, model, device, input, output, cache_read AS cacheRead, cache_write AS cacheWrite FROM usage_manual';

export const listManual = (ctx: Ctx): ManualUsage[] => ctx.db.prepare(SELECT + ' ORDER BY day DESC, id DESC').all() as unknown as ManualUsage[];

function check(ctx: Ctx, b: Record<string, unknown>): Omit<ManualUsage, 'id'> {
  const day = String(b.day ?? ''); const at = new Date(day + 'T00:00:00Z');
  if (!/^\d{4}-\d\d-\d\d$/.test(day) || Number.isNaN(at.getTime()) || at.toISOString().slice(0, 10) !== day) throw new CodeError('Pick a date.');
  if (day > new Intl.DateTimeFormat('en-CA', { timeZone: ctx.cfg.tz }).format(new Date())) throw new CodeError('The date cannot be in the future.');
  const count = (k: string) => { const n = Number(b[k] ?? 0); if (!Number.isInteger(n) || n < 0 || n > 1e13) throw new CodeError('Token counts must be whole numbers, zero or more.'); return n; };
  const e = { day, model: String(b.model ?? '').trim().slice(0, 60), device: String(b.device ?? '').trim().slice(0, 60), input: count('input'), output: count('output'), cacheRead: count('cacheRead'), cacheWrite: count('cacheWrite') };
  if (!(e.input + e.output + e.cacheRead + e.cacheWrite)) throw new CodeError('Enter at least one token count.');
  return e;
}
const values = (e: Omit<ManualUsage, 'id'>) => [e.day, e.model, e.device, e.input, e.output, e.cacheRead, e.cacheWrite];
const one = (ctx: Ctx, id: number): ManualUsage => { const r = ctx.db.prepare(SELECT + ' WHERE id = ?').get(id) as unknown as ManualUsage | undefined; if (!r) throw new CodeError('That entry no longer exists.', 404); return r; };

export function addManual(ctx: Ctx, body: Record<string, unknown>): ManualUsage {
  const r = ctx.db.prepare('INSERT INTO usage_manual (day, model, device, input, output, cache_read, cache_write) VALUES (?,?,?,?,?,?,?)').run(...values(check(ctx, body)));
  return one(ctx, Number(r.lastInsertRowid));
}
export function editManual(ctx: Ctx, id: number, body: Record<string, unknown>): ManualUsage {
  one(ctx, id); ctx.db.prepare('UPDATE usage_manual SET day = ?, model = ?, device = ?, input = ?, output = ?, cache_read = ?, cache_write = ? WHERE id = ?').run(...values(check(ctx, body)), id);
  return one(ctx, id);
}
export function removeManual(ctx: Ctx, id: number): void { one(ctx, id); ctx.db.prepare('DELETE FROM usage_manual WHERE id = ?').run(id); }
