import { describe, expect, it } from 'vitest';
import { longestGap, rotation, teamSeconds } from '../src/rotation';
import { assignSpells, type Cast } from '../src/spells';
import { parseLog, YOU } from '../src/parser';

// Made-up fight. Times are seconds after 20:00:00.
const T = 72000, two = (n: number) => String(n).padStart(2, '0');
const hit = (s: number, by = 'your attack', n = 100) => `20:${two(Math.floor(s / 60))}:${two(s % 60)} A dragon loses ${n} hitpoints due to ${by}.`;
const run = (rows: string[], at: number[], range?: [number, number], shift = 0) => {
  const log = parseLog([...rows].sort().join('\n')), casts: Cast[] = at.map(s => ({ t: (T + s + shift) % 86400, by: YOU, words: 'exori gran mas pug' }));
  for (const e of log.events) e.t += shift;
  const lo = range?.[0] ?? log.events[0].t, hi = range?.[1] ?? log.events.at(-1)!.t;
  const ev = log.events.filter(e => e.t >= lo && e.t <= hi), team = teamSeconds(log.events.filter(e => e.k === 'd').map(e => ({ t: e.t, by: e.by! })));
  return rotation(ev, casts, assignSpells(log.events, casts), YOU, lo, hi, team);
};

describe('rotation', () => {
  const mate = Array.from({ length: 21 }, (_, s) => hit(s, 'an attack by Testerka', 10));
  const rows = [...mate, ...[0, 2, 4, 12, 14, 20].map(s => hit(s)), hit(7, 'your attack', 30)];
  it('lists casts with their damage, the pace and the gaps', () => {
    const r = run(rows, [0, 2, 4, 12, 14, 17, 20]);
    expect(r.said.map(c => c.n)).toEqual([100, 100, 100, 100, 100, 0, 100]);
    expect([r.perMinute, r.typical]).toEqual([18, 2]);
    expect(r.gaps).toEqual([{ from: T + 4, to: T + 12, secs: 8, n: 30, hits: 1 }]); // 3 s apart is not a gap
    expect(longestGap(r)!.secs).toBe(8);
  });
  it('does not count time when nobody hits', () => {
    expect(run([0, 2, 20].map(s => hit(s)), [0, 2, 20]).gaps).toEqual([]);
    const late = [...[0, 2, 20].map(s => hit(s)), ...[14, 15, 16, 17, 18, 19].map(s => hit(s, 'an attack by Testerka'))];
    expect(run(late, [0, 2, 20]).gaps.map(g => g.secs)).toEqual([7]); // 18 s, 11 of them a break for everyone
  });
  it('does not take one stray hit for a fighting team', () => {
    const all = [0, 1, 2, 10, 20, 21].flatMap(t => (t === 10 ? ['a'] : ['a', 'b', 'c', 'd']).map(by => ({ t, by })));
    expect([...teamSeconds(all)]).toEqual([0, 1, 2, 20, 21]);
    expect([...teamSeconds([{ t: 5, by: 'a' }])]).toEqual([5]);
  });
  it('stays inside the selection and works past midnight', () => {
    expect(run(rows, [0, 2, 4, 12, 14, 20], [T + 10, T + 15]).said).toHaveLength(2);
    expect(run(rows, [0, 2, 4, 12, 14, 20], undefined, 14395).said).toHaveLength(6);
  });
  it('has no pace for a single cast', () => expect(run(rows, [0])).toMatchObject({ perMinute: null, typical: null, gaps: [] }));
});
