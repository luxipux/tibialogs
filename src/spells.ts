// Damage by spell: the Local Chat says who cast what and when, the Server Log says what it hit. Pure, no DOM.
import table from './spells.json';
import { isCharm } from './effects';
import { YOU, type HpEvent, type Id, type ParsedLog } from './parser';

/** words -> [name, icon as a data URI or ''], names from TibiaWiki (scripts/fetch-spells.mjs), icons from the client (scripts/spell-icons.py) */
const SPELLS = table as unknown as Record<string, [string, string]>;
const spell = (words: string) => (Object.hasOwn(SPELLS, words) ? SPELLS[words] : undefined);
export const spellName = (words: string) => spell(words)?.[0] ?? words;
export const spellIcon = (words: string) => spell(words)?.[1] ?? '';

/** One attack spell said in the chat. Nothing else from the chat is kept. */
export interface Cast { t: number; by: Id; words: string } // t: seconds since midnight; by: the name as in the log, or YOU

export interface ChatCast { t: number; name: string; words: string }
const LINE = /^\s*(\d{1,2}):(\d\d):(\d\d)\s+([^:[\]]+?)(?:\s*\[\d+\])?:\s*(.+?)\s*$/;

/** The attack spells in a pasted chat. Every other line is dropped here and never stored. */
export function parseChat(text: string): ChatCast[] {
  const out: ChatCast[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(LINE);
    if (!m) continue;
    const words = m[5].toLowerCase().replace(/\s+/g, ' ');
    if (Object.hasOwn(SPELLS, words)) out.push({ t: +m[1] * 3600 + +m[2] * 60 + +m[3], name: m[4], words });
  }
  return out;
}

const DAY = 86400;
const hitSeconds = (log: ParsedLog, who: Id) => log.events.filter(e => e.k === 'd' && e.by === who && e.to !== who).map(e => ({ t: e.t % DAY, n: e.n }));

/** Was this time of day during the log? A few seconds of slack at the start, for spells that land later. */
export function during(log: ParsedLog, t: number): boolean {
  const first = log.events[0], last = log.events.at(-1);
  if (!first || !last) return false;
  return (((t - (first.t - 5)) % DAY) + DAY) % DAY <= last.t - first.t + 5;
}

/**
 * Names from the chat matched to names in the log. The log calls its own recorder "You", so their chat name is not in it:
 * it is `owner` if the chat has it, otherwise the missing speaker whose casts fit the most of your damage. In a real fight about 90% of
 * your own casts fall in a second with your hits and at most 75% of anyone else's, so a weaker match is not taken. Then owner is ''.
 * Speakers who never appear in the log are left out.
 */
export function castsFor(log: ParsedLog, chat: ChatCast[], owner: string): { casts: Cast[]; owner: string } {
  const key = (s: string) => s.toLowerCase();
  chat = chat.filter(c => during(log, c.t)); // casts from another time say nothing about this log
  let me = '';
  if (log.names.has(YOU)) {
    const mine = hitSeconds(log, YOU), seconds = new Set(mine.map(h => h.t));
    const away = owner !== '' && !chat.some(c => key(c.name) === key(owner)); // the remembered recorder is not in this chat: be stricter
    const fits = [...new Set(chat.map(c => c.name))].filter(name => !log.names.has(key(name))).map(name => {
      const said = chat.filter(c => c.name === name), at = new Set(said.map(c => c.t));
      const landed = said.filter(c => seconds.has(c.t)).length;
      return { name, fit: mine.reduce((s, h) => s + (at.has(h.t) ? h.n : 0), 0), sure: landed / said.length >= 0.75 && (!away || landed >= 3) };
    }).sort((a, b) => b.fit - a.fit);
    // The remembered name wins unless someone else clearly fits better: it may be left over from another character.
    const known = fits.find(f => key(f.name) === key(owner)), best = fits.find(f => f.sure);
    me = (known && (!best || known.fit >= 0.6 * best.fit) ? known : best)?.name ?? '';
  }
  const casts: Cast[] = [];
  for (const c of chat) {
    const by = c.name === me ? YOU : key(c.name);
    if (by === YOU ? log.names.has(YOU) : log.names.has(by)) casts.push({ t: c.t, by, words: c.words });
  }
  return { casts, owner: me };
}

/** Seconds after the words at which a spell's damage lands. Everything else lands at once. */
const WAVES: Record<string, number[]> = {
  'exori gran mas nia': [0, 1], // Spiritual Outburst repeats after a second at full Harmony
  'exevo mort ora': [0, 1], // Death Echo
  'exevo tempo mas san': [3], // Divine Grenade explodes after three seconds
};

/** Spells that hit one target, by their description on TibiaWiki. */
const SINGLE = new Set(`exori flam, exori frigo, exori tera, exori vis, exori mort, exori moe ico, exori san, exori con, exori hur, exori ico, exori ico scu,
exori gran flam, exori gran frigo, exori gran tera, exori gran vis, exori gran con, exori gran ico, exori max flam, exori max frigo, exori max tera, exori max vis,
exori min flam, exori infir vis, exori infir tera, exori infir con,
exori pug, exori infir pug, exori gran pug, exori amp pug, exori infir amp pug, exori nia, exori infir nia, exori gran nia`.split(/,\s*/));

interface Burst { hits: HpEvent[]; n: number }

/**
 * Which cast each damage line came from. The hits of one spell stand together in the log, with at most the caster's own leech
 * between them, so such a run is one "burst". A cast takes the biggest burst of its caster in the same second.
 * A spell with one target takes only the biggest hit of the burst: the other one is an auto-attack at the same moment.
 * Only a charm line in that second: the charm killed the target before the spell could hit it, so the line goes to the cast.
 * Damage that no cast takes stays without a spell: auto-attacks, runes, or a chat that does not reach that far.
 */
export function assignSpells(events: HpEvent[], casts: Cast[]): Map<HpEvent, Cast> {
  const bursts = new Map<string, Burst[]>(), at = (by: Id, t: number) => `${by}\n${t % DAY}`;
  let cur: (Burst & { by: Id; t: number }) | null = null;
  for (const e of events) {
    if (e.k === 'd' && e.by !== null && e.by !== e.to) {
      if (!cur || cur.by !== e.by || cur.t !== e.t) {
        cur = { by: e.by, t: e.t, hits: [], n: 0 };
        const key = at(e.by, e.t), list = bursts.get(key);
        if (list) list.push(cur); else bursts.set(key, [cur]);
      }
      cur.hits.push(e); cur.n += e.n;
    } else if (!(cur && e.k === 'h' && e.to === cur.by && e.by === null)) cur = null;
  }

  const out = new Map<HpEvent, Cast>(), taken = new Set<Burst>(), landed = new Set<Cast>();
  const take = (c: Cast, after: number, better: (a: Burst, b: Burst) => number) => {
    const free = bursts.get(at(c.by, c.t + after))?.filter(x => !taken.has(x)).sort(better) ?? [];
    const b = free.find(x => x.hits.some(h => !isCharm(h))) ?? free[0];
    if (!b) return;
    taken.add(b); landed.add(c);
    const one = SINGLE.has(c.words) && b.hits.reduce((x, y) => (isCharm(y) ? x : isCharm(x) || y.n > x.n ? y : x));
    for (const h of b.hits) if (!one || h === one || isCharm(h)) out.set(h, c);
  };
  const waves = (c: Cast) => WAVES[c.words] ?? [0];
  // First the hits that land at once or later for good, then the second waves, so that a new cast wins over an old echo.
  for (const c of casts) take(c, waves(c)[0], (a, b) => b.n - a.n);
  for (const c of casts) if (landed.has(c)) for (const after of waves(c).slice(1)) take(c, after, (a, b) => b.hits.length - a.hits.length || b.n - a.n);
  return out;
}

/** targets: how many targets a cast hit on average, of the casts with a hit here. 0: no spell. */
export interface SpellRow { words: string | null; n: number; hits: number; casts: number; crits: number; max: number; targets: number }

/**
 * Average targets per cast. Every hit of a spell is one target. A charm writes a line of its own, which is no new target,
 * and a second wave hits mostly the same targets again, so a cast counts its bigger wave.
 */
function targets(casts: Iterable<Map<number, number>>): number {
  let n = 0, k = 0;
  for (const waves of casts) { n += Math.max(1, ...waves.values()); k++; } // only charm lines: one target, killed by the charm
  return k ? n / k : 0;
}

/** These hits, grouped by spell. words null: no spell matched. */
export function bySpell(hits: HpEvent[], spell: Map<HpEvent, Cast>): { total: number; rows: SpellRow[] } {
  const rows = new Map<string | null, Omit<SpellRow, 'casts' | 'targets'> & { seen: Map<Cast, Map<number, number>> }>();
  let total = 0;
  for (const e of hits) {
    const c = spell.get(e), words = c?.words ?? null;
    let r = rows.get(words);
    if (!r) rows.set(words, (r = { words, n: 0, hits: 0, crits: 0, max: 0, seen: new Map() }));
    total += e.n; r.n += e.n; r.hits++; r.max = Math.max(r.max, e.n);
    if (e.crit) r.crits++;
    if (!c) continue;
    let waves = r.seen.get(c); // time -> targets
    if (!waves) r.seen.set(c, (waves = new Map()));
    if (!isCharm(e)) waves.set(e.t, (waves.get(e.t) ?? 0) + 1);
  }
  // Spells first, the rest at the end, however big it is.
  return {
    total,
    rows: [...rows.values()].map(({ seen, ...r }) => ({ ...r, casts: seen.size, targets: targets(seen.values()) })).sort((a, b) => Number(a.words === null) - Number(b.words === null) || b.n - a.n),
  };
}
