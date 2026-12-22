import './style.css';
import { anonymiseLog } from './anon';
import { clock, fmt, h, pct, plural, short, span } from './dom';
import { HUNT,
  aliases, bossHp, classify, findFights, latestFight, missingHp, playersByActivity, potionsUsed, seconds, select, stealRate, steals, tally, twoSided, worstMoment,
  type BossHp, type Context, type Fight, type Indexed, type Metric, type Row, type Selection, type Sides, type Tally, type Target,
} from './model';
import { mergeSaves } from './saves';
import { decode, isSteal, parseLog, YOU, type HpEvent, type Id, type ParsedLog } from './parser';
import { loadSettings, ROLE_COLOR, ROLES, saveSettings, type Preload, type Role, type Settings } from './settings';
import * as past from './history';
import { openCard } from './card';
import { discordText, summarise, type Section, type Shot } from './share';
import { assignSpells, bySpell, castsFor, parseChat, spellIcon, spellName, type Cast } from './spells';
import { findPhases, shortNames, type Phase } from './phases';
import { longestGap, rotation, teamSeconds, type Rotation, type Said } from './rotation';
import { earlier, lines, perSecond, sameBoss, totals, change, type Measure, type Opened } from './compare';
import { drawTimeline, placeTip, R, ticks } from './timeline';
import { DEMOS, type Demo } from './demos';
import { DEFAULT_BLOWS, EXPOSE_POINTS, SAVAGE_POINTS, charmHits, critsBy, debuffs, exposed, lowAdded, procCounts, savageAdded, type Blows } from './effects';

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
const STEAL_TAB = 3, SPELL_TAB = 4, COMPARE_TAB = 5, EFFECT_TAB = 6;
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
  cmp: Compare;
  takes: number; charmWho: Id | null; // debuffs view: what creatures take without Expose Weakness, and whose charms
  kept?: string; // the history entry of this log: a longer one when an older save was opened
}
/** The other fight. log '': a fight of the open log, else the history entry `log`. fight null: the usual choice, -1: none. */
interface Compare { log: string; other: (Opened & { raw: string }) | null; fight: number | null; measure: Measure; items: past.HistoryItem[] | null }
let set: Settings = loadSettings(), persist = true, demo: Demo | null = null, data: Data | null = null;
let view: { ev: Indexed[]; secs: number; tallies: [Tally, Tally]; boss: BossHp | null; phases: Phase[] }; // phases: of the whole fight, whatever range is selected
const tips = new WeakMap<Element, () => Node[]>(); // what the tooltip says about a cast or a gap
const barData = new WeakMap<Element, { row: Row; metric: Metric }>();

/* ---------- loading ---------- */
function analyse(d: Data) {
  d.side = classify(d.log, Object.entries(set.sides));
  d.fights = findFights(d.log, d.side, set.gap, set.bosses);
  d.players = playersByActivity(d.log, d.side);
  d.alias = aliases(d.players);
  d.both = twoSided(d.log, d.side);
  d.spell = assignSpells(d.log.events, d.casts);
  d.cmp.fight = null;
  if (d.cmp.other) d.cmp.other = { raw: d.cmp.other.raw, ...open(d.cmp.other.log) };
}
const open = (log: ParsedLog): Opened => { const side = classify(log, Object.entries(set.sides)); return { log, side, fights: findFights(log, side, set.gap, set.bosses) }; };
/** Returns an error message, or '' when the log is on screen. */
function load(text: string, excluded: Id[] = [], casts: Cast[] = []): string {
  const log = parseLog(text);
  if (!log.events.length) return 'No damage or healing lines found. Paste the text of your Server Log channel.';
  const d: Data = {
    raw: text, log, side: new Map(), fights: [], players: [], alias: new Map(), both: new Set(),
    sel: { fight: -1, range: null }, target: 'all', excluded: new Set(excluded),
    wins: [{ metric: 'dmg', open: null, worst: false }, { metric: 'heal', open: null, worst: false }],
    hpWho: null, chart: 'dmg', tab: 0, thief: null, casts, spell: new Map(), spellWho: null, chatError: '',
    cmp: { log: '', other: null, fight: null, measure: 'dmg', items: null }, takes: 100, charmWho: null,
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
  if (!d.cmp.log) d.cmp.fight = null; // a fight picked from another log stays
  if (typeof d.target === 'object' || huntOnly(d)) d.target = 'all';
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

/** No boss in what is selected, so there is nothing to split into boss and others. */
const huntOnly = (d: Data) => (d.fights[d.sel.fight] ? [d.fights[d.sel.fight]] : d.fights).every(f => f.hunt);

/** The user says who the boss was. Remembered for every fight in which the tool would take the same wrong one. */
function pickBoss(d: Data, id: Id) {
  const { auto, usual } = d.fights[d.sel.fight], fight = d.cmp.fight, { [auto]: _, ...rest } = set.bosses ?? {};
  set.bosses = id === usual ? rest : { ...rest, [auto]: id };
  save();
  analyse(d);
  d.cmp.fight = fight;
  if (huntOnly(d) && typeof d.target === 'string') d.target = 'all';
  render();
}

/* ---------- names and colours ---------- */
function name(id: Id | null, metric: Metric = 'dmg'): string {
  if (id === null) return METRICS[metric].none;
  if (id === YOU) return (!set.hidden && set.owner) || 'You';
  return (set.hidden && data!.alias.get(id)) || data!.log.names.get(id) || id;
}
const fightName = (f: Fight) => (f.hunt ? 'Hunt: ' : '') + name(f.boss);
function color(id: Id | null): string {
  if (id === null) return GREY;
  if (data!.side.get(id) === 'creature') return CREATURE;
  if (Object.hasOwn(set.roles, id)) return ROLE_COLOR[set.roles[id]];
  const i = data!.players.indexOf(id);
  return PALETTE[i] ?? `hsl(${Math.round(i * 137.5) % 360} 60% 60%)`;
}
const save = () => { if (persist) saveSettings(set); };
/** Back to the visitor's own settings after the demo or someone else's saved file. */
const own = () => { demo = null; if (!persist) { persist = true; set = loadSettings(); } };
const context = (d: Data): Context => ({ side: d.side, fights: d.fights, target: d.target, excluded: d.excluded });

const sourceLink = () => h('a', { class: 'src', href: 'https://github.com/luxipux/tibialogs', target: '_blank', rel: 'noopener' }, 'Source on GitHub');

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
    id: 'log', 'aria-label': 'Server Log text', spellcheck: 'false', placeholder: "21:15:20 Captain Banner loses 305 hitpoints due to your attack.\n21:15:21 You heal yourself for 412 hitpoints.",
    onpaste: () => setTimeout(() => { if (!more.open) go(area.value); }), // with the chat box open, wait for the button
  });
  app.className = '';
  app.replaceChildren(h('main', { class: 'start' },
    homeLink(), h('h1', {}, 'tibialogs'),
    h('p', {}, 'Paste your Tibia Server Log or drop the file here. See who did the damage, who healed, and when it got dangerous.'),
    area,
    more,
    h('div', { class: 'acts' }, h('button', { class: 'btn main', onclick: () => go(area.value) }, 'Show results'), h('button', { class: 'btn', onclick: pickFile }, 'Choose a file'),
      demoPacks() && h('button', { class: 'btn', onclick: () => void showDemo() }, 'Show the demo')),
    err,
    historyBox(),
    h('p', { class: 'dim' }, 'Your log stays in this browser. Nothing is uploaded. To check: once this page is open, switch the internet off and it still works. The code is public too: ', sourceLink(), '.')));
}
async function readFile(f: File) {
  const text = decode(await f.arrayBuffer());
  // A chat file dropped on an open log belongs to that log.
  if (data && !demo && parseChat(text).length && !parseLog(text).events.length) return showChat(data, text);
  own();
  const log = document.querySelector<HTMLTextAreaElement>('#log'), chat = document.querySelector<HTMLTextAreaElement>('#chat');
  if (!log || !chat) { const error = openLog(text); if (error) start(error); return; }
  // On the start screen a wrong file must not wipe what is already typed there, and a chat file goes to the chat field.
  let error = openLog(text, chat.value);
  if (error && parseChat(text).length) {
    chat.value = text; chat.closest('details')!.open = true;
    error = log.value.trim() ? openLog(log.value, text) : 'Local Chat added. Now paste the Server Log from the same time.';
  }
  if (error) $('.err').textContent = error;
}
function pickFile() {
  const input = h('input', { type: 'file', accept: '.txt,.log,text/plain', onchange: () => { if (input.files?.[0]) void readFile(input.files[0]); } });
  input.click();
}

/** A log the visitor gave us (not the demo, not a saved file): show it and keep it in the history. Returns an error message, or ''. */
function openLog(text: string, chat = ''): string {
  const error = load(mergeSaves(text));
  const d = data;
  if (error || !d) return error;
  if (chat.trim()) showChat(d, chat);
  if (!d.casts.length) keep(d); // otherwise addChat has kept it, with the casts
  return '';
}
function keep(d: Data, casts?: Cast[]) {
  if (!persist || !set.remember) return;
  const last = d.fights[latestFight(d.fights)];
  void past.remember(d.raw, { title: last ? fightName(last) : 'Log', fights: d.fights.length, lines: d.log.lines }, casts).then(id => { d.kept = id; });
}

/* ---------- Local Chat ---------- */
/** Matches a pasted chat to the open log. Returns an error message, or ''. */
function addChat(d: Data, text: string): string {
  if (!d.log.hasSeconds) return 'This log has no seconds in its timestamps, so casts cannot be matched to hits.';
  const chat = parseChat(mergeSaves(text));
  if (!chat.length) return 'No attack spells found. Paste the Local Chat with its timestamps, seconds included.';
  const { casts, owner } = castsFor(d.log, chat, set.owner);
  const spell = assignSpells(d.log.events, casts);
  if (!owner && !casts.length && d.log.names.has(YOU)) return 'Could not tell which character in the chat is you. Fill in “Log recorded by” at the bottom of the page, then add the chat again. Also check that the chat is from the same time.';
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
/** Demo logs by id, or null in a saved file, which has none. */
function demoPacks(): Record<string, string> | null {
  try { return JSON.parse($('#demo')?.textContent ?? 'null'); } catch { return null; }
}
/** The demo logs are packed with gzip inside the page. Their settings are their own, so nothing is stored for the visitor. */
let asked = 0;
async function showDemo(which: Demo = DEMOS[0], tab = which.tab) {
  const mine = ++asked;
  try {
    const bytes = Uint8Array.from(atob(demoPacks()![which.id]), c => c.charCodeAt(0));
    const json = await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
    if (mine !== asked) return; // another demo was picked meanwhile
    const { log, casts } = JSON.parse(json) as { log: string; casts: [number, Id, string][] };
    persist = false; demo = which;
    set = { owner: which.owner, roles: {}, sides: {}, hidden: false, gap: 10, remember: false };
    load(log, [], casts.map(([t, by, words]) => ({ t, by, words })));
    const d = data!;
    d.tab = tab;
    if (d.fights.length > 1) d.cmp.fight = d.fights.length - 2; // the fight before, so Compare has something to show
    render();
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
  view = { ev, secs: seconds(d.fights, d.sel), tallies: [tally(ev, d.wins[0].metric, ctx), tally(ev, d.wins[1].metric, ctx)], boss: fight ? bossHp(d.log, fight) : null, phases: fight ? findPhases(d.log, d.side, fight) : [] };
  tip.hidden = true;
  app.className = `tab${d.tab}`;
  app.replaceChildren(header(d), ...(demo ? [demoBar()] : []), views(d), h('main', { class: 'wins' }, ...(d.tab === STEAL_TAB ? stealWins(d) : d.tab === SPELL_TAB ? spellWins(d) : d.tab === COMPARE_TAB ? compareWins(d) : d.tab === EFFECT_TAB ? effectWins(d) : [win(d, 0), win(d, 1)])), timeline(d), tabs(d), footer(d));
  document.querySelectorAll('.body').forEach((b, i) => { b.scrollTop = focus === `${i}worst-open` ? b.scrollHeight : scroll[i] ?? 0; });
  paintRotation(d);
  paintTimeline(d);
  focus = focus?.replace('worst-open', 'back');
  if (focus) document.querySelector<HTMLElement>(`[data-f="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true });
}

const demoBar = () => h('div', { class: 'demo' },
  h('div', { class: 'seg', role: 'group', 'aria-label': 'Demo log' }, ...DEMOS.map(x =>
    h('button', { 'aria-pressed': String(x === demo), 'data-f': `demo${x.id}`, onclick: () => void showDemo(x) }, x.label))),
  h('span', { class: 'grow' }, h('b', {}, 'Demo. '), demo!.about),
  h('button', { class: 'btn main', 'data-f': 'own', onclick: () => start() }, 'Use your own log'));

function header(d: Data) {
  const label = (f: Fight) => `${fightName(f)} · ${clock(f.start).slice(0, 5)}${d.log.hasSeconds ? ` · ${span(f.secs)}` : ''} · ${short(f.damage)}`, now = d.fights[d.sel.fight];
  return h('header', {},
    homeLink(), h('strong', { class: 'logo' }, 'tibialogs'),
    h('select', { class: 'fight', 'aria-label': 'Fight', 'data-f': 'fight', onchange: (e: Event) => { pickFight(d, +(e.target as HTMLSelectElement).value); render(); } },
      ...d.fights.map((f, i) => h('option', { value: i, selected: i === d.sel.fight }, label(f))).reverse(),
      h('option', { value: -1, selected: d.sel.fight === -1 }, `Whole log · ${plural(d.fights.length, 'fight')}`)),
    now && (now.foes.length > 1 || now.usual === HUNT) && h('label', { class: 'bosspick', title: 'Without your choice it is the creature from the start line of the fight, or the one that took the most damage. If that is a common creature, it is a hunt without a boss.' }, 'Boss ',
      h('select', { 'data-f': 'boss', onchange: (e: Event) => pickBoss(d, (e.target as HTMLSelectElement).value) },
        h('option', { value: HUNT, selected: now.hunt }, 'none, a hunt'),
        ...now.foes.map(x => h('option', { value: x.id, selected: !now.hunt && x.id === now.boss }, `${name(x.id)} · ${short(x.n)}`)))),
    h('span', { class: 'grow' }),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', 'data-f': 'hide', checked: set.hidden, onchange: (e: Event) => { set.hidden = (e.target as HTMLInputElement).checked; save(); render(); } }), 'Hide names'),
    h('button', { class: 'btn', 'data-f': 'copy', onclick: () => void copy('[data-f=copy]', report(d)) }, 'Copy results'),
    h('button', { class: 'btn', 'data-f': 'discord', onclick: () => void copy('[data-f=discord]', discordText(shot(d))), title: 'The view on screen as a table for a message' }, 'Copy for Discord'),
    h('button', { class: 'btn', 'data-f': 'card', onclick: () => openCard(names => (names ? shot(d) : nameless(() => shot(d))), !set.hidden, 'tibialogs-card.png'), title: 'The view on screen as a picture' }, 'Image card'),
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
  if (huntOnly(d)) {
    const foes = [...new Set((d.sel.fight < 0 ? d.fights : [d.fights[d.sel.fight]]).flatMap(f => f.foes).sort((a, b) => b.n - a.n).map(x => x.id))], one = typeof d.target === 'object' ? d.target.id : '';
    return h('select', { class: 'foe', 'aria-label': 'Target', 'data-f': `${i}foe`, onchange: (e: Event) => { const id = (e.target as HTMLSelectElement).value; d.target = id ? { id } : 'all'; render(); } },
      h('option', { value: '', selected: !one }, 'All creatures'), ...[...new Set([...foes, ...(one ? [one] : [])])].map(id => h('option', { value: id, selected: id === one }, name(id))));
  }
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

function hitsOf(d: Data, id: Id | null): HpEvent[] {
  const hits: HpEvent[] = [];
  tally(view.ev, 'dmg', context(d), (who, e) => { if (who === id) hits.push(e); });
  return hits;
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
    out.push(h('h3', {}, 'Spells'), ...spellBars(d, hitsOf(d, id)));
  }
  out.push(h('h3', {}, METRICS[w.metric].parts), ...parts.map(p => {
    const only = w.metric === 'dmg' && p.id !== null ? () => { d.target = { id: p.id! }; w.open = null; render(huntOnly(d) ? `${i}foe` : `${i}tone`); } : undefined;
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
    note: r.words === null ? `${fmt(r.hits)}×` : `${plural(r.casts, 'cast')}, ${fmt(r.n / r.casts)} each${r.targets ? `, avg ${targetsText(r)}` : ''}`,
    title: r.words === null ? 'Auto-attacks, runes, or casts that the chat does not show' : `${r.words} · ${plural(r.hits, 'hit')}, biggest ${fmt(r.max)}, crits ${pct(r.crits, r.hits)}${r.targets ? ` · on average ${targetsText(r)} hit per cast${r.targets > 1 ? '; an auto-attack at the same moment can count as one' : ''}` : ''}`,
  }));
}
const targetsText = (r: { targets: number }) => `${r.targets.toFixed(1)} target${r.targets.toFixed(1) === '1.0' ? '' : 's'}`;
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
    h('p', { class: 'pad' }, 'This demo has no Local Chat. Look at the Ferumbras one, or open your own log and add the chat from the same time.'),
    h('button', { class: 'btn wide', 'data-f': 'demochat', onclick: () => void showDemo(DEMOS.find(x => x.chat), SPELL_TAB) }, 'Show the Ferumbras demo'),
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
      ...(demo ? [] : [h('button', { class: 'btn wide', 'data-f': 'chatoff', onclick: () => { d.casts = []; d.spell = new Map(); d.chatError = ''; keep(d, []); render(); } }, 'Remove this Local Chat')]),
      h('p', { class: 'dim pad' }, 'Spell names from TibiaWiki. Spell icons © CipSoft GmbH.')),
    box('Spells', [h('strong', {}, who === null ? 'Spells' : name(who)), targetSwitch(d, 1) as Node, h('span', { class: 'sum' }, fmt(total), h('small', {}, ` · ${fmt(total / view.secs)} DPS`))],
      ...(list.length ? spellBars(d, list) : [h('p', { class: 'none' }, 'Nothing in the selected range.')])),
    rotationWin(d),
  ];
}

/* ---------- rotation ---------- */
const LONGEST = 1200; // seconds; in a longer selection the casts would be a blur
/** Everyone with casts in the selected range, or null when it is too long to draw. */
function rotations(d: Data): (Rotation & { id: Id })[] | null {
  const [lo, hi] = bounds(d);
  if (hi - lo >= LONGEST) return null;
  const events = view.ev.map(x => x.e), casters = new Set(d.casts.map(c => c.by));
  const team = teamSeconds(events.filter(e => e.k === 'd' && e.by !== null && d.side.get(e.by) === 'player' && d.side.get(e.to) === 'creature').map(e => ({ t: e.t, by: e.by! })));
  return d.players.filter(p => casters.has(p)).map(id => ({ id, ...rotation(events, d.casts, d.spell, id, lo, hi, team) })).filter(r => r.said.length);
}
function paceText(r: Rotation): string {
  const g = longestGap(r);
  return [
    plural(r.said.length, 'cast'), r.perMinute !== null && `${r.perMinute.toFixed(1)} a minute`, r.typical !== null && `usually ${r.typical} s apart`,
    g ? `longest gap ${g.secs} s at ${clock(g.from)}` : r.said.length > 1 && 'no gaps',
  ].filter(Boolean).join(' · ');
}
function rotationWin(d: Data): Node {
  const all = rotations(d), { who } = spellData(d), mine = all?.find(r => r.id === who);
  const body = !all ? h('p', { class: 'none' }, `Pick a fight or a range of up to ${LONGEST / 60} minutes to see the casts one by one.`)
    : !all.length ? h('p', { class: 'none' }, 'No casts in the selected range.')
    : h('div', { class: 'rot' });
  return h('section', { class: 'win rotation', 'aria-label': 'Rotation' },
    h('div', { class: 'title' }, h('strong', {}, 'Rotation'), mine && h('span', {}, h('b', { style: `color:${color(mine.id)}` }, name(mine.id)), ` ${paceText(mine)}`),
      h('span', { class: 'grow' }), d.sel.range && h('button', { class: 'btn', 'data-f': 'rotfull', onclick: () => { d.sel.range = null; render('rotfull'); } }, d.sel.fight < 0 ? 'Whole log' : 'Whole fight')),
    h('div', { class: 'body' }, body,
      !!all?.length && h('p', { class: 'dim pad' }, `Drag across it to zoom in${all.length > 1 ? ', click a player to see their spells' : ''}. Stripes: 4 s or more without an attack spell, not counting time when most of the team was not hitting. Runes, healing and support spells are not shown, and casts out of your screen are not in the chat, so a gap is not always a pause.`)));
}
/** Room for the names left of the rotation and of the chart under it, so that both share one time axis. */
const gutter = (width: number) => (width < 560 ? 84 : 190);
let pointChart: (t: number | null) => void = () => {};
function pointRotation(t: number | null) {
  const line = $('.rot .now'), [lo, hi] = bounds(data!);
  if (!line) return;
  line.hidden = t === null;
  if (t !== null) line.style.left = `${((t - lo) / (hi - lo + 1)) * 100}%`;
}
/** One time axis for the whole selection: a row for each spell of the chosen player, then a row for each player. */
function paintRotation(d: Data) {
  const box = $('.rot'), all = box && rotations(d);
  if (!all) return;
  const [lo, hi] = bounds(d), len = hi - lo + 1, width = box.clientWidth || 1200, left = gutter(width), perSec = (width - left - R) / len;
  const at = (t: number) => `${(((t - lo) / len) * 100).toFixed(3)}%`;
  const tipped = <T extends HTMLElement>(el: T, make: () => Node[]) => { tips.set(el, make); return el; };
  const line = (text: string, dim = false) => h('div', { class: dim ? 'dim' : undefined }, text);
  const about = (c: Said) => () => [h('b', {}, spellName(c.words)), line(clock(c.t), true), line(c.hits ? `${fmt(c.n)} damage, ${plural(c.hits, 'hit')}` : 'No hit matched')];
  const mark = (c: Said, tint: string, secs: number) => tipped(h('i', { class: `cast${c.hits ? '' : ' missed'}`, style: `left:${at(c.t)};width:${Math.max(2, perSec * secs - 1).toFixed(1)}px;background:${tint}` }), about(c));

  const { who, list } = spellData(d), mine = all.find(r => r.id === who);
  const order = bySpell(list, d.spell).rows.map(r => r.words); // the same order and colours as the chart
  for (const c of mine?.said ?? []) if (!order.includes(c.words)) order.push(c.words);
  const spells = !mine ? [] : order.flatMap((words, k) => {
    const said = mine.said.filter(c => c.words === words);
    if (words === null || !said.length) return [];
    const icon = spellIcon(words), tint = spellColor(words, k);
    const steps = said.slice(1).map((c, i) => c.t - said[i].t).sort((a, b) => a - b), room = (steps[Math.floor(steps.length / 10)] ?? len) * perSec;
    const size = icon ? [22, 14].find(x => x <= room + 1) : undefined; // icons when they fit side by side, else marks
    return [h('div', { class: 'lane spell' },
      h('span', { class: 'lab', style: `border-color:${tint}`, title: spellName(words) }, icon && h('img', { src: icon, alt: '', width: 18, height: 18 }), h('span', {}, spellName(words))),
      h('div', { class: 'track', role: 'img', 'aria-label': `${spellName(words)}: ${plural(said.length, 'cast')}, ${said.slice(0, 40).map(c => clock(c.t)).join(', ')}` },
        ...said.map(c => size
          ? tipped(h('img', { src: icon!, alt: '', width: size, height: size, class: `cast icon${c.hits ? '' : ' missed'}`, style: `left:${at(c.t + 0.5)}`, draggable: 'false' }), about(c))
          : mark(c, tint, 1))))];
  });
  const gaps = (mine?.gaps ?? []).map(g => tipped(h('span', { class: 'gap', style: `left:${at(g.from + 1)};width:${(((g.to - g.from - 1) / len) * 100).toFixed(3)}%` }, (g.to - g.from - 1) * perSec > 26 ? `${g.secs} s` : ''), () => [
    h('b', {}, `No attack spell for ${g.secs} s`), line(`${clock(g.from)}–${clock(g.to)}`, true),
    ...(g.secs < g.to - g.from ? [line('Without the time when most of the team was not hitting', true)] : []),
    ...(g.hits ? [line(`${plural(g.hits, 'hit')} without a spell: ${fmt(g.n)}`)] : []),
  ]));
  const team = all.length < 2 ? [] : all.map(r => h('div', { class: 'lane', 'data-who': r.id },
    h('button', { class: 'lab', 'aria-pressed': String(r.id === who), 'data-f': `rot${r.id}`, title: paceText(r), style: `border-color:${color(r.id)}`, onclick: () => { d.spellWho = r.id; render(); } }, h('span', {}, name(r.id))),
    h('div', { class: 'track', role: 'img', 'aria-label': `${name(r.id)}: ${paceText(r)}` }, ...r.said.map(c => mark(c, color(r.id), 2)))));
  const axis = ticks(lo, hi, perSec), band = h('span', { class: 'band', hidden: true }), over = h('div', { class: 'over', 'aria-hidden': 'true' }, ...axis.map(t => h('span', { class: 'line', style: `left:${at(t)}` })), ...phaseCuts().filter(t => t > lo && t <= hi).map(t => h('span', { class: 'phase', style: `left:${at(t)}` })), band, h('span', { class: 'now', hidden: true }));
  box.style.setProperty('--left', `${left}px`);
  box.replaceChildren(over,
    h('div', { class: 'ticks', 'aria-hidden': 'true' }, ...axis.filter(t => (t - lo) * perSec < width - left - R - 50).map(t => h('span', { style: `left:${at(t)}` }, clock(t)))),
    h('div', { class: 'spells' }, h('div', { class: 'gaps' }, ...gaps), ...spells),
    ...(team.length ? [h('div', { class: 'team' }, ...team)] : []));

  // Drag to zoom, as on the chart; a click on a player's row picks that player.
  let from: number | null = null;
  const time = (e: PointerEvent) => Math.max(lo, Math.min(hi, lo + Math.floor((e.clientX - box.getBoundingClientRect().left - left) / perSec)));
  const stop = () => { from = null; band.hidden = true; pointRotation(null); pointChart(null); };
  box.onpointerdown = e => { if (!e.button && !(e.target as Element).closest('.lab')) from = time(e); };
  box.onpointermove = e => {
    const t = time(e);
    pointRotation(t); pointChart(t);
    if (from === null || from === t) { band.hidden = true; return; }
    if (!box.hasPointerCapture(e.pointerId)) box.setPointerCapture(e.pointerId);
    band.hidden = false; band.style.left = at(Math.min(from, t)); band.style.width = `${((Math.abs(t - from) + 1) / len) * 100}%`;
  };
  box.onpointerup = e => {
    const f = from, t = time(e), row = (e.target as Element).closest<HTMLElement>('[data-who]');
    if (f === null) return;
    stop();
    if (f !== t) { d.sel.range = [Math.min(f, t), Math.max(f, t)]; render(''); }
    else if (row) { d.spellWho = row.dataset.who!; render(''); }
  };
  box.onpointercancel = stop;
  box.onpointerleave = () => { if (from === null) stop(); };
}

/* ---------- compare ---------- */
const MEASURES: Record<Measure, [string, string]> = { dmg: ['Damage', 'DPS'], heal: ['Healing', 'HPS'], taken: ['Taken', 'a second'] };
/** Both fights, or null when there is only one. */
function compared(d: Data) {
  if (d.sel.fight < 0) return null;
  const other = d.cmp.log ? d.cmp.other : d;
  if (!other) return null;
  const fight = d.cmp.fight ?? (other === d ? earlier(d.fights, d.sel.fight) : sameBoss(other.fights, d.fights[d.sel.fight].boss)) ?? -1;
  if (!other.fights[fight] || (other === d && fight === d.sel.fight)) return null;
  return { other, fight, a: totals(d, d.sel.fight, d.excluded), b: totals(other, fight, d.excluded) };
}
/** Names in either log. Players who are only in the other log get the numbers after the ones in this log. */
function namer(d: Data, other: Opened) {
  const extra = playersByActivity(other.log, other.side).filter(id => id !== YOU && !d.alias.has(id));
  return (id: Id) => {
    if (id === YOU || d.log.names.has(id)) return name(id);
    const i = set.hidden ? extra.indexOf(id) : -1;
    return i < 0 ? other.log.names.get(id) ?? id : `Player ${d.alias.size + i + 1}`;
  };
}
function changeText(x: number | null): string {
  if (x === null) return '';
  const p = Math.round(100 * x);
  return p ? `${p > 0 ? '+' : '−'}${fmt(Math.abs(p))}%` : '0%';
}
function fightRows(c: NonNullable<ReturnType<typeof compared>>): [string, string, string, string][] {
  const { a, b } = c, rate = perSecond(a, b), out: [string, string, string, string][] = [];
  const row = (label: string, x: number | null, y: number | null, show = fmt) => { if (x !== null || y !== null) out.push([label, x === null ? '–' : show(x), y === null ? '–' : show(y), changeText(change(x, y))]); };
  if (rate) row('Time', a.secs, b.secs, span);
  for (const m of ['dmg', 'heal', 'taken'] as const) {
    const [label, unit] = MEASURES[m], long = m === 'taken' ? 'Damage taken' : label;
    row(long, a.total[m], b.total[m]);
    if (rate) row(m === 'taken' ? 'Taken a second' : unit, a.total[m] / a.secs, b.total[m] / b.secs);
  }
  row('Boss lost ≈ HP', a.bossLost, b.bossLost);
  return out;
}
function compareWins(d: Data): Node[] {
  const c = d.cmp, box = (title: string, head: (Node | false)[], ...kids: (Node | false)[]) => h('section', { class: 'win', 'aria-label': title }, h('div', { class: 'title' }, ...head), h('div', { class: 'body' }, ...kids));
  const head = [h('strong', {}, 'Compare two fights')];
  if (d.sel.fight < 0) return [box('Compare', head, h('p', { class: 'none' }, 'Pick one fight at the top of the page to compare it with another.'))];
  // The demo and a saved file have nothing to do with the logs kept in this browser.
  if (!c.items) { c.items = []; if (persist && !demo) void past.list().then(x => { c.items = x.filter(i => i.id !== past.fingerprint(d.raw) && i.id !== d.kept); if (data === d && d.tab === COMPARE_TAB && c.items.length) render(); }); }
  if (!c.log && d.fights.length < 2 && !c.items.length) return [box('Compare', head, h('p', { class: 'none' }, demo ? 'There is only one fight in this demo. The Bakragore one has two.' : 'There is only one fight here. Open a log with more fights, or open two logs one after the other: the ones under “Recent logs” can be compared too.'))];

  const result = compared(d), from = c.log ? c.other : d, label = (o: Opened, f: Fight) => `${f.hunt ? 'Hunt: ' : ''}${o === d ? name(f.boss) : o.log.names.get(f.boss) ?? f.boss} · ${clock(f.start).slice(0, 5)}${o.log.hasSeconds ? ` · ${span(f.secs)}` : ''} · ${short(f.damage)}`;
  const pickLog = async (id: string) => {
    c.log = id; c.other = null; c.fight = null;
    if (id) {
      const x = await past.read(id);
      if (c.log !== id) return; // another one was picked meanwhile
      if (x) c.other = { raw: x.text, ...open(parseLog(x.text)) }; else { c.log = ''; c.items = null; }
    }
    if (data === d) render('cmplog');
  };
  const when = (t: number) => new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const choose = h('div', { class: 'pick' },
    c.items.length > 0 && h('label', {}, 'From ', h('select', { 'data-f': 'cmplog', onchange: (e: Event) => void pickLog((e.target as HTMLSelectElement).value) },
      h('option', { value: '' }, 'this log'), ...c.items.map(i => h('option', { value: i.id, selected: i.id === c.log }, `${i.title} · opened ${when(i.at)}`)))),
    from && h('label', {}, 'Compare with ', h('select', { 'data-f': 'cmpfight', onchange: (e: Event) => { c.fight = +(e.target as HTMLSelectElement).value; render(); } },
      !result && h('option', { value: -1, selected: true }, 'pick a fight'),
      ...from.fights.map((f, i) => (from === d && i === d.sel.fight ? false : h('option', { value: i, selected: i === result?.fight }, label(from, f)))).reverse())));
  if (!result) return [box('Compare', head, choose, h('p', { class: 'none' }, c.log && !from ? 'Opening…' : 'No earlier fight against the same boss in this log. Pick another fight to compare with.'))];

  const { a, b, other } = result, who = namer(d, other), rate = perSecond(a, b);
  const table = (first: string, rows: [Node | string, string, string, string][]) => h('table', { class: 'cmp' },
    h('thead', {}, h('tr', {}, ...[first, 'This fight', 'Other fight', 'Change'].map(x => h('th', { scope: 'col' }, x)))),
    h('tbody', {}, ...rows.map(([x, ...r]) => h('tr', {}, h('th', { scope: 'row' }, x), ...r.map(y => h('td', {}, y))))));
  const seg = h('span', { class: 'seg', role: 'group', 'aria-label': 'What to compare' }, ...(Object.keys(MEASURES) as Measure[]).map(m =>
    h('button', { 'aria-pressed': String(c.measure === m), 'data-f': `cmp${m}`, onclick: () => { c.measure = m; render(); } }, MEASURES[m][0])));
  const show = (n: number | null) => (n === null ? '–' : fmt(n)), list = lines(a, b, c.measure);
  return [
    box('Compare', head, choose, table('', fightRows(result)),
      a.boss !== b.boss && h('p', { class: 'dim pad' }, `These are different ${a.bossLost === null && b.bossLost === null ? 'creatures' : 'bosses'}, so the numbers may say little.`),
      !rate && h('p', { class: 'dim pad' }, 'One of the logs has no seconds, so totals are compared and not values per second.'),
      h('p', { class: 'dim pad' }, `Whole fights are compared${d.sel.range ? ', not the range picked on the timeline' : ''}. The change is from the other fight to this one.${a.bossLost === null && b.bossLost === null ? '' : ' Boss HP is a lower bound.'}`)),
    box('Players', [seg, h('span', { class: 'sum' }, h('small', {}, rate ? MEASURES[c.measure][1] : 'totals'))],
      list.length ? table('Player', list.map(r => [h('span', { style: `color:${d.side.get(r.id) ? color(r.id) : GREY}` }, who(r.id)), show(r.a), show(r.b), r.a === null ? 'only in the other' : r.b === null ? 'only in this' : changeText(r.change)]))
        : h('p', { class: 'none' }, 'Nothing in either fight.'),
      other !== d && h('p', { class: 'dim pad' }, '“You” is whoever recorded each log.')),
  ];
}
const compareTitle = (d: Data, r: NonNullable<ReturnType<typeof compared>>) =>
  [[d, d.sel.fight] as const, [r.other, r.fight] as const].map(([o, i]) => { const f = o.fights[i]; return `${f.hunt ? 'Hunt: ' : ''}${o.log.names.get(f.boss) ?? f.boss} ${clock(f.start).slice(0, 5)}`; }).join(' vs ');
function compareText(d: Data): string | null {
  const r = compared(d);
  if (!r) return null;
  const who = namer(d, r.other);
  const [label, unit] = MEASURES[d.cmp.measure], show = (n: number | null) => (n === null ? 'not there' : fmt(n));
  const pair = (x: string, y: string, z: string) => `${x} vs ${y}${z && ` (${z})`}`;
  return [compareTitle(d, r), '',
    ...fightRows(r).map(([k, x, y, z]) => `${k}: ${pair(x, y, z)}`), '', `${label}${perSecond(r.a, r.b) ? `, ${unit}` : ''}:`,
    ...lines(r.a, r.b, d.cmp.measure).map(x => `${who(x.id)}: ${pair(show(x.a), show(x.b), changeText(x.change))}`)].join('\n');
}

/* ---------- debuffs and charms ---------- */
/** Everything the two windows and the exports show. */
function effectData(d: Data) {
  const hits: HpEvent[] = [], mine: HpEvent[] = [];
  // The "boss" stays in: in a normal hunt it is only the creature that took the most damage, and that one can have a charm.
  tally(view.ev, 'dmg', { ...context(d), target: 'all' }, (who, e) => { hits.push(e); if (who === YOU) mine.push(e); });
  const players = charmHits(hits), casters = players.filter(p => p.charms.length);
  const who = casters.find(p => p.id === d.charmWho) ?? casters[0];
  const f = d.fights[d.sel.fight], range = d.sel.range ?? (f ? [f.start, f.end] : [-Infinity, Infinity]);
  const procs = procCounts(d.log.procs.filter(p => p.t >= range[0] && p.t <= range[1]).map(p => p.name));
  const blows: Blows = set.blows ?? DEFAULT_BLOWS;
  const blown = critsBy(mine).filter(c => c.low.hits || c.savage.hits);
  return {
    deb: debuffs(view.ev.map(x => x.e), d.side, d.takes, d.excluded), casters, who, procs, blows, blown,
    onslaught: players.filter(p => p.onslaught.hits).sort((a, b) => b.onslaught.n - a.onslaught.n),
  };
}
const about = (n: number) => `≈ ${fmt(n)}`;
/** Both ends of an estimate, or one number when they are the same. */
const range = ([lo, hi]: [number, number]) => (fmt(lo) === fmt(hi) ? about(lo) : `${about(lo)} to ${fmt(hi)}`);
const every = (d: Data, n: number) => (d.log.hasSeconds && n > 1 ? `, every ${fmt(view.secs / n)} s on average` : '');

/** The view as labels and values, for copying and the image card. */
function effectList(d: Data) {
  const { deb, who, procs, onslaught, blows, blown } = effectData(d), { expose, reductions, shield } = deb;
  const debuff: string[][] = [], charm: string[][] = [];
  if (expose.share.hits) debuff.push(['Expose Weakness: damage under it', pct(expose.share.n, deb.dealt)], [`Added by it (estimate, creatures take ${d.takes}%)`, range(expose.added)]);
  for (const r of reductions) {
    if (r.share.hits) debuff.push([`${r.source}: damage taken reduced`, pct(r.share.n, deb.taken)], [`${r.source} prevented (estimate)`, about(r.prevented)]);
    if (r.own.hits) debuff.push([`${r.source} on your team (estimate)`, about(r.lowered)]);
  }
  if (shield.players.hits) debuff.push(['Shield spell, hits on players', `${fmt(shield.players.hits)}×, ${fmt(shield.players.n)}`]);
  if (shield.creatures.hits) debuff.push(['Shield spell, hits on creatures', `${fmt(shield.creatures.hits)}×, ${fmt(shield.creatures.n)}`]);
  for (const c of who?.charms ?? []) charm.push([`${name(who!.id)}: ${c.name}`, `${fmt(c.n)} (${pct(c.n, who!.total)}), ${fmt(c.hits)}×`]);
  for (const p of procs) charm.push([p.name, `${fmt(p.n)}×${every(d, p.n)}`]);
  for (const p of onslaught) charm.push([`Onslaught, ${name(p.id)}`, `${fmt(p.onslaught.n)}, ${fmt(p.onslaught.hits)}×`]);
  for (const c of blown) {
    if (c.low.hits) charm.push([`Low Blow on ${name(c.id)} added (estimate)`, about(lowAdded(c, blows))]);
    if (c.savage.hits) charm.push([`Savage Blow on ${name(c.id)} added (estimate)`, range(savageAdded(c, blows))]);
  }
  const f = d.fights[d.sel.fight], [lo, hi] = bounds(d);
  const blocks = [{ head: 'Debuffs', rows: debuff.length ? debuff : [['No debuffs', '']] }, { head: 'Charms and procs', rows: charm.length ? charm : [['None seen', '']] }];
  return { title: `${f ? fightName(f) : 'Whole log'}, ${clock(lo)}–${clock(hi)}`, blocks };
}

function numberField(label: string, f: string, value: number, min: number, max: number, use: (v: number) => void) {
  return h('label', {}, `${label} `, h('input', { type: 'number', class: 'num', min, max, value, 'data-f': f, onchange: (e: Event) => {
    const v = parseFloat((e.target as HTMLInputElement).value);
    use(Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : value);
    render();
  } }), ' %');
}

function effectWins(d: Data): Node[] {
  const { deb, casters, who, procs, onslaught, blows, blown } = effectData(d), { expose, reductions, shield } = deb;
  const box = (title: string, ...kids: (Node | false)[]) => h('section', { class: 'win', 'aria-label': title }, h('div', { class: 'title' }, h('strong', {}, title)), h('div', { class: 'body' }, ...kids));
  const fact = (text: string) => h('p', { class: 'facts' }, text), note = (text: string) => h('p', { class: 'dim pad' }, text);
  const shareBar = (label: string, n: number, total: number, tint: string) => h('div', { class: 'bar', style: `--c:${tint};--w:${(total ? (100 * n) / total : 0).toFixed(2)}%` },
    h('span', { class: 'who' }, label), h('span', { class: 'val' }, pct(n, total), h('small', {}, ` (${fmt(n)} of ${fmt(total)})`)));

  const left: Node[] = [];
  if (expose.share.hits) left.push(
    h('h3', {}, 'Expose Weakness'),
    shareBar('Team damage under it', expose.share.n, deb.dealt, PALETTE[0]),
    fact(`${plural(expose.share.hits, 'hit')}. It added ${range(expose.added)} damage (estimate).`),
    h('p', { class: 'facts' }, numberField('Creatures take', 'takes', d.takes, 1, 300, v => { d.takes = v; }), ' damage'),
    note(`The log does not say if the pierce was ${EXPOSE_POINTS[0]}% or ${EXPOSE_POINTS[1]}%, so this is a range. Nor does it say how sensitive a creature is: ${d.takes}% becomes ${[...new Set(EXPOSE_POINTS.map(p => `${exposed(d.takes, p)}%`))].join(' to ')}. The gain is larger on resistant creatures. Charm damage gets none.`),
    h('h3', {}, 'Share of damage under it, by creature'),
    ...expose.creatures.map(c => shareBar(name(c.id), c.n, c.total, CREATURE)));
  for (const r of reductions) {
    left.push(h('h3', {}, r.source));
    if (r.share.hits) left.push(
      shareBar('Damage taken that was reduced', r.share.n, deb.taken, PALETTE[2]),
      fact(`${plural(r.share.hits, 'hit')}. It prevented ${about(r.prevented)} damage (estimate, from the percent in the log).`));
    if (r.own.hits) left.push(fact(`On your team: its damage was lowered by about ${fmt(r.lowered)} (${plural(r.own.hits, 'hit')}).`));
  }
  if (shield.players.hits || shield.creatures.hits) left.push(h('h3', {}, 'Shield spell'),
    ...([['players', shield.players], ['creatures', shield.creatures]] as const).filter(([, s]) => s.hits)
      .map(([on, s]) => fact(`On ${on}: ${plural(s.hits, 'hit')}, ${fmt(s.n)} damage came through under it.`)));
  if (!left.length) left.push(h('p', { class: 'none' }, 'No debuffs in the selected range.'));

  const right: Node[] = [h('h3', {}, 'Charms seen in the log')];
  if (!who) { if (!blown.length) right.push(h('p', { class: 'none' }, 'No charms in the selected range.')); }
  else {
    const scale = { total: who.total, rows: who.charms };
    right.push(h('p', { class: 'facts' }, h('label', {}, 'Player ', h('select', { 'data-f': 'charmwho', onchange: (e: Event) => { d.charmWho = (e.target as HTMLSelectElement).value; render(); } },
      ...casters.map(p => h('option', { value: p.id, selected: p.id === who.id }, name(p.id)))))),
      ...who.charms.map(c => bar(c, scale, { label: c.name, color: color(who.id), note: `${fmt(c.hits)}×, average ${fmt(c.n / c.hits)}` })));
  }
  if (procs.length) right.push(h('h3', {}, `Procs of ${name(YOU)}`),
    h('ul', { class: 'tags' }, ...procs.map(p => h('li', {}, h('span', {}, p.name), h('b', {}, `${fmt(p.n)}×${every(d, p.n)}`)))));
  if (onslaught.length) {
    const scale = { total: onslaught.reduce((s, p) => s + p.onslaught.n, 0), rows: onslaught.map(p => p.onslaught) };
    right.push(h('h3', {}, 'Onslaught hits'), ...onslaught.map(p => bar(p.onslaught, scale, { label: name(p.id), color: color(p.id), note: `${fmt(p.onslaught.hits)}×` })));
  }
  if (blown.length) {
    const set_ = (next: Partial<Blows>) => { set.blows = { ...blows, ...next }; save(); }, savage = blown.some(c => c.savage.hits);
    right.push(h('h3', {}, `Low Blow and Savage Blow of ${name(YOU)}`),
      ...blown.flatMap(c => {
        const chance = (n: number) => `${((100 * n) / c.hits).toFixed(1)}%`;
        return [
          c.low.hits && fact(`${name(c.id)}: Low Blow caused ${fmt(c.low.hits)} of ${plural(c.crits, 'critical hit')} and added ${about(lowAdded(c, blows))} damage (estimate). Critical chance ${chance(c.crits)}, without the charm ${chance(c.crits - c.low.hits)}.`),
          c.savage.hits && fact(`${name(c.id)}: Savage Blow made ${plural(c.savage.hits, 'critical hit')} stronger and added ${range(savageAdded(c, blows))} damage (estimate).${c.strength ? ` An average critical hit did ${Math.round(100 * c.strength)}% of a normal one.` : ''}`),
        ].filter(x => x !== 0);
      }),
      h('p', { class: 'facts own' },
        numberField('Critical extra damage without the charm', 'extra', blows.extra, 1, 1000, v => set_({ extra: v })),
        savage && h('label', {}, 'Savage Blow ', h('select', { 'data-f': 'savage', onchange: (e: Event) => { set_({ savage: +(e.target as HTMLSelectElement).value as Blows['savage'] }); render(); } },
          ...[0, 1, 2, 3].map(l => h('option', { value: l, selected: l === blows.savage }, l ? `level ${l}` : 'level not known'))))),
      ...(savage ? [note(`With +${blows.extra}%, a critical hit under Savage Blow should do ${SAVAGE_POINTS.map((p, i) => `${100 + blows.extra + p}% (level ${i + 1})`).join(', ')} of a normal hit. The log does not say the level.`)] : []));
  }
  return [box('Debuffs', ...left), box('Charms and procs', ...right)];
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
      view.boss && h('span', { class: 'bosshp', title: 'Damage the boss took minus what it healed, over the whole fight, counting the end as its death. A lower bound: the real number is higher if the boss lived.' }, `${name(view.boss.id)} lost ≈ ${short(view.boss.max)} HP`),
      h('span', { class: 'grow' }),
      field('From', lo, t => range(t, hi)), field('To', hi, t => range(lo, t)),
      h('button', { class: 'btn', 'data-f': 'full', disabled: !d.sel.range, onclick: () => { d.sel.range = null; render('chart'); } }, d.sel.fight < 0 ? 'Whole log' : 'Whole fight')),
    ...phaseRow(d),
    h('div', { class: 'chart' }),
    h('p', { class: 'dim pad' }, 'Drag across the chart to count only that part.', view.phases.length > 0 && ` ${PHASE_NOTE}`));
}
const PHASE_NOTE = 'Phases are an estimate: they are not in the log, but worked out from which creature the team hits.';
/** A button for each phase. It selects the phase as a drag would; pressed again, it goes back to the whole fight. */
function phaseRow(d: Data): Node[] {
  const { phases } = view, title = (p: Phase) => (p.kind === 'boss' ? p.foes.map(id => name(id)) : []), brief = shortNames(phases.flatMap(title));
  if (!phases.length) return [];
  return [h('div', { class: 'phases', role: 'group', 'aria-label': 'Phases' }, h('span', { class: 'dim', title: PHASE_NOTE }, '≈ Phases'), ...phases.map((p, i) => {
    const on = d.sel.range?.[0] === p.from && d.sel.range[1] === p.to;
    const text = p.kind === 'boss' ? title(p).map(n => brief.get(n)).join(' + ') : p.kind === 'adds' ? 'Adds' : 'Break';
    return h('button', {
      'aria-pressed': String(on), 'data-f': `phase${i}`,
      title: [`${clock(p.from)}–${clock(p.to)}`, p.foes.length ? `Mostly hit: ${p.foes.map(id => name(id)).join(', ')}` : 'The team hit nothing', p.healed && 'Starts with a heal to full', on && 'Press again for the whole fight'].filter(Boolean).join('\n'),
      onclick: () => { d.sel.range = on ? null : [p.from, p.to]; render(); },
    }, text, h('small', {}, ` ${span(p.to - p.from + 1)}`));
  }))];
}
/** Where a new phase begins. */
const phaseCuts = () => view.phases.slice(1).map(p => p.from);
function paintTimeline(d: Data) {
  const box = $('.chart');
  pointChart = () => {};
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
    const left = $('.rot') ? gutter(box.clientWidth) : undefined;
    pointChart = drawTimeline(box, { lo, hi, unit: 'DPS', fine: true, layers, hp, hpName, boss, cuts: phaseCuts(), left, onHover: pointRotation }, select);
    return;
  }
  const metric = d.tab === STEAL_TAB ? 'steal' : d.chart;
  const t = tally(metric === 'steal' ? stealData(d).ev : view.ev, metric, context(d), (id, e) => { const a = hits.get(id); if (a) a.push(e); else hits.set(id, [e]); });
  // The same player always sits at the same height of the stack; hits without a source go on top.
  const place = (id: Id | null) => (id === null ? Infinity : d.players.indexOf(id)), order = [...t.rows].sort((a, b) => place(a.id) - place(b.id));
  drawTimeline(box, {
    lo, hi, unit: METRICS[metric].unit, fine: d.log.hasSeconds,
    layers: order.map(r => ({ name: name(r.id, metric), color: color(r.id), events: hits.get(r.id)! })),
    hp, hpName, boss, cuts: phaseCuts(),
  }, select);
}

function tabs(d: Data) {
  const b = (i: number, text: string) => h('button', { 'aria-pressed': String(d.tab === i), 'data-f': `tab${i}`, onclick: () => { d.tab = i; render(); scrollTo(0, 0); } }, text);
  return h('nav', { class: 'tabs', 'aria-label': 'View' }, b(0, METRICS[d.wins[0].metric].name), b(1, METRICS[d.wins[1].metric].name), b(2, 'Timeline'), b(STEAL_TAB, 'Lifesteal'), b(SPELL_TAB, 'Spells'), b(COMPARE_TAB, 'Compare'), b(EFFECT_TAB, 'Effects'));
}
/** The same choice on a wide screen. */
function views(d: Data) {
  const n = steals(view.ev, d.side).reduce((s, e) => s + e.n, 0);
  const b = (tab: number, pressed: boolean, f: string, ...text: (string | Node | false)[]) =>
    h('button', { 'aria-pressed': String(pressed), 'data-f': f, onclick: () => { d.tab = tab; render(); } }, ...text);
  return h('nav', { class: 'views', 'aria-label': 'View' }, b(0, d.tab < STEAL_TAB, 'vmain', 'Damage and healing'), b(STEAL_TAB, d.tab === STEAL_TAB, 'vsteal', METRICS.steal.name, n > 0 && h('small', {}, ` ${short(n)}`)),
    b(SPELL_TAB, d.tab === SPELL_TAB, 'vspell', 'Damage by spell'), b(COMPARE_TAB, d.tab === COMPARE_TAB, 'vcompare', 'Compare'),
    b(EFFECT_TAB, d.tab === EFFECT_TAB, 'veffect', 'Debuffs and charms'));
}
function footer(d: Data) {
  const odd = d.log.odd.length, text = `${plural(d.log.lines, 'line')}, ${fmt(odd)} with hitpoints not recognised`;
  const room = d.log.room;
  return h('footer', {},
    odd && !set.hidden ? h('details', {}, h('summary', {}, text), h('pre', {}, d.log.odd.slice(0, 50).join('\n'))) : h('span', {}, text),
    ...(room.length ? [h('span', { title: 'Bakragore, Vemiath, Chagorz: the room blows up the summons every 90 seconds. Nobody did that damage.' },
      `Not counted: ${fmt(room.reduce((s, e) => s + e.n, 0))} damage to summons by the room (${room.length}×)`)] : []),
    h('label', { title: 'This many seconds without a hit end a fight' }, 'Gap between fights ', h('input', { type: 'number', min: 5, max: 60, value: set.gap, 'data-f': 'gap', onchange: (e: Event) => {
      set.gap = Math.max(5, Math.min(60, Math.round(+(e.target as HTMLInputElement).value) || 10)); save(); reanalyse(d); render();
    } }), ' s'),
    !set.hidden && h('label', {}, 'Log recorded by ', h('input', { value: set.owner, placeholder: 'Your character', maxlength: 40, 'data-f': 'owner', onchange: (e: Event) => { set.owner = (e.target as HTMLInputElement).value.trim(); save(); render(); } })),
    sourceLink());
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
app.addEventListener('pointermove', e => { const x = tips.get(e.target as Element); if (x) { tip.replaceChildren(...x()); placeTip(tip, e.clientX, e.clientY); } });
app.addEventListener('pointerdown', e => { const x = tips.get(e.target as Element); if (x) { tip.replaceChildren(...x()); placeTip(tip, e.clientX, e.clientY); } });
app.addEventListener('pointerout', e => { if (inWins(e)) tip.hidden = true; });
app.addEventListener('focusin', e => {
  const el = barOf(e);
  if (!el?.matches(':focus-visible')) { tip.hidden = true; return; }
  const r = el.getBoundingClientRect();
  barTip(el, r.left + 40, r.bottom);
});

/* ---------- sharing ---------- */
const targetNote = (d: Data) =>
  d.target === 'all' ? '' : d.target === 'boss' ? '(boss)' : d.target === 'rest' ? '(without the boss)' : `(${name(d.target.id)})`;
/** What one of the two windows shows: everyone, one player, or a player's worst 10 seconds. */
function winSection(d: Data, i: 0 | 1): Section {
  const w = d.wins[i], t = view.tallies[i], m = METRICS[w.metric], secs = d.log.hasSeconds ? view.secs : null;
  const note = w.metric === 'dmg' && d.target !== 'all' ? ` ${targetNote(d)}` : '';
  const heals = ['heal', 'healrec', 'cheal'].includes(w.metric);
  if (!w.open) return { heals, head: m.name + note, unit: m.unit, secs, total: t.total, rows: t.rows.map(r => ({ name: name(r.id, w.metric), n: r.n })) };
  const id = w.open.id, who = name(id, w.metric);
  if (w.worst && id !== null) {
    const by = new Map<Id | null, number>();
    for (const { e } of worstMoment(d.log, id, view.ev)?.rows ?? []) if (e.k === 'd') by.set(e.by, (by.get(e.by) ?? 0) + e.n);
    const rows = [...by].map(([k, n]) => ({ name: name(k, 'taken'), n })).sort((a, b) => b.n - a.n);
    return { head: `${who}, damage in the worst 10 seconds`, unit: '', secs: null, total: rows.reduce((s, r) => s + r.n, 0), rows };
  }
  const r = t.rows.find(x => x.id === id), spells = w.metric === 'dmg' && d.casts.some(c => c.by === id);
  const rows = !r ? [] : spells ? spellRows(d, hitsOf(d, id)) : [...r.parts].map(([k, p]) => ({ name: name(k, w.metric), n: p.n })).sort((a, b) => b.n - a.n);
  return { heals, head: `${who}, ${m.name.toLowerCase()}${note}`, unit: m.unit, secs, total: r?.n ?? 0, rows };
}
const spellRows = (d: Data, hits: HpEvent[]) => bySpell(hits, d.spell).rows.map(r => ({ name: r.words === null ? 'No spell matched' : spellName(r.words), n: r.n }));
/** The view on screen for Discord and the image card. A view with nothing to show yet gives the two windows. */
function shot(d: Data): Shot {
  const secs = d.log.hasSeconds ? view.secs : null, note = targetNote(d) && ` ${targetNote(d)}`;
  const fight = (players = d.players) => summarise({ log: d.log, ctx: context(d), sel: d.sel, players, boss: view.boss }, name);
  if (d.tab === STEAL_TAB) {
    const { thief, thieves, fed } = stealData(d), healed = thieves.filter(x => thief === null || x.id === thief);
    const t = { unit: METRICS.steal.unit, secs, total: fed.total, heals: true };
    return { fight: { ...fight(), worst: null }, sections: [
      { ...t, head: METRICS.steal.name, rows: healed.map(x => ({ name: name(x.id), n: x.n })) },
      ...(fed.rows.length ? [{ ...t, head: 'From hits on', rows: fed.rows.map(r => ({ name: name(r.id, 'steal'), n: r.n })) }] : []),
    ] };
  }
  if (d.tab === SPELL_TAB && d.casts.length) {
    const { players, who, list } = spellData(d), pace = who !== null && rotations(d)?.find(x => x.id === who);
    return { fight: { ...fight(), worst: null }, sections: [
      { head: `Players with known spells${note}`, unit: 'DPS', secs, total: players.reduce((s, r) => s + r.n, 0), rows: players.map(r => ({ name: name(r.id), n: r.n })) },
      ...(who === null ? [] : [{ head: `${name(who)}, damage by spell${note}`, unit: 'DPS', secs, total: list.reduce((s, e) => s + e.n, 0), rows: spellRows(d, list), foot: pace ? paceText(pace) : '' }]),
    ] };
  }
  if (d.tab === EFFECT_TAB) return { listing: effectList(d) };
  const c = d.tab === COMPARE_TAB && compared(d);
  if (c) {
    const [label, unit] = MEASURES[d.cmp.measure], who = namer(d, c.other), show = (n: number | null) => (n === null ? '–' : fmt(n));
    return { versus: { title: compareTitle(d, c), totals: fightRows(c), head: perSecond(c.a, c.b) ? `${label}, ${unit}` : label,
      players: lines(c.a, c.b, d.cmp.measure).map(x => [who(x.id), show(x.a), show(x.b), changeText(x.change)]) } };
  }
  const both = [winSection(d, 0), winSection(d, 1)], low = d.wins.find(w => w.worst && w.open?.id)?.open?.id;
  return { fight: fight(low ? [low] : d.players), sections: both[0].head === both[1].head ? [both[0]] : both };
}
/** Runs `make` as if Hide names were on, so no name can slip through. */
function nameless<T>(make: () => T): T {
  const was = set.hidden;
  set.hidden = true;
  try { return make(); } finally { set.hidden = was; }
}
function report(d: Data) {
  const f = d.fights[d.sel.fight], [lo, hi] = bounds(d), off = [...d.excluded].filter(id => d.both.has(id));
  const note = targetNote(d), target = note && ` ${note}`;
  const out = [`${f ? fightName(f) : 'Whole log'}, ${clock(lo)}–${clock(hi)}`];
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
    s.rows.forEach((r, k) => out.push(`${k + 1}. ${r.words === null ? 'No spell matched' : spellName(r.words)}: ${fmt(r.n)} (${pct(r.n, s.total)}${r.words === null ? '' : `, ${plural(r.casts, 'cast')}${r.targets ? `, avg ${targetsText(r)}` : ''}`})`));
    const r = who !== null && rotations(d)?.find(x => x.id === who);
    if (r) out.push('', `Attack spells: ${paceText(r)}`);
    return out.join('\n');
  }
  if (d.tab === COMPARE_TAB) return compareText(d) ?? out.join('\n');
  if (d.tab === EFFECT_TAB) {
    for (const b of effectList(d).blocks) out.push('', `${b.head}:`, ...b.rows.map(([x, y]) => `${x}: ${y}`));
    return out.join('\n');
  }
  d.wins.forEach((w, i) => {
    const t = view.tallies[i];
    out.push('', `${METRICS[w.metric].name}${w.metric === 'dmg' ? target : ''}: ${fmt(t.total)}`);
    t.rows.forEach((r, k) => out.push(`${k + 1}. ${name(r.id, w.metric)}: ${fmt(r.n)} (${d.log.hasSeconds ? fmt(r.n / view.secs) + ', ' : ''}${pct(r.n, t.total)})`));
  });
  if (view.boss) out.push('', `${name(view.boss.id)} lost ≈ ${fmt(view.boss.max)} HP (lower bound)`);
  if (off.length) out.push('', `Left out: ${off.map(id => name(id)).join(', ')}`);
  return out.join('\n');
}
const flashing = new WeakMap<HTMLElement, { old: string; timer: number }>();
function flash(q: string, text: string) {
  const b = $(q), now = flashing.get(b), old = now?.old ?? b.textContent ?? '';
  clearTimeout(now?.timer);
  b.textContent = text;
  flashing.set(b, { old, timer: window.setTimeout(() => { b.textContent = old; flashing.delete(b); }, 1800) });
}
async function copy(button: string, text: string) {
  let ok = true;
  try { await navigator.clipboard.writeText(text); } catch { // not available in a file opened from disk in some browsers
    const a = h('textarea', { value: text });
    document.body.append(a); a.select(); ok = document.execCommand('copy'); a.remove();
  }
  flash(button, ok ? 'Copied' : 'Could not copy');
}
/** This same page with the log inside. With hidden names there are no real player names anywhere in the file. */
function standalone(d: Data): string {
  const rename = (id: Id) => (set.hidden && d.alias.get(id)?.toLowerCase()) || id;
  const keep = <T>(rows: Iterable<[Id, T]>) => Object.fromEntries([...rows].filter(([id]) => d.log.names.has(id)).map(([id, v]) => [rename(id), v]));
  const content: Preload = {
    log: set.hidden ? anonymiseLog(d.raw, d.alias) : d.raw,
    settings: { owner: set.hidden ? '' : set.owner, roles: keep(Object.entries(set.roles)), sides: keep(d.side), bosses: Object.fromEntries(d.fights.filter(f => (f.hunt ? HUNT : f.boss) !== f.usual).map(f => [f.auto, f.hunt ? HUNT : f.boss])), blows: set.blows, hidden: set.hidden, gap: set.gap, remember: false },
    excluded: [...d.excluded],
    casts: d.casts.flatMap(c => { const by = c.by === YOU || !set.hidden ? c.by : d.alias.get(c.by)?.toLowerCase(); return by ? [{ ...c, by }] : []; }),
  };
  const page = blank.cloneNode(true) as HTMLElement;
  page.querySelector('#demo')?.remove();
  page.querySelectorAll('[data-og]').forEach(m => m.remove()); // the link preview belongs to the public page only
  page.querySelector('#preload')!.textContent = JSON.stringify(content).replace(/</g, '\\u003c');
  return '<!doctype html>\n' + page.outerHTML;
}
function saveFile() {
  const d = data!, f = d.fights[d.sel.fight] ?? d.fights[latestFight(d.fights)];
  const slug = (f ? fightName(f) : 'tibia').toLowerCase().replace(/['’]/g, '').replace(/[^\p{L}\p{N}]+/gu, '-');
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
addEventListener('resize', () => { if (data && innerWidth !== width) { width = innerWidth; paintRotation(data); paintTimeline(data); } });

if (preload) {
  persist = false; // names and roles from someone else's file do not belong in this browser's settings
  set = preload.settings;
  load(preload.log, preload.excluded, preload.casts);
} else void showDemo();
