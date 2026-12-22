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
