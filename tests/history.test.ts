// Recent logs: a file that keeps growing is one entry. Made-up names only.
import 'fake-indexeddb/auto';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { clear, fingerprint, list, read, remember } from '../src/history';
import { mergeSaves } from '../src/saves';

beforeAll(() => { vi.stubGlobal('CompressionStream', undefined); }); // the simulated database cannot store a packed Blob
beforeEach(() => clear());

const line = (i: number, who = 'A dragon') => `20:00:${String(i).padStart(2, '0')} ${who} loses ${100 + i} hitpoints due to your attack.`;
const rows = (n: number, who?: string) => Array.from({ length: n }, (_, i) => line(i, who));
/** The file after `n` saves: the whole channel again each time, under a new date. */
const file = (n: number) => mergeSaves(Array.from({ length: n }, (_, k) =>
  [`Channel Server Log saved Tue Dec 22 21:${String(k).padStart(2, '0')}:00 2026`, ...rows(3 + k)].join('\n')).join('\n'));
const about = (lines: number) => ({ title: 'Dragon', fights: 1, lines });
const cast = { t: 72000, by: 'you', words: 'exori' };

describe('history', () => {
  it('keeps one entry for 12 growing saves', async () => {
    for (let n = 1; n <= 12; n++) await remember(file(n), about(n));
    expect(await list()).toHaveLength(1);
    expect((await read((await list())[0].id))!.text).toBe(file(12));
  });
  it('keeps the casts, and new casts win', async () => {
    await remember(file(1), about(1), [cast]);
    const id = (await remember(file(2), about(2)))!;
    expect((await read(id))!.casts).toEqual([cast]);
    const next = (await remember(file(3), about(3), [{ ...cast, words: 'exura' }]))!;
    expect((await read(next))!.casts.map(c => c.words)).toEqual(['exura']);
  });
  it('does not lose the longer log when an older save is opened again', async () => {
    const long = await remember(file(5), about(5), [cast]);
    expect(await remember(file(2), about(2))).toBe(long);
    expect(await list()).toHaveLength(1);
    expect((await read(long!))!).toEqual({ text: file(5), casts: [cast] });
  });
  it('keeps different logs apart', async () => {
    await remember(rows(4).join('\n'), about(4));
    await remember(rows(6, 'A demon').join('\n'), about(6));
    await remember([...rows(2), ...rows(5, 'A demon')].join('\n'), about(7)); // same start, then something else
    expect(await list()).toHaveLength(3);
  });
  it('opens and continues an entry from before the mark', async () => {
    const text = file(2), id = fingerprint(text);
    const db = await new Promise<IDBDatabase>(ok => { const r = indexedDB.open('tibialogs', 1); r.onsuccess = () => ok(r.result); r.onupgradeneeded = () => r.result.createObjectStore('logs', { keyPath: 'id' }); });
    await new Promise(ok => { const t = db.transaction('logs', 'readwrite'); t.objectStore('logs').put({ id, at: 1, ...about(2), gz: false, data: text }); t.oncomplete = ok; });
    expect((await read(id))!.text).toBe(text);
    await remember(file(4), about(4));
    expect((await list()).map(x => x.lines)).toEqual([4]);
  });
});
