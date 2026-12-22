/**
 * The last logs a visitor opened, kept in this browser only (IndexedDB), packed with gzip.
 * Every function fails quietly: where storage is blocked the app simply has no history.
 */
import type { Cast } from './spells';

export interface HistoryItem { id: string; at: number; title: string; fights: number; lines: number }
interface Stored extends HistoryItem { gz: boolean; data: Blob | string; casts?: Cast[] } // casts: from a Local Chat, see spells.ts

export const KEEP = 10;
const DB = 'tibialogs', STORE = 'logs';

/** A short fingerprint of the text (cyrb53), so opening the same log twice gives one entry. */
export function fingerprint(text: string): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36) + '-' + text.length.toString(36);
}

const done = <T>(r: IDBRequest<T>) => new Promise<T>((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });

function open(): Promise<IDBDatabase> {
  const r = indexedDB.open(DB, 1);
  r.onupgradeneeded = () => { r.result.createObjectStore(STORE, { keyPath: 'id' }); };
  return done(r);
}
async function store(mode: IDBTransactionMode) { return (await open()).transaction(STORE, mode).objectStore(STORE); }

async function pack(text: string): Promise<{ gz: boolean; data: Blob | string }> {
  if (typeof CompressionStream === 'undefined') return { gz: false, data: text };
  return { gz: true, data: await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).blob() };
}
async function unpack(r: Stored): Promise<string> {
  if (!r.gz) return String(r.data);
  return new Response((r.data as Blob).stream().pipeThrough(new DecompressionStream('gzip'))).text();
}

export async function list(): Promise<HistoryItem[]> {
  try {
    const all = (await done((await store('readonly')).getAll())) as Stored[];
    return all.sort((x, y) => y.at - x.at).map(({ id, at, title, fights, lines }) => ({ id, at, title, fights, lines }));
  } catch { return []; }
}

// Writes run one after the other: two at the same time could finish in the wrong order and bring back old data.
let last: Promise<unknown> = Promise.resolve();
const inTurn = (job: () => Promise<void>): Promise<void> => {
  const p = last.then(job).catch(() => { /* no history, no harm */ });
  last = p;
  return p;
};

/** casts left out: keep the ones already stored for this log. An empty list removes them. */
export const remember = (text: string, about: { title: string; fights: number; lines: number }, casts?: Cast[]): Promise<void> =>
  inTurn(async () => {
    const id = fingerprint(text);
    casts ??= ((await done((await store('readonly')).get(id))) as Stored | undefined)?.casts;
    const rec: Stored = { id, at: Date.now(), ...about, ...(await pack(text)), casts };
    await done((await store('readwrite')).put(rec));
    for (const old of (await list()).slice(KEEP)) await done((await store('readwrite')).delete(old.id));
  });

export async function read(id: string): Promise<{ text: string; casts: Cast[] } | null> {
  try {
    const r = (await done((await store('readonly')).get(id))) as Stored | undefined;
    return r ? { text: await unpack(r), casts: r.casts ?? [] } : null;
  } catch { return null; }
}

export const forget = (id: string): Promise<void> => inTurn(async () => { await done((await store('readwrite')).delete(id)); });
export const clear = (): Promise<void> => inTurn(async () => { await done((await store('readwrite')).clear()); });
