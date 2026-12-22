// Two fights side by side. Pure, no DOM.
import { bossHp, latestFight, select, tally, type Fight, type Metric, type Sides } from './model';
import type { Id, ParsedLog } from './parser';

export type Measure = 'dmg' | 'heal' | 'taken';
export interface Totals { boss: Id; secs: number; hasSeconds: boolean; bossLost: number | null; total: Record<Measure, number>; by: Map<Id, Record<Measure, number>> }
export interface Opened { log: ParsedLog; side: Sides; fights: Fight[] }

/** The whole fight, whatever part of it is selected on the timeline. */
export function totals(s: Opened, fight: number, excluded: Set<Id> = new Set()): Totals {
  const f = s.fights[fight], ev = select(s.log, s.fights, { fight, range: null });
  const by: Totals['by'] = new Map(), total = { dmg: 0, heal: 0, taken: 0 };
  for (const m of ['dmg', 'heal', 'taken'] satisfies Metric[]) {
    const t = tally(ev, m, { side: s.side, fights: s.fights, target: 'all', excluded });
    total[m] = t.total;
    for (const r of t.rows) {
      if (r.id === null) continue;
      const x = by.get(r.id) ?? { dmg: 0, heal: 0, taken: 0 };
      x[m] = r.n;
      by.set(r.id, x);
    }
  }
  return { boss: f.boss, secs: f.secs, hasSeconds: s.log.hasSeconds, bossLost: bossHp(s.log, f)?.max ?? null, total, by };
}

/** a, b: per second when both logs have seconds, else totals. null: not in that fight. change: null when there is nothing to compare. */
export interface Line { id: Id; a: number | null; b: number | null; change: number | null }
export const perSecond = (a: Totals, b: Totals) => a.hasSeconds && b.hasSeconds;
export const change = (a: number | null, b: number | null) => (a === null || !b ? null : (a - b) / b);

export function lines(a: Totals, b: Totals, m: Measure): Line[] {
  const rate = perSecond(a, b);
  const value = (s: Totals, id: Id) => { const x = s.by.get(id); return x ? x[m] / (rate ? s.secs : 1) : null; };
  return [...new Set([...a.by.keys(), ...b.by.keys()])]
    .map(id => { const x = value(a, id), y = value(b, id); return { id, a: x, b: y, change: change(x, y) }; })
    .filter(r => r.a || r.b)
    .sort((x, y) => Number(x.a === null) - Number(y.a === null) || (y.a ?? 0) - (x.a ?? 0) || (y.b ?? 0) - (x.b ?? 0));
}

/** The fight to compare with first: the last one before this against the same boss, or null. */
export function earlier(fights: Fight[], fight: number): number | null {
  for (let i = fight - 1; i >= 0; i--) if (fights[i].boss === fights[fight].boss) return i;
  return null;
}
/** The best match in another log: the same boss, the biggest fight if there are several; else the fight it would open with. */
export function sameBoss(fights: Fight[], boss: Id): number {
  let best = -1;
  fights.forEach((f, i) => { if (f.boss === boss && (best < 0 || f.damage > fights[best].damage)) best = i; });
  return best < 0 ? latestFight(fights) : best;
}
