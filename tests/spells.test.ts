import { describe, expect, it } from 'vitest';
import { assignSpells, bySpell, castsFor, parseChat, spellName } from '../src/spells';
import { parseLog, YOU } from '../src/parser';

// Made-up fight and names.
const log = parseLog(`
20:00:01 A dragon loses 100 hitpoints due to your attack.
20:00:01 You were healed for 10 hitpoints.
20:00:01 A dragon loses 120 hitpoints due to your attack.
20:00:01 A dragon loses 30 hitpoints due to an attack by Testerka.
20:00:01 A dragon loses 40 hitpoints due to your attack.
20:00:04 A dragon loses 500 hitpoints due to your attack.
20:00:05 A dragon loses 250 hitpoints due to your attack.
20:00:08 A dragon loses 60 hitpoints due to your attack.
20:00:09 A dragon loses 70 hitpoints due to an attack by Testerka.
`);
const chat = `
20:00:00 Somebody [200]: hello there
20:00:01 Mnich Testowy [500]: Exori Gran Mas Pug
20:00:04 Mnich Testowy [500]: exori gran mas nia
20:00:05 Onlooker [8]: exori gran
20:00:08 Mnich Testowy [500]: utani hur
20:00:09 Testerka [300]: exevo gran mas frigo
20:00:09 Testerka [300]: my password is not a spell
`;

describe('damage by spell', () => {
  const lines = parseChat(chat);
  const { casts, owner } = castsFor(log, lines, '');
  const spell = assignSpells(log.events, casts);
  const mine = log.events.filter(e => e.k === 'd' && e.by === YOU);

  it('keeps only the attack spells from a chat', () => {
    expect(lines.map(c => c.words)).toEqual(['exori gran mas pug', 'exori gran mas nia', 'exori gran', 'exevo gran mas frigo']);
    expect(spellName('exori gran mas nia')).toBe('Spiritual Outburst');
  });
  it('finds who recorded the log and leaves out people who are not in it', () => {
    expect(owner).toBe('Mnich Testowy');
    expect(casts.map(c => c.by)).toEqual([YOU, YOU, 'testerka']);
  });
  it('does not trust a remembered name that fits worse', () => {
    expect(castsFor(log, lines, 'Onlooker').owner).toBe('Mnich Testowy');
  });
  it('does not take a stranger for the recorder', () => {
    const stranger = parseChat('20:00:01 Onlooker [8]: exori gran\n20:00:03 Onlooker [8]: exori gran\n20:00:06 Onlooker [8]: exori gran');
    expect(castsFor(log, stranger, '')).toEqual({ casts: [], owner: '' });
    expect(castsFor(log, stranger.slice(0, 1), 'Mnich Testowy').owner).toBe('');
  });
  it('leaves out casts from another time', () => {
    const late = parseChat(chat + '21:30:00 Mnich Testowy [500]: exori gran mas pug\n');
    expect(late).toHaveLength(5);
    expect(castsFor(log, late, '').casts).toHaveLength(3);
  });
  it('gives a cast its burst, its echo, and nothing else', () => {
    // 100 + 120 stand together (own heal between them); the 40 after somebody else's hit is left over.
    const { total, rows } = bySpell(mine, spell);
    expect(total).toBe(1070);
    expect(rows.map(r => [r.words, r.n, r.hits, r.casts])).toEqual([
      ['exori gran mas nia', 750, 2, 1],
      ['exori gran mas pug', 220, 2, 1],
      [null, 100, 2, 0],
    ]);
    expect(rows.map(r => r.targets)).toEqual([1, 2, 0]); // the echo hits the same dragon again
  });
  it('gives a spell with one target only its own hit', () => {
    const l = parseLog(`
20:00:01 A dragon loses 60 hitpoints due to your attack.
20:00:01 A dragon loses 100 hitpoints due to your attack.
20:00:01 A dragon loses 20 hitpoints due to your attack. (overpower charm)
20:00:09 A dragon loses 20 hitpoints due to your attack. (overpower charm)
`);
    const said = [1, 9].map(s => ({ t: 72000 + s, by: YOU, words: 'exori amp pug' }));
    expect(bySpell(l.events, assignSpells(l.events, said)).rows.map(r => [r.words, r.n, r.casts, r.targets])).toEqual([['exori amp pug', 140, 2, 1], [null, 60, 0, 0]]); // at :09 the charm killed the target first
  });
  it('counts targets per cast without charm lines, and only casts that hit', () => {
    const l = parseLog(`
20:00:01 A dragon loses 100 hitpoints due to your attack.
20:00:01 A dragon loses 55 hitpoints due to your attack. (overpower charm)
20:00:01 A dragon loses 100 hitpoints due to your attack.
20:00:01 A dragon loses 100 hitpoints due to your attack.
20:00:05 A dragon loses 100 hitpoints due to your attack.
20:00:05 A dragon loses 100 hitpoints due to your attack.
`);
    const said = [1, 5, 9].map(s => ({ t: 72000 + s, by: YOU, words: 'exori gran mas pug' }));
    const [row] = bySpell(l.events, assignSpells(l.events, said)).rows;
    expect([row.casts, row.hits, row.targets]).toEqual([2, 6, 2.5]);
  });
});
