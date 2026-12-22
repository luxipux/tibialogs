import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cardModel as model, fit } from '../src/card';
import { aliases, bossHp, classify, findFights, playersByActivity, select, tally } from '../src/model';
import { parseLog, YOU, type Id, type ParsedLog } from '../src/parser';
import { clean, discordText as text, PAGE_URL, summarise, type Line, type Shot, type Summary } from '../src/share';

type Rows = { total: number; rows: Line[] };
type Fight = Summary & { note: string; damage: Rows; healing: Rows };
/** The two usual windows. */
const shot = (s: Fight): Shot => ({ fight: s, sections: [
  { head: `Damage done ${s.note}`.trim(), unit: 'DPS', secs: s.secs, ...s.damage }, { head: 'Healing done', unit: 'HPS', secs: s.secs, heals: true, ...s.healing },
] });
const discordText = (s: Fight) => text(shot(s)), cardModel = (s: Fight) => model(shot(s));
function of(log: ParsedLog, name: (id: Id | null) => string, boss: (f: Fights[number]) => ReturnType<typeof bossHp> = () => null): Fight {
  const side = classify(log), fights = findFights(log, side), ctx = { side, fights, target: 'all' as const, excluded: new Set<Id>() }, sel = { fight: 0, range: null };
  const top = (m: 'dmg' | 'heal') => { const t = tally(select(log, fights, sel), m, ctx); return { total: t.total, rows: t.rows.map(r => ({ name: name(r.id), n: r.n })) }; };
  return { ...summarise({ log, ctx, sel, players: playersByActivity(log, side), boss: boss(fights[0]) }, name), note: '', damage: top('dmg'), healing: top('heal') };
}
type Fights = ReturnType<typeof findFights>;
function demo(hidden: boolean) {
  const log = parseLog(readFileSync(new URL('../demo/banners-nemesis.log', import.meta.url), 'utf8'));
  const alias = aliases(playersByActivity(log, classify(log)));
  return of(log, id => (id === null ? 'Unknown source' : (hidden && alias.get(id)) || (id === YOU ? 'You' : log.names.get(id)!)), f => bossHp(log, f));
}
const many = (n: number, name: (i: number) => string): Rows => {
  const rows = Array.from({ length: n }, (_, i) => ({ name: name(i), n: 100000 - i }));
  return { total: rows.reduce((s, r) => s + r.n, 0), rows };
};
const base = (over: Partial<Fight> = {}): Fight => ({
  title: 'Boss', time: '7:32', secs: 452, note: '', boss: { name: 'Boss', max: 856769 },
  damage: many(4, i => `P${i}`), healing: many(4, i => `H${i}`),
  worst: { name: 'P0', missing: 5000, at: '21:20:05', damage: 9000, healing: 4000 }, ...over,
});

describe('summary of the demo fight', () => {
  it('has the same totals as the page', () => {
    const s = demo(false);
    expect([s.title, s.time, s.damage.total, s.healing.total, s.boss?.max]).toEqual(["Banner's Nemesis", '7:32', 1735992, 1708535, 856769]);
  });
  it('keeps hidden names out of the text and the card', () => {
    const s = demo(true), out = discordText(s) + JSON.stringify(cardModel(s));
    expect(out).toContain('Player 1');
    for (const nick of ['Steve', 'Durin', 'Stephan', 'Guido']) expect(out).not.toContain(nick);
  });
});

describe('Discord text', () => {
  it('stays under 2000 characters with 30 long names', () => {
    const long = (i: number) => `Extraordinarily Long Character Name ${i}`;
    const text = discordText(base({ damage: many(30, long), healing: many(30, long), title: long(0).repeat(5), note: `(${long(1).repeat(5)})` }));
    expect(text.length).toBeLessThan(2000);
    expect(text.match(/^\+20 more$/gm)).toHaveLength(2);
  });
  it('is one code block followed by the link, whatever the names are', () => {
    const text = discordText(base({ damage: many(3, () => 'a```b\n@everyone'), title: '```' }));
    expect(text.match(/```/g)).toHaveLength(2);
    expect(text.endsWith(`\n\`\`\`\n${PAGE_URL}`)).toBe(true);
    expect(clean('x\u2028y`')).toBe("x y'");
  });
  it('lines the columns up', () => {
    const rows = discordText(base({ damage: many(3, i => 'n'.repeat(i + 3)) })).split('\n').filter(l => /^\d\./.test(l)).slice(0, 3);
    expect(new Set(rows.map(r => r.length)).size).toBe(1);
  });
  it('shows no rates or durations without seconds', () => {
    const log = parseLog('21:15 A Rat loses 40 hitpoints due to your attack.\n21:15 You lose 25 hitpoints due to an attack by a rat.\n21:16 A Rat loses 40 hitpoints due to your attack.');
    const s = of(log, id => (id === YOU ? 'You' : String(id)));
    const text = discordText(s);
    expect([s.secs, s.time, s.worst?.damage]).toEqual([null, '21:15', null]);
    expect(text).not.toMatch(/DPS|HPS|10 s|lost ≈/);
    expect(cardModel(s).columns[0].rows[0].value).toBe('80');
  });
  it('works without a boss, a worst moment or any healing', () => {
    const s = base({ boss: null, worst: null, healing: { total: 0, rows: [] } });
    expect(discordText(s)).not.toMatch(/lost ≈|Worst moment/);
    expect(discordText(s)).toContain('Healing done: 0 (0 HPS)\nnothing');
    expect(cardModel(s)).toMatchObject({ subtitle: '7:32', worst: '' });
  });
});

describe('Discord text of a comparison', () => {
  const totals = [['Time', '7:32', '8:01', '−6%'], ['Damage', '1,735,992', '1,500,000', '+16%']];
  it('lines the columns up and counts the rest', () => {
    const out = text({ versus: { title: 'A vs B', totals, head: 'Damage, DPS', players: Array.from({ length: 14 }, (_, i) => [`P${i}`, '900', '–', '']) } });
    const rows = out.split('\n');
    expect(rows.find(r => r.startsWith('Damage '))!.indexOf('1,500,000') + 9).toBe(rows.find(r => r.startsWith('Time'))!.indexOf('8:01') + 4);
    expect(out).toContain('\n+4 more\n');
  });
  it('stays under 2000 characters and one code block', () => {
    const out = text({ versus: { title: '`'.repeat(300), totals: Array(9).fill(totals[1]), head: 'Damage, DPS', players: Array.from({ length: 40 }, () => ['```'.repeat(20), '1,000,000', '1,000,000', '+100%']) } });
    expect(out.length).toBeLessThan(2000);
    expect(out.match(/```/g)).toHaveLength(2);
  });
});

describe('image card', () => {
  it('lists the top six and counts the rest', () => {
    const [dmg] = cardModel(base({ damage: many(30, i => `P${i}`) })).columns;
    expect([dmg.rows.length, dmg.more, dmg.rows[0].frac]).toEqual([6, 24, 1]);
  });
  it('shows two fights as two tables', () => {
    const m = model({ versus: { title: 'A vs B', totals: [['Time', '7:32', '8:01', '−6%']], head: 'Damage, DPS', players: Array.from({ length: 11 }, (_, i) => [`P${i}`, '900', '–', '']) } });
    expect(m.columns).toHaveLength(0);
    expect(m.grids.map(g => [g.rows.length, g.more])).toEqual([[2, 0], [9, 3]]);
  });
  it('cuts text that does not fit', () => {
    const measure = (t: string) => [...t].length * 10;
    expect(fit('Guido', 100, measure)).toBe('Guido');
    expect(fit('Extraordinarily Long', 60, measure)).toBe('Extra…');
  });
});
