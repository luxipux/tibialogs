// Debuffs, charms and procs: what the tags of a hit say. Pure, no DOM.
import { YOU, type HpEvent, type Id } from './parser';
import type { Sides } from './model';

const EXPOSE = /^increased damage by Expose Weakness$/i;
const REDUCTION = /^(\d+)% damage reduction by (.+)$/i;
const SHIELD = /^damage reduced by shield spell$/i;
const CHARM = / charm$/i;
/** These two change a critical hit of the player. The other charms do damage of their own. */
const BLOW = /^(low|savage) blow charm$/i;

/** The log does not say which of the two Elemental Pierce values Expose Weakness gave. */
export const EXPOSE_POINTS = [4, 8] as const;
/** Sensitivity in percent after Elemental Pierce: the part above 100 counts half, rounded up, and at most it doubles (TibiaWiki). */
export function exposed(before: number, points: number): number {
  let after = before + points;
  if (after > 100) { const from = Math.max(before, 100); after = from + Math.ceil((after - from) / 2); }
  return Math.min(after, 2 * before);
}

const own = (tag: string) => CHARM.test(tag) && !BLOW.test(tag);
/** The line is the damage of a charm, not of the player's attack. */
export const isCharm = (e: HpEvent) => e.tags.some(own);

export interface Share { n: number; hits: number }
export interface Reduction {
  source: string;
  share: Share; prevented: number; // creatures hitting players
  own: Share; lowered: number; // players hitting creatures: the team was the weakened one
}
export interface Debuffs {
  dealt: number; taken: number; // all hits of players on creatures, and of creatures on players
  expose: { share: Share; added: [number, number]; creatures: { id: Id; n: number; total: number }[] };
  reductions: Reduction[];
  shield: { players: Share; creatures: Share }; // who was hit
}

const none = (): Share => ({ n: 0, hits: 0 });
const count = (s: Share, n: number) => { s.n += n; s.hits++; };

/** takes: the percent of damage that creatures take without Expose Weakness. excluded: creatures left out of damage done. */
export function debuffs(events: HpEvent[], side: Sides, takes = 100, excluded: Set<Id> = new Set()): Debuffs {
  const out: Debuffs = { dealt: 0, taken: 0, expose: { share: none(), added: [0, 0], creatures: [] }, reductions: [], shield: { players: none(), creatures: none() } };
  const creatures = new Map<Id, { n: number; total: number }>(), by = new Map<string, Reduction>();
  const gains = EXPOSE_POINTS.map(p => { const after = exposed(takes, p); return after ? (after - takes) / after : 0; });
  for (const e of events) {
    if (e.k !== 'd' || e.by === null || e.by === e.to) continue;
    const from = side.get(e.by), to = side.get(e.to);
    const dealt = from === 'player' && to === 'creature' && !excluded.has(e.to), taken = from === 'creature' && to === 'player';
    if (!dealt && !taken) continue;
    let foe: { n: number; total: number } | undefined;
    if (dealt) {
      out.dealt += e.n;
      foe = creatures.get(e.to) ?? { n: 0, total: 0 };
      foe.total += e.n;
      creatures.set(e.to, foe);
    } else out.taken += e.n;
    for (const tag of e.tags) {
      let m: RegExpMatchArray | null;
      if (foe && EXPOSE.test(tag)) {
        count(out.expose.share, e.n);
        foe.n += e.n;
        if (!isCharm(e)) gains.forEach((gain, i) => { out.expose.added[i] += e.n * gain; });
      } else if ((m = tag.match(REDUCTION)) && +m[1] < 100) {
        const r = by.get(m[2]) ?? { source: m[2], share: none(), prevented: 0, own: none(), lowered: 0 };
        by.set(m[2], r);
        const lost = (e.n * +m[1]) / (100 - +m[1]);
        if (dealt) { count(r.own, e.n); r.lowered += lost; }
        else { count(r.share, e.n); r.prevented += lost; }
      } else if (SHIELD.test(tag)) count(dealt ? out.shield.creatures : out.shield.players, e.n);
    }
  }
  out.expose.creatures = [...creatures].filter(([, c]) => c.n > 0).map(([id, c]) => ({ id, ...c }))
    .sort((a, b) => b.n / b.total - a.n / a.total || b.total - a.total);
  out.reductions = [...by.values()];
  return out;
}

export interface Charm { name: string; n: number; hits: number }
export interface Player { id: Id; total: number; charms: Charm[]; onslaught: Share }

/** Per player, from their hits on creatures: each charm with damage of its own and Onslaught. */
export function charmHits(hits: HpEvent[]): Player[] {
  const players = new Map<Id, { total: number; charms: Map<string, Charm>; onslaught: Share }>();
  for (const e of hits) {
    if (e.by === null) continue;
    const p = players.get(e.by) ?? { total: 0, charms: new Map<string, Charm>(), onslaught: none() };
    players.set(e.by, p);
    p.total += e.n;
    for (const tag of e.tags) {
      if (own(tag)) {
        const name = tag[0].toUpperCase() + tag.slice(1), c = p.charms.get(name) ?? { name, n: 0, hits: 0 };
        count(c, e.n);
        p.charms.set(name, c);
      } else if (/^onslaught$/i.test(tag)) count(p.onslaught, e.n);
    }
  }
  return [...players].map(([id, p]) => ({ id, total: p.total, onslaught: p.onslaught, charms: [...p.charms.values()].sort((a, b) => b.n - a.n) }))
    .sort((a, b) => Number(b.id === YOU) - Number(a.id === YOU) || b.total - a.total);
}

const KNOWN = ['Momentum', 'Transcendence', 'Ruse'];
/** How often each "X was triggered." line appears, the known ones first. */
export function procCounts(names: string[]): { name: string; n: number }[] {
  const n = new Map<string, number>();
  for (const x of names) n.set(x, (n.get(x) ?? 0) + 1);
  const rank = (x: string) => (KNOWN.includes(x) ? KNOWN.indexOf(x) : KNOWN.length);
  return [...n].map(([name, c]) => ({ name, n: c })).sort((a, b) => rank(a.name) - rank(b.name) || b.n - a.n);
}

/** extra: the critical extra damage without the charm, in percent. savage: the level of Savage Blow, 0 when not known. */
export interface Blows { extra: number; savage: 0 | 1 | 2 | 3 }
export const SAVAGE_POINTS = [20, 40, 44] as const;
export const DEFAULT_BLOWS: Blows = { extra: 50, savage: 0 };

export interface Creature {
  id: Id; n: number; hits: number; crits: number;
  low: Share; savage: Share; // critical hits with the tag of the charm
  strength: number | null; // average critical hit divided by average normal hit
}
/** One row per creature from the hits of one player, biggest first. */
export function critsBy(hits: HpEvent[]): Creature[] {
  const out = new Map<Id, Creature & { critDamage: number; normal: number }>();
  for (const e of hits) {
    const c = out.get(e.to) ?? { id: e.to, n: 0, hits: 0, crits: 0, low: none(), savage: none(), strength: null, critDamage: 0, normal: 0 };
    out.set(e.to, c);
    c.n += e.n;
    if (isCharm(e)) continue;
    c.hits++;
    if (!e.crit) { c.normal += e.n; continue; }
    c.crits++;
    c.critDamage += e.n;
    for (const tag of e.tags) {
      const m = tag.match(BLOW);
      if (m) count(m[1].toLowerCase() === 'low' ? c.low : c.savage, e.n);
    }
  }
  return [...out.values()].map(({ critDamage, normal, ...c }) => ({ ...c, strength: c.crits && normal ? (critDamage / c.crits) / (normal / (c.hits - c.crits)) : null }))
    .sort((a, b) => b.n - a.n);
}

/** Low Blow tags only the critical hits that it caused, so all of their extra damage is from the charm. */
export const lowAdded = (c: Creature, { extra }: Blows) => (c.low.n * extra) / (100 + extra);
/** Savage Blow tags every critical hit on its creature and raises their extra damage. Lowest and highest estimate. */
export function savageAdded(c: Creature, { extra, savage }: Blows): [number, number] {
  const at = (p: number) => (c.savage.n * p) / (100 + extra + p);
  return savage ? [at(SAVAGE_POINTS[savage - 1]), at(SAVAGE_POINTS[savage - 1])] : [at(SAVAGE_POINTS[0]), at(SAVAGE_POINTS[2])];
}
