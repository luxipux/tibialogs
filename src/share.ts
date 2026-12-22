// What a fight looks like when it leaves the page: the numbers, and the text for Discord. Pure, no DOM.
import { clock, short, span } from './dom';
import { seconds, select, tally, worstMoment, type Context, type Selection } from './model';
import type { Id, ParsedLog } from './parser';

export const PAGE_URL = 'https://luxipux.github.io/tibialogs/';

export interface Line { name: string; n: number }
export interface Summary {
  title: string;
  time: string; // "7:32", or "21:15" when the log has no seconds
  secs: number | null; // null: no seconds in the log, so no rates
  note: string; // which targets the damage counts, or ''
  boss: { name: string; max: number } | null;
  damage: { total: number; rows: Line[] };
  healing: { total: number; rows: Line[] };
  worst: { name: string; missing: number; at: string; damage: number | null; healing: number | null } | null;
}

export interface Source {
  log: ParsedLog; ctx: Context; sel: Selection; players: Id[];
  boss: { id: Id; max: number } | null;
  note?: string;
}

/** `name` decides what may be shown, so hidden names stay hidden in everything built from the result. */
export function summarise({ log, ctx, sel, players, boss, note = '' }: Source, name: (id: Id | null) => string): Summary {
  const ev = select(log, ctx.fights, sel), fight = ctx.fights[sel.fight];
  const time = (t: number) => (log.hasSeconds ? clock(t) : clock(t).slice(0, 5));
  const top = (metric: 'dmg' | 'heal') => {
    const t = tally(ev, metric, ctx);
    return { total: t.total, rows: t.rows.map(r => ({ name: name(r.id), n: r.n })) };
  };
  let low: { id: Id; w: NonNullable<ReturnType<typeof worstMoment>> } | null = null;
  for (const id of players) {
    const w = worstMoment(log, id, ev);
    if (w && (!low || w.v < low.w.v)) low = { id, w };
  }
  const secs = log.hasSeconds && ev.length ? seconds(ctx.fights, sel) : null;
  const part = sel.range ? `${time(sel.range[0])}–${time(sel.range[1])}` : '';
  return {
    title: [fight ? name(fight.boss) : 'Whole log', part].filter(Boolean).join(', '),
    time: secs !== null ? span(secs) : ev.length ? time(ev[0].e.t) : '',
    secs, note,
    boss: boss && { name: name(boss.id), max: boss.max },
    damage: top('dmg'),
    healing: top('heal'),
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

const NAME = 20, LIMIT = 2000;

function table(head: string, t: Summary['damage'], secs: number | null, unit: string, rows: number): string[] {
  const out = [`${head}: ${short(t.total)}${secs ? ` (${short(t.total / secs)} ${unit})` : ''}`];
  const cells = t.rows.slice(0, rows).map((r, i) => [
    `${i + 1}.`, cut(clean(r.name), NAME), short(r.n), secs ? short(r.n / secs) : '', `${t.total ? Math.round((100 * r.n) / t.total) : 0}%`,
  ]);
  const width = cells.reduce((w, c) => c.map((x, k) => Math.max(w[k], [...x].length)), [0, 0, 0, 0, 0]);
  const pad = (x: string, k: number) => {
    const gap = ' '.repeat(width[k] - [...x].length);
    return k === 1 ? x + gap : gap + x; // names to the left, numbers to the right
  };
  for (const c of cells) out.push(c.map(pad).filter((_, k) => width[k]).join(' '));
  if (t.rows.length > cells.length) out.push(`+${t.rows.length - cells.length} more`);
  if (!t.rows.length) out.push('nothing');
  return out;
}

/** A Discord message: an aligned code block and the link to the page, under 2000 characters. */
export function discordText(s: Summary): string {
  const build = (rows: number) => {
    const out = [[cut(clean(s.title), 80), s.secs === null && s.time ? `at ${s.time}` : s.time].filter(Boolean).join(' · ')];
    if (s.boss) out.push(`${cut(clean(s.boss.name), 40)} lost ≈ ${short(s.boss.max)} HP (lower bound)`);
    out.push('', ...table(`Damage${s.note ? ` ${cut(clean(s.note), 40)}` : ''}`, s.damage, s.secs, 'DPS', rows));
    out.push('', ...table('Healing', s.healing, s.secs, 'HPS', rows));
    const w = s.worst;
    if (w) {
      out.push('', `Worst moment: ${cut(clean(w.name), NAME)} ≈ −${short(w.missing)} HP at ${w.at}`);
      if (w.damage !== null && w.healing !== null) out.push(`10 s before: took ${short(w.damage)}, healed ${short(w.healing)}`);
    }
    return ['```', ...out, '```', PAGE_URL].join('\n');
  };
  let rows = 10, text = build(rows);
  while (text.length >= LIMIT && rows > 1) text = build(--rows);
  return text;
}
