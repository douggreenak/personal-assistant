/**
 * Estimating plan usage that did NOT come from the sessions this server knows about (other computers, claude.ai chats,
 * terminals outside the app). The plan limits are account-wide percentages; the token ledger only covers local sessions.
 * Each plan reading is stored with the local ledger's running cost at that moment. Between two readings of the same
 * window, the plan rose by dp percent while local sessions spent dl dollars. When only local sessions were active,
 * dp / dl is the plan's "percent per dollar" (k). Other activity only ever adds to dp, so k is read off the LOW end of
 * those ratios; then, for the current window, local % = k * local cost and the rest is "elsewhere".
 * It is a rough estimate (percentages are whole numbers, cost is list-price), and says so.
 */
export interface PlanSample { at: number; label: string; percent: number; resets: string; cost: number }
export interface Elsewhere {
  label: string; status: 'ok' | 'learning'; ratios: number; needed: number;
  since?: number; percent?: number; rise?: number; localPct?: number; elsewherePct?: number; elsewhereCost?: number; k?: number;
}
const MIN_RISE = 4;      // a chunk of readings counts once the plan moved this many points (whole-number rounding is then a small error)
const MIN_COST = 0.25;   // ...and local sessions spent at least this much (dollars), so the ratio means something
const NEEDED = 4;        // ratios required before an estimate is shown
const LOW = 0.25;        // use the low quartile: other activity can only push the ratio up

/** dp/dl ratios from consecutive readings of one window, merged until the plan has moved MIN_RISE points. */
export function ratiosOf(window: PlanSample[]): number[] {
  const out: number[] = []; let a = window[0];
  for (let i = 1; i < window.length; i++) {
    const b = window[i]; if (b.percent < window[i - 1].percent || b.cost < window[i - 1].cost) { a = b; continue; }   // a reset or a trimmed ledger: start over
    const dp = b.percent - a.percent, dl = b.cost - a.cost;
    if (dp >= MIN_RISE) { if (dl >= MIN_COST) out.push(dp / dl); a = b; }
  }
  return out;
}

export function estimateElsewhere(samples: PlanSample[]): Elsewhere[] {
  const byLabel = new Map<string, PlanSample[]>(); for (const s of [...samples].sort((x, y) => x.at - y.at)) byLabel.set(s.label, [...(byLabel.get(s.label) ?? []), s]);
  const result: Elsewhere[] = [];
  for (const [label, list] of byLabel) {
    const windows: PlanSample[][] = []; for (const s of list) { const w = windows[windows.length - 1]; if (w && w[0].resets === s.resets) w.push(s); else windows.push([s]); }
    const ratios = windows.flatMap(ratiosOf).sort((x, y) => x - y);
    const cur = windows[windows.length - 1]; const first = cur[0], last = cur[cur.length - 1];
    if (ratios.length < NEEDED) { result.push({ label, status: 'learning', ratios: ratios.length, needed: NEEDED }); continue; }
    const k = ratios[Math.floor((ratios.length - 1) * LOW)];
    const rise = last.percent - first.percent, localPct = Math.min(rise, k * (last.cost - first.cost)), elsewherePct = Math.max(0, rise - localPct);
    result.push({ label, status: 'ok', ratios: ratios.length, needed: NEEDED, since: first.at, percent: last.percent, rise, localPct, elsewherePct, elsewhereCost: elsewherePct / k, k });
  }
  return result;
}
