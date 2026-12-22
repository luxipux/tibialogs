// Reads a Tibia Server Log. Pure: text in, events out.

export type Id = string;
export type Side = 'player' | 'creature';
export const YOU: Id = 'you';

export interface HpEvent {
  k: 'd' | 'h';
  to: Id;
  by: Id | null; // null: the log names no source
  n: number;
  crit: boolean;
  mana: boolean; // the damage went into mana, not hitpoints
  leech: boolean; // a heal without a source that follows the healed character's own hit
  tags: string[];
  from?: HpEvent; // a lifesteal heal: the hit on the line above, which it came from
  t: number; // seconds; days are added when the log crosses midnight
}

export interface ParsedLog {
  events: HpEvent[];
  names: Map<Id, string>;
  hints: Map<Id, Side>;
  common: Set<Id>; // written with "a" or "an": a kind of creature, while a boss has a name of its own
  starts: { boss: Id; t: number; at: number }[]; // at = number of events before the line
  room: HpEvent[]; // summons killed by the room itself, see ROOM; not in events
  potions: { name: string; left: number; t: number }[];
  procs: { name: string; t: number }[]; // "Momentum was triggered.", always about whoever recorded the log
  odd: string[]; // lines with hitpoints that no rule understood
  lines: number;
  hasSeconds: boolean;
}

const N = '(\\d[\\d,]*)';
const END = '\\.?(?: *\\((.+)\\)\\.?)?$'; // the dot stands before or after the tags
const STEAL = /^life ?steal$/i;
const LOSE = new RegExp(`^(.+?) loses? ${N} (hitpoints?|mana)(?: due to (.+?))?${END}`);
const GOT = new RegExp(`^(.+?) (?:was|were) healed(?: by (.+?))? for ${N} hitpoints?${END}`);
const SELF = new RegExp(`^(.+?) (?:heals?|healed) (?:him|her|it|your|them)sel(?:f|ves) for ${N} hitpoints?${END}`);
const GAVE = new RegExp(`^(.+?) (?:heals?|healed) (.+?) for ${N} hitpoints?${END}`);
const GAIN = new RegExp(`^(.+?) gain(?:s|ed)? ${N} hitpoints?${END}`);
const MANA = /^You gained [\d,]+ mana\.?$/;
const POTION = /^Using one of ([\d,]+) (.+?)\.\.\.$/;
const START = /^Your fight against (.+?) begins now\b/;
const XP = /^(.+?) gained [\d,]+ experience points?\.?$/;
const SAVED = /^\s*Channel Server Log saved \w{3} (\w{3} \d{1,2}) \d\d:\d\d:\d\d (\d{4})\s*$/; // see saves.ts
const PROC = /^(.+?) was triggered\.$/;

/**
 * In the rooms of Bakragore, Vemiath and Chagorz the mechanics blow up the summons every 90 seconds: "An elder bloodjaw loses 85547
 * hitpoints." Nobody did that damage. Other hits without a source are far smaller, about 3,400 at most in the logs seen so far.
 * Only creatures written with "a" or "an" count, so a boss never loses a part of its health here.
 */
const ROOM = 20000;

/** A creature heals itself with the damage of its own hit. The log marks these lines with (lifesteal). */
export const isSteal = (e: HpEvent) => e.k === 'h' && e.tags.some(t => STEAL.test(t));

/** "21:15:20" as "00:00:00": the way a line writes its time. '' for a line without one. */
const stampShape = (line: string) => (line.match(/^\s*(\d{1,2}:\d\d(?::\d\d)?)(?:\.\d+)?\s/)?.[1] ?? '').replace(/\d/g, '0');

const num = (s: string) => +s.replace(/,/g, '');

export function parseLog(text: string, onLine?: (line: string, known: boolean) => void): ParsedLog {
  const log: ParsedLog = {
    events: [], names: new Map(), hints: new Map(), common: new Set(), starts: [], room: [], potions: [], procs: [], odd: [], lines: 0, hasSeconds: true,
  };
  const hint = (id: Id, side: Side) => { if (log.hints.get(id) !== 'creature') log.hints.set(id, side); };
  const id = (raw: string): Id => {
    let s = raw.trim();
    if (/^you$/i.test(s)) { log.names.set(YOU, 'You'); hint(YOU, 'player'); return YOU; }
    const article = /^an? (?=\S)/i.test(s);
    if (article) s = s.replace(/^an? /i, '');
    const key = s.toLowerCase();
    if (article) { hint(key, 'creature'); log.common.add(key); }
    if (!log.names.has(key)) log.names.set(key, s[0].toUpperCase() + s.slice(1));
    return key;
  };
  const tagsOf = (s: string | undefined) => (s ? s.split(/,\s*/).filter(Boolean) : []);

  let day = 0, prev = -1, t = 0;
  let savedOn = '', seam = false, newDay = false; // seam: the next line starts another save
  // The last hit, for spotting life leech. One mana line may stand between the hit and the heal.
  interface Hit { by: Id; t: number; gap: number; e: HpEvent }
  let hit = null as Hit | null;

  // A selection copied from the game often starts in the middle of a line ("5:20 Captain Banner loses..."), and a file can start
  // with a title. Such lines before the first proper one are not counted, or they would spoil the time of the whole log.
  const rows = text.split(/\r?\n/).filter(l => l.trim()), shapes = rows.slice(0, 20).map(stampShape);
  const usual = shapes.slice(1).find(Boolean) ?? shapes[0] ?? '';
  let begun = !usual;

  for (const raw of rows) {
    log.lines++;
    const saved = raw.match(SAVED);
    if (saved) {
      const date = saved[1] + saved[2];
      seam = true;
      newDay ||= savedOn !== '' && savedOn !== date;
      savedOn = date;
      hit = null;
      onLine?.(raw, true);
      continue;
    }
    if (!begun) {
      begun = stampShape(raw) === usual;
      if (!begun) {
        if (/\bhitpoints?\b/.test(raw)) log.odd.push(raw.trim());
        onLine?.(raw, false);
        continue;
      }
    }
    const p = raw.match(/^\s*(?:(\d{1,2}):(\d\d)(?::(\d\d))?(?:\.\d+)?\s+)?(.*?)\s*$/)!;
    if (p[1] !== undefined) {
      const c = +p[1] * 3600 + +p[2] * 60 + (+p[3] || 0);
      if (p[3] === undefined) log.hasSeconds = false;
      if (prev >= 0 && (c < prev - 43200 || (seam && (newDay || c < prev)))) day++;
      seam = newDay = false;
      prev = c;
      t = c + day * 86400;
    } else if (prev < 0) log.hasSeconds = false;

    const s = p[4], last: Hit | null = hit;
    hit = null;
    let known = true, m: RegExpMatchArray | null;
    const add = (e: Partial<HpEvent> & Pick<HpEvent, 'k' | 'to' | 'by' | 'n'>) =>
      log.events.push({ crit: false, mana: false, leech: false, tags: [], t, ...e });

    if ((m = s.match(LOSE))) {
      const n = num(m[2]), cause = m[4] ?? '';
      if (n > 0 || cause) {
        const to = id(m[1]), mana = m[3] === 'mana';
        let by: Id | null = null, a: RegExpMatchArray | null;
        if (mana || /^(?:his|her) own\b/.test(cause)) hint(to, 'player');
        else if (/^its own\b/.test(cause)) hint(to, 'creature');
        if (/^(?:your|his|her|its|their) own\b/.test(cause)) by = to;
        else if (/^your\b/.test(cause)) by = id('you');
        else if ((a = cause.match(/\bby (.+)$/))) by = id(a[1]);
        else if (cause) by = id(cause);
        if (by === null && !cause && !mana && n >= ROOM && /^an? /i.test(m[1])) log.room.push({ k: 'd', to, by, n, crit: false, mana, leech: false, tags: tagsOf(m[5]), t });
        else add({ k: 'd', to, by, n, mana, crit: /\bcritical\b/.test(cause.replace(/\bby .*$/, '')), tags: tagsOf(m[5]) });
        if (by !== null) hit = { by, t, gap: 0, e: log.events.at(-1)! };
      }
    } else if ((m = s.match(GOT))) {
      const to = id(m[1]), by = m[2] ? id(m[2]) : null;
      add({ k: 'h', to, by, n: num(m[3]), tags: tagsOf(m[4]), leech: by === null && last !== null && last.by === to && last.t === t });
    } else if ((m = s.match(SELF))) {
      const me = id(m[1]);
      hint(me, / itself /.test(s) ? 'creature' : 'player');
      add({ k: 'h', to: me, by: me, n: num(m[2]), tags: tagsOf(m[3]) });
      const e = log.events.at(-1)!;
      if (isSteal(e) && last && last.gap === 0 && last.by === me && last.t === t && last.e.to !== me) e.from = last.e;
    } else if ((m = s.match(GAVE))) {
      add({ k: 'h', to: id(m[2]), by: id(m[1]), n: num(m[3]), tags: tagsOf(m[4]) });
    } else if ((m = s.match(GAIN))) {
      add({ k: 'h', to: id(m[1]), by: null, n: num(m[2]), tags: tagsOf(m[3]) });
    } else if (MANA.test(s)) {
      if (last?.by === YOU && last.gap === 0) hit = { ...last, gap: 1 };
    } else if ((m = s.match(POTION))) {
      log.potions.push({ name: m[2], left: num(m[1]), t });
    } else if ((m = s.match(START))) {
      const boss = id(m[1]);
      hint(boss, 'creature');
      log.starts.push({ boss, t, at: log.events.length });
    } else if ((m = s.match(XP))) {
      hint(id(m[1]), 'player');
    } else if ((m = s.match(PROC))) {
      log.procs.push({ name: m[1], t });
    } else {
      known = false;
      if (/\bhitpoints?\b|\bloses? [\d,]+ mana\b/.test(s)) log.odd.push(raw.trim());
    }
    onLine?.(raw, known);
  }
  return log;
}

export function decode(bytes: ArrayBuffer): string {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { return new TextDecoder('windows-1252').decode(bytes); }
}
