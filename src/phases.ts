// Phases of a fight, worked out from which creature the team hits: the log has no lines about them. Pure, no DOM.
import type { Fight, Sides } from './model';
import type { Id, ParsedLog } from './parser';

/** From and to are whole seconds, both included. foes: the bosses hit in it, or without one the creatures that took the most. */
export interface Phase { from: number; to: number; kind: 'boss' | 'adds' | 'break'; foes: Id[]; healed: boolean } // healed: starts with a full heal of the boss

const SHORTEST = 15; // seconds; in a long fight a twentieth of it, so that there is never a crowd of them
const NEAR = 5; // seconds to each side that say whether a creature is being hit right now
const LOW = 0.25; // under a quarter of its usual damage and of the team's damage, a boss is only grazed by area spells

type PerSecond = Float64Array;
interface Part { from: number; to: number; on: Id[] } // [from, to), counted from the first hit; on: the bosses hit in it

const sum = (a: PerSecond, from = 0, to = a.length) => { let n = 0; for (let i = from; i < to; i++) n += a[i]; return n; };
const smooth = (a: PerSecond) => a.map((_, i) => { const x = Math.max(0, i - NEAR), z = Math.min(a.length, i + NEAR + 1); return sum(a, x, z) / (z - x); });
const same = (a: Id[], b: Id[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** [from, to) of every stretch in which the creature is really hit. A short pause belongs to it, a short burst does not count. */
function stretches(hits: PerSecond, nearTeam: PerSecond, shortest: number): [number, number][] {
  const near = smooth(hits), usual = near.reduce((s, v, i) => s + v * hits[i], 0) / sum(hits), out: [number, number][] = [];
  for (let i = 0; i < hits.length; i++) {
    if (!hits[i] || (near[i] < LOW * usual && near[i] < LOW * nearTeam[i])) continue;
    const last = out.at(-1);
    if (last && i - last[1] < shortest) last[1] = i + 1; else out.push([i, i + 1]);
  }
  return out.filter(([a, z]) => z - a >= shortest);
}

/** The seconds in which a creature gets back at least nine tenths of what it had lost, if that was a real part of all the damage it took. */
function fullHeals(log: ParsedLog, f: Fight, id: Id): number[] {
  const heals: { t: number; before: number; after: number }[] = [];
  let lost = 0, all = 0;
  for (let i = f.from; i < f.to; i++) {
    const e = log.events[i];
    if (e.to !== id || e.mana) continue;
    if (e.k === 'd') { lost += e.n; all += e.n; continue; }
    const last = heals.at(-1), before = lost;
    lost = Math.max(0, lost - e.n);
    if (last?.t === e.t) last.after = lost; else heals.push({ t: e.t, before, after: lost });
  }
  return heals.filter(x => x.before >= LOW * all && x.after <= x.before / 10).map(x => x.t);
}

/** Where in the part the hits on what came before and on what comes after are told apart best. */
function bestCut(p: Part, before: PerSecond[], after: PerSecond[]): number {
  let score = 0, best = 0, cut = p.from;
  for (let i = p.from; i < p.to; i++) {
    for (const a of before) score += a[i];
    for (const a of after) score -= a[i];
    if (score >= best) { best = score; cut = i + 1; }
  }
  return cut;
}

/**
 * A phase begins where the team starts or stops hitting a boss, or where that boss heals to full. A boss is a creature with a name of its
 * own (the log writes "a demon" but "Ferumbras") that takes at least half of the team's damage while it is hit, and little at other times.
 * A fight without such a change has no phases.
 */
export function findPhases(log: ParsedLog, side: Sides, f: Fight): Phase[] {
  const len = f.secs, shortest = Math.max(SHORTEST, Math.ceil(len / 20));
  if (!log.hasSeconds || !f.damage || len < 2 * shortest) return [];
  const hits = log.events.slice(f.from, f.to).filter(e => e.k === 'd' && e.by !== null && side.get(e.by) === 'player' && side.get(e.to) === 'creature');
  const start = hits.reduce((t, e) => Math.min(t, e.t), Infinity), per = new Map<Id, PerSecond>(), team = new Float64Array(len);
  for (const e of hits) {
    let a = per.get(e.to);
    if (!a) per.set(e.to, (a = new Float64Array(len)));
    a[e.t - start] += e.n; team[e.t - start] += e.n;
  }

  const nearTeam = smooth(team), bosses = new Map<Id, [number, number][]>();
  for (const [id, a] of per) {
    if (log.common.has(id)) continue;
    const runs = stretches(a, nearTeam, shortest), inside = (x: PerSecond) => runs.reduce((s, r) => s + sum(x, ...r), 0);
    if (runs.length && inside(a) >= inside(team) / 2 && inside(a) >= 0.8 * sum(a)) bosses.set(id, runs);
  }
  if (!bosses.size) return [];

  const parts: Part[] = [];
  for (let i = 0; i < len; i++) {
    const on = [...bosses].filter(([, runs]) => runs.some(([a, z]) => i >= a && i < z)).map(b => b[0]), last = parts.at(-1);
    if (last && same(last.on, on)) last.to = i + 1; else parts.push({ from: i, to: i + 1, on });
  }
  /** Gives the seconds of a part to the ones around it. */
  const dissolve = (k: number) => {
    const [a, p, z] = [parts[k - 1], parts[k], parts[k + 1]];
    if (a && z && same(a.on, z.on)) { a.to = z.to; parts.splice(k, 2); return; }
    const only = (x: Part, y: Part) => x.on.filter(id => !y.on.includes(id)).map(id => per.get(id)!);
    const cut = !a ? p.from : !z ? p.to : bestCut(p, only(a, z), only(z, a));
    if (a) a.to = cut;
    if (z) z.from = cut;
    parts.splice(k, 1);
  };
  while (parts.length > 1) {
    const k = parts.reduce((b, p, i) => (p.to - p.from < parts[b].to - parts[b].from ? i : b), 0);
    if (parts[k].to - parts[k].from >= shortest) break;
    dissolve(k);
  }
  // The team stopped hitting a boss and hardly hit anything else until it went on: a pause, not a phase.
  for (let k = parts.length - 1; k >= 0 && parts.length > 1; k--) {
    const p = parts[k], a = parts[k - 1], z = parts[k + 1];
    if (!p.on.length && !(a && z && !same(a.on, z.on)) && sum(team, p.from, p.to) / (p.to - p.from) < (LOW * sum(team)) / len) dissolve(k);
  }

  const foes = (p: Part): Pick<Phase, 'kind' | 'foes'> => {
    if (p.on.length) return { kind: 'boss', foes: p.on };
    const took = [...per].filter(([id]) => !bosses.has(id)).map(([id, a]) => ({ id, n: sum(a, p.from, p.to) })).filter(x => x.n).sort((a, b) => b.n - a.n);
    const all = took.reduce((s, x) => s + x.n, 0), named = took.filter(x => !log.common.has(x.id) && x.n >= LOW * all);
    // Bosses that share the damage, so that none of them stands out.
    if (all && named.reduce((s, x) => s + x.n, 0) >= all / 2) return { kind: 'boss', foes: named.map(x => x.id) };
    return { kind: all ? 'adds' : 'break', foes: took.slice(0, 3).map(x => x.id) };
  };
  const out = parts.flatMap(p => {
    const cuts = [p.from], heals = p.on.flatMap(id => fullHeals(log, f, id)).map(t => t - start).sort((a, b) => a - b);
    for (const t of heals) if (t - cuts.at(-1)! >= shortest && p.to - t >= shortest) cuts.push(t);
    return cuts.map((from, i) => ({ from: start + from, to: start + (cuts[i + 1] ?? p.to) - 1, ...foes(p), healed: i > 0 }));
  });
  return out.length > 1 ? out : [];
}

/** "Ferumbras Soul Splinter" and "Ferumbras Mortal Shell" as "Soul Splinter" and "Mortal Shell": the words they all begin with are left out. */
export function shortNames(names: string[]): Map<string, string> {
  const all = [...new Set(names)].map(n => n.split(' '));
  let k = 0;
  if (all.length > 1) while (all.every(w => w.length > k + 1 && w[k] === all[0][k])) k++;
  return new Map(all.map(w => [w.join(' '), w.slice(k).join(' ')]));
}
