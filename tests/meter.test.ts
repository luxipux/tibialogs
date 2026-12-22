import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { anonymiseLog } from '../src/anon';
import { aliases, bossHp, classify, findFights, latestFight, missingHp, playersByActivity, potionsUsed, seconds, select, stealRate, steals, tally, twoSided, worstMoment, type Metric, type Selection, type Target } from '../src/model';
import { fingerprint } from '../src/history';
import { parseLog, YOU } from '../src/parser';

const read = (f: string) => readFileSync(new URL(f === 'a' ? '../demo/banners-nemesis.log' : `./fixtures/${f}.log`, import.meta.url), 'utf8');
function open(text: string) {
  const log = parseLog(text), side = classify(log), fights = findFights(log, side);
  const get = (metric: Metric, target: Target = 'all', sel: Selection = { fight: 0, range: null }, excluded: string[] = []) =>
    tally(select(log, fights, sel), metric, { side, fights, target, excluded: new Set(excluded) });
  const by = (...a: Parameters<typeof get>) => Object.fromEntries(get(...a).rows.map(r => [r.id, r.n]));
  return { log, side, fights, get, by };
}
const PAL = 'steve', KNIGHT = 'durin', DRUID = 'stephan';

describe('log A, Banner\'s Nemesis (the demo)', () => {
  const a = open(read('a'));
  it('reads every hitpoint line and finds one fight', () => {
    expect(a.log.events.length).toBe(7037);
    expect(a.log.odd).toEqual([]);
    expect(a.fights.map(f => [f.boss, f.secs])).toEqual([["banner's nemesis", 452]]);
  });
  it('counts damage done', () => {
    expect(a.get('dmg').total).toBe(1735992);
    expect(a.by('dmg')).toEqual({ [PAL]: 516200, [KNIGHT]: 420507, [YOU]: 409731, [DRUID]: 389554 });
    expect(Math.round(a.get('dmg').total / seconds(a.fights, { fight: 0, range: null }))).toBe(3841);
  });
  it('splits the boss from the rest', () => {
    expect(a.get('dmg', 'boss').total).toBe(866016);
    expect(a.by('dmg', 'boss')).toEqual({ [PAL]: 316425, [KNIGHT]: 156450, [YOU]: 202358, [DRUID]: 190783 });
    expect(a.get('dmg', 'rest').total).toBe(1735992 - 866016);
  });
  it('flags only the creature that players hit and heal', () => {
    expect([...twoSided(a.log, a.side)]).toEqual(['captain banner']);
    expect(a.get('dmg', { id: 'captain banner' }).total).toBe(110221);
    expect(a.get('dmg', 'all', undefined, ['captain banner']).total).toBe(1735992 - 110221);
    expect(a.get('heal', 'all', undefined, ['captain banner']).total).toBe(1708535 - 71531);
  });
  it('counts damage taken', () => {
    expect(a.by('taken')).toEqual({ [KNIGHT]: 1236590, [YOU]: 275839, [PAL]: 80683, [DRUID]: 51511 });
  });
  it('gives life leech back to its owner', () => {
    const heal = a.get('heal'), leech = a.log.events.filter(e => e.leech);
    expect(heal.total).toBe(1708535);
    expect([leech.length, leech.reduce((s, e) => s + e.n, 0)]).toEqual([1093, 148179]);
    expect(heal.rows.find(r => r.id === null)).toMatchObject({ n: 279, hits: 1 });
    expect(a.by('heal')[YOU]).toBe(738869);
  });
  it('counts what creatures heal, lifesteal included, and leaves out what players heal', () => {
    const ev = select(a.log, a.fights, { fight: 0, range: null });
    expect(a.by('cheal')).toEqual({ 'banner\'s nemesis': 12855, null: 6193 }); // 6193: one heal whose source the log does not name
    expect(a.get('cheal').total - 6193).toBe(tally(ev, 'steal', { side: a.side, fights: a.fights, target: 'all', excluded: new Set() }).total);
  });
  it('estimates the boss hitpoints as damage taken minus healing taken', () => {
    const boss = bossHp(a.log, a.fights[0])!;
    expect([boss.id, boss.start, boss.max]).toEqual(["banner's nemesis", 851985, 856769]); // 871 033 damage, 19 048 healed; the first heal came before any damage
    expect(boss.pts.at(-1)!.v).toBe(0);
    expect(boss.pts.every((p, i) => i === 0 || p.t >= boss.pts[i - 1].t)).toBe(true);
  });
  it('ties every lifesteal heal to the hit above it', () => {
    const list = steals(select(a.log, a.fights, { fight: 0, range: null }), a.side);
    expect(list.map(e => [e.n, e.from!.n])).toEqual([[1617, 3233], [1566, 3131], [1639, 3277], [1672, 3343], [1624, 3248], [1625, 3249], [1509, 3018], [1603, 3206]]);
    expect(a.by('steal')).toEqual({ [KNIGHT]: 12855 });
    expect(stealRate(list)).toMatchObject({ steady: true });
    expect(stealRate(list)!.avg).toBeCloseTo(0.5, 3);
  });
  it('finds the worst moment', () => {
    const w = worstMoment(a.log, KNIGHT, select(a.log, a.fights, { fight: 0, range: null }))!;
    expect([w.v, w.t]).toEqual([-12761, 21 * 3600 + 20 * 60 + 49]);
    expect(w.rows.at(-1)!.v).toBe(-12761);
    expect(w.rows.every(r => r.e.t > w.t - 10)).toBe(true);
  });
  it('counts potions by the counter', () => {
    expect(Object.fromEntries(potionsUsed(a.log))).toEqual({ 'superior mana potions': 120, 'ultimate spirit potions': 102, 'transcendence potions': 8 });
  });
  it('adds up in every metric and in split ranges', () => {
    const { start, end } = a.fights[0], mid = Math.floor((start + end) / 2);
    for (const m of ['dmg', 'heal', 'taken', 'healrec', 'cdmg', 'ctaken', 'steal'] as Metric[]) {
      const whole = a.get(m);
      expect(whole.rows.reduce((s, r) => s + r.n, 0)).toBe(whole.total);
      for (const r of whole.rows) expect([...r.parts.values()].reduce((s, p) => s + p.n, 0)).toBe(r.n);
      const halves = [[0, mid], [mid + 1, end + 1000]].map(range => a.get(m, 'all', { fight: 0, range: range as [number, number] }).total);
      expect(halves[0] + halves[1]).toBe(whole.total);
    }
  });
});

describe('log B, Fatal Bug', () => {
  const b = open(read('b'));
  it('balances the boss to exactly 250 000 after its phase starts', () => {
    const boss = b.log.events.filter(e => e.to === 'fatal bug'), phase = boss.findIndex(e => e.k === 'h' && e.n > 200000);
    const sum = (k: string, list = boss) => list.filter(e => e.k === k).reduce((s, e) => s + e.n, 0);
    expect([sum('d'), sum('h')]).toEqual([258179, 257929]);
    expect(sum('d', boss.slice(phase + 1)) - sum('h', boss.slice(phase + 1))).toBe(250000);
  });
  it('estimates the boss hitpoints, also when a phase heals it to full', () => {
    const boss = bossHp(b.log, b.fights[0])!;
    expect([boss.max, boss.start]).toEqual([250000, 250]); // the log starts with the boss nearly dead, then a heal to full, then 250 000 of damage
    expect(boss.pts.at(-1)!.v).toBe(0);
    expect(Math.max(...boss.pts.map(p => p.v))).toBe(250000);
  });
  it('keeps mana loss out of the hitpoint balance', () => {
    const mana = b.log.events.filter(e => e.mana);
    expect(mana.map(e => [e.to, e.n])).toEqual([['tester mag drugi', 883]]);
    const i = b.log.events.indexOf(mana[0]);
    expect(missingHp(b.log, 'tester mag drugi').some(p => p.i === i)).toBe(false);
  });
  it('ends when the hits end', () => expect(b.fights.map(f => [f.boss, f.secs])).toEqual([['fatal bug', 276]]));
});

describe('odd cases', () => {
  const hit = (t: string, who = 'A rat') => `${t} ${who} loses 10 hitpoints due to your attack.`;
  it('gives the same result across midnight', () => {
    const shift = (text: string) => text.replace(/^(\d\d):(\d\d)/gm, (_, h, m) => {
      const x = (+h * 60 + +m + 161) % 1440; // 21:19 becomes 00:00
      return `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`;
    });
    const a = open(read('a')), z = open(shift(read('a')));
    expect(z.fights.map(f => f.secs)).toEqual([452]);
    expect(z.by('dmg')).toEqual(a.by('dmg'));
  });
  it('splits fights after 10 idle seconds and lets the user change that', () => {
    const log = parseLog([hit('10:00:00'), hit('10:00:09'), hit('10:00:19')].join('\n')), side = classify(log);
    expect(findFights(log, side).length).toBe(2);
    expect(findFights(log, side, 20).length).toBe(1);
  });
  it('keeps a fight together when the log shows only minutes', () => {
    const log = parseLog([hit('10:00'), hit('10:01'), hit('10:02'), hit('10:07')].join('\n'));
    expect(findFights(log, classify(log)).map(f => f.damage)).toEqual([30, 10]);
  });
  it('takes the boss the user chose, only where it was hit', () => {
    const log = parseLog([hit('10:00:00', 'Splinter'), hit('10:00:01', 'Splinter'), hit('10:00:02', 'Shell'), hit('10:01:00', 'Splinter')].join('\n'));
    const fights = findFights(log, classify(log), 10, { splinter: 'shell' });
    expect(fights.map(f => [f.boss, f.auto])).toEqual([['shell', 'splinter'], ['splinter', 'splinter']]);
    expect(fights[0].foes).toEqual([{ id: 'splinter', n: 20 }, { id: 'shell', n: 10 }]);
    expect(bossHp(log, fights[0])).toMatchObject({ id: 'shell', max: 10 });
  });
  it('starts a new fight at the boss line and pulls in hits from 5 s before', () => {
    const log = parseLog([hit('10:00:00'), hit('10:00:02'), hit('10:00:07', 'Big Boss'), '10:00:08 Your fight against Big Boss begins now (chosen difficulty: 1).', hit('10:00:09', 'Big Boss')].join('\n'));
    const fights = findFights(log, classify(log));
    expect(fights.map(f => [f.boss, f.damage])).toEqual([['rat', 20], ['big boss', 20]]);
  });
  it('does not open a fight for damage without a source', () => {
    const log = parseLog('10:00:00 You lose 5 hitpoints.');
    expect(findFights(log, classify(log))).toEqual([]);
  });
  it('opens the latest fight that matters', () => {
    const f = (damage: number) => ({ boss: 'x', auto: 'x', hunt: false, usual: 'x', foes: [], from: 0, to: 0, start: 0, end: 0, secs: 1, damage });
    expect(latestFight([f(1000), f(900), f(5)])).toBe(1);
  });
  it('reads lifesteal with the dot after the tag and takes only the line right above, by the same creature', () => {
    const log = parseLog([
      "10:00:01 Ann loses 1057 hitpoints due to an attack by Big Boss. ", '10:00:01 Big Boss healed itself for 1057 hitpoints (lifesteal).',
      '10:00:01 You lose 588 hitpoints due to an attack by Big Boss. ', '10:00:01 Big Boss healed itself for 294 hitpoints (lifesteal).',
      '10:00:02 You lose 40 hitpoints due to an attack by a rat. ', '10:00:02 Big Boss healed itself for 20 hitpoints (lifesteal).',
      '10:00:03 Big Boss healed itself for 500 hitpoints.',
    ].join('\n')), side = classify(log), list = steals(log.events.map((e, i) => ({ e, i })), side);
    expect(log.odd).toEqual([]);
    expect(list.map(e => [e.n, e.from?.to, e.from?.n])).toEqual([[1057, 'ann', 1057], [294, YOU, 588], [20, undefined, undefined]]);
    expect(stealRate(list)).toMatchObject({ min: 0.5, max: 1, steady: false });
  });
  it('is not thrown off by a first line that was cut or has no time', () => {
    const text = read('a'), whole = open(text);
    for (const cut of [1, 2, 3, 4, 6, 7, 8, 9, 12]) {
      const part = open(text.slice(cut));
      expect(part.log.hasSeconds).toBe(true);
      expect(part.log.events[0].t).toBeGreaterThan(21 * 3600);
      expect(part.fights.map(f => f.secs)).toEqual(whole.fights.map(f => f.secs));
    }
    expect(open('Server Log\n' + text).by('dmg')).toEqual(whole.by('dmg'));
    expect(parseLog('A rat loses 10 hitpoints due to your attack.').hasSeconds).toBe(false);
    expect(parseLog(hit('10:00') + '\n' + hit('10:01')).hasSeconds).toBe(false);
  });
  it('reports hitpoint lines it cannot read', () => {
    expect(parseLog('10:00:00 Something strange about 5 hitpoints here.').odd.length).toBe(1);
  });
});

describe('hidden names', () => {
  for (const f of ['a', 'b']) {
    it(`log ${f}: no name is left and no number changes`, () => {
      const text = read(f), real = open(text), alias = aliases(playersByActivity(real.log, real.side));
      const out = anonymiseLog(text + '21:40:00 Stephan invites you to his party.\n', alias);
      for (const p of alias.keys()) expect(out.toLowerCase()).not.toContain(p);
      const hidden = open(out);
      for (const m of ['dmg', 'heal', 'taken', 'healrec', 'cdmg', 'ctaken', 'steal'] as Metric[]) {
        const want = Object.fromEntries(Object.entries(real.by(m)).map(([k, v]) => [alias.get(k)?.toLowerCase() ?? k, v]));
        expect(hidden.by(m)).toEqual(want);
      }
    });
  }
  it('hides a player whose name is a word of the log', () => {
    const text = '10:00:01 A rat loses 5 hitpoints due to an attack by Attack. (Onslaught)\n10:00:02 Attack loses 6 hitpoints due to an attack by a rat.\n10:00:02 Attack was healed by Bob for 7 hitpoints.';
    expect(anonymiseLog(text, new Map([['attack', 'Player 1'], ['bob', 'Player 2']]))).toBe(
      '10:00:01 A rat loses 5 hitpoints due to an attack by Player 1. (Onslaught)\n10:00:02 Player 1 loses 6 hitpoints due to an attack by a rat.\n10:00:02 Player 1 was healed by Player 2 for 7 hitpoints.');
  });
  it('keeps a creature whose name contains a player name', () => {
    const text = '10:00:00 Captain Banner loses 5 hitpoints due to an attack by Banner.';
    expect(anonymiseLog(text, new Map([['banner', 'Player 1']]))).toContain('Captain Banner loses 5 hitpoints due to an attack by Player 1.');
  });
});

describe('history', () => {
  it('gives the same log the same fingerprint, and another log another one', () => {
    const a = read('a'), b = read('b');
    expect(fingerprint(a)).toBe(fingerprint(a));
    expect(fingerprint(a)).not.toBe(fingerprint(b));
    expect(fingerprint(a + ' ')).not.toBe(fingerprint(a));
  });
});
