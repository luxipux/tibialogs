import './style.css';
import { anonymiseLog } from './anon';
import { clock, fmt, h, pct, plural, short, span } from './dom';
import {
  aliases, bossHp, classify, findFights, latestFight, missingHp, playersByActivity, potionsUsed, seconds, select, stealRate, steals, tally, twoSided, worstMoment,
  type BossHp, type Context, type Fight, type Indexed, type Metric, type Row, type Selection, type Sides, type Tally, type Target,
} from './model';
import { decode, isSteal, parseLog, YOU, type HpEvent, type Id, type ParsedLog } from './parser';
import { loadSettings, ROLE_COLOR, ROLES, saveSettings, type Preload, type Role, type Settings } from './settings';
import * as past from './history';
import { assignSpells, bySpell, castsFor, parseChat, spellIcon, spellName, type Cast } from './spells';
import { drawTimeline, placeTip } from './timeline';

const blank = document.documentElement.cloneNode(true) as HTMLElement; // the empty page, for "save"
const $ = <T extends HTMLElement>(q: string) => document.querySelector<T>(q)!;
const app = $('#app'), tip = $('#tip');
const preload = JSON.parse($('#preload').textContent || 'null') as Preload | null;

const METRICS: Record<Metric, { name: string; unit: string; parts: string; none: string }> = {
  dmg: { name: 'Damage done', unit: 'DPS', parts: 'Targets', none: 'Unknown source' },
  heal: { name: 'Healing done', unit: 'HPS', parts: 'Targets', none: 'Unknown source' },
  taken: { name: 'Damage taken', unit: 'per second', parts: 'Sources', none: 'Unknown source' },
  healrec: { name: 'Healing received', unit: 'per second', parts: 'Sources', none: 'Unknown source' },
  ctaken: { name: 'Creatures: damage taken', unit: 'per second', parts: 'Sources', none: 'Unknown source' },
  cdmg: { name: 'Creatures: damage done', unit: 'DPS', parts: 'Targets', none: 'Unknown source' },
  cheal: { name: 'Creatures: healing done', unit: 'HPS', parts: 'Targets', none: 'Unknown source' },
  steal: { name: 'Lifesteal healing', unit: 'HPS', parts: 'Healed', none: 'Unknown hit' },
};
const STEAL_TAB = 3, SPELL_TAB = 4;
const PALETTE = ['#4a90e2', '#e8743b', '#19a88b', '#e0559a', '#a58bf0', '#b8b23a', '#5fc3e4', '#e58a8a', '#7fbf5a', '#c77bd8'];
const GREY = '#70767b', CREATURE = '#9a5f4a';

interface Win { metric: Metric; open: { id: Id | null } | null; worst: boolean }
interface Data {
  raw: string; log: ParsedLog; side: Sides; fights: Fight[]; players: Id[]; alias: Map<Id, string>; both: Set<Id>;
  sel: Selection; target: Target; excluded: Set<Id>; wins: [Win, Win];
  hpWho: Id | null; chart: 'dmg' | 'heal'; tab: number; // tab: what a phone shows; a wide screen only tells STEAL_TAB from the rest
  thief: Id | null; // lifesteal view: only this creature
  casts: Cast[]; spell: Map<HpEvent, Cast>; // from the Local Chat; empty without one
  spellWho: Id | null; chatError: string;
}
let set: Settings = loadSettings(), persist = true, demo = false, data: Data | null = null;
let view: { ev: Indexed[]; secs: number; tallies: [Tally, Tally]; boss: BossHp | null };
const barData = new WeakMap<Element, { row: Row; metric: Metric }>();

/* ---------- loading ---------- */
function analyse(d: Data) {
  d.side = classify(d.log, Object.entries(set.sides));
  d.fights = findFights(d.log, d.side, set.gap);
  d.players = playersByActivity(d.log, d.side);
  d.alias = aliases(d.players);
  d.both = twoSided(d.log, d.side);
  d.spell = assignSpells(d.log.events, d.casts);
}
/** Returns an error message, or '' when the log is on screen. */
function load(text: string, excluded: Id[] = [], casts: Cast[] = []): string {
  const log = parseLog(text);
  if (!log.events.length) return 'No damage or healing lines found. Paste the text of your Server Log channel.';
  const d: Data = {
    raw: text, log, side: new Map(), fights: [], players: [], alias: new Map(), both: new Set(),
    sel: { fight: -1, range: null }, target: 'all', excluded: new Set(excluded),
    wins: [{ metric: 'dmg', open: null, worst: false }, { metric: 'heal', open: null, worst: false }],
    hpWho: null, chart: 'dmg', tab: 0, thief: null, casts, spell: new Map(), spellWho: null, chatError: '',
  };
  analyse(d);
  pickFight(d, latestFight(d.fights));
  data = d;
  render();
  scrollTo(0, 0);
  return '';
}
function pickFight(d: Data, fight: number) {
  d.sel = { fight, range: null };
  d.thief = null;
  if (typeof d.target === 'object') d.target = 'all';
  for (const w of d.wins) { w.open = null; w.worst = false; }
  // Below the chart: the player who was closest to the edge in this fight.
  const ev = select(d.log, d.fights, d.sel);
  let low = 0;
  d.hpWho = d.players[0] ?? null;
  for (const p of d.players) { const w = worstMoment(d.log, p, ev); if (w && w.v < low) { low = w.v; d.hpWho = p; } }
}
/** After a correction by the user: work everything out again and stay at the same fight. */
function reanalyse(d: Data) {
  const at = d.fights[d.sel.fight]?.start;
  analyse(d);
  pickFight(d, at === undefined ? -1 : Math.max(d.fights.findIndex(f => f.start <= at && f.end >= at), -1));
  if (at !== undefined && d.sel.fight < 0) pickFight(d, latestFight(d.fights));
}

/* ---------- names and colours ---------- */
function name(id: Id | null, metric: Metric = 'dmg'): string {
  if (id === null) return METRICS[metric].none;
  if (id === YOU) return (!set.hidden && set.owner) || 'You';
  return (set.hidden && data!.alias.get(id)) || data!.log.names.get(id) || id;
}
function color(id: Id | null): string {
  if (id === null) return GREY;
  if (data!.side.get(id) === 'creature') return CREATURE;
  if (set.roles[id]) return ROLE_COLOR[set.roles[id]];
  const i = data!.players.indexOf(id);
  return PALETTE[i] ?? `hsl(${Math.round(i * 137.5) % 360} 60% 60%)`;
}
const save = () => { if (persist) saveSettings(set); };
/** Back to the visitor's own settings after the demo or someone else's saved file. */
const own = () => { demo = false; if (!persist) { persist = true; set = loadSettings(); } };
const context = (d: Data): Context => ({ side: d.side, fights: d.fights, target: d.target, excluded: d.excluded });

/* ---------- start screen ---------- */
function start(error = '') {
  data = null;
  own();
  const err = h('p', { class: 'err', role: 'alert' }, error);
  const go = (text: string) => { err.textContent = openLog(text, chat.value); };
  const chat = h('textarea', { id: 'chat', 'aria-label': 'Local Chat text', spellcheck: 'false', placeholder: '19:52:01 Your Character [500]: exori gran mas pug' });
  const more = h('details', { class: 'chatbox' },
    h('summary', {}, 'Add Local Chat for damage by spell (optional)'),
    h('p', { class: 'dim' }, 'Paste the chat from the same time, with seconds in the timestamps. Only the attack spells are read from it; everything else is thrown away.'),
    chat);
  const area = h('textarea', {
    'aria-label': 'Server Log text', spellcheck: 'false', placeholder: "21:15:20 Captain Banner loses 305 hitpoints due to your attack.\n21:15:21 You heal yourself for 412 hitpoints.",
    onpaste: () => setTimeout(() => { if (!more.open) go(area.value); }), // with the chat box open, wait for the button
  });
  app.className = '';
  app.replaceChildren(h('main', { class: 'start' },
    homeLink(), h('h1', {}, 'tibialogs'),
    h('p', {}, 'Paste your Tibia Server Log or drop the file here. See who did the damage, who healed, and when it got dangerous.'),
    area,
    more,
    h('div', { class: 'acts' }, h('button', { class: 'btn main', onclick: () => go(area.value) }, 'Show results'), h('button', { class: 'btn', onclick: pickFile }, 'Choose a file'),
      demoText() && h('button', { class: 'btn', onclick: () => void showDemo() }, 'Show the demo')),
    err,
    historyBox(),
    h('p', { class: 'dim' }, 'Your log stays in this browser. Nothing is uploaded.')));
}
async function readFile(f: File) {
  const text = decode(await f.arrayBuffer());
  // A chat file dropped on an open log belongs to that log.
  if (data && !demo && parseChat(text).length && !parseLog(text).events.length) return showChat(data, text);
  own();
  const error = openLog(text, document.querySelector<HTMLTextAreaElement>('#chat')?.value);
  if (error) start(error);
}
function pickFile() {
  const input = h('input', { type: 'file', accept: '.txt,.log,text/plain', onchange: () => { if (input.files?.[0]) void readFile(input.files[0]); } });
  input.click();
}

/** A log the visitor gave us (not the demo, not a saved file): show it and keep it in the history. Returns an error message, or ''. */
function openLog(text: string, chat = ''): string {
  const error = load(text);
  const d = data;
  if (error || !d) return error;
  keep(d);
  if (chat.trim()) showChat(d, chat);
  return '';
}
function keep(d: Data, casts?: Cast[]) {
  if (!persist || !set.remember) return;
  const last = d.fights[latestFight(d.fights)];
  void past.remember(d.raw, { title: last ? name(last.boss) : 'Log', fights: d.fights.length, lines: d.log.lines }, casts);
}

/* ---------- Local Chat ---------- */
/** Matches a pasted chat to the open log. Returns an error message, or ''. */
function addChat(d: Data, text: string): string {
  if (!d.log.hasSeconds) return 'This log has no seconds in its timestamps, so casts cannot be matched to hits.';
  const chat = parseChat(text);
  if (!chat.length) return 'No attack spells found. Paste the Local Chat with its timestamps, seconds included.';
  const { casts, owner } = castsFor(d.log, chat, set.owner);
  const spell = assignSpells(d.log.events, casts);
  if (!spell.size) return 'None of those casts fall on a hit in this log. Is the chat from the same time?';
  d.casts = casts; d.spell = spell;
  if (owner && owner !== set.owner) { set.owner = owner; save(); } // the chat tells who recorded the log
  keep(d, casts);
  return '';
}
function showChat(d: Data, text: string) {
  d.chatError = addChat(d, text);
  d.tab = SPELL_TAB;
  // Open the latest fight that the chat covers.
  if (!d.chatError) {
    const covered = d.fights.findLastIndex(f => d.log.events.slice(f.from, f.to).some(e => d.spell.has(e)));
    if (covered >= 0 && !d.log.events.slice(d.fights[d.sel.fight]?.from ?? 0, d.fights[d.sel.fight]?.to).some(e => d.spell.has(e))) pickFight(d, covered);
  }
  render();
}

/** "Recent logs" on the start screen. It fills in when the browser has answered. */
function historyBox() {
  const box = h('section', { class: 'history', 'aria-label': 'Recent logs' });
  const fill = async () => {
    const items = await past.list();
    const when = (t: number) => new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    box.replaceChildren(
      h('div', { class: 'hhead' },
        h('strong', {}, 'Recent logs'),
        h('span', { class: 'grow' }),
        h('label', { class: 'check', title: 'Keep the last logs you open in this browser. They never leave it.' },
          h('input', { type: 'checkbox', checked: set.remember, onchange: (e: Event) => { set.remember = (e.target as HTMLInputElement).checked; save(); void fill(); } }), 'Remember logs'),
        items.length > 0 && h('button', { class: 'link', onclick: () => void past.clear().then(fill) }, 'Clear all')),
      ...items.map(it => h('div', { class: 'hrow' },
        h('button', {
          class: 'hopen', title: 'Open this log',
          onclick: () => void past.read(it.id).then(x => { if (x) { own(); const e = load(x.text, [], x.casts); if (e) start(e); } else void fill(); }),
        }, h('b', {}, it.title), h('small', {}, ` ${plural(it.fights, 'fight')} · ${plural(it.lines, 'line')} · ${when(it.at)}`)),
        h('button', { class: 'link', 'aria-label': `Remove ${it.title}`, title: 'Remove from history', onclick: () => void past.forget(it.id).then(fill) }, '✕'))),
      ...(items.length ? [] : [h('p', { class: 'dim hnone' }, set.remember ? 'Logs you open will show up here.' : 'History is off.')]));
  };
  void fill();
  return box;
}

/** The link back to the site that hosts this page. A file opened from disk has no such site, and neither has the standalone build. */
const homeLink = () => !__STANDALONE__ && /^http/.test(location.protocol) && !preload && h('a', { class: 'home', href: './#tools' }, '‹ Tibia changes');

/* ---------- demo ---------- */
const demoText = () => $('#demo')?.textContent ?? '';
/** The demo log is packed with gzip inside the page. Its settings are its own, so nothing is stored for the visitor. */
async function showDemo() {
  try {
    const bytes = Uint8Array.from(atob(demoText()), c => c.charCodeAt(0));
    const text = await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
    persist = false; demo = true;
    set = { owner: 'Guido', roles: {}, sides: {}, hidden: false, gap: 10, remember: false };
    load(text);
  } catch { start(); } // an old browser without DecompressionStream
}

/* ---------- main screen ---------- */
/** Redraws everything, then puts focus and scroll back where they were. */
function render(focus?: string) {
  const d = data!;
  focus ??= (document.activeElement as HTMLElement | null)?.dataset?.f;
  const scroll = [...document.querySelectorAll('.body')].map(b => b.scrollTop), ctx = context(d);
  const ev = select(d.log, d.fights, d.sel);
  const fight = d.fights[d.sel.fight];
  view = { ev, secs: seconds(d.fights, d.sel), tallies: [tally(ev, d.wins[0].metric, ctx), tally(ev, d.wins[1].metric, ctx)], boss: fight ? bossHp(d.log, fight) : null };
  tip.hidden = true;
  app.className = `tab${d.tab}`;
  app.replaceChildren(header(d), ...(demo ? [demoBar()] : []), views(d), h('main', { class: 'wins' }, ...(d.tab === STEAL_TAB ? stealWins(d) : d.tab === SPELL_TAB ? spellWins(d) : [win(d, 0), win(d, 1)])), timeline(d), tabs(d), footer(d));
  document.querySelectorAll('.body').forEach((b, i) => { b.scrollTop = focus === `${i}worst-open` ? b.scrollHeight : scroll[i] ?? 0; });
  paintTimeline(d);
  focus = focus?.replace('worst-open', 'back');
  if (focus) document.querySelector<HTMLElement>(`[data-f="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true });
}

const demoBar = () => h('div', { class: 'demo' },
  h('span', {}, h('b', {}, 'Demo. '), 'A real Banner’s Nemesis fight. The players are renamed after the four founders of CipSoft.'),
  h('button', { class: 'btn main', 'data-f': 'own', onclick: () => start() }, 'Use your own log'));

function header(d: Data) {
  const label = (f: Fight) => `${name(f.boss)} · ${clock(f.start).slice(0, 5)}${d.log.hasSeconds ? ` · ${span(f.secs)}` : ''} · ${short(f.damage)}`;
  return h('header', {},
    homeLink(), h('strong', { class: 'logo' }, 'tibialogs'),
    h('select', { class: 'fight', 'aria-label': 'Fight', 'data-f': 'fight', onchange: (e: Event) => { pickFight(d, +(e.target as HTMLSelectElement).value); render(); } },
      ...d.fights.map((f, i) => h('option', { value: i, selected: i === d.sel.fight }, label(f))).reverse(),
      h('option', { value: -1, selected: d.sel.fight === -1 }, `Whole log · ${plural(d.fights.length, 'fight')}`)),
    h('span', { class: 'grow' }),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', 'data-f': 'hide', checked: set.hidden, onchange: (e: Event) => { set.hidden = (e.target as HTMLInputElement).checked; save(); render(); } }), 'Hide names'),
    h('button', { class: 'btn', 'data-f': 'copy', onclick: copy }, 'Copy results'),
    h('button', { class: 'btn', 'data-f': 'save', title: `A page with this log inside, ${set.hidden ? 'without player names' : 'including player names'}`, onclick: saveFile }, 'Save a file to share'),
    !demo && h('button', { class: 'btn', 'data-f': 'new', onclick: () => start() }, 'Another log'));
}

function win(d: Data, i: 0 | 1) {
  const w = d.wins[i], t = view.tallies[i], m = METRICS[w.metric], inside = w.open !== null;
  const back = () => {
    const id = w.open?.id ?? 'none';
    if (w.worst) { w.worst = false; render(`${i}worst`); } else { w.open = null; render(`${i}row${id}`); }
  };
  const el = h('section', {
    class: 'win', 'aria-label': m.name,
    oncontextmenu: (e: Event) => { if (inside) { e.preventDefault(); back(); } },
    onkeydown: (e: KeyboardEvent) => { if (e.key === 'Escape' && inside) back(); },
  });
  el.append(h('div', { class: 'title' },
    inside && h('button', { class: 'back', 'data-f': `${i}back`, 'aria-label': 'Back', title: 'Back (right-click or Esc)', onclick: back }, '‹'),
    h('select', { 'aria-label': 'What to show', 'data-f': `${i}metric`, onchange: (e: Event) => { w.metric = (e.target as HTMLSelectElement).value as Metric; w.open = null; w.worst = false; render(); } },
      ...Object.entries(METRICS).filter(([k]) => k !== 'steal').map(([k, v]) => h('option', { value: k, selected: k === w.metric }, v.name))),
    w.metric === 'dmg' && targetSwitch(d, i),
    h('span', { class: 'sum' }, fmt(t.total), d.log.hasSeconds && h('small', {}, ` · ${fmt(t.total / view.secs)} ${m.unit}`))));
  if (!inside) el.append(...notices(d, w, i));

  const body = h('div', { class: 'body' });
  const open = w.open && t.rows.find(r => r.id === w.open!.id);
  if (w.worst && w.open?.id) body.append(...worst(d, w.open.id));
  else if (open) body.append(...details(d, w, open, i));
  else if (w.open) body.append(h('p', { class: 'none' }, `${name(w.open.id, w.metric)}: nothing in this range.`));
  else if (!t.rows.length) body.append(h('p', { class: 'none' }, 'Nothing in the selected range.'));
  else t.rows.forEach((r, k) => {
    const row = bar(r, t, {
      label: `${k + 1}. ${name(r.id, w.metric)}`, color: color(r.id), f: `${i}row${r.id ?? 'none'}`,
      onclick: () => { w.open = { id: r.id }; if (r.id !== null && d.side.get(r.id) === 'player') d.hpWho = r.id; render(`${i}back`); },
    });
    barData.set(row, { row: r, metric: w.metric });
    body.append(row);
  });
  el.append(body);
  return el;
}

function targetSwitch(d: Data, i: number) {
  const b = (value: 'all' | 'boss' | 'rest', text: string, title: string) =>
    h('button', { 'aria-pressed': String(d.target === value), title, 'data-f': `${i}t${value}`, onclick: () => { d.target = value; render(); } }, text);
  return h('span', { class: 'seg', role: 'group', 'aria-label': 'Target' },
    b('all', 'All', 'All targets'),
    b('boss', 'Boss', d.sel.fight >= 0 ? name(d.fights[d.sel.fight].boss) : 'The main target of each fight'),
    b('rest', 'Others', 'Everything except the boss'),
    typeof d.target === 'object' && h('button', { 'aria-pressed': 'true', 'data-f': `${i}tone`, title: 'Show all targets again', onclick: () => { d.target = 'all'; render(`${i}tall`); } }, `${name(d.target.id)} ✕`));
}

/** A creature that players both hit and heal can be taken out of the totals. */
function notices(d: Data, w: Win, i: number) {
  if (w.metric !== 'dmg' && w.metric !== 'heal') return [];
  const k = w.metric === 'dmg' ? 'd' : 'h';
  return [...d.both].flatMap(id => {
    let n = 0;
    for (const { e } of view.ev) if (e.to === id && e.k === k && e.by !== null && d.side.get(e.by) === 'player') n += e.n;
    if (!n) return [];
    const off = d.excluded.has(id);
    return [h('div', { class: 'notice' },
      h('span', {}, `${name(id)}: hit and healed by players. ${off ? 'Left out' : 'Included'}: ${fmt(n)}`),
      h('button', { class: 'link', 'data-f': `${i}x${id}`, onclick: () => { if (off) d.excluded.delete(id); else d.excluded.add(id); render(); } }, off ? 'Include' : 'Leave out'))];
  });
}

function bar(r: { n: number }, t: { total: number; rows: { n: number }[] }, o: { label: string; color: string; f?: string; onclick?: () => void; title?: string; note?: string; icon?: string }) {
  const rate = data!.log.hasSeconds ? `${fmt(r.n / view.secs)}, ` : '', width = (100 * r.n) / (t.rows[0].n || 1);
  const icon = o.icon === undefined ? false : o.icon ? h('img', { src: o.icon, alt: '', width: 24, height: 24 }) : h('i', { class: 'noicon' });
  return h(o.onclick ? 'button' : 'div', { class: `bar${icon ? ' spell' : ''}`, style: `--c:${o.color};--w:${width.toFixed(2)}%`, 'data-f': o.f, onclick: o.onclick, title: o.title },
    icon,
    h('span', { class: 'who' }, o.label, o.note && h('small', {}, ` ${o.note}`)),
    h('span', { class: 'val' }, fmt(r.n), h('small', {}, ` (${rate}${pct(r.n, t.total)})`)));
}

function details(d: Data, w: Win, r: Row, i: number): Node[] {
  const id = r.id, side = id === null ? null : d.side.get(id)!, heals = w.metric === 'heal' || w.metric === 'healrec' || w.metric === 'cheal';
  const parts = [...r.parts].map(([k, p]) => ({ id: k, ...p })).sort((a, b) => b.n - a.n);
  const facts = [plural(r.hits, heals ? 'heal' : 'hit'), `average ${fmt(r.n / r.hits)}`, `biggest ${fmt(r.max)}`];
  if (!heals) facts.push(`crits ${pct(r.crits, r.hits)}`);
  if (r.leech) facts.push(`≈ life leech ${fmt(r.leech)} (${pct(r.leech, r.n)})`);
  if (r.mana) facts.push(`into mana ${fmt(r.mana)}`);
  const out: Node[] = [h('h2', { style: `--c:${color(id)}` }, name(id, w.metric), h('small', {}, ` ${fmt(r.n)}`)), h('p', { class: 'facts' }, facts.join(' · '))];
  if (id === null) out.push(h('p', { class: 'dim pad' }, 'The log does not say where this came from.'));
  if (w.metric === 'taken' && id !== null) out.push(h('button', { class: 'btn wide', 'data-f': `${i}worst`, onclick: () => { w.worst = true; render(`${i}worst-open`); } }, 'Show the worst 10 seconds'));

  if (w.metric === 'dmg' && id !== null && d.casts.some(c => c.by === id)) {
    const hits: HpEvent[] = [];
    tally(view.ev, 'dmg', context(d), (who, e) => { if (who === id) hits.push(e); });
    out.push(h('h3', {}, 'Spells'), ...spellBars(d, hits));
  }
  out.push(h('h3', {}, METRICS[w.metric].parts), ...parts.map(p => {
    const only = w.metric === 'dmg' && p.id !== null ? () => { d.target = { id: p.id! }; w.open = null; render(`${i}tone`); } : undefined;
    return bar(p, { total: r.n, rows: parts }, { label: name(p.id, w.metric), color: color(p.id), f: `${i}part${p.id}`, onclick: only, title: only && 'Show everyone who hit this target', note: `${fmt(p.hits)}×` });
  }));
  const list = (title: string, rows: [string, string][]) => { if (rows.length) out.push(h('h3', {}, title), h('ul', { class: 'tags' }, ...rows.map(([a, b]) => h('li', {}, h('span', {}, a), h('b', {}, b))))); };
  list('Tags from the log', [...r.tags].sort((a, b) => b[1].n - a[1].n).map(([t, p]) => [t, `${fmt(p.hits)}×, ${fmt(p.n)}`]));
  if (id === YOU) {
    const f = d.fights[d.sel.fight], range = d.sel.range ?? (f ? [f.start, f.end] : []);
    list('Potions used', potionsUsed(d.log, range[0], range[1]).map(([n, c]) => [n, fmt(c)]));
  }
  if (id !== null) out.push(h('div', { class: 'fix' },
    side === 'player' && h('label', {}, 'Vocation ', h('select', { 'data-f': `${i}role`, onchange: (e: Event) => {
      const v = (e.target as HTMLSelectElement).value as Role | '';
      if (v) set.roles[id] = v; else delete set.roles[id];
      save(); render();
    } }, h('option', { value: '' }, 'not set'), ...Object.entries(ROLES).map(([k, v]) => h('option', { value: k, selected: set.roles[id] === k }, v)))),
    id !== YOU && h('button', { class: 'link', 'data-f': `${i}side`, onclick: () => {
      set.sides[id] = side === 'player' ? 'creature' : 'player';
      save(); reanalyse(d); render(`${i}metric`);
    } }, side === 'player' ? 'This is a creature, not a player' : 'This is a player, not a creature')));
  return out;
}

function worst(d: Data, id: Id): Node[] {
  const w = worstMoment(d.log, id, view.ev);
  if (!w) return [h('p', { class: 'none' }, 'This character lost no HP in this range.')];
  let prev = -1;
  const rows = w.rows.map(({ e, v }, k) => {
    const time = e.t === prev ? '' : clock(e.t);
    prev = e.t;
    const by = e.k === 'h' && e.leech ? '≈ life leech' : e.by === e.to ? (e.k === 'h' ? 'self-heal' : 'self-inflicted') : name(e.by, e.k === 'h' ? 'heal' : 'taken');
    return h('div', { class: `ev ${e.k}${time && ' new'}${k === w.rows.length - 1 ? ' low' : ''}` },
      h('span', { class: 'dim' }, time), h('b', {}, (e.k === 'd' ? '−' : '+') + fmt(e.n)), h('span', { class: 'src' }, by + (e.crit ? ' (crit)' : '')),
      h('span', { class: 'hpbar', style: `--w:${((100 * v) / w.v).toFixed(1)}%`, title: 'Missing HP after this event' }, v ? '−' + fmt(-v) : 'full'));
  });
  return [
    h('div', { class: 'stick' }, h('h2', { style: `--c:${color(id)}` }, name(id), h('small', {}, ' worst 10 seconds')),
      h('p', { class: 'facts' }, `Lowest at ${clock(w.t)}: ≈ ${fmt(-w.v)} HP missing. Damage taken ${fmt(w.damage)}, healing ${fmt(w.healing)}.`)),
    h('div', {}, ...rows),
    h('p', { class: 'dim pad' }, 'Missing HP is an estimate. It assumes full health at the start of the log.'),
  ];
}

/* ---------- lifesteal ---------- */
const share = (x: number) => `${Math.round(100 * x)}%`;
function rateText(list: HpEvent[]) {
  const r = stealRate(list);
  if (!r) return '';
  return r.steady || share(r.min) === share(r.max) ? `${share(r.avg)} of each hit` : `${share(r.min)}–${share(r.max)} of a hit, average ${share(r.avg)}`;
}
/** The heals in view, the creatures behind them, and the heals of the chosen creature only. */
function stealData(d: Data) {
  const all = steals(view.ev, d.side), by = new Map<Id, HpEvent[]>();
  for (const e of all) { const a = by.get(e.to); if (a) a.push(e); else by.set(e.to, [e]); }
  const thief = by.size > 1 && d.thief !== null && by.has(d.thief) ? d.thief : null;
  const sum = (a: HpEvent[]) => a.reduce((s, e) => s + e.n, 0);
  const thieves = [...by].map(([id, list]) => ({ id, list, n: sum(list) })).sort((a, b) => b.n - a.n);
  const ev = thief === null ? view.ev : view.ev.filter(x => x.e.to === thief || !isSteal(x.e));
  return { total: sum(all), thief, thieves, list: thief === null ? all : by.get(thief)!, ev, fed: tally(ev, 'steal', context(d)) };
}
function stealWins(d: Data) {
  const { total, thief, thieves, list, ev, fed } = stealData(d);
  const box = (title: string, ...kids: (Node | false)[]) => h('section', { class: 'win', 'aria-label': title },
    h('div', { class: 'title' }, h('strong', {}, title), title === METRICS.steal.name && h('span', { class: 'sum' }, fmt(total), d.log.hasSeconds && h('small', {}, ` · ${fmt(total / view.secs)} HPS`))),
    h('div', { class: 'body' }, ...kids));
  const note = h('p', { class: 'dim pad' }, 'Some bosses heal themselves with the damage of their own hits. The share differs from boss to boss, often 50–100% of the hit. The log marks such a heal with (lifesteal), and the line above it is the hit.');
  if (!list.length) return [box(METRICS.steal.name, h('p', { class: 'none' }, 'No lifesteal in the selected range.'), note)];

  const top = { total, rows: thieves }, one = thieves.find(x => x.id === (thief ?? thieves[0].id))!;
  const pick = (id: Id) => () => { d.thief = thief === id ? null : id; render(); };
  // For one creature: how this compares with everything else that happened to its hitpoints.
  let hurt = 0, other = 0;
  for (const { e } of ev) if (e.to === one.id && !e.mana) { if (e.k === 'd') hurt += e.n; else if (!isSteal(e)) other += e.n; }
  const left = box(METRICS.steal.name,
    h('h3', {}, 'Who healed'),
    ...thieves.map(x => bar(x, top, {
      label: name(x.id), color: thief === null || thief === x.id ? CREATURE : GREY, note: [rateText(x.list), `${fmt(x.list.length)}×`].filter(Boolean).join(', '), f: `thief${x.id}`,
      onclick: thieves.length > 1 ? pick(x.id) : undefined, title: thieves.length > 1 ? (thief === x.id ? 'Show all creatures again' : 'Show only this creature') : undefined,
    })),
    (thieves.length === 1 || thief !== null) && h('p', { class: 'facts' }, `${hurt ? `Undid ${((100 * one.n) / hurt).toFixed(1)}% of the ${fmt(hurt)} damage it took. ` : ''}Its other healing: ${fmt(other)}.`),
    h('h3', {}, thief === null ? 'From hits on' : `${name(thief)}: from hits on`),
    ...fed.rows.map(r => bar(r, fed, { label: name(r.id, 'steal'), color: color(r.id), note: `${fmt(r.hits)}×, biggest ${fmt(r.max)}` })),
    note);

  let prev = -1;
  const several = thief === null && thieves.length > 1, shown = list.slice(0, 1000);
  const rows = shown.map(e => {
    const time = e.t === prev ? '' : clock(e.t), part = e.from?.n ? e.n / e.from.n : null;
    prev = e.t;
    return h('tr', { class: time && 'new' }, h('td', { class: 'dim' }, time), h('td', { class: 'up' }, `+${fmt(e.n)}`),
      h('td', { class: 'src' }, e.from ? name(e.from.to) : METRICS.steal.none, several && h('small', {}, ` by ${name(e.to)}`)),
      h('td', { class: 'down' }, e.from ? `−${fmt(e.from.n)}${e.from.mana ? ' mana' : ''}` : ''), h('td', {}, part === null ? '' : share(part)));
  });
  return [left, box('Every lifesteal',
    h('table', { class: 'steals' }, h('thead', {}, h('tr', {}, ...['Time', 'Healed', 'Hit on', 'Hit', 'Share'].map(x => h('th', { scope: 'col' }, x)))), h('tbody', {}, ...rows)),
    list.length > shown.length && h('p', { class: 'dim pad' }, `The first ${fmt(shown.length)} of ${fmt(list.length)}. Pick a shorter range to see the rest.`))];
}

/* ---------- damage by spell ---------- */
const spellColor = (words: string | null, k: number) => (words === null ? GREY : PALETTE[k % PALETTE.length]);
function spellBars(d: Data, hits: HpEvent[]): Node[] {
  const s = bySpell(hits, d.spell), scale = { total: s.total, rows: [{ n: Math.max(...s.rows.map(r => r.n)) }] };
  return s.rows.map((r, k) => bar(r, scale, {
    label: r.words === null ? 'No spell matched' : spellName(r.words), color: spellColor(r.words, k),
    icon: r.words === null ? '' : spellIcon(r.words),
    note: r.words === null ? `${fmt(r.hits)}×` : `${plural(r.casts, 'cast')}, ${fmt(r.n / r.casts)} each`,
    title: r.words === null ? 'Auto-attacks, runes, or casts that the chat does not show' : `${r.words} · ${plural(r.hits, 'hit')}, biggest ${fmt(r.max)}, crits ${pct(r.crits, r.hits)}`,
  }));
}
/** Damage in view per player whose casts are known, and the player on screen. */
function spellData(d: Data) {
  const casters = new Set(d.casts.map(c => c.by)), hits = new Map<Id, HpEvent[]>();
  const t = tally(view.ev, 'dmg', context(d), (id, e) => {
    if (id === null || !casters.has(id)) return;
    const a = hits.get(id);
    if (a) a.push(e); else hits.set(id, [e]);
  });
  const players = t.rows.filter(r => r.id !== null && hits.has(r.id));
  const who = d.spellWho !== null && hits.has(d.spellWho) ? d.spellWho : hits.has(YOU) ? YOU : players[0]?.id ?? null;
  return { players, hits, who, list: (who !== null && hits.get(who)) || [] };
}
function chatPanel(d: Data): Node[] {
  if (demo) return [
    h('p', { class: 'pad' }, 'The demo has no Local Chat. Open your own log, then add the chat from the same time.'),
    h('button', { class: 'btn main wide', 'data-f': 'own2', onclick: () => start() }, 'Use your own log'),
  ];
  const area = h('textarea', { class: 'chatarea', 'aria-label': 'Local Chat text', spellcheck: 'false', 'data-f': 'chattext', placeholder: '19:52:01 Your Character [500]: exori gran mas pug' });
  return [
    h('p', { class: 'pad' }, 'Paste your Local Chat from the same time to see which spell did which damage. It needs seconds in the timestamps. Only the attack spells are read; everything else is thrown away.'),
    area,
    h('button', { class: 'btn main wide', 'data-f': 'chatgo', onclick: () => showChat(d, area.value) }, 'Show damage by spell'),
    h('p', { class: 'err pad', role: 'alert' }, d.chatError),
  ];
}
function spellWins(d: Data): Node[] {
  const box = (title: string, head: (Node | false)[], ...kids: Node[]) => h('section', { class: 'win', 'aria-label': title }, h('div', { class: 'title' }, ...head), h('div', { class: 'body' }, ...kids));
  if (!d.casts.length) return [box('Damage by spell', [h('strong', {}, 'Damage by spell')], ...chatPanel(d))];
  const { players, hits, who, list } = spellData(d);
  const matched = (a: HpEvent[]) => a.reduce((s, e) => s + (d.spell.has(e) ? e.n : 0), 0);
  const top = { total: players.reduce((s, r) => s + r.n, 0), rows: players };
  const total = list.reduce((s, e) => s + e.n, 0);
  return [
    box('Who cast', [h('strong', {}, 'Who cast')],
      ...players.map(r => bar(r, top, {
        label: name(r.id), color: r.id === who ? color(r.id) : GREY, note: `${pct(matched(hits.get(r.id!)!), r.n)} with a spell`, f: `caster${r.id}`,
        onclick: () => { d.spellWho = r.id; render(); },
      })),
      h('p', { class: 'dim pad' }, players.length ? 'Players whose casts are in the chat. A spell gets the hits that land with its words, so an auto-attack in the same second as a miss can be counted to it.' : 'No casts hit anything in the selected range.'),
      h('button', { class: 'btn wide', 'data-f': 'chatoff', onclick: () => { d.casts = []; d.spell = new Map(); d.chatError = ''; keep(d, []); render(); } }, 'Remove this Local Chat'),
      h('p', { class: 'dim pad' }, 'Spell names from TibiaWiki. Spell icons © CipSoft GmbH.')),
    box('Spells', [h('strong', {}, who === null ? 'Spells' : name(who)), targetSwitch(d, 1) as Node, h('span', { class: 'sum' }, fmt(total), h('small', {}, ` · ${fmt(total / view.secs)} DPS`))],
      ...(list.length ? spellBars(d, list) : [h('p', { class: 'none' }, 'Nothing in the selected range.')])),
  ];
}

/* ---------- timeline ---------- */
function bounds(d: Data): [number, number] {
  return d.sel.range ?? (view.ev.length ? [view.ev[0].e.t, view.ev.at(-1)!.e.t] : [0, 0]);
}
/** "21:18" or "21:18:05" to seconds in the log, also when the log runs past midnight. */
function readTime(d: Data, text: string, old: number) {
  const m = text.match(/^\s*(\d{1,2}):(\d\d)(?::(\d\d))?\s*$/);
  if (!m) return old;
  const first = d.log.events[0].t, last = d.log.events.at(-1)!.t;
  let t = +m[1] * 3600 + +m[2] * 60 + (+m[3] || 0) + Math.floor(first / 86400) * 86400;
  if (t < first && t + 86400 <= last) t += 86400;
  return Math.max(first, Math.min(last, t));
}
function timeline(d: Data) {
  const [lo, hi] = bounds(d), range = (a: number, z: number) => { d.sel.range = [Math.min(a, z), Math.max(a, z)]; render(); };
  const stealing = d.tab === STEAL_TAB;
  const seg = (k: 'dmg' | 'heal', text: string) => h('button', { 'aria-pressed': String(d.chart === k), 'data-f': `c${k}`, onclick: () => { d.chart = k; render(); } }, text);
  const field = (label: string, v: number, use: (t: number) => void) =>
    h('label', {}, `${label} `, h('input', { value: clock(v), maxlength: 8, 'data-f': label, onchange: (e: Event) => use(readTime(d, (e.target as HTMLInputElement).value, v)) }));
  const low = d.hpWho && worstMoment(d.log, d.hpWho, view.ev);
  return h('section', { class: 'time', 'aria-label': 'Timeline' },
    h('div', { class: 'title' },
      stealing ? h('strong', {}, 'Lifesteal HPS') : d.tab === SPELL_TAB && d.casts.length ? h('strong', {}, 'DPS by spell') : h('span', { class: 'seg', role: 'group', 'aria-label': 'Chart' }, seg('dmg', 'DPS'), seg('heal', 'HPS')),
      h('label', { class: 'hpwho' }, '≈ Missing HP', h('select', { 'data-f': 'hp', onchange: (e: Event) => { d.hpWho = (e.target as HTMLSelectElement).value; render(); } },
        ...d.players.map(p => h('option', { value: p, selected: p === d.hpWho }, name(p))))),
      low && h('button', { class: 'link', 'data-f': 'low', title: 'Show the worst 10 seconds', onclick: () => {
        d.wins[1] = { metric: 'taken', open: { id: d.hpWho }, worst: true }; d.tab = 1; render('1worst-open');
      } }, `lowest −${fmt(-low.v)} at ${clock(low.t)}`),
      view.boss && h('span', { class: 'bosshp', title: 'Damage the boss took minus what it healed, over the whole fight, counting the end as its death. The real value is higher if the boss lived.' }, `${name(view.boss.id)} ≈ ${short(view.boss.max)} HP`),
      h('span', { class: 'grow' }),
      field('From', lo, t => range(t, hi)), field('To', hi, t => range(lo, t)),
      h('button', { class: 'btn', 'data-f': 'full', disabled: !d.sel.range, onclick: () => { d.sel.range = null; render('chart'); } }, d.sel.fight < 0 ? 'Whole log' : 'Whole fight')),
    h('div', { class: 'chart' }),
    h('p', { class: 'dim pad' }, 'Drag across the chart to count only that part.'));
}
function paintTimeline(d: Data) {
  const box = $('.chart');
  if (!view.ev.length || !box.clientWidth) return box.replaceChildren();
  const [lo, hi] = bounds(d), hits = new Map<Id | null, { t: number; n: number }[]>();
  const hp = d.hpWho ? missingHp(d.log, d.hpWho) : [], hpName = d.hpWho ? name(d.hpWho) : '';
  const boss = view.boss ? { name: name(view.boss.id), max: view.boss.max, start: view.boss.start, pts: view.boss.pts } : undefined;
  const select = (a: number, z: number) => { d.sel.range = [a, z]; render(''); };
  if (d.tab === SPELL_TAB && d.casts.length) {
    const { list } = spellData(d);
    const layers = bySpell(list, d.spell).rows.map((r, k) => ({
      name: r.words === null ? 'No spell matched' : spellName(r.words), color: spellColor(r.words, k),
      events: list.filter(e => (d.spell.get(e)?.words ?? null) === r.words),
    }));
    return drawTimeline(box, { lo, hi, unit: 'DPS', fine: true, layers, hp, hpName, boss }, select);
  }
  const metric = d.tab === STEAL_TAB ? 'steal' : d.chart;
  const t = tally(metric === 'steal' ? stealData(d).ev : view.ev, metric, context(d), (id, e) => { const a = hits.get(id); if (a) a.push(e); else hits.set(id, [e]); });
  // The same player always sits at the same height of the stack; hits without a source go on top.
  const place = (id: Id | null) => (id === null ? Infinity : d.players.indexOf(id)), order = [...t.rows].sort((a, b) => place(a.id) - place(b.id));
  drawTimeline(box, {
    lo, hi, unit: METRICS[metric].unit, fine: d.log.hasSeconds,
    layers: order.map(r => ({ name: name(r.id, metric), color: color(r.id), events: hits.get(r.id)! })),
    hp, hpName, boss,
  }, select);
}

function tabs(d: Data) {
  const b = (i: number, text: string) => h('button', { 'aria-pressed': String(d.tab === i), 'data-f': `tab${i}`, onclick: () => { d.tab = i; render(); scrollTo(0, 0); } }, text);
  return h('nav', { class: 'tabs', 'aria-label': 'View' }, b(0, METRICS[d.wins[0].metric].name), b(1, METRICS[d.wins[1].metric].name), b(2, 'Timeline'), b(STEAL_TAB, 'Lifesteal'), b(SPELL_TAB, 'Spells'));
}
/** The same choice on a wide screen. */
function views(d: Data) {
  const n = steals(view.ev, d.side).reduce((s, e) => s + e.n, 0);
  const b = (tab: number, pressed: boolean, f: string, ...text: (string | Node | false)[]) =>
    h('button', { 'aria-pressed': String(pressed), 'data-f': f, onclick: () => { d.tab = tab; render(); } }, ...text);
  return h('nav', { class: 'views', 'aria-label': 'View' }, b(0, d.tab < STEAL_TAB, 'vmain', 'Damage and healing'), b(STEAL_TAB, d.tab === STEAL_TAB, 'vsteal', METRICS.steal.name, n > 0 && h('small', {}, ` ${short(n)}`)),
    b(SPELL_TAB, d.tab === SPELL_TAB, 'vspell', 'Damage by spell'));
}
function footer(d: Data) {
  const odd = d.log.odd.length, text = `${plural(d.log.lines, 'line')}, ${fmt(odd)} with hitpoints not recognised`;
  return h('footer', {},
    odd && !set.hidden ? h('details', {}, h('summary', {}, text), h('pre', {}, d.log.odd.slice(0, 50).join('\n'))) : h('span', {}, text),
    h('label', { title: 'This many seconds without a hit end a fight' }, 'Gap between fights ', h('input', { type: 'number', min: 5, max: 60, value: set.gap, 'data-f': 'gap', onchange: (e: Event) => {
      set.gap = Math.max(5, Math.min(60, Math.round(+(e.target as HTMLInputElement).value) || 10)); save(); reanalyse(d); render();
    } }), ' s'),
    !set.hidden && h('label', {}, 'Log recorded by ', h('input', { value: set.owner, placeholder: 'Your character', maxlength: 40, 'data-f': 'owner', onchange: (e: Event) => { set.owner = (e.target as HTMLInputElement).value.trim(); save(); render(); } })));
}

/* ---------- tooltip on bars ---------- */
function barTip(el: Element | null, px: number, py: number) {
  const x = el && barData.get(el);
  if (!x) { tip.hidden = true; return; }
  const { row, metric } = x;
  tip.replaceChildren(h('b', {}, name(row.id, metric)), h('div', { class: 'dim' }, METRICS[metric].parts),
    ...[...row.parts].sort((a, b) => b[1].n - a[1].n).slice(0, 3).map(([id, p]) => h('div', { class: 'tr' }, h('b', {}, fmt(p.n)), h('span', {}, `${name(id, metric)} ${pct(p.n, row.n)}`))),
    h('div', { class: 'dim' }, `${fmt(row.hits)}×, biggest ${fmt(row.max)}${row.crits ? `, crits ${pct(row.crits, row.hits)}` : ''}`));
  placeTip(tip, px, py);
}
const inWins = (e: Event) => (e.target as Element).closest('.wins') !== null, barOf = (e: Event) => (e.target as Element).closest('.bar');
app.addEventListener('pointermove', e => { if (e.pointerType === 'mouse' && inWins(e)) barTip(barOf(e), e.clientX, e.clientY); });
app.addEventListener('pointerout', e => { if (inWins(e)) tip.hidden = true; });
app.addEventListener('focusin', e => {
  const el = barOf(e);
  if (!el?.matches(':focus-visible')) { tip.hidden = true; return; }
  const r = el.getBoundingClientRect();
  barTip(el, r.left + 40, r.bottom);
});

/* ---------- sharing ---------- */
function report(d: Data) {
  const f = d.fights[d.sel.fight], [lo, hi] = bounds(d), off = [...d.excluded].filter(id => d.both.has(id));
  const target = d.target === 'all' ? '' : d.target === 'boss' ? ' (boss)' : d.target === 'rest' ? ' (without the boss)' : ` (${name(d.target.id)})`;
  const out = [`${f ? name(f.boss) : 'Whole log'}, ${clock(lo)}–${clock(hi)}`];
  if (d.tab === STEAL_TAB) {
    const { thief, thieves, fed } = stealData(d);
    out.push('', `Lifesteal healing: ${fmt(fed.total)}`);
    for (const x of thieves) if (thief === null || thief === x.id) out.push(`${name(x.id)}: ${fmt(x.n)} (${[`${fmt(x.list.length)}×`, rateText(x.list)].filter(Boolean).join(', ')})`);
    if (fed.rows.length) out.push('', 'From hits on:');
    fed.rows.forEach((r, k) => out.push(`${k + 1}. ${name(r.id, 'steal')}: ${fmt(r.n)} (${pct(r.n, fed.total)})`));
    return out.join('\n');
  }
  if (d.tab === SPELL_TAB && d.casts.length) {
    const { who, list } = spellData(d), s = bySpell(list, d.spell);
    if (who !== null) out.push('', `${name(who)}, damage by spell${target}: ${fmt(s.total)}`);
    s.rows.forEach((r, k) => out.push(`${k + 1}. ${r.words === null ? 'No spell matched' : spellName(r.words)}: ${fmt(r.n)} (${pct(r.n, s.total)}${r.words === null ? '' : `, ${plural(r.casts, 'cast')}`})`));
    return out.join('\n');
  }
  d.wins.forEach((w, i) => {
    const t = view.tallies[i];
    out.push('', `${METRICS[w.metric].name}${w.metric === 'dmg' ? target : ''}: ${fmt(t.total)}`);
    t.rows.forEach((r, k) => out.push(`${k + 1}. ${name(r.id, w.metric)}: ${fmt(r.n)} (${d.log.hasSeconds ? fmt(r.n / view.secs) + ', ' : ''}${pct(r.n, t.total)})`));
  });
  if (view.boss) out.push('', `Estimated boss HP: ${name(view.boss.id)} ≈ ${fmt(view.boss.max)}`);
  if (off.length) out.push('', `Left out: ${off.map(id => name(id)).join(', ')}`);
  return out.join('\n');
}
function flash(q: string, text: string) {
  const b = $(q), old = b.textContent;
  b.textContent = text;
  setTimeout(() => { b.textContent = old; }, 1800);
}
async function copy() {
  const text = report(data!);
  let ok = true;
  try { await navigator.clipboard.writeText(text); } catch { // not available in a file opened from disk in some browsers
    const a = h('textarea', { value: text });
    document.body.append(a); a.select(); ok = document.execCommand('copy'); a.remove();
  }
  flash('[data-f=copy]', ok ? 'Copied' : 'Could not copy');
}
/** This same page with the log inside. With hidden names there are no real player names anywhere in the file. */
function standalone(d: Data): string {
  const rename = (id: Id) => (set.hidden && d.alias.get(id)?.toLowerCase()) || id;
  const keep = <T>(rows: Iterable<[Id, T]>) => Object.fromEntries([...rows].filter(([id]) => d.log.names.has(id)).map(([id, v]) => [rename(id), v]));
  const content: Preload = {
    log: set.hidden ? anonymiseLog(d.raw, d.alias) : d.raw,
    settings: { owner: set.hidden ? '' : set.owner, roles: keep(Object.entries(set.roles)), sides: keep(d.side), hidden: set.hidden, gap: set.gap, remember: false },
    excluded: [...d.excluded],
    casts: d.casts.flatMap(c => { const by = c.by === YOU || !set.hidden ? c.by : d.alias.get(c.by)?.toLowerCase(); return by ? [{ ...c, by }] : []; }),
  };
  const page = blank.cloneNode(true) as HTMLElement;
  page.querySelector('#demo')?.remove();
  page.querySelector('#preload')!.textContent = JSON.stringify(content).replace(/</g, '\\u003c');
  return '<!doctype html>\n' + page.outerHTML;
}
function saveFile() {
  const d = data!, boss = (d.fights[d.sel.fight] ?? d.fights[latestFight(d.fights)])?.boss;
  const slug = (boss ? name(boss) : 'tibia').toLowerCase().replace(/['’]/g, '').replace(/[^\p{L}\p{N}]+/gu, '-');
  const now = new Date(), day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(x => String(x).padStart(2, '0')).join('-');
  const url = URL.createObjectURL(new Blob([standalone(d)], { type: 'text/html' }));
  const a = h('a', { href: url, download: `tibialogs-${slug}-${day}.html` });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  flash('[data-f=save]', set.hidden ? 'Saved without names' : 'Saved with names');
}

/* ---------- page ---------- */
addEventListener('dragover', e => { e.preventDefault(); document.body.classList.add('drag'); });
addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('drag'); });
addEventListener('drop', e => {
  e.preventDefault(); document.body.classList.remove('drag');
  const f = e.dataTransfer?.files[0];
  if (f) void readFile(f);
});
document.addEventListener('paste', e => { // in the demo, pasting anywhere opens the visitor's own log
  const text = e.clipboardData?.getData('text/plain');
  if (!demo || !text || (e.target as Element).closest?.('input, textarea')) return;
  own();
  const error = openLog(text);
  if (error) start(error);
});
let width = innerWidth;
addEventListener('resize', () => { if (data && innerWidth !== width) { width = innerWidth; paintTimeline(data); } });

if (preload) {
  persist = false; // names and roles from someone else's file do not belong in this browser's settings
  set = preload.settings;
  load(preload.log, preload.excluded, preload.casts);
} else void showDemo();
