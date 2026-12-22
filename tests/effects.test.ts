import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_BLOWS, charmHits, critsBy, debuffs, exposed, lowAdded, procCounts, savageAdded } from '../src/effects';
import { classify } from '../src/model';
import { parseLog, YOU } from '../src/parser';

const open = (text: string) => { const log = parseLog(text); return { log, side: classify(log) }; };
const at = (i: number, text: string) => `21:15:${String(i).padStart(2, '0')} ${text}`;

describe('Expose Weakness', () => {
  it('follows the official examples', () => {
    expect([exposed(90, 6), exposed(104, 6), exposed(96, 8), exposed(4, 20), exposed(100, 4), exposed(100, 8), exposed(0, 8)]).toEqual([96, 107, 102, 8, 102, 104, 0]);
  });
  it('adds nothing to charm damage', () => {
    const { log, side } = open([
      at(1, 'A brain squid loses 1040 hitpoints due to your attack. (increased damage by Expose Weakness)'),
      at(2, 'A brain squid loses 500 hitpoints due to your attack. (increased damage by Expose Weakness, wound charm)'),
    ].join('\n'));
    const { expose, dealt } = debuffs(log.events, side);
    expect([expose.share.hits, expose.share.n, dealt]).toEqual([2, 1540, 1540]);
    expect(expose.added[0]).toBeCloseTo(1040 * 2 / 102);
    expect(expose.added[1]).toBeCloseTo(40);
  });
  it.each([
    ['a resistant creature', 60, 1040 * 4 / 64, 1040 * 8 / 68],
    ['0%, where it adds nothing', 0, 0, 0],
    ['equal ends, capped at double', 4, 520, 520],
  ])('gives both ends for %s', (_, takes, low, high) => {
    const { log, side } = open(at(1, 'A brain squid loses 1040 hitpoints due to your attack. (increased damage by Expose Weakness)'));
    const { added } = debuffs(log.events, side, takes).expose;
    expect(added[0]).toBeCloseTo(low);
    expect(added[1]).toBeCloseTo(high);
  });
  it('is read from a real log', () => {
    const { log, side } = open(readFileSync(new URL('./fixtures/b.log', import.meta.url), 'utf8'));
    const d = debuffs(log.events, side);
    expect(d.expose.share.hits).toBe(1010);
    expect(d.reductions).toEqual([]);
  });
});

describe('damage reduction', () => {
  const { log, side } = open([
    at(1, 'You lose 90 hitpoints due to an attack by a brain squid. (10% damage reduction by Sap Strength)'),
    at(2, 'You lose 80 hitpoints due to an attack by a brain squid. (20% damage reduction by Made Up Curse)'),
    at(3, 'A brain squid loses 180 hitpoints due to your attack. (10% damage reduction by Sap Strength)'),
  ].join('\n'));
  it('takes the percent and the name from the tag, and keeps the team apart', () => {
    const [sap, curse] = debuffs(log.events, side).reductions;
    expect([sap.source, sap.prevented, sap.lowered]).toEqual(['Sap Strength', 10, 20]);
    expect([curse.source, curse.prevented, curse.own.hits]).toEqual(['Made Up Curse', 20, 0]);
  });
});

describe('charms and procs', () => {
  const { log, side } = open([
    at(1, 'A brain squid loses 995 hitpoints due to an attack by Captain Test. (poison charm)'),
    at(2, 'A brain squid loses 100 hitpoints due to your attack. (active prey bonus, divine wrath charm)'),
    at(3, 'A brain squid loses 300 hitpoints due to your critical attack. (Onslaught)'),
    at(4, 'Momentum was triggered.'),
    at(5, 'Transcendence was triggered.'),
    at(6, 'Something New was triggered.'),
    at(7, 'Momentum was triggered.'),
  ].join('\n'));
  it('counts charm damage per player, You first', () => {
    const [you, other] = charmHits(log.events);
    expect(you).toMatchObject({ id: YOU, total: 400, charms: [{ name: 'Divine wrath charm', n: 100, hits: 1 }], onslaught: { n: 300, hits: 1 } });
    expect(other.charms).toEqual([{ name: 'Poison charm', n: 995, hits: 1 }]);
    expect(side.get('captain test')).toBe('player');
  });
  it('keeps the trigger lines', () => {
    expect(procCounts(log.procs.map(p => p.name))).toEqual([{ name: 'Momentum', n: 2 }, { name: 'Transcendence', n: 1 }, { name: 'Something New', n: 1 }]);
    expect(log.odd).toEqual([]);
  });
  it('leaves charm hits out of the critical chance', () => {
    expect(critsBy(log.events.filter(e => e.by === YOU))).toMatchObject([{ id: 'brain squid', n: 400, hits: 1, crits: 1, strength: null }]);
  });
});

describe('Low Blow and Savage Blow', () => {
  const { log, side } = open([
    at(1, 'A raubritter chastener loses 300 hitpoints due to your critical attack. (low blow charm)'),
    at(2, 'A raubritter chastener loses 150 hitpoints due to your critical attack.'),
    at(3, 'A raubritter chastener loses 100 hitpoints due to your attack.'),
    at(4, 'A raubritter skirmisher loses 1,940 hitpoints due to your critical attack. (savage blow charm)'),
    at(5, 'A raubritter skirmisher loses 1,000 hitpoints due to your attack.'),
  ].join('\n'));
  const [skirmisher, chastener] = critsBy(log.events);
  it('reads them from the tags of critical hits', () => {
    expect(chastener).toMatchObject({ hits: 3, crits: 2, low: { n: 300, hits: 1 }, savage: { hits: 0 }, strength: 2.25 });
    expect(skirmisher).toMatchObject({ hits: 2, crits: 1, low: { hits: 0 }, savage: { n: 1940, hits: 1 }, strength: 1.94 });
    expect(charmHits(log.events)[0].charms).toEqual([]);
  });
  it('estimates what they added', () => {
    expect(lowAdded(chastener, DEFAULT_BLOWS)).toBeCloseTo(100);
    expect(savageAdded(skirmisher, { extra: 50, savage: 3 })).toEqual([440, 440].map(n => expect.closeTo(n)));
    const [lo, hi] = savageAdded(skirmisher, DEFAULT_BLOWS);
    expect(lo).toBeCloseTo((1940 * 20) / 170); expect(hi).toBeCloseTo(440);
  });
  it('counts them as normal damage under Expose Weakness', () => {
    const { log: l, side: s } = open(at(1, 'A demon loses 104 hitpoints due to your critical attack. (increased damage by Expose Weakness, savage blow charm)'));
    expect(debuffs(l.events, s).expose.added[1]).toBeCloseTo(4);
    expect(side.get('raubritter skirmisher')).toBe('creature');
  });
});
