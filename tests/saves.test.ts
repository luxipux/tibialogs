import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { anonymiseLog } from '../src/anon';
import { classify, findFights } from '../src/model';
import { parseLog } from '../src/parser';
import { mergeSaves } from '../src/saves';

const DEMO = readFileSync(new URL('../demo/banners-nemesis.log', import.meta.url), 'utf8').split(/\r?\n/).filter(l => l.trim());
const save = (lines: string[], date = 'Tue Dec 22 21:40:05 2026', channel = 'Server Log') => `\nChannel ${channel} saved ${date}\n${lines.join('\n')}`;
const body = (text: string) => mergeSaves(text).split('\n').filter(l => !l.startsWith('Channel '));
const hit = (time: string, n = 100) => `${time} A dragon loses ${n} hitpoints due to your attack.`;
const fights = (text: string) => { const log = parseLog(mergeSaves(text)); return findFights(log, classify(log)); };

describe('several saves in one file', () => {
  it('leaves a text without a save line alone', () => {
    const text = `${hit('20:00:01')}\r\n\r\n${hit('20:00:01')}`;
    expect(mergeSaves(text)).toBe(text);
  });
  it('gives back the original when the backlog slides along', () => {
    for (const [size, step] of [[3000, 1000], [3000, 2999], [500, 7 * 61]]) {
      let text = '';
      for (let end = step; ; end += step) {
        text += save(DEMO.slice(Math.max(0, end - size), end));
        if (end >= DEMO.length) break;
      }
      expect(body(text)).toEqual(DEMO);
    }
  });
  it('counts the same as one save', () => {
    const twice = parseLog(mergeSaves(save(DEMO.slice(0, 4000)) + save(DEMO) + save(DEMO)));
    expect(twice.events).toEqual(parseLog(DEMO.join('\n')).events);
  });
  it('keeps equal hits in the same second', () => {
    const two = [hit('20:00:01'), hit('20:00:01')];
    expect(body(save(two) + save(two))).toEqual(two);
    expect(body(save(two) + save([...two, hit('20:00:01')]))).toHaveLength(3);
  });
  it('works with Windows line ends and an empty save', () => {
    const a = [hit('20:00:01'), hit('20:00:02', 7)];
    expect(body((save(a) + save([]) + save([...a, hit('20:00:03')])).replace(/\n/g, '\r\n'))).toHaveLength(3);
  });
  it('keeps both sides of a gap', () => {
    expect(body(save([hit('20:00:01')]) + save([hit('20:30:00')]))).toHaveLength(2);
  });
  it('tells two days apart, whatever the hour', () => {
    const day1 = save([hit('20:00:01'), hit('20:00:03')]);
    for (const time of ['19:00:00', '20:00:05']) {
      const f = fights(day1 + save([hit(time)], 'Wed Dec 23 21:00:00 2026'));
      expect(f).toHaveLength(2);
      expect(f[1].start).toBeGreaterThan(f[0].end + 3600);
    }
  });
  it('does not add a day when one evening runs past midnight', () => {
    const a = [hit('23:59:58')], f = fights(save(a) + save([...a, hit('00:00:02')], 'Wed Dec 23 00:10:00 2026'));
    expect(f.map(x => x.secs)).toEqual([5]);
  });
  it('keeps the days apart in a log without names, and no channel name', () => {
    const text = mergeSaves(save([hit('20:00:01')], undefined, 'Mnich Testowy') + save([hit('20:00:05')], 'Wed Dec 23 21:00:00 2026', 'Mnich Testowy'));
    expect(text).not.toContain('Mnich');
    expect(parseLog(anonymiseLog(text, new Map())).events.map(e => e.t)).toEqual(parseLog(text).events.map(e => e.t));
  });
  it('stays fast on a long log', () => {
    const long = Array.from({ length: 100_000 }, (_, i) => hit(`20:00:${String(i % 60).padStart(2, '0')}`, 1 + (i % 5000)));
    const t = performance.now();
    expect(body(save(long.slice(0, 90_000)) + save(long.slice(5000)))).toHaveLength(100_000);
    expect(performance.now() - t).toBeLessThan(3000);
  });
});
