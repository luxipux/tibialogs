// Makes a demo or test log without real player names. Numbers, articles, case and pronouns stay the same.
// node scripts/make-fixture.mjs <raw log .txt, or saved meter .html> <output.log> "Real Name=New Name" ...
// Casts in a saved page go to <output>.casts.json. Only lines about the fight are kept: no chat, trade, bank, party or look texts.
// Afterwards read the list of names that it prints: every player in it must be a made-up one.
import { readFileSync, writeFileSync } from 'node:fs';

const [input, output, ...pairs] = process.argv.slice(2);
if (!input || !output) throw new Error('Usage: make-fixture.mjs <input> <output> "Real Name=New Name" ...');
let text = readFileSync(input, 'utf8'), casts = [];
const preload = text.match(/<script id="preload"[^>]*>([\s\S]*?)<\/script>/);
if (preload) {
  const saved = JSON.parse(preload[1]);
  text = typeof saved === 'string' ? saved : saved.log; // very old files held only the log
  casts = saved.casts ?? [];
}

const N = String.raw`[\d,]+`;
const keep = new RegExp(String.raw`^\d\d:\d\d(:\d\d)? (.+ loses? ${N} (hitpoints?|mana)\b.*|.+ (heals?|healed) .+ for ${N} hitpoints?\b.*|.+ gain(s|ed)? ${N} hitpoints?\b.*|.+ (was|were) healed .*for ${N} hitpoints?\b.*|You gained ${N} mana\b.*|Using (one of|the last) .+|[\w' ]+ was triggered\.|Your fight against .+ begins now.*)$`);
const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const names = pairs.map(p => p.split('=')).sort((a, b) => b[0].length - a[0].length);
const rename = s => names.reduce((x, [from, to]) => x.replace(new RegExp(`(?<![\\p{L}])${escape(from)}(?![\\p{L}])`, 'giu'), to), s);

const out = rename(text.split(/\r?\n/).filter(l => keep.test(l)).join('\n') + '\n');
const chat = casts.map(c => [c.t, rename(c.by).toLowerCase(), c.words]);
for (const [from] of names) if (`${out}${JSON.stringify(chat)}`.toLowerCase().includes(from.toLowerCase())) throw new Error('A real name is still in the output');
writeFileSync(output, out);
if (chat.length) writeFileSync(output.replace(/\.log$/, '') + '.casts.json', `[\n${chat.map(c => JSON.stringify(c)).join(',\n')}\n]\n`);

const seen = new Set();
for (const m of out.matchAll(/^\S+ (?:(.+?) (?:loses?|heals?|was|were) |.*)?.*?(?: by (.+?)\.(?: \(|$))?/gm)) for (const x of [m[1], m[2]]) if (x) seen.add(x);
console.log([...seen].sort().join('\n'));
