// Makes a test log without real player names. Numbers, articles, case and pronouns stay the same.
// node scripts/make-fixture.mjs <raw log .txt, or saved meter .html> <output.log> "Real Name=New Name" ...
import { readFileSync, writeFileSync } from 'node:fs';

const [input, output, ...pairs] = process.argv.slice(2);
if (!input || !output || !pairs.length) throw new Error('Usage: make-fixture.mjs <input> <output> "Real Name=New Name" ...');
let text = readFileSync(input, 'utf8');
const preload = text.match(/<script id="preload"[^>]*>([\s\S]*?)<\/script>/);
if (preload) {
  const saved = JSON.parse(preload[1]);
  text = typeof saved === 'string' ? saved : saved.log; // very old files held only the log
}

const keep = /hitpoint|\bmana\b|^\S+ Using one of|was triggered|experience points|begins now/;
let out = text.split(/\r?\n/).filter(l => keep.test(l)).join('\n') + '\n';
for (const pair of pairs) {
  const [from, to] = pair.split('=');
  out = out.replaceAll(from, to);
}
for (const pair of pairs) if (out.toLowerCase().includes(pair.split('=')[0].toLowerCase())) throw new Error('A real name is still in the output');
writeFileSync(output, out);
