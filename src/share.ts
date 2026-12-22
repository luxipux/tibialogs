// What a fight looks like when it leaves the page: the numbers, and the text for Discord. Pure, no DOM.
import { clock, short, span } from './dom';
import { seconds, select, worstMoment, type Context, type Selection } from './model';
import type { Id, ParsedLog } from './parser';

export const PAGE_URL = 'https://luxipux.github.io/tibialogs/';

export interface Line { name: string; n: number }
export interface Summary {
  title: string;
  time: string; // "7:32", or "21:15" when the log has no seconds
  secs: number | null; // null: no seconds in the log, so no rates
  boss: { name: string; max: number } | null;
  worst: { name: string; missing: number; at: string; damage: number | null; healing: number | null } | null;
}

export interface Source {
  log: ParsedLog; ctx: Context; sel: Selection; players: Id[];
  boss: { id: Id; max: number } | null;
}

/** `name` decides what may be shown, so hidden names stay hidden in everything built from the result. */
export function summarise({ log, ctx, sel, players, boss }: Source, name: (id: Id | null) => string): Summary {
  const ev = select(log, ctx.fights, sel), fight = ctx.fights[sel.fight];
  const time = (t: number) => (log.hasSeconds ? clock(t) : clock(t).slice(0, 5));
  let low: { id: Id; w: NonNullable<ReturnType<typeof worstMoment>> } | null = null;
  for (const id of players) {
    const w = worstMoment(log, id, ev);
    if (w && (!low || w.v < low.w.v)) low = { id, w };
  }
  const secs = log.hasSeconds && ev.length ? seconds(ctx.fights, sel) : null;
  const part = sel.range ? `${time(sel.range[0])}–${time(sel.range[1])}` : '';
  return {
    title: [fight ? (fight.hunt ? 'Hunt: ' : '') + name(fight.boss) : 'Whole log', part].filter(Boolean).join(', '),
    time: secs !== null ? span(secs) : ev.length ? time(ev[0].e.t) : '',
    secs,
    boss: boss && { name: name(boss.id), max: boss.max },
    worst: low && {
      name: name(low.id), missing: -low.w.v, at: time(low.w.t),
      damage: log.hasSeconds ? low.w.damage : null, healing: log.hasSeconds ? low.w.healing : null,
    },
  };
}

/** A name must not end the code block or break the table. */
export const clean = (text: string) => text.replace(/`/g, "'").replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ');

/** Cut to `max` characters, with an ellipsis. Counts code points, so no character is split. */
export function cut(text: string, max: number): string {
  const c = [...text];
  return c.length > max ? c.slice(0, max - 1).join('') + '…' : text;
}

const NAME = 24, LIMIT = 2000;

/** One table. secs null: totals only. heals: green on the card. foot: a line under the table. */
export interface Section { head: string; unit: string; secs: number | null; total: number; rows: Line[]; heals?: boolean; foot?: string }
/** Two fights side by side. Rows: label, this fight, the other fight, change. */
export interface Versus { title: string; totals: string[][]; head: string; players: string[][] }
/** Labelled values in up to two groups, for views that are not a ranking. */
export interface Listing { title: string; blocks: { head: string; rows: string[][] }[] }
/** What is on screen, for Discord and the image card. */
export type Shot = { fight: Summary; sections: Section[] } | { versus: Versus } | { listing: Listing }

/** Lines the columns up: column `left` to the left, the rest to the right. Empty columns go. */
function align(cells: string[][], left: number): string[] {
  const size = (x: string) => [...x].length;
  const width = cells.reduce((w, c) => c.map((x, k) => Math.max(w[k] ?? 0, size(x))), [] as number[]);
  const pad = (x: string, k: number) => {
    const gap = ' '.repeat(width[k] - size(x));
    return k === left ? x + gap : gap + x;
  };
  return cells.map(c => c.map(pad).filter((_, k) => width[k]).join(' ').trimEnd());
}
const more = (all: number, shown: number) => (all > shown ? [`+${all - shown} more`] : all ? [] : ['nothing']);

function table(t: Section, rows: number): string[] {
  const { secs } = t, shown = t.rows.slice(0, rows);
  return [
    `${cut(clean(t.head), 60)}: ${short(t.total)}${secs ? ` (${short(t.total / secs)} ${t.unit})` : ''}`,
    ...align(shown.map((r, i) => [`${i + 1}.`, cut(clean(r.name), NAME), short(r.n), secs ? short(r.n / secs) : '', `${t.total ? Math.round((100 * r.n) / t.total) : 0}%`]), 1),
    ...more(t.rows.length, shown.length), ...(t.foot ? [clean(t.foot)] : []),
  ];
}

/** An aligned code block and the link to the page, with as many of the first 10 rows as fit in a message. */
function message(build: (rows: number) => string[]): string {
  const text = (rows: number) => ['```', ...build(rows), '```', PAGE_URL].join('\n');
  let rows = 10, out = text(rows);
  while (out.length >= LIMIT && rows > 1) out = text(--rows);
  return out;
}

/** The text for a message, under 2000 characters. */
export function discordText(shot: Shot): string {
  if ('versus' in shot) return versusText(shot.versus);
  if ('listing' in shot) return listingText(shot.listing);
  const { fight: s, sections } = shot;
  return message(rows => {
    const out = [[cut(clean(s.title), 80), s.secs === null && s.time ? `at ${s.time}` : s.time].filter(Boolean).join(' · ')];
    if (s.boss) out.push(`${cut(clean(s.boss.name), 40)} lost ≈ ${short(s.boss.max)} HP (lower bound)`);
    for (const t of sections) out.push('', ...table(t, rows));
    const w = s.worst;
    if (w) {
      out.push('', `Worst moment: ${cut(clean(w.name), NAME)} ≈ −${short(w.missing)} HP at ${w.at}`);
      if (w.damage !== null && w.healing !== null) out.push(`10 s before: took ${short(w.damage)}, healed ${short(w.healing)}`);
    }
    return out;
  });
}

function listingText({ title, blocks }: Listing): string {
  return message(rows => [cut(clean(title), 100), ...blocks.flatMap(b => [
    '', cut(clean(b.head), 60), ...align(b.rows.slice(0, rows).map(([x, y]) => [cut(clean(x), 44), clean(y)]), 0), ...more(b.rows.length, Math.min(rows, b.rows.length)),
  ])]);
}

function versusText({ title, totals, head, players }: Versus): string {
  const grid = (first: string, rows: string[][]) => align([[first, 'This', 'Other', 'Change'], ...rows.map(([x, ...r]) => [cut(clean(x), NAME), ...r])], 0);
  return message(rows => [
    cut(clean(title), 100), '', ...grid('', totals), '',
    ...grid(head, players.slice(0, rows)), ...more(players.length, Math.min(rows, players.length)),
  ]);
}
