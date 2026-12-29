import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEMOS } from '../src/demos';
import { charmHits, critsBy, debuffs } from '../src/effects';
import { classify, findFights } from '../src/model';
import { YOU, parseLog } from '../src/parser';
import { findPhases } from '../src/phases';
import { assignSpells } from '../src/spells';

const url = (f: string) => new URL(`../demo/${f}`, import.meta.url), read = (f: string) => readFileSync(url(f), 'utf8');
const open = (id: string) => { const log = parseLog(read(`${id}.log`)), side = classify(log); return { log, side, fights: findFights(log, side) }; };
const MADE_UP = ['you', 'guido', 'steve', 'durin', 'stephan', 'rashid', 'quentin', 'gregor', 'muriel', 'elane', 'marvik', 'xodet', 'frodo', 'obi', 'cipfried', 'seymour', 'lynda', 'oressa'];

describe('demo logs', () => {
  it('has the files of every demo and no others', () => {
    expect(readdirSync(url('')).sort()).toEqual(DEMOS.flatMap(d => [`${d.id}.log`, ...(d.chat ? [`${d.id}.casts.json`] : [])]).sort());
    expect(existsSync(url('banners-nemesis.log'))).toBe(true);
  });
  for (const d of DEMOS) it(`${d.id}: only made-up players, and only lines about the fight`, () => {
    const { log, side } = open(d.id);
    expect(log.odd).toEqual([]);
    expect([...side].filter(([, s]) => s === 'player').map(([id]) => id).filter(id => !MADE_UP.includes(id))).toEqual([]);
    const other = read(`${d.id}.log`).split(/\r?\n/).filter(l => l && !/ hitpoints?\b|^\S+ (You gained [\d,]+ mana|\w+ gained [\d,]+ experience points|Using one of |\w+ was triggered|Your fight against )|^\S+ .+ loses? [\d,]+ mana/.test(l));
    expect(other).toEqual([]);
  });
  it('ferumbras has phases, debuffs and spells', () => {
    const { log, side, fights } = open('ferumbras'), casts = (JSON.parse(read('ferumbras.casts.json')) as [number, string, string][]).map(([t, by, words]) => ({ t, by, words }));
    expect(findPhases(log, side, fights[0])).toHaveLength(4);
    expect(debuffs(log.events, side).expose.share.hits).toBeGreaterThan(1000);
    expect(casts.filter(c => !MADE_UP.includes(c.by))).toEqual([]);
    expect(assignSpells(log.events, casts).size).toBeGreaterThan(1000);
  });
  it('bakragore has two fights to compare, without the summons that the room blew up', () => {
    const { log, fights } = open('bakragore');
    expect(fights).toHaveLength(2);
    expect([log.room.length, log.room.reduce((s, e) => s + e.n, 0)]).toEqual([24, 2052402]);
    expect(log.events.some(e => e.k === 'd' && e.to === 'elder bloodjaw' && e.by !== null)).toBe(true);
  });
  it('sets aside only big hits without a source on a common creature', () => {
    const log = parseLog(['An elder bloodjaw loses 85547 hitpoints.', 'An elder bloodjaw loses 3400 hitpoints.', 'Bakragore loses 85547 hitpoints.',
      'An elder bloodjaw loses 25000 hitpoints due to your attack.'].map(l => `21:00:00 ${l}`).join('\n'));
    expect(log.room.map(e => e.n)).toEqual([85547]);
    expect(log.events.map(e => e.n)).toEqual([3400, 85547, 25000]);
  });
  it('rotten-wasteland is one hunt of four players with spells', () => {
    const { log, side, fights } = open('rotten-wasteland'), casts = (JSON.parse(read('rotten-wasteland.casts.json')) as [number, string, string][]).map(([t, by, words]) => ({ t, by, words }));
    expect(fights.map(f => f.hunt)).toEqual([true]);
    expect([...side].filter(([, s]) => s === 'player').map(([id]) => id).sort()).toEqual(['gregor', 'marvik', 'muriel', 'you']);
    expect(casts.filter(c => !MADE_UP.includes(c.by))).toEqual([]);
    expect(assignSpells(log.events, casts).size).toBeGreaterThan(1000);
  });
  it('raubritter has charms', () => {
    const mine = open('raubritter').log.events.filter(e => e.k === 'd' && e.by === YOU);
    expect(charmHits(mine)[0].charms.map(c => c.name)).toEqual(['Parry charm']);
    expect(critsBy(mine).map(c => [c.id, c.low.hits, c.savage.hits])).toEqual(expect.arrayContaining([['raubritter chastener', 24, 0], ['raubritter skirmisher', 0, 104]]));
  });
});
