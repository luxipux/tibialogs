// Rotation: when a player cast which attack spell, and where nothing was cast. Needs a Local Chat. Pure, no DOM.
import type { HpEvent, Id } from './parser';
import type { Cast } from './spells';

const DAY = 86400;
/** Attack spells share a cooldown of two seconds and the log counts whole seconds, so 3 s apart can still be on time. */
export const GAP = 4;

export interface Said { t: number; words: string; n: number; hits: number } // t in log time; n: damage in the selection
/** secs: without the time when most of the team was not hitting. n, hits: the player's damage meanwhile, from runes or auto-attacks. */
export interface Gap { from: number; to: number; secs: number; n: number; hits: number }
export interface Rotation { said: Said[]; gaps: Gap[]; perMinute: number | null; typical: number | null }

/**
 * The seconds in which the team was fighting: someone hits, and at least a third of everyone who hits in this selection does so within
 * two seconds. In a big team someone always lands a stray hit during a phase change, so one hit alone does not count.
 */
export function teamSeconds(hits: { t: number; by: Id }[]): Set<number> {
  const at = new Map<number, Set<Id>>(), everyone = new Set<Id>(), out = new Set<number>();
  for (const { t, by } of hits) { everyone.add(by); const s = at.get(t); if (s) s.add(by); else at.set(t, new Set([by])); }
  for (const t of at.keys()) {
    const near = new Set([-2, -1, 0, 1, 2].flatMap(x => [...(at.get(t + x) ?? [])]));
    if (near.size * 3 >= everyone.size) out.add(t);
  }
  return out;
}

/** Seconds strictly between two casts outside the team's seconds, counted only in stretches of GAP or more: a phase change, not a slow turn. */
function teamBreak(team: Set<number>, from: number, to: number): number {
  let sum = 0, run = 0;
  for (let t = from + 1; t <= to; t++) {
    if (t < to && !team.has(t)) { run++; continue; }
    if (run >= GAP) sum += run;
    run = 0;
  }
  return sum;
}

/** events: the selection from lo to hi. team: see teamSeconds. */
export function rotation(events: HpEvent[], casts: Cast[], spell: Map<HpEvent, Cast>, by: Id, lo: number, hi: number, team: Set<number>): Rotation {
  const did = new Map<Cast, { n: number; hits: number }>(), loose: HpEvent[] = [];
  for (const e of events) {
    if (e.k !== 'd' || e.by !== by || e.to === by) continue;
    const c = spell.get(e);
    if (!c) { loose.push(e); continue; }
    const x = did.get(c);
    if (x) { x.n += e.n; x.hits++; } else did.set(c, { n: e.n, hits: 1 });
  }
  const said: Said[] = [];
  for (const c of casts) {
    if (c.by !== by) continue;
    let t = c.t + Math.floor(lo / DAY) * DAY; // the chat knows only the time of day
    if (t < lo) t += DAY;
    if (t <= hi) said.push({ t, words: c.words, n: 0, hits: 0, ...did.get(c) });
  }
  said.sort((a, b) => a.t - b.t);

  const steps: number[] = [], gaps: Gap[] = [];
  for (let i = 1; i < said.length; i++) {
    const from = said[i - 1].t, to = said[i].t;
    if (to > from) steps.push(to - from);
    if (to - from < GAP) continue;
    const secs = to - from - teamBreak(team, from, to);
    if (secs < GAP) continue;
    const inside = loose.filter(e => e.t > from && e.t < to);
    gaps.push({ from, to, secs, n: inside.reduce((s, e) => s + e.n, 0), hits: inside.length });
  }
  steps.sort((a, b) => a - b);
  const span = said.length > 1 ? said.at(-1)!.t - said[0].t : 0;
  return { said, gaps, perMinute: span ? ((said.length - 1) * 60) / span : null, typical: steps.length ? steps[Math.floor((steps.length - 1) / 2)] : null };
}

export const longestGap = (r: Rotation): Gap | null => r.gaps.reduce<Gap | null>((a, g) => (a && a.secs >= g.secs ? a : g), null);
