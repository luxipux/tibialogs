// The fight as a 1200×630 picture. cardModel and fit are pure; drawCard paints on a canvas; openCard is the dialog.
import { h, short } from './dom';
import { clean, PAGE_URL, type Section, type Shot } from './share';

export const WIDTH = 1200, HEIGHT = 630;
const TOP = 6, TOP_GRID = 8, TOP_LIST = 9;

export interface Column { head: string; rows: { name: string; value: string; frac: number }[]; more: number; heals: boolean }
/** A table of a comparison. The first row has the headings. */
export interface Grid { rows: string[][]; more: number }
export interface List { head: string; rows: string[][]; more: number }
export interface CardModel { title: string; subtitle: string; columns: Column[]; grids: Grid[]; lists?: List[]; worst: string; foot: string; link: string }

const link = PAGE_URL.replace(/^https:\/\/|\/$/g, '');

export function cardModel(shot: Shot): CardModel {
  if ('versus' in shot) {
    const { title, totals, head, players } = shot.versus;
    const grid = (first: string, rows: string[][]): Grid =>
      ({ rows: [[first, 'This', 'Other', 'Change'], ...rows.slice(0, TOP_GRID)].map(r => r.map(clean)), more: Math.max(0, rows.length - TOP_GRID) });
    return { title: clean(title), subtitle: 'This fight vs the other one', columns: [], grids: [grid('', totals), grid(head, players)], worst: '', foot: '', link };
  }
  if ('listing' in shot) {
    const lists = shot.listing.blocks.map(b => ({ head: clean(b.head), rows: b.rows.slice(0, TOP_LIST).map(r => r.map(clean)), more: Math.max(0, b.rows.length - TOP_LIST) }));
    return { title: clean(shot.listing.title), subtitle: 'Debuffs, charms and procs', columns: [], grids: [], lists, worst: '', foot: '', link };
  }
  const { fight: s, sections } = shot;
  const column = (t: Section): Column => {
    const rows = t.rows.slice(0, TOP), max = Math.max(1, ...rows.map(r => r.n));
    return {
      head: `${clean(t.head)} · ${short(t.total)}`,
      rows: rows.map(r => ({ name: clean(r.name), value: t.secs ? `${short(r.n)} · ${short(r.n / t.secs)}${t.unit === 'per second' ? '/s' : ` ${t.unit}`}` : short(r.n), frac: r.n / max })),
      more: t.rows.length - rows.length, heals: !!t.heals,
    };
  };
  const w = s.worst;
  return {
    title: clean(s.title),
    subtitle: [
      s.secs === null && s.time ? `at ${s.time}` : s.time,
      s.boss && `${clean(s.boss.name)} lost ≈ ${short(s.boss.max)} HP (lower bound)`,
    ].filter(Boolean).join(' · '),
    columns: sections.map(column), grids: [],
    worst: w ? `Worst moment: ${clean(w.name)} ≈ −${short(w.missing)} HP at ${w.at}` : '',
    foot: clean(sections.map(t => t.foot).filter(Boolean).join(' · ')), link,
  };
}

/** The longest start of `text` that fits, with an ellipsis when something was cut. */
export function fit(text: string, max: number, measure: (t: string) => number): string {
  if (measure(text) <= max) return text;
  const c = [...text];
  while (c.length && measure(c.join('') + '…') > max) c.pop();
  return c.join('') + '…';
}

const FONT = '"Segoe UI", system-ui, -apple-system, Roboto, sans-serif';

export function drawCard(canvas: HTMLCanvasElement, m: CardModel) {
  canvas.width = WIDTH; canvas.height = HEIGHT;
  const g = canvas.getContext('2d')!;
  const box = (x: number, y: number, w: number, hh: number, fill: string) => { g.fillStyle = fill; g.fillRect(x, y, w, hh); };
  const text = (t: string, x: number, y: number, size: number, max: number, color = '#eceae4', weight = 400, align: CanvasTextAlign = 'left', min = size) => { // smaller, down to `min`, before it is cut
    g.font = `${weight} ${size}px ${FONT}`;
    for (let k = size; k > min && g.measureText(t).width > max; k -= 2) g.font = `${weight} ${k - 2}px ${FONT}`;
    g.fillStyle = color; g.textAlign = align;
    g.fillText(fit(t, max, x => g.measureText(x).width), x, y);
  };
  box(0, 0, WIDTH, HEIGHT, '#121416');
  box(0, 0, WIDTH, 8, '#f0c869');
  text(m.title, 48, 86, 52, WIDTH - 96, '#eceae4', 700, 'left', 32);
  text(m.subtitle, 48, 130, 26, WIDTH - 96, '#a3a7a9');
  m.columns.forEach((c, i) => {
    const x = 48 + i * 564, w = m.columns.length > 1 ? 540 : WIDTH - 96, colour = c.heals ? '#2f7a55' : '#96492f';
    text(c.head, x, 188, 28, w, '#f0c869', 600, 'left', 20);
    c.rows.forEach((r, k) => {
      const y = 206 + k * 52;
      box(x, y, w, 44, '#1f2327');
      box(x, y, Math.max(4, w * r.frac), 44, colour);
      g.font = `400 22px ${FONT}`;
      const value = g.measureText(r.value).width;
      text(r.name, x + 14, y + 30, 24, w - value - 44, '#fff', 600);
      text(r.value, x + w - 12, y + 30, 22, w, '#fff', 400, 'right');
    });
    if (c.more) text(`+${c.more} more`, x + 14, 206 + c.rows.length * 52 + 22, 20, w, '#a3a7a9');
    if (!c.rows.length) text('Nothing', x, 236, 22, w, '#a3a7a9');
  });
  m.grids.forEach((t, i) => {
    const x = 48 + i * 564, right = [0, 318, 432, 540];
    t.rows.forEach((r, k) => {
      const y = 164 + k * 42;
      if (k) box(x, y, 540, 36, '#1f2327');
      r.forEach((v, j) => {
        const colour = !k ? '#f0c869' : j === 3 ? '#a3a7a9' : '#fff';
        if (j) text(v, x + right[j] - 10, y + 26, 20, 104, colour, k ? 400 : 600, 'right', 14);
        else text(v, x + 12, y + 26, 21, 194, colour, 600, 'left', 15);
      });
    });
    if (t.more) text(`+${t.more} more`, x + 12, 164 + t.rows.length * 42 + 20, 20, 540, '#a3a7a9');
    if (t.rows.length === 1) text('Nothing', x + 12, 232, 20, 540, '#a3a7a9');
  });
  m.lists?.forEach((l, i) => {
    const x = 48 + i * 564;
    text(l.head, x, 176, 26, 540, '#f0c869', 600, 'left', 18);
    l.rows.forEach(([name, value], k) => {
      const y = 190 + k * 39;
      box(x, y, 540, 34, '#1f2327');
      g.font = `400 20px ${FONT}`;
      const w = Math.min(260, g.measureText(value).width);
      text(name, x + 12, y + 24, 20, 540 - w - 36, '#fff', 600, 'left', 15);
      text(value, x + 530, y + 24, 20, 260, '#fff', 400, 'right', 14);
    });
    if (l.more) text(`+${l.more} more`, x + 12, 190 + l.rows.length * 39 + 20, 18, 540, '#a3a7a9');
  });
  text(m.foot, 48, 592, 24, 760, '#a3a7a9', 400, 'left', 16);
  text(m.worst, 48, 592, 26, 760, '#f08a78');
  text(m.link, WIDTH - 48, 592, 24, 340, '#a3a7a9', 400, 'right');
}

/**
 * The dialog with the picture. Names start hidden. `make(true)` shows them, and `allowNames` is false while the page hides names.
 */
export function openCard(make: (names: boolean) => Shot, allowNames: boolean, file: string) {
  const canvas = h('canvas', { role: 'img', 'aria-label': 'Fight card' });
  const paint = (names: boolean) => drawCard(canvas, cardModel(make(names)));
  const dialog = h('dialog', { class: 'card', 'aria-label': 'Image card', onclose: () => dialog.remove() },
    canvas,
    h('div', { class: 'acts' },
      h('label', { class: 'check', title: allowNames ? undefined : 'Turn off Hide names to use this' },
        h('input', { type: 'checkbox', disabled: !allowNames, onchange: (e: Event) => paint((e.target as HTMLInputElement).checked) }), 'Show player names'),
      h('span', { class: 'grow' }),
      h('button', { class: 'btn main', onclick: () => canvas.toBlob(blob => {
        if (!blob) return;
        const url = URL.createObjectURL(blob), a = h('a', { href: url, download: file });
        document.body.append(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
      }, 'image/png') }, 'Download PNG'),
      h('button', { class: 'btn', onclick: () => dialog.close() }, 'Close')));
  paint(false);
  document.body.append(dialog);
  dialog.showModal();
}
