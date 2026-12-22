// "Save Window" in the Tibia client appends the whole channel to the same file every time, under a line with the date:
// "Channel Server Log saved Tue Dec 22 21:40:05 2026". A file with several saves therefore repeats most of its lines.

const HEAD = /^\s*Channel .+ saved (\w{3} \w{3} \d{1,2} \d\d:\d\d:\d\d \d{4})\s*$/;

/** The messages alone, without blank lines and the date lines, which change on every save. */
export const messages = (text: string) => text.split(/\r?\n/).filter(l => l.trim() && !HEAD.test(l));

/** How many lines at the end of a are also the start of b (Knuth-Morris-Pratt, so long logs stay fast). */
function overlap(a: string[], b: string[]): number {
  if (!b.length) return 0;
  const back = new Int32Array(b.length);
  for (let i = 1, k = 0; i < b.length; i++) {
    while (k && b[i] !== b[k]) k = back[k - 1];
    if (b[i] === b[k]) k++;
    back[i] = k;
  }
  let k = 0;
  for (const line of a.slice(-b.length)) {
    if (k === b.length) k = back[k - 1];
    while (k && line !== b[k]) k = back[k - 1];
    if (line === b[k]) k++;
  }
  return k;
}

/**
 * The same text with every message once. Only whole saves are lined up: two equal lines inside one save are two real hits and both stay.
 * A save that does not continue the one before it keeps its date line, so that the parser can tell the days apart.
 */
export function mergeSaves(text: string): string {
  const saves: { date: string; lines: string[] }[] = [];
  const before: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const date = line.match(HEAD)?.[1];
    if (date) saves.push({ date, lines: [] });
    else if (line.trim()) (saves.at(-1)?.lines ?? before).push(line);
  }
  if (!saves.length) return text;
  const runs: typeof saves = [];
  for (const s of saves) {
    const run = runs.at(-1), known = run ? overlap(run.lines, s.lines) : 0;
    if (run && (known || !s.lines.length)) {
      for (let i = known; i < s.lines.length; i++) run.lines.push(s.lines[i]);
      if (known) run.date = s.date;
    } else runs.push(s);
  }
  // The channel can be a private one, so its name is not kept.
  return [...before, ...runs.flatMap(r => [`Channel Server Log saved ${r.date}`, ...r.lines])].join('\n');
}
