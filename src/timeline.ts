import { clock, fmt, h, pct, s, short } from './dom';

export interface TimelineData {
  lo: number; hi: number; // seconds shown
  layers: { name: string; color: string; events: { t: number; n: number }[] }[]; // bottom first
  unit: string;
  hp: { t: number; v: number }[]; // missing hitpoints of one player, whole log
  hpName: string;
  boss?: { name: string; max: number; start: number; pts: { t: number; v: number }[] }; // hitpoints it has left, whole fight
  cuts?: number[]; // where a phase begins
  fine: boolean; // false when the log has no seconds
  left?: number; // room for the labels on the left
  onHover?: (t: number | null) => void; // the time under the pointer
}

const STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600, 7200, 14400, 43200, 86400];
export const R = 10;
const TOP = 8, H1 = 120, GAP = 18, H2 = 56, H3 = 56, AXIS = 20;

/** Round times for the labels of an axis with `perSecond` pixels a second. */
export function ticks(lo: number, hi: number, perSecond: number, min = 1): number[] {
  const step = STEPS.find(z => z >= min && z * perSecond >= 72) ?? 86400, out: number[] = [];
  for (let t = Math.ceil(lo / step) * step; t <= hi; t += step) out.push(t);
  return out;
}

function niceTop(max: number) {
  const p = 10 ** Math.floor(Math.log10(Math.max(max, 1)));
  return [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find(m => m * p >= max)! * p;
}

/** Stacked bars per second on top, missing hitpoints below, the boss's hitpoints at the bottom, one shared time axis. Dragging picks a range.
 * Returns a function that moves the cursor to a time, or hides it. */
export function drawTimeline(box: HTMLElement, d: TimelineData, onRange: (a: number, z: number) => void): (t: number | null) => void {
  box.replaceChildren();
  const L = d.left ?? 58, W = box.clientWidth, pw = W - L - R, HB = d.boss ? GAP + H3 : 0, H = TOP + H1 + GAP + H2 + HB + AXIS;
  if (pw < 40) return () => {};
  const len = d.hi - d.lo + 1, room = Math.max(20, Math.min(160, Math.floor(pw / 6)));
  const b = STEPS.find(x => (d.fine || x >= 60) && len / x <= room) ?? Math.ceil(len / room);
  const n = Math.ceil(len / b), band = (pw * b) / len, x = (i: number) => L + Math.min(pw, i * band); // the last column can be narrower
  const total = new Float64Array(n), wide = (i: number) => Math.min(b, len - i * b);
  const per = d.layers.map(l => {
    const a = new Float64Array(n);
    for (const e of l.events) a[Math.floor((e.t - d.lo) / b)] += e.n;
    for (let i = 0; i < n; i++) { a[i] /= wide(i); total[i] += a[i]; }
    return a;
  });

  // The lowest value within each column.
  const low = new Float64Array(n);
  let carry = 0, j = 0;
  while (j < d.hp.length && d.hp[j].t < d.lo) carry = d.hp[j++].v;
  for (let i = 0; i < n; i++) {
    low[i] = carry;
    for (const end = d.lo + (i + 1) * b; j < d.hp.length && d.hp[j].t < end; j++) { carry = d.hp[j].v; low[i] = Math.min(low[i], carry); }
  }

  // What the boss has left at the end of each column.
  const rest = new Float64Array(n);
  if (d.boss) {
    let carry = d.boss.start, k = 0;
    const pts = d.boss.pts;
    while (k < pts.length && pts[k].t < d.lo) carry = pts[k++].v;
    for (let i = 0; i < n; i++) {
      for (const end = d.lo + (i + 1) * b; k < pts.length && pts[k].t < end; k++) carry = pts[k].v;
      rest[i] = carry;
    }
  }

  const top = niceTop(Math.max(...total)), deep = niceTop(-Math.min(...low));
  const y = (v: number) => TOP + H1 - (v / top) * H1, y2 = TOP + H1 + GAP, yHp = (v: number) => y2 + (-v / deep) * H2;
  const svg = s('svg', {
    width: W, height: H, tabindex: 0, role: 'group', 'data-f': 'chart',
    'aria-label': `Chart of ${d.unit} and missing HP${d.boss ? ' and of the boss hitpoints' : ''}. The left and right arrow keys move the readout. You can also type a range in the From and To fields.`,
  }, box) as SVGSVGElement;
  const label = (tx: number, ty: number, text: string, anchor = 'end') => { s('text', { x: tx, y: ty, 'text-anchor': anchor }, svg).textContent = text; };
  for (const v of [0, top / 2, top]) {
    s('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), class: v ? 'grid' : 'base' }, svg);
    label(L - 7, y(v) + 4, v ? short(v) : '0');
  }
  s('line', { x1: L, x2: W - R, y1: y2, y2, class: 'base' }, svg);
  label(L - 7, y2 + 5, 'full');
  label(L - 7, y2 + H2 + 2, '−' + short(deep));
  const y3 = y2 + H2 + GAP, yBoss = (v: number) => y3 + H3 - Math.max(0, Math.min(1, v / (d.boss?.max || 1))) * H3;
  if (d.boss) {
    s('line', { x1: L, x2: W - R, y1: y3, y2: y3, class: 'grid' }, svg);
    s('line', { x1: L, x2: W - R, y1: y3 + H3, y2: y3 + H3, class: 'base' }, svg);
    label(L - 7, y3 + 4, short(d.boss.max));
    label(L - 7, y3 + H3 + 4, '0');
  }

  for (const t of ticks(d.lo, d.hi, band / b, b)) {
    const px = x((t - d.lo) / b);
    if (px >= L + 24 && px <= W - R - 24) label(px, H - 4, clock(t), 'middle');
  }

  const acc = new Float64Array(n), bw = Math.max(0.8, band - (band > 5 ? 1 : 0));
  d.layers.forEach((l, k) => {
    let path = '';
    for (let i = 0; i < n; i++) {
      if (!per[k][i]) continue;
      const y0 = y(acc[i]), y1 = y((acc[i] += per[k][i]));
      path += `M${x(i).toFixed(1)},${y0.toFixed(1)}V${y1.toFixed(1)}h${Math.min(bw, W - R - x(i)).toFixed(1)}V${y0.toFixed(1)}z`;
    }
    if (path) s('path', { d: path, fill: l.color }, svg);
  });
  let area = `M${L},${y2}`;
  for (let i = 0; i < n; i++) area += `L${x(i).toFixed(1)},${yHp(low[i]).toFixed(1)}H${x(i + 1).toFixed(1)}`;
  s('path', { d: area + `V${y2}z`, class: 'hp' }, svg);
  if (d.boss) {
    let life = `M${L},${y3 + H3}`;
    for (let i = 0; i < n; i++) life += `L${x(i).toFixed(1)},${yBoss(rest[i]).toFixed(1)}H${x(i + 1).toFixed(1)}`;
    s('path', { d: life + `V${y3 + H3}z`, class: 'boss' }, svg);
  }

  for (const t of d.cuts ?? []) if (t > d.lo && t <= d.hi) s('line', { x1: x((t - d.lo) / b), x2: x((t - d.lo) / b), y1: TOP, y2: H - AXIS, class: 'phase' }, svg);

  const cur = s('rect', { class: 'cur', y: TOP, height: H1 + GAP + H2 + HB, width: Math.max(1, band), visibility: 'hidden' }, svg);
  const sel = s('rect', { class: 'sel', y: TOP, height: H1 + GAP + H2 + HB, visibility: 'hidden' }, svg);
  const tip = document.querySelector<HTMLElement>('#tip')!;
  let at = -1, from: number | null = null;
  const hide = () => { tip.hidden = true; at = -1; d.onHover?.(null); cur.setAttribute('visibility', 'hidden'); if (from === null) sel.setAttribute('visibility', 'hidden'); };
  const point = (i: number) => { cur.setAttribute('x', String(x(i))); cur.setAttribute('width', String(Math.max(1, x(i + 1) - x(i)))); cur.setAttribute('visibility', 'visible'); };
  const show = (i: number, px: number, py: number) => {
    at = i;
    point(i); d.onHover?.(d.lo + i * b);
    const a = d.lo + i * b, z = Math.min(d.hi, a + b - 1);
    const rows = d.layers.map((l, k) => ({ l, v: per[k][i] })).filter(r => r.v > 0).sort((p, q) => q.v - p.v).slice(0, 6);
    tip.replaceChildren(
      h('div', { class: 'dim' }, a === z ? clock(a) : `${clock(a)}–${clock(z)}`),
      h('div', { class: 'tr' }, h('b', {}, `${fmt(total[i])} ${d.unit}`), h('span', {}, 'total')),
      ...rows.map(r => h('div', { class: 'tr' }, h('b', { style: `border-left:3px solid ${r.l.color}` }, fmt(r.v)), h('span', {}, r.l.name))),
      ...(low[i] < 0 && d.hpName ? [h('div', { class: 'tr hpt' }, h('b', {}, `≈ −${fmt(-low[i])} HP`), h('span', {}, d.hpName))] : []),
      ...(d.boss ? [h('div', { class: 'tr bosst' }, h('b', {}, `≈ ${short(Math.max(0, rest[i]))} HP`), h('span', {}, `${d.boss.name} ${pct(Math.max(0, rest[i]), d.boss.max)}`))] : []),
    );
    placeTip(tip, px, py);
  };
  const index = (ev: PointerEvent) => Math.max(0, Math.min(n - 1, Math.floor((ev.clientX - svg.getBoundingClientRect().left - L) / band)));
  svg.onpointerdown = ev => { if (ev.button) return; from = index(ev); svg.setPointerCapture(ev.pointerId); };
  svg.onpointermove = ev => {
    const i = index(ev);
    show(i, ev.clientX, ev.clientY);
    if (from === null) return;
    const a = Math.min(i, from), z = Math.max(i, from);
    sel.setAttribute('x', String(x(a))); sel.setAttribute('width', String(x(z + 1) - x(a))); sel.setAttribute('visibility', 'visible');
  };
  svg.onpointerup = ev => {
    const i = index(ev), f = from;
    from = null; hide();
    if (f === null || f === i) return;
    onRange(d.lo + Math.min(i, f) * b, Math.min(d.hi, d.lo + (Math.max(i, f) + 1) * b - 1));
  };
  svg.onpointercancel = () => { from = null; hide(); };
  svg.onpointerleave = () => { if (from === null) hide(); };
  svg.onblur = hide;
  svg.onkeydown = ev => {
    const dir = ev.key === 'ArrowLeft' ? -1 : ev.key === 'ArrowRight' ? 1 : 0;
    if (!dir) return;
    ev.preventDefault();
    const i = Math.max(0, Math.min(n - 1, at < 0 ? (dir > 0 ? 0 : n - 1) : at + dir)), r = svg.getBoundingClientRect();
    show(i, r.left + x(i), r.top + 30);
  };
  return t => (t === null ? cur.setAttribute('visibility', 'hidden') : point(Math.max(0, Math.min(n - 1, Math.floor((t - d.lo) / b)))));
}

export function placeTip(tip: HTMLElement, px: number, py: number) {
  tip.hidden = false;
  const w = tip.offsetWidth, hh = tip.offsetHeight;
  tip.style.left = Math.max(6, px + 16 + w > innerWidth - 6 ? px - 16 - w : px + 16) + 'px';
  tip.style.top = Math.max(6, Math.min(innerHeight - hh - 6, py + 12)) + 'px';
}
