# tibialogs

Damage and healing meter for Tibia Server Logs. Runs in your browser and uploads nothing.

**[Open the tool](https://luxipux.github.io/tibialogs/)**. It starts with a demo, so you can look around without a log: five real logs with made-up player names, for lifesteal, phases and spells, comparing two fights, charms, and a team hunt.

![Damage, healing and a timeline of a Banner's Nemesis fight](docs/preview.png)

## What it does

- Splits the log into fights and opens the latest one that matters.
- Ranks damage done, healing done, damage taken and more, for everyone, the boss only, or the rest.
- Draws a timeline. Drag across it to count only that part.
- Shows the phases of a fight, if it has clear ones, as dividers on the timeline and one button each, for example "Adds 0:48".
- Shows a player's worst moment: the ten seconds before their lowest point.
- Takes the creature that lost the most hitpoints as the boss, and lets you choose another one next to the fight. The choice is remembered for the next logs.
- Sees a hunt: when the creature that took the most is a common one ("a" or "an" in the log), there is no boss and no boss hitpoints, and you can pick one creature to count. Choose "none, a hunt" or a creature next to "Boss" if the tool got it wrong.
- Estimates the boss's hitpoints (damage it took minus what it healed) and draws them falling over the fight. The number is a lower bound.
- Keeps your last 10 logs in this browser, so you can open them again.
- **Lifesteal healing** tab: which hits healed the boss, and what share of each hit came back.
- **Damage by spell** tab, if you add the Local Chat from the same time: how much each attack spell did, with its icon, and how many targets a cast hit on average. Under it, **Rotation** is a timeline of the whole fight on the same time axis as the DPS chart: a row for each spell of the chosen player and a row for each player. Drag to zoom in.
- **Compare** tab: two fights side by side, from the same log or from one of your last logs, with the change for the whole team and for each player.
- **Debuffs and charms** tab: how much damage Expose Weakness added and Sap Strength prevented (estimates), charm damage, procs such as Momentum, and what Low Blow and Savage Blow added (estimates).
- "Copy for Discord" copies the view on screen (the two open windows, Lifesteal, Damage by spell, Compare or Debuffs and charms) as a short table that stays aligned in a message. "Image card" makes a picture of the same view; names are hidden until you tick "Show player names".
- "Hide names" replaces player names, for screenshots and shared files.
- "Save a file to share" makes one HTML file with the fight inside.

## Privacy

There is no server. The log is read in the browser and is never uploaded. To check it yourself, open the page, switch the internet off and load a log: everything still works. From a Local Chat only the attack spells are read (time, speaker, words); everything else is thrown away. Names, roles and switches are remembered in the browser's local storage. The last 10 logs you open are kept in this browser's IndexedDB, packed, and can be removed one by one or all at once; untick "Remember logs" on the start screen to keep none. "Save a file to share" does put the log and those casts in the file, so turn on "Hide names" first if the names should stay private.

## How it reads the log

- Damage and healing lines become events with a target, a source, an amount and tags.
- A heal tagged `(lifesteal)` belongs to the damage line right above it, if both are about the same creature in the same second.
- Lifesteal differs between bosses, often 50 to 100%, so the tool measures the share and does not assume one.
- "Save Window" in the client adds the whole channel to the same file each time. The tool lines the saves up and counts every message once. Two equal lines inside one save are two real hits, so both count.
- Expose Weakness raises a creature's sensitivity by 4 or 8 percentage points (the log does not say which, so the added damage is a range computed with both); the part above 100% counts half, rounded up, at most it doubles, and 0% stays 0% (TibiaWiki, Elemental Pierce). Added damage is `n * (after - before) / after` for each tagged hit of `n`, charm damage left out. The log does not name the sensitivity, so 100% is assumed until you change it.
- A "p% damage reduction" tag, such as Sap Strength, on a creature's hit prevented `n * p / (100 - p)`. The same tag on a player's hit means the team was weakened, and is shown apart.
- Low Blow and Savage Blow are read from their tags. In the logs seen so far, `(low blow charm)` is only on the critical hits that the charm caused, and `(savage blow charm)` on every critical hit on its creature. With your own critical extra damage `x` (50% until you change it) and `D` tagged damage, Low Blow added `D * x/(1+x)` and Savage Blow `D * s/(1+x+s)`, where `s` is 20, 40 or 44 points by level. The log does not say the level, so it is a range until you choose one.
- In the rooms of Bakragore, Vemiath and Chagorz the mechanics blow up the summons every 90 seconds, for about 85,500 damage each. Such lines name no source. A hit without a source of 20,000 or more on a creature written with "a" or "an" is left out of everything, and the bottom of the page says how much that was.
- Missing hitpoints are an estimate: the tool assumes full health when the log starts.
- Boss hitpoints are a lower bound: hits outside your log are not in it, and the end of the fight counts as the boss's death, so the real number is higher if it lived. A heal back to full between phases is taken into account.
- Phases are not in the log, so they are an estimate: a phase begins where the team starts or stops hitting a boss, or where the boss heals to full. A boss here is a creature written without "a" or "an" that takes at least half of the team's damage meanwhile. Changes of less than 15 seconds are left out, and most fights have no phases.
- Lines with hitpoints that it cannot read are counted at the bottom of the page.
- Spells: the hits of one spell stand together in the log, and a cast in the chat takes the biggest such group of its caster in the same second. `exori gran mas nia` and `exevo mort ora` also get their second hit a second later, `exevo tempo mas san` explodes after three seconds.
- Damage that no cast takes is shown as "No spell matched": auto-attacks, runes, or casts missing from the chat. An auto-attack in the same second as a spell that hit nothing can be counted to that spell.
- Targets per cast: the hits of a cast, without charm damage. For a spell that hits twice, the bigger of the two. A spell with one target gets only the biggest hit. If the charm killed the target before the spell could hit it, that is one target. Only casts with damage in the log count: the log has no line for a target that is immune, and maybe none for one off your screen, so for other players the average can be too low. For spells that hit an area, an auto-attack at the same moment can add one.
- A gap in Rotation is 4 seconds or more without an attack spell. Time when less than a third of the team was hitting is left out, for example a phase change. Runes, healing and support spells are not shown, and the chat misses casts that were out of your screen, so a gap is not always a pause.
- Compare always takes whole fights. "You" is whoever recorded each log.

## Development

Needs Node.js 22 or newer.

```sh
npm ci
npm run dev     # local server
npm test
npm run build   # one file: dist/index.html
```

| Path | What is in it |
| --- | --- |
| `src/parser.ts` | text to events |
| `src/saves.ts` | joins several saves of one channel without repeats |
| `src/model.ts` | fights, rankings, lifesteal, worst moment |
| `src/main.ts`, `src/timeline.ts` | the page and the chart |
| `src/phases.ts` | phases of a fight |
| `src/anon.ts` | the log without player names |
| `src/spells.ts` | Local Chat, and which spell did which hit |
| `src/spells.json` | spell names (`node scripts/fetch-spells.mjs`) and icons (`scripts/spell-icons.py`) |
| `src/rotation.ts` | casts over time, casts a minute, gaps |
| `src/compare.ts` | two fights side by side |
| `src/effects.ts` | debuffs, charms and procs from the tags, and the estimates |
| `src/share.ts`, `src/card.ts` | the text for Discord and the image card |
| `src/history.ts` | the last 10 logs, kept in the browser |
| `og/card.png` | the picture in a link preview |
| `demo/`, `tests/fixtures/` | logs with made-up player names, made with `scripts/make-fixture.mjs`; `src/demos.ts` lists the demos |

Never commit a raw log, because it has other players' names in it. Keep raw logs in `raw/` (ignored by git) and make a clean copy with `scripts/make-fixture.mjs`.

Every push to `main` is tested, built and published to GitHub Pages by `.github/workflows/pages.yml`. The Pages build (`STANDALONE=1`) has no link back to the tibia-changes site, and adds the title and picture that Discord shows for a link.

## Credits and licence

Spell names come from [TibiaWiki](https://tibia.fandom.com/). The icons are cut from the Tibia client. The icons are game graphics, © CipSoft GmbH, and the MIT licence does not cover them.

The idea of a compact meter with ranked bars comes from [Details! Damage Meter](https://github.com/Tercioo/Details-Damage-Meter), a World of Warcraft addon. That addon is "All rights reserved"; this project contains no code, graphics or other files from it.

Tibia is a trademark of CipSoft GmbH. This is a fan tool, not affiliated with CipSoft or with the authors of Details!.

The code is under the [MIT licence](LICENSE): use it, change it and share it, also commercially, as long as you keep the copyright and licence notice. A link back to this repository is welcome.
