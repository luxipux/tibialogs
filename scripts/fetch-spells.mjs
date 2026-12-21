// Rebuilds src/spells.json: the attack spells from TibiaWiki (words and name).
// Run it by hand after a game update: node scripts/fetch-spells.mjs
// The page itself never calls the wiki. Run scripts/spell-icons.py afterwards if spells are new.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const API = 'https://tibia.fandom.com/api.php?format=json&formatversion=2&';
const get = async url => {
  const r = await fetch(url, { headers: { 'User-Agent': 'tibialogs-build/1.0' } });
  if (!r.ok) throw new Error(`${r.status} for ${url}`);
  return r;
};
const api = async query => (await get(API + query)).json();

const titles = [];
for (let next = ''; next !== null;) {
  const j = await api(`action=query&list=categorymembers&cmtitle=Category:Instant_Spells&cmnamespace=0&cmlimit=500${next}`);
  titles.push(...j.query.categorymembers.map(x => x.title));
  next = j.continue ? `&cmcontinue=${encodeURIComponent(j.continue.cmcontinue)}` : null;
}

const spells = [];
for (let i = 0; i < titles.length; i += 40) {
  const j = await api(`action=query&prop=revisions&rvprop=content&rvslots=main&titles=${encodeURIComponent(titles.slice(i, i + 40).join('|'))}`);
  for (const page of j.query.pages) {
    const text = page.revisions?.[0]?.slots.main.content ?? '';
    const field = k => text.match(new RegExp(`^\\|\\s*${k}\\s*=[ \\t]*(.*?)\\s*$`, 'm'))?.[1] ?? '';
    const words = field('words').toLowerCase(), name = field('name') || page.title;
    if (field('subclass') !== 'Attack' || !/^[a-z]+( [a-z]+)*$/.test(words) || !/^[\w' ()-]+$/.test(name)) continue;
    spells.push({ words, name, title: page.title });
  }
}

// Icons are not fetched here (see scripts/spell-icons.py); the ones already in the file are kept.
const file = new URL('../src/spells.json', import.meta.url);
const old = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
const out = {};
for (const s of spells.sort((a, b) => a.words.localeCompare(b.words))) out[s.words] = [s.name, old[s.words]?.[1] ?? ''];

writeFileSync(file, JSON.stringify(out, null, 1) + '\n');
console.log(`${Object.keys(out).length} attack spells, ${Object.values(out).filter(v => !v[1]).length} without an icon`);
