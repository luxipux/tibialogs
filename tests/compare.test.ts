import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { change, earlier, lines, sameBoss, totals, type Opened } from '../src/compare';
import { classify, findFights } from '../src/model';
import { parseLog, YOU } from '../src/parser';

const open = (text: string): Opened => { const log = parseLog(text), side = classify(log); return { log, side, fights: findFights(log, side) }; };
const hit = (t: string, by: string, n: number, who = 'A dragon') => `${t} ${who} loses ${n} hitpoints due to ${by}.`;

describe('comparing two fights', () => {
  const s = open([
    hit('20:00:00', 'your attack', 100), hit('20:00:09', 'an attack by Ann', 50), // 10 s
    hit('20:01:00', 'your attack', 100), hit('20:01:07', 'an attack by Bob', 10), hit('20:01:14', 'an attack by Bob', 10), hit('20:01:19', 'an attack by Bob', 20), // 20 s
    hit('20:03:00', 'your attack', 10, 'A rat'),
  ].join('\n'));
  const a = totals(s, 1), b = totals(s, 0);
  it('compares per second, because fights differ in length', () => {
    expect(lines(a, b, 'dmg')).toEqual([
      { id: YOU, a: 5, b: 10, change: -0.5 },
      { id: 'bob', a: 2, b: null, change: null }, // not in the other fight: no percentage
      { id: 'ann', a: null, b: 5, change: null },
    ]);
  });
  it('compares totals when a log has no seconds', () => {
    const m = open([hit('20:00', 'your attack', 100), hit('20:01', 'your attack', 100)].join('\n'));
    expect(lines(totals(m, 0), b, 'dmg')[0]).toEqual({ id: YOU, a: 200, b: 100, change: 1 });
  });
  it('picks an earlier fight against the same boss', () => {
    expect([earlier(s.fights, 1), earlier(s.fights, 0), earlier(s.fights, 2)]).toEqual([0, null, null]);
    expect([sameBoss(s.fights, 'dragon'), sameBoss(s.fights, 'rat')]).toEqual([0, 2]);
  });
  it('agrees with the rankings on a real fight', () => {
    const d = totals(open(readFileSync('demo/banners-nemesis.log', 'utf8')), 0);
    expect([d.total.dmg, d.total.heal, d.secs, d.bossLost]).toEqual([1735992, 1708535, 452, 856769]);
    expect(lines(d, d, 'taken').every(r => r.change === 0)).toBe(true);
  });
  it('has no change from zero', () => expect(change(5, 0)).toBe(null));
});
