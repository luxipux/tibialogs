import { parseLog, type Id } from './parser';

/** The same log with player names replaced. Lines that the parser does not use are dropped, because chat and party lines can name anyone. */
export function anonymiseLog(text: string, alias: Map<Id, string>): string {
  const kept: string[] = [];
  const { names } = parseLog(text, (line, known) => { if (known) kept.push(line); });
  // Creature names are matched too and stay as they are, so a player called "Banner" does not break "Captain Banner".
  const all = [...names.keys()].sort((a, b) => b.length - a.length).map(n => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (!all.length) return kept.join('\n');
  const re = new RegExp(`(?<![\\p{L}\\p{N}])(?:${all.join('|')})(?![\\p{L}\\p{N}])`, 'giu');
  return kept.map(l => l.replace(re, n => alias.get(n.toLowerCase()) ?? n)).join('\n');
}
