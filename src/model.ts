// Everything computed from the parsed log. Pure, no DOM.
import { isSteal, YOU, type HpEvent, type Id, type ParsedLog, type Side } from './parser';

export type Sides = Map<Id, Side>;

/** Pronouns, articles and experience lines settle some names; the rest follows from who hits whom. */
export function classify(log: ParsedLog, fixed: Iterable<[Id, Side]> = []): Sides {
  const side: Sides = new Map(log.hints);
  for (const [id, s] of fixed) if (log.names.has(id)) side.set(id, s);
  const pairs = new Map<string, HpEvent>();
  for (const e of log.events) if (e.by !== null && e.by !== e.to) pairs.set(`${e.k}${e.by}\n${e.to}`, e);
  // [event, whose side is unknown, side of the other one, verdict]
  const rules: ['d' | 'h', 'by' | 'to', Side, Side][] = [
    ['d', 'by', 'player', 'creature'], ['d', 'by', 'creature', 'player'],
    ['d', 'to', 'creature', 'player'], ['d', 'to', 'player', 'creature'],
    ['h', 'to', 'player', 'player'], ['h', 'by', 'player', 'player'],
  ];
  for (let again = true; again;) {
    again = false;
    for (const [k, me, other, verdict] of rules) {
      const o = me === 'by' ? 'to' : 'by';
      for (const e of pairs.values()) {
        if (e.k === k && !side.has(e[me]!) && side.get(e[o]!) === other) { side.set(e[me]!, verdict); again = true; }
      }
      if (again) break;
    }
  }
  for (const id of log.names.keys()) if (!side.has(id)) side.set(id, 'player');
  return side;
}

/** Creatures that players both damage and heal. */
export function twoSided(log: ParsedLog, side: Sides): Set<Id> {
  const hurt = new Set<Id>(), healed = new Set<Id>();
  for (const e of log.events) {
    if (e.by !== null && side.get(e.by) === 'player' && side.get(e.to) === 'creature') (e.k === 'd' ? hurt : healed).add(e.to);
  }
  return new Set([...hurt].filter(id => healed.has(id)));
}

export interface Fight {
  boss: Id; // the user's choice, else auto
  auto: Id; // from the start line, or the creature that took the most
  hunt: boolean; // no boss: `boss` is only the creature that took the most
  usual: Id; // what would be taken without the user's choice: auto, or HUNT
  foes: { id: Id; n: number }[]; // creatures that players hit, most damage first
  from: number; to: number; // events [from, to)
  start: number; end: number; // first and last hit
  secs: number; // first to last player hit on a creature
  damage: number; // by players
}

/** The user's choice "no boss". */
export const HUNT: Id = '';

const isCombat = (e: HpEvent, side: Sides) => e.k === 'd' && e.by !== null && e.by !== e.to && side.get(e.by) !== side.get(e.to);

/**
 * picked: the boss the user chose, or HUNT, by `auto`. A boss counts only in fights where it was hit.
 * Without a choice it is a hunt when the creature that took the most is a common one, written with "a" or "an", and no line named a boss.
 */
export function findFights(log: ParsedLog, side: Sides, gap = 10, picked: Record<Id, Id> = {}): Fight[] {
  if (!log.hasSeconds) gap = 120; // only minutes are known, so hits in two minutes in a row belong together
  const { events, starts } = log, groups: { epoch: number; hits: number[] }[] = [];
  events.forEach((e, i) => {
    if (!isCombat(e, side)) return;
    let epoch = 0;
    while (epoch < starts.length && (i >= starts[epoch].at || e.t >= starts[epoch].t - 5)) epoch++;
    const g = groups.at(-1);
    if (g && g.epoch === epoch && e.t - events[g.hits.at(-1)!].t < gap) g.hits.push(i);
    else groups.push({ epoch, hits: [i] });
  });
  return groups.map((g, j) => {
    const from = g.hits[0], end = events[g.hits.at(-1)!].t, next = groups[j + 1]?.hits[0] ?? events.length;
    let to = g.hits.at(-1)! + 1;
    while (to < next && events[to].t < end + gap) to++;
    const taken = new Map<Id, number>();
    let damage = 0, a = Infinity, z = -Infinity;
    for (let i = from; i < to; i++) {
      const e = events[i];
      if (!isCombat(e, side) || side.get(e.by!) !== 'player') continue;
      taken.set(e.to, (taken.get(e.to) ?? 0) + e.n);
      damage += e.n; a = Math.min(a, e.t); z = Math.max(z, e.t);
    }
    const first = g.epoch > 0 && groups[j - 1]?.epoch !== g.epoch ? starts[g.epoch - 1].boss : null;
    const foes = [...taken].map(([id, n]) => ({ id, n })).sort((x, y) => y.n - x.n);
    const hitter = events[from], foe = side.get(hitter.by!) === 'creature' ? hitter.by! : hitter.to;
    const auto = first !== null && taken.has(first) ? first : foes[0]?.id ?? foe;
    const usual = !(first !== null && taken.has(first)) && log.common.has(auto) ? HUNT : auto;
    const own = Object.hasOwn(picked, auto) && (picked[auto] === HUNT || taken.has(picked[auto])) ? picked[auto] : usual;
    return {
      boss: own === HUNT ? auto : own, auto, hunt: own === HUNT, usual, foes,
      from, to, start: events[from].t, end, damage, secs: damage ? z - a + 1 : end - events[from].t + 1,
    };
  });
}

/** The fight to open first: the latest one that is not just a stray rat on the way home. */
export function latestFight(fights: Fight[]): number {
  const top = Math.max(0, ...fights.map(f => f.damage));
  for (let i = fights.length - 1; i >= 0; i--) if (fights[i].damage >= top * 0.1) return i;
  return fights.length - 1;
}

export interface Selection { fight: number; range: [number, number] | null } // fight -1 = whole log
export interface Indexed { e: HpEvent; i: number }

export function select(log: ParsedLog, fights: Fight[], sel: Selection): Indexed[] {
  const f = fights[sel.fight], out: Indexed[] = [];
  for (let i = f ? f.from : 0, to = f ? f.to : log.events.length; i < to; i++) {
    const e = log.events[i];
    if (!sel.range || (e.t >= sel.range[0] && e.t <= sel.range[1])) out.push({ e, i });
  }
  return out;
}

export function seconds(fights: Fight[], sel: Selection): number {
  if (sel.range) return sel.range[1] - sel.range[0] + 1;
  return fights[sel.fight]?.secs ?? fights.reduce((s, f) => s + f.secs, 0);
}

export type Metric = 'dmg' | 'heal' | 'taken' | 'healrec' | 'cdmg' | 'ctaken' | 'cheal' | 'steal';
export type Target = 'all' | 'boss' | 'rest' | { id: Id };
export interface Part { n: number; hits: number }
export interface Row extends Part {
  id: Id | null;
  crits: number; max: number; leech: number; mana: number;
  parts: Map<Id | null, Part>;
  tags: Map<string, Part>;
}
export interface Tally { total: number; rows: Row[] }
export interface Context { side: Sides; fights: Fight[]; target: Target; excluded: Set<Id> }

export const healer = (e: HpEvent) => e.by ?? (e.leech ? e.to : null);

/** Which row an event belongs to, and the other party. undefined = not part of this metric. */
function place(e: HpEvent, metric: Metric, side: Sides): [Id | null, Id | null] | undefined {
  const to = side.get(e.to);
  switch (metric) {
    case 'dmg': return e.k === 'd' && e.by !== e.to && (e.by === null ? to === 'creature' : side.get(e.by) === 'player') ? [e.by, e.to] : undefined;
    case 'cdmg': return e.k === 'd' && e.by !== null && e.by !== e.to && side.get(e.by) === 'creature' ? [e.by, e.to] : undefined;
    case 'taken': return e.k === 'd' && to === 'player' ? [e.to, e.by] : undefined;
    case 'ctaken': return e.k === 'd' && to === 'creature' ? [e.to, e.by] : undefined;
    case 'steal': return isSteal(e) && to === 'creature' ? [e.from?.to ?? null, e.to] : undefined;
    case 'healrec': return e.k === 'h' && to === 'player' ? [e.to, healer(e)] : undefined;
    case 'cheal': { const by = healer(e); return e.k === 'h' && side.get(by ?? e.to) === 'creature' ? [by, e.to] : undefined; }
    case 'heal': { const by = healer(e); return e.k === 'h' && side.get(by ?? e.to) === 'player' ? [by, e.to] : undefined; }
  }
}

const bump = <K>(m: Map<K, Part>, k: K, n: number) => {
  const p = m.get(k);
  if (p) { p.n += n; p.hits++; } else m.set(k, { n, hits: 1 });
};

export function tally(events: Indexed[], metric: Metric, ctx: Context, onHit?: (row: Id | null, e: HpEvent) => void): Tally {
  const rows = new Map<Id | null, Row>(), { side, fights, target, excluded } = ctx;
  let total = 0, f = 0;
  for (const { e, i } of events) {
    const p = place(e, metric, side);
    if (!p) continue;
    if (metric === 'dmg' || metric === 'heal') if (excluded.has(e.to)) continue;
    if (metric === 'dmg' && target !== 'all') {
      if (typeof target === 'object') { if (e.to !== target.id) continue; }
      else {
        while (f < fights.length && fights[f].to <= i) f++;
        const boss = f < fights.length && i >= fights[f].from && !fights[f].hunt && fights[f].boss === e.to;
        if (boss !== (target === 'boss')) continue;
      }
    }
    let r = rows.get(p[0]);
    if (!r) rows.set(p[0], (r = { id: p[0], n: 0, hits: 0, crits: 0, max: 0, leech: 0, mana: 0, parts: new Map(), tags: new Map() }));
    total += e.n; r.n += e.n; r.hits++;
    onHit?.(p[0], e);
    if (e.crit) r.crits++;
    if (e.leech) r.leech += e.n;
    if (e.mana) r.mana += e.n;
    r.max = Math.max(r.max, e.n);
    bump(r.parts, p[1], e.n);
    for (const t of e.tags) bump(r.tags, t, e.n);
  }
  return { total, rows: [...rows.values()].sort((a, b) => b.n - a.n) };
}

/** Heals that creatures got from their own hits. */
export const steals = (events: Indexed[], side: Sides) => events.map(x => x.e).filter(e => isSteal(e) && side.get(e.to) === 'creature');

/** How much of the hit comes back as healing. steady: every heal fits the same share, give or take rounding. */
export function stealRate(list: HpEvent[]): { avg: number; min: number; max: number; steady: boolean } | null {
  const known = list.filter(e => e.from && e.from.n > 0);
  if (!known.length) return null;
  const avg = known.reduce((s, e) => s + e.n, 0) / known.reduce((s, e) => s + e.from!.n, 0), each = known.map(e => e.n / e.from!.n);
  return { avg, min: Math.min(...each), max: Math.max(...each), steady: known.every(e => Math.abs(e.n - avg * e.from!.n) <= 1) };
}

/** Missing hitpoints after each event that touches the player. Assumes full health when the log starts. */
export function missingHp(log: ParsedLog, who: Id): { i: number; t: number; v: number }[] {
  const out: { i: number; t: number; v: number }[] = [];
  let v = 0;
  log.events.forEach((e, i) => {
    if (e.to !== who || e.mana) return;
    v = e.k === 'd' ? v - e.n : Math.min(0, v + e.n);
    out.push({ i, t: e.t, v });
  });
  return out;
}

export interface BossHp { id: Id; max: number; start: number; pts: { i: number; t: number; v: number }[] }

/**
 * What the boss has left, over one fight: damage it took minus what it healed. The end of the fight counts as dead, so this is a
 * lower bound when the boss lived. The most it ever had is the highest point, which also covers a heal to full at a phase change.
 */
export function bossHp(log: ParsedLog, f: Fight): BossHp | null {
  if (f.hunt) return null; // many creatures share the name, so their sum is nobody's hitpoints
  const lost: { i: number; t: number; v: number }[] = [];
  let v = 0, low = 0;
  for (let i = f.from; i < f.to; i++) {
    const e = log.events[i];
    if (e.to !== f.boss || e.mana) continue;
    v += e.k === 'd' ? e.n : -e.n;
    low = Math.min(low, v);
    lost.push({ i, t: e.t, v });
  }
  if (v <= 0) return null;
  return { id: f.boss, max: v - low, start: v, pts: lost.map(p => ({ ...p, v: v - p.v })) };
}

export interface Worst { t: number; v: number; rows: { e: HpEvent; v: number }[]; damage: number; healing: number }

/** The ten seconds up to the player's lowest point within the selected events. */
export function worstMoment(log: ParsedLog, who: Id, events: Indexed[]): Worst | null {
  const inside = new Set(events.map(x => x.i)), hp = missingHp(log, who);
  let low: (typeof hp)[number] | null = null;
  for (const p of hp) if (inside.has(p.i) && (!low || p.v < low.v)) low = p;
  if (!low || low.v === 0) return null;
  const rows = hp.filter(p => p.i <= low.i && p.t > low.t - 10).map(p => ({ e: log.events[p.i], v: p.v }));
  const sum = (k: 'd' | 'h') => rows.reduce((s, r) => s + (r.e.k === k ? r.e.n : 0), 0);
  return { t: low.t, v: low.v, rows, damage: sum('d'), healing: sum('h') };
}

/** The log repeats a potion line with an unchanged counter, so only a new counter value is a potion used. */
export function potionsUsed(log: ParsedLog, from = -Infinity, to = Infinity): [string, number][] {
  const left = new Map<string, number>(), used = new Map<string, number>();
  for (const p of log.potions) {
    if (left.get(p.name) === p.left) continue;
    left.set(p.name, p.left);
    if (p.t >= from && p.t <= to) used.set(p.name, (used.get(p.name) ?? 0) + 1);
  }
  return [...used].sort((a, b) => b[1] - a[1]);
}

/** Players from the most active one, so that colours and "Player 1" stay the same in every view. */
export function playersByActivity(log: ParsedLog, side: Sides): Id[] {
  const n = new Map<Id, number>();
  for (const id of log.names.keys()) if (side.get(id) === 'player') n.set(id, 0);
  for (const e of log.events) { const by = e.k === 'h' ? healer(e) : e.by; if (by !== null && n.has(by)) n.set(by, n.get(by)! + e.n); }
  return [...n].sort((a, b) => b[1] - a[1]).map(x => x[0]);
}

export const aliases = (players: Id[]) => new Map(players.filter(p => p !== YOU).map((p, i) => [p, `Player ${i + 1}`]));
