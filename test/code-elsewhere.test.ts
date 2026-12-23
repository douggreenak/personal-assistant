import { test } from 'node:test';
import assert from 'node:assert/strict';
import { estimateElsewhere, type PlanSample } from '../src/code/elsewhere.ts';

/** A week sampled every "minute of work": local cost climbs steadily; the plan climbs by k per local dollar plus bursts from elsewhere, shown as whole numbers. */
function simulate(k: number, elsewhereBurstPct: number, steps = 400): PlanSample[] {
  const out: PlanSample[] = []; let cost = 0, truePct = 0, extra = 0;
  for (let i = 0; i < steps; i++) {
    cost += 0.12; truePct += 0.12 * k;
    if (i === 200) extra = elsewhereBurstPct;   // e.g. an afternoon on claude.ai
    out.push({ at: 1_000_000 + i * 60_000, label: 'Current week (all models)', percent: Math.round(truePct + extra), resets: 'Nov 27, 8:59 AM AKST', cost });
  }
  return out;
}

test('with only local activity nothing is attributed elsewhere', () => {
  const [e] = estimateElsewhere(simulate(2, 0)); assert.equal(e.status, 'ok');
  assert.ok((e.elsewherePct ?? 99) <= 3, `elsewhere ${e.elsewherePct}`);
  assert.ok(Math.abs((e.k ?? 0) - 2) < 0.6, `k ${e.k}`);
});

test('a burst of outside usage is picked up', () => {
  const [e] = estimateElsewhere(simulate(2, 15)); assert.equal(e.status, 'ok');
  assert.ok(e.elsewherePct! > 10 && e.elsewherePct! < 19, `elsewhere ${e.elsewherePct}`);
  assert.ok(e.elsewhereCost! > 5);
});

test('too little data says it is still learning, and windows are kept apart', () => {
  const few = simulate(2, 0, 20); assert.equal(estimateElsewhere(few)[0].status, 'learning');
  const two = [...simulate(2, 0, 150), ...simulate(2, 0, 150).map((s) => ({ ...s, at: s.at + 10_000_000, resets: 'Dec 4, 8:59 AM AKST', percent: s.percent, cost: s.cost }))];
  const [e] = estimateElsewhere(two); assert.equal(e.status, 'ok'); assert.ok(e.rise! <= 40);
});

test('a reset of the local ledger or of the plan does not make nonsense ratios', () => {
  const s = simulate(2, 0, 300); s[150] = { ...s[150], cost: 0 };
  const [e] = estimateElsewhere(s); assert.ok(e.status === 'learning' || (e.k! > 0.5 && e.k! < 5));
});
