// The fight as a 1200×630 picture. cardModel and fit are pure; drawCard paints on a canvas; openCard is the dialog.
import { h, short } from './dom';
import { clean, PAGE_URL, type Summary } from './share';

export const WIDTH = 1200, HEIGHT = 630;
const TOP = 6;

export interface Column { head: string; rows: { name: string; value: string; frac: number }[]; more: number }
export interface CardModel { title: string; subtitle: string; columns: Column[]; worst: string; link: string }

export function cardModel(s: Summary): CardModel {
  const column = (head: string, t: Summary['damage'], unit: string): Column => {
    const rows = t.rows.slice(0, TOP), max = Math.max(1, ...rows.map(r => r.n));
    return {
      head: `${head} · ${short(t.total)}`,
      rows: rows.map(r => ({ name: clean(r.name), value: s.secs ? `${short(r.n)} · ${short(r.n / s.secs)} ${unit}` : short(r.n), frac: r.n / max })),
      more: t.rows.length - rows.length,
    };
  };
  const w = s.worst;
  return {
    title: clean(s.title),
    subtitle: [
      s.secs === null && s.time ? `at ${s.time}` : s.time,
      s.boss && `${clean(s.boss.name)} lost ≈ ${short(s.boss.max)} HP (lower bound)`,
    ].filter(Boolean).join(' · '),
    columns: [column(s.note ? `Damage ${clean(s.note)}` : 'Damage', s.damage, 'DPS'), column('Healing', s.healing, 'HPS')],
    worst: w ? `Worst moment: ${clean(w.name)} ≈ −${short(w.missing)} HP at ${w.at}` : '',
    link: PAGE_URL.replace(/^https:\/\/|\/$/g, ''),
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
  const text = (t: string, x: number, y: number, size: number, max: number, color = '#eceae4', weight = 400, align: CanvasTextAlign = 'left') => {
    g.font = `${weight} ${size}px ${FONT}`;
    g.fillStyle = color; g.textAlign = align;
    g.fillText(fit(t, max, x => g.measureText(x).width), x, y);
  };
  box(0, 0, WIDTH, HEIGHT, '#121416');
  box(0, 0, WIDTH, 8, '#f0c869');
  text(m.title, 48, 86, 52, WIDTH - 96, '#eceae4', 700);
  text(m.subtitle, 48, 130, 26, WIDTH - 96, '#a3a7a9');
  m.columns.forEach((c, i) => {
    const x = 48 + i * 564, w = 540, colour = i ? '#2f7a55' : '#96492f';
    text(c.head, x, 188, 28, w, '#f0c869', 600);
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
  text(m.worst, 48, 592, 26, 760, '#f08a78');
  text(m.link, WIDTH - 48, 592, 24, 340, '#a3a7a9', 400, 'right');
}

/**
 * The dialog with the picture. Names start hidden. `make(true)` shows them, and `allowNames` is false while the page hides names.
 */
export function openCard(make: (names: boolean) => Summary, allowNames: boolean, file: string) {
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
