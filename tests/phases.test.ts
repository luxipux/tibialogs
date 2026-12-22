import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { classify, findFights } from '../src/model';
import { parseLog } from '../src/parser';
import { findPhases, shortNames } from '../src/phases';

/** Each phase as "seconds foes", from the first hit. */
function phases(text: string, gap = 10) {
  const log = parseLog(text), side = classify(log), fights = findFights(log, side, gap);
  expect(fights).toHaveLength(1);
  const list = findPhases(log, side, fights[0]);
  list.forEach((p, i) => { if (i) expect(p.from).toBe(list[i - 1].to + 1); });
  if (list.length) expect(list.at(-1)!.to - list[0].from + 1).toBe(fights[0].secs);
  return list.map(p => `${p.to - p.from + 1} ${p.kind === 'boss' ? p.foes.join(' + ') : p.kind}${p.healed ? ', healed' : ''}`);
}

// Made-up fights. Times are seconds after 20:00:00. Two players take turns, so that somebody hits every second.
const two = (n: number) => String(n).padStart(2, '0');
const at = (s: number, text: string) => `20:${two(Math.floor(s / 60))}:${two(s % 60)} ${text}`;
type Row = [number, string];
const hits = (who: string, from: number, to: number, n = 1000, every = 1): Row[] =>
  Array.from({ length: Math.ceil((to - from) / every) }, (_, i) => [from + i * every, `${who} loses ${n + ((i * 7919) % 13) * Math.round(n / 40)} hitpoints due to ${i % 2 ? 'your attack' : 'an attack by Testerka'}.`]);
const hurt = (from: number, to: number): Row[] => Array.from({ length: to - from }, (_, i) => [from + i, 'You lose 50 hitpoints due to an attack by a demon.']);
const heal = (who: string, t: number, n: number): Row => [t, `${who} heals itself for ${n} hitpoints.`];
const fight = (...rows: (Row | Row[])[]) => (rows.flatMap(r => (Array.isArray(r[0]) ? r : [r])) as Row[]).sort((a, b) => a[0] - b[0]).map(r => at(...r)).join('\n');

describe('fights with phases', () => {
  it('finds bosses one after another, though area spells hit two others all the time', () => {
    expect(phases(readFileSync(new URL('./fixtures/b.log', import.meta.url), 'utf8'))).toEqual([
      '77 grendel greenlunch', '53 fiona firstdream', '58 percy peacetinker', '22 nigel neverguess + yorik youngbook', '66 fatal bug',
    ]);
  });
  it('finds adds before a boss, between two bosses and after them', () => {
    expect(phases(fight(hits('A demon', 0, 45), hits('Testboss Shell', 45, 105, 3000), hits('A demon', 105, 140, 200), hits('Testboss Heart', 140, 200), hits('A rat', 200, 220))))
      .toEqual(['45 adds', '60 testboss shell', '35 adds', '60 testboss heart', '20 adds']);
  });
  it('finds an add wave in the middle of a boss fight, and every later one', () => {
    expect(phases(fight(hits('Testboss', 0, 60), hits('A demon', 60, 90), hits('Testboss', 90, 150)))).toEqual(['60 testboss', '30 adds', '60 testboss']);
    expect(phases(fight(hits('Testboss', 0, 60), hits('A demon', 60, 90), hits('Testboss', 90, 150), hits('A rat', 150, 180), hits('Testboss', 180, 240)))).toHaveLength(5);
  });
  it('is not misled by the odd hit on a boss that comes later', () => {
    expect(phases(fight(hits('Testboss Shell', 0, 60), hits('Testboss Heart', 3, 60, 300, 9), hits('Testboss Heart', 60, 120)))).toEqual(['60 testboss shell', '60 testboss heart']);
  });
  it('gives the time in which two bosses are hit together its own phase', () => {
    expect(phases(fight(hits('Testboss Shell', 0, 80), hits('Testboss Heart', 50, 130)))).toEqual(['50 testboss shell', '30 testboss shell + testboss heart', '50 testboss heart']);
  });
  it('starts a phase when the boss heals to full', () => {
    expect(phases(fight(hits('Testboss', 0, 60), heal('Testboss', 60, 90000), hits('Testboss', 60, 120)))).toEqual(['60 testboss', '60 testboss, healed']);
  });
  it('calls it a break when nobody is hit between two bosses', () => {
    expect(phases(fight(hits('Testboss Shell', 0, 40), hurt(35, 65), hits('Testboss Heart', 60, 100)))).toEqual(['40 testboss shell', '20 break', '40 testboss heart']);
  });
});

describe('fights without phases', () => {
  const none = (...rows: (Row | Row[])[]) => expect(phases(fight(...rows))).toEqual([]);
  it('the demo, where three creatures are hit all the time', () => {
    expect(phases(readFileSync(new URL('../demo/banners-nemesis.log', import.meta.url), 'utf8'))).toEqual([]);
  });
  it('one creature', () => { none(hits('Testboss', 0, 120)); none(hits('A demon', 0, 120)); });
  it('a very short fight', () => { none(hits('Testboss', 0, 10), hits('A demon', 10, 20)); none(hits('Testboss', 0, 2)); });
  it('a hunt with changing creatures', () => {
    none(hits('A demon', 0, 40), hits('A dragon', 40, 80), hits('A hydra', 80, 120), hits('A demon', 120, 160));
  });
  it('adds that are hit together with the boss', () => {
    none(hits('Testboss', 0, 150), hits('A demon', 60, 90, 900));
    none(hits('Testboss', 0, 150), hits('A demon', 0, 150, 900, 2));
  });
  it('a short pause, a short add wave, and a long pause without other targets', () => {
    none(hits('Testboss', 0, 60), hits('A demon', 60, 70), hits('Testboss', 70, 130));
    none(hits('Testboss', 0, 60), hurt(55, 95), hits('Testboss', 90, 150));
    none(hits('Testboss', 0, 1), hurt(0, 40), hits('Testboss', 35, 100));
  });
  it('small heals, and a heal to full right after the start', () => {
    none(hits('Testboss', 0, 120), heal('Testboss', 60, 20000));
    none(hits('Testboss', 0, 160), heal('Testboss', 20, 90000));
  });
  it('a log without seconds', () => {
    const text = fight(hits('Testboss', 0, 60), hits('A demon', 60, 120)).replace(/^(\d\d:\d\d):\d\d/gm, '$1');
    expect(phases(text)).toEqual([]);
  });
});

it('leaves out the words that all names begin with', () => {
  expect([...shortNames(['Testboss Soul Shell', 'Testboss Heart', 'Testboss Heart']).values()]).toEqual(['Soul Shell', 'Heart']);
  expect([...shortNames(['Testboss', 'Testboss Heart']).values()]).toEqual(['Testboss', 'Testboss Heart']);
  expect([...shortNames(['Lord Testboss']).values()]).toEqual(['Lord Testboss']);
});
