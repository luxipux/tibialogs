import { parseLog, type Id } from './parser';

// A player can be called "Attack". Such a name is replaced only where a name can stand, not inside "due to an attack by".
const WORDS = new Set(('a an the attack attacks hitpoint hitpoints lose loses due to by your own his her its their heal heals healed was were for himself herself itself '
  + 'yourself gain gained gains mana critical experience point points using one of potion potions triggered fight against begins now chosen difficulty '
  + 'life leech steal lifesteal momentum onslaught').split(' '));
const BEFORE = '(?<=^\\s*(?:\\d{1,2}:\\d\\d(?::\\d\\d)?(?:\\.\\d+)?\\s+)?|\\b(?:by|heals?|healed|against) )';
const AFTER = "(?= (?:loses?|was|were|heals?|healed|gains?|gained|for|begins)\\b|\\s*(?:\\(|\\.?\\s*$|\\. *\\())";

/** The same log with player names replaced. Lines that the parser does not use are dropped, because chat and party lines can name anyone. */
export function anonymiseLog(text: string, alias: Map<Id, string>): string {
  const kept: string[] = [];
  const { names } = parseLog(text, (line, known) => { if (known) kept.push(line); });
  // Creature names are matched too and stay as they are, so a player called "Banner" does not break "Captain Banner".
  const all = [...names.keys()].sort((a, b) => b.length - a.length);
  const plain = all.filter(n => !WORDS.has(n)).map(n => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), awkward = all.filter(n => WORDS.has(n));
  if (!all.length) return kept.join('\n');
  const res: RegExp[] = [];
  if (awkward.length) res.push(new RegExp(`${BEFORE}(?:${awkward.join('|')})${AFTER}`, 'gi'));
  if (plain.length) res.push(new RegExp(`(?<![\\p{L}\\p{N}])(?:${plain.join('|')})(?![\\p{L}\\p{N}])`, 'giu'));
  return kept.map(l => res.reduce((line, re) => line.replace(re, n => alias.get(n.toLowerCase()) ?? n), l)).join('\n');
}
