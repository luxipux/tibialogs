type Child = Node | string | number | null | undefined | false;
type Props = Record<string, unknown>;

/** h('button', { class: 'x', onclick }, 'text'). Text always goes in as text, never as HTML. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...kids: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) (el as unknown as Props)[k] = v;
    else if (k === 'style') el.style.cssText = String(v);
    else if (k === 'value') (el as unknown as Props).value = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of kids) if (c !== null && c !== undefined && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}

export function s(tag: string, attrs: Props, parent?: Element): SVGElement {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  parent?.append(el);
  return el;
}

export const fmt = (n: number) => Math.round(n).toLocaleString('en-US');
export const short = (n: number) =>
  n >= 1e6 ? (n / 1e6).toLocaleString('en-US', { maximumFractionDigits: 2 }) + 'M'
  : n >= 1e4 ? (n / 1e3).toLocaleString('en-US', { maximumFractionDigits: 1 }) + 'k' : fmt(n);
export const pct = (a: number, b: number) => (b ? Math.round((100 * a) / b) : 0) + '%';

const two = (n: number) => String(Math.floor(n)).padStart(2, '0');
export const clock = (t: number) => `${two((t / 3600) % 24)}:${two((t / 60) % 60)}:${two(t % 60)}`;
export const span = (sec: number) => (sec >= 3600 ? `${Math.floor(sec / 3600)}:${two((sec / 60) % 60)}` : `${Math.floor(sec / 60)}`) + `:${two(sec % 60)}`;
/** plural(5, 'fight') = "5 fights" */
export const plural = (n: number, one: string) => `${fmt(n)} ${one}${n === 1 ? '' : 's'}`;
