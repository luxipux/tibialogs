// @vitest-environment happy-dom
// The page itself: start screen, history and small interactions. Made-up names only.
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { clear, list, read } from '../src/history';

const LOG = ['20:00:01', '20:00:03', '20:00:05'].map(t => `${t} A dragon loses 100 hitpoints due to your attack.`).join('\n');
const CHAT = ['20:00:01', '20:00:03', '20:00:05'].map(t => `${t} Mnich Testowy [500]: exori gran mas pug`).join('\n');
const $ = <T extends HTMLElement>(q: string) => document.querySelector<T>(q)!;
const button = (text: string) => [...document.querySelectorAll('button')].find(b => b.textContent === text)!;
const drop = (text: string) => {
  const e = new Event('drop', { bubbles: true, cancelable: true });
  Object.assign(e, { dataTransfer: { files: [new File([text], 'x.txt', { type: 'text/plain' })] } });
  window.dispatchEvent(e);
};

beforeAll(async () => {
  vi.stubGlobal('CompressionStream', undefined); // the simulated database cannot store a packed Blob; the app then stores plain text
  document.body.innerHTML = readFileSync('index.html', 'utf8').match(/<body>([\s\S]*)<script type="module"/)![1];
  window.scrollTo = () => {};
  await import('../src/main'); // the demo is a placeholder here, so the page falls back to the start screen
  await vi.waitFor(() => expect($('#log')).toBeTruthy());
});
beforeEach(async () => {
  if (!$('#log')) button('Another log').click();
  await clear();
  localStorage.clear();
  $<HTMLTextAreaElement>('#log').value = ''; $<HTMLTextAreaElement>('#chat').value = '';
});

it('links to the source on the start screen and under the results', () => {
  const link = (q: string) => { const a = $<HTMLAnchorElement>(`${q} a.src`); return [a.textContent, a.href, a.target, a.rel]; };
  const right = ['Source on GitHub', 'https://github.com/luxipux/tibialogs', '_blank', 'noopener'];
  expect(link('.start')).toEqual(right);
  $<HTMLTextAreaElement>('#log').value = LOG;
  button('Show results').click();
  expect(link('footer')).toEqual(right);
});

describe('start screen', () => {
  it('keeps the casts in the history when log and chat are opened together', async () => {
    $<HTMLTextAreaElement>('#log').value = LOG; $<HTMLTextAreaElement>('#chat').value = CHAT;
    button('Show results').click();
    await vi.waitFor(async () => expect(await list()).toHaveLength(1));
    expect((await read((await list())[0].id))!.casts).toHaveLength(3);
  });
  it('keeps the log in the history when the chat does not fit', async () => {
    $<HTMLTextAreaElement>('#log').value = LOG; $<HTMLTextAreaElement>('#chat').value = 'hello';
    button('Show results').click();
    await vi.waitFor(async () => expect(await list()).toHaveLength(1));
  });
  it('does not wipe a pasted log when a wrong file is dropped', async () => {
    $<HTMLTextAreaElement>('#log').value = LOG;
    drop('nothing useful');
    await vi.waitFor(() => expect($('.err').textContent).toContain('No damage or healing lines'));
    expect($<HTMLTextAreaElement>('#log').value).toBe(LOG);
  });
  it('takes a dropped chat file as the chat', async () => {
    drop(CHAT);
    await vi.waitFor(() => expect($<HTMLTextAreaElement>('#chat').value).toBe(CHAT));
    $<HTMLTextAreaElement>('#log').value = LOG;
    drop(CHAT);
    await vi.waitFor(() => expect($('.wins').textContent).toContain('100% with a spell'));
  });
});

it('gives the copy button its own text back after two quick clicks', async () => {
  $<HTMLTextAreaElement>('#log').value = LOG;
  button('Show results').click();
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => {} } });
  vi.useFakeTimers();
  const b = $('[data-f=copy]');
  b.click(); await vi.advanceTimersByTimeAsync(900);
  expect(b.textContent).toBe('Copied');
  b.click(); await vi.advanceTimersByTimeAsync(4000);
  expect(b.textContent).toBe('Copy results');
  vi.useRealTimers();
});

describe('Copy for Discord', () => {
  let copied = '';
  const copy = async () => { copied = ''; $('[data-f=discord]').click(); await vi.waitFor(() => expect(copied).toBeTruthy()); return copied; };
  const pick = (q: string, value: string) => { const s = $<HTMLSelectElement>(q); s.value = value; s.dispatchEvent(new Event('change')); };
  const show = (log: string, chat = '') => { $<HTMLTextAreaElement>('#log').value = log; $<HTMLTextAreaElement>('#chat').value = chat; button('Show results').click(); };
  const HURT = `${LOG}\n20:00:06 You lose 70 hitpoints due to an attack by a dragon.\n20:00:07 A dragon loses 10 hitpoints due to an attack by Testowa Osoba.`;
  beforeEach(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t: string) => { copied = t; } } }));

  it('copies the two open windows', async () => {
    show(HURT);
    expect(await copy()).toMatch(/Damage done: 310[\s\S]*Healing done: 0/);
    pick('[data-f="0metric"]', 'taken'); pick('[data-f="1metric"]', 'ctaken');
    expect(await copy()).toMatch(/Damage taken: 70[\s\S]*Creatures: damage taken: 310/);
    expect(copied).not.toMatch(/Damage done|Healing done/);
  });
  it('copies a table once when both windows show the same', async () => {
    show(HURT);
    pick('[data-f="1metric"]', 'dmg');
    expect((await copy()).match(/Damage done/g)).toHaveLength(1);
  });
  it('copies an opened player, and their worst 10 seconds', async () => {
    show(HURT);
    pick('[data-f="1metric"]', 'taken');
    $('[data-f="0rowyou"]').click(); $('[data-f="1rowyou"]').click();
    expect(await copy()).toMatch(/, damage done: 300[^\n]*\n1\. \S*dragon 300[\s\S]*, damage taken: 70/i);
    $('[data-f="1worst"]').click();
    expect(await copy()).toContain(', damage in the worst 10 seconds: 70\n');
  });
  it('copies the spells, and the two windows when there is no chat', async () => {
    show(LOG, CHAT);
    await vi.waitFor(() => expect($('[data-f=vspell]')).toBeTruthy());
    $('[data-f=vspell]').click();
    expect(await copy()).toMatch(/, damage by spell: 300[\s\S]*3 casts/);
    expect($('.bar.spell .who').textContent).toContain('3 casts, 100 each, avg 1.0 target');
    button('Another log').click();
    show(LOG); $('[data-f=vspell]').click();
    expect(await copy()).toContain('Healing done: 0');
  });
  it('copies the comparison of two fights', async () => {
    show(`${LOG}\n${LOG.replaceAll('20:00', '20:30').replaceAll('100', '200')}`);
    $('[data-f=vcompare]').click();
    expect(await copy()).toMatch(/dragon 20:30 vs .*dragon 20:00/i);
    expect(copied).toMatch(/^Damage +600 +300 +\+100%$/m);
  });

  it('draws the same view on the image card, without names until they are ticked', async () => {
    const drawn: string[] = [];
    const g = { fillRect() {}, measureText: () => ({ width: 1 }), fillText: (x: string) => { drawn.push(x); } };
    const ctx = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(g as never);
    const card = () => { drawn.length = 0; $('[data-f=card]').click(); return drawn.join('\n'); };
    const close = () => $('dialog.card').remove();
    const TWO = `${HURT}\n${HURT.replaceAll('20:00', '20:30').replaceAll('100', '200')}`;
    show(TWO, CHAT);
    await vi.waitFor(() => expect($('[data-f=vspell]')).toBeTruthy());
    $('[data-f=vmain]').click();
    const NICK = /Testowa|Testowy/, seen: string[] = [];
    for (const [i, m] of [['0', 'taken'], ['1', 'ctaken']]) pick(`[data-f="${i}metric"]`, m);
    seen.push(card());
    expect(seen[0]).toMatch(/Damage taken · 70[\s\S]*Creatures: damage taken · 310/);
    close();
    $('[data-f="0rowyou"]').click(); seen.push(card()); close();
    $('[data-f="0worst"]').click(); seen.push(card()); close();
    expect(seen[2]).toContain('damage in the worst 10 seconds · 70');
    pick('[data-f="0metric"]', 'dmg'); seen.push(card());
    expect(seen[3]).toMatch(/Player \d/);
    const box = $<HTMLInputElement>('dialog.card input'); box.checked = true; drawn.length = 0; box.dispatchEvent(new Event('change'));
    expect(drawn.join()).toMatch(NICK);
    close();
    for (const v of ['vsteal', 'vspell', 'vcompare']) { if (v === 'vcompare') pick('select[aria-label=Fight]', '1'); $(`[data-f=${v}]`).click(); seen.push(card()); close(); }
    expect(seen[6]).toMatch(/20:30 vs .*20:00/);
    for (const x of seen) expect(x).not.toMatch(NICK);
    ctx.mockRestore();
  });
});

describe('boss and rotation', () => {
  const show = (log: string, chat = '') => { $<HTMLTextAreaElement>('#log').value = log; $<HTMLTextAreaElement>('#chat').value = chat; button('Show results').click(); };
  const boss = () => $<HTMLSelectElement>('[data-f=boss]');
  // happy-dom reports the wrong value for a select with three or more options, so read the mark itself.
  const chosen = () => boss().querySelector('option[selected]')!.getAttribute('value') ?? boss().querySelector<HTMLOptionElement>('option[selected]')!.value;
  const pick = (value: string) => { boss().value = value; boss().dispatchEvent(new Event('change')); };
  const NAMED = LOG.replaceAll('A dragon', 'Dragon'), TWO = `${NAMED}\n20:00:06 Shell loses 50 hitpoints due to your attack.`;

  it('lets the user choose the boss and remembers it for the next log', () => {
    show(TWO);
    expect([...boss().options].map(o => o.textContent)).toEqual(['none, a hunt', expect.stringMatching(/dragon · 300/i), expect.stringMatching(/shell · 50/i)]);
    pick('shell');
    expect($('.fight').textContent).toMatch(/shell/i);
    $('[data-f="0tboss"]').click();
    expect($('.win .sum').textContent).toMatch(/^50/);
    button('Another log').click();
    show(TWO);
    expect(chosen()).toBe('shell');
    pick('dragon');
    expect(JSON.parse(localStorage.getItem('who-hit-what')!).bosses).toEqual({});
  });
  it('has no choice with one boss', () => { show(NAMED); expect(boss()).toBeNull(); });
  it('takes common creatures as a hunt, without boss hitpoints', () => {
    const hunt = `${LOG}\n20:00:06 A shell loses 50 hitpoints due to your attack.`;
    show(hunt);
    expect(chosen()).toBe('');
    expect($('.fight').textContent).toMatch(/Hunt: Dragon/);
    expect($('.bosshp')).toBeNull();
    expect($('[data-f="0tboss"]')).toBeNull();
    const foe = $<HTMLSelectElement>('[data-f="0foe"]');
    expect([...foe.options].map(o => o.textContent)).toEqual(['All creatures', 'Dragon', 'Shell']);
    foe.value = 'shell'; foe.dispatchEvent(new Event('change'));
    expect($('.win .sum').textContent).toMatch(/^50/);
    pick('dragon'); // the user can still call it a boss, and the choice is remembered
    expect($('.bosshp')).toBeTruthy();
    button('Another log').click();
    show(hunt);
    expect(chosen()).toBe('dragon');
    pick('');
    expect(JSON.parse(localStorage.getItem('who-hit-what')!).bosses).toEqual({});
  });
  it('lets the user call a boss fight a hunt', () => {
    show(TWO);
    $('[data-f="0tboss"]').click();
    pick('');
    expect($('.bosshp')).toBeNull();
    expect($('.win .sum').textContent).toMatch(/^350/); // not stuck on "boss"
    expect(JSON.parse(localStorage.getItem('who-hit-what')!).bosses).toEqual({ dragon: '' });
  });
  it('draws a row for each spell, and picks a player from the team rows', async () => {
    show(`${LOG}\n20:00:07 A dragon loses 10 hitpoints due to an attack by Testowa Osoba.`, `${CHAT}\n20:00:07 Testowa Osoba [300]: exori gran\n20:00:09 Testowa Osoba [300]: exori gran`);
    await vi.waitFor(() => expect($('.rot')).toBeTruthy());
    expect(document.querySelectorAll('.lane.spell')).toHaveLength(1);
    expect(document.querySelectorAll('.lane.spell .cast')).toHaveLength(3);
    expect(document.querySelectorAll('.team .lane')).toHaveLength(2);
    $('[data-f="rottestowa osoba"]').click();
    expect($('.rotation .title').textContent).toContain('Testowa Osoba');
  });
});

describe('Debuffs and charms', () => {
  const open = () => { $<HTMLTextAreaElement>('#log').value = LOG; button('Show results').click(); $('[data-f=veffect]').click(); };
  it('shows what Savage Blow added and remembers its level', () => {
    $<HTMLTextAreaElement>('#log').value = `${LOG}\n10:00:09 A dragon loses 194 hitpoints due to your critical attack. (savage blow charm)`;
    button('Show results').click(); $('[data-f=veffect]').click();
    expect(document.body.textContent).toContain('Savage Blow made 1 critical hit stronger and added ≈ 23 to 44 damage');
    const level = $<HTMLSelectElement>('[data-f=savage]');
    level.value = '3'; level.dispatchEvent(new Event('change'));
    expect(document.body.textContent).toContain('added ≈ 44 damage');
    expect(JSON.parse(localStorage.getItem('who-hit-what')!).blows).toEqual({ extra: 50, savage: 3 });
  });
  it('has no charm fields when the log has no such tag', () => {
    open();
    expect(document.querySelector('[data-f=savage], [data-f=extra]')).toBeNull();
  });
});

describe('phases', () => {
  const two = (n: number) => String(n).padStart(2, '0');
  const hits = (who: string, from: number, to: number) => Array.from({ length: to - from }, (_, i) => `20:0${Math.floor((from + i) / 60)}:${two((from + i) % 60)} ${who} loses 100 hitpoints due to your attack.`);
  const show = (rows: string[]) => { $<HTMLTextAreaElement>('#log').value = rows.join('\n'); button('Show results').click(); };
  const row = () => [...document.querySelectorAll<HTMLButtonElement>('.phases button')];
  const sum = () => $('.win .sum').textContent;

  it('selects a phase with one click, keeps the others, and goes back with the next click', () => {
    show([...hits('A rat', 0, 40), ...hits('Testboss Shell', 40, 100), ...hits('Testboss Heart', 100, 130)]);
    expect(row().map(b => b.textContent)).toEqual(['Adds 0:40', 'Shell 1:00', 'Heart 0:30']);
    row()[1].focus(); row()[1].click();
    expect(sum()).toMatch(/^6,000/);
    expect(row().map(b => b.getAttribute('aria-pressed'))).toEqual(['false', 'true', 'false']);
    expect(document.activeElement).toBe(row()[1]);
    row()[1].click();
    expect(sum()).toMatch(/^13,000/);
    expect($<HTMLButtonElement>('[data-f=full]').disabled).toBe(true);
    expect($('.time').textContent).toContain('not in the log');
    const fight = $<HTMLSelectElement>('select[aria-label=Fight]');
    fight.value = '-1'; fight.dispatchEvent(new Event('change'));
    expect(row()).toEqual([]);
  });
  it('shows nothing new in a fight without phases', () => {
    show(hits('Testboss', 0, 90));
    expect($('.phases')).toBeNull();
    expect($('.time').textContent).not.toMatch(/phase/i);
  });
  it('works them out again when the user says that a name is a player', () => {
    show([...hits('Testboss', 0, 40), ...hits('Testowa Osoba', 40, 80)]);
    expect(row()).toHaveLength(2);
    const metric = $<HTMLSelectElement>('[data-f="0metric"]');
    metric.value = 'ctaken'; metric.dispatchEvent(new Event('change'));
    $('[data-f="0rowtestowa osoba"]').click(); $('[data-f="0side"]').click();
    expect(row()).toHaveLength(0);
  });
});
