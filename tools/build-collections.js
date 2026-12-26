#!/usr/bin/env node
/* Generate the COLLECTIONS block in index.html.
 *
 *   node tools/build-collections.js [--write]
 *
 * Collections are the "explore by" shelves: recurring characters, themes, and
 * a few named story arcs. They are derived from search-index.json, but live
 * inline in index.html rather than in it, because the picker has to work the
 * moment the page loads and the search index is only fetched on demand.
 *
 * Nothing here is an editorial "best of". The cuts are stated thresholds:
 * a character needs MIN_CHAR appearances, a theme needs MIN_THEME episodes.
 */
const fs = require('fs');
const zlib = require('zlib');
const guide = require('./lib/guide');

const MIN_CHAR = 20;   // below this a character is a walk-on, not an arc
const MIN_THEME = 5;
const WRITE = process.argv.includes('--write');

/* Named arcs that no single field captures, so match the name across summary
   and cast instead. Only safe where the name is always mentioned: this found
   12 of the 28 Novacom episodes, which is why that list is in CURATED. */
const NAMED = {
  'The Imagination Station': /imagination station/i,
};

/* Official series published by Focus on the Family, taken from the episode
   list noted beside each one. These are curated by the people who
   make the show, so they are used verbatim rather than derived — the app's
   list includes episodes where the villain never appears on mic, and omits
   cameos where he does. The matching character collection still holds every
   appearance, so nothing is lost either way. */
const CURATED = {
  // app.adventuresinodyssey.com/contentGroup/a314W000000CMKZQA4
  'The Blackgaard Chronicles': [
    73, 76, 77, 78, 83, 84, 128, 155, 156, 159, 160, 203, 286, 287, 290, 291,
    293, 324, 325, 326, 327, 328, 329, 330, 331, 332, 333, 334, 424, 425,
  ],
  // The 28 episodes in Focus's "Novacom Saga" boxed set (ISBN 9781589975415),
  // as listed at aiowiki.com, Category:Episodes in Novacom Saga (collection)
  'The Novacom Saga': [
    457, 458, 460, 462, 463, 468, 469, 473, 478, 481, 482, 483, 484, 485,
    486, 487, 488, 489, 490, 491, 492, 493, 494, 495, 496, 497, 498, 499,
    // not in the boxed set, added on request: these tie into the plot
    471,        // Fifteen Minutes: Arthur Dent and the Novacom headquarters
    474, 475,   // Shining Armor: Jason notices the radio interference
  ],
};
/* Arcs put together for this guide: no published list exists, so these are
   our own choices rather than Focus's. */
const ASSEMBLED = {
  // Maxwell's appearances that carry the story, from orderly to reformed,
  // plus two he is not in (155 and 330) so that no part is skipped. Left out:
  // 424 (replayed by the Imagination Station virus), 435 and 500 (clip shows)
  // and 763 (only named as a suspect).
  "Richard Maxwell's Story": [
    72, 76, 77, 78, 83, 84,             // working for Blackgaard
    155, 156, 159, 160,                 // Chicago, then asking forgiveness
    328, 329, 330, 331, 332, 333, 334,  // helping to bring Blackgaard down
    440,                                // I Slap Floor: Bernard's tall tale, on request
  ],
};
/* Placeholders in the wiki's cast lists, not characters. */
const NOT_A_CHARACTER = /^(unknown|narrator|announcer|chorus|various)$/i;

/* Episodes that belong to an arc even though the character is not in the cast
   — the ones where they are the unseen hand. Deliberate additions, listed
   here rather than hidden in the output. */
const ALSO_IN = {
  'Regis Blackgaard': [
    73,   // A Bite of Applesauce — Applesauce is unleashed, his scheme in motion
    76,   // Eugene's Dilemma — Richard Maxwell draws Eugene in, before The Nemesis
  ],
};

const idx = JSON.parse(fs.readFileSync(guide.SEARCH_INDEX, 'utf8')).eps;
const g = guide.read();

const byChar = {}, byTheme = {};
for (const [n, e] of Object.entries(idx)) {
  (e.c || []).forEach(c => { if (!NOT_A_CHARACTER.test(c)) (byChar[c] = byChar[c] || []).push(+n); });
  if (e.t) (byTheme[e.t] = byTheme[e.t] || []).push(+n);
}

const num = a => [...new Set(a)].sort((x, y) => x - y);
const out = [];

// fold in the stated extras before the size threshold is applied
let added = 0;
for (const [name, eps] of Object.entries(ALSO_IN)) {
  if (!byChar[name]) { console.warn('ALSO_IN names a character with no episodes: ' + name); continue; }
  eps.forEach(n => { if (byChar[name].indexOf(n) === -1) { byChar[name].push(n); added++; } });
}

Object.keys(byChar).filter(c => byChar[c].length >= MIN_CHAR)
  .sort((a, b) => a.localeCompare(b))
  .forEach(c => out.push({ k: 'c', t: c, e: num(byChar[c]) }));

Object.keys(byTheme).filter(t => byTheme[t].length >= MIN_THEME)
  .sort((a, b) => a.localeCompare(b))
  .forEach(t => out.push({ k: 't', t: t, e: num(byTheme[t]) }));

Object.entries({ ...CURATED, ...ASSEMBLED }).forEach(([label, eps]) => {
  const missing = eps.filter(n => !g.E[n] || !g.U[n]);
  if (missing.length) throw new Error(label + ' lists episodes the guide cannot play: ' + missing.join(', '));
  out.push({ k: 's', t: label, e: num(eps) });
});

Object.entries(NAMED).forEach(([label, re]) => {
  const eps = Object.entries(idx)
    .filter(([n, e]) => re.test((e.s || '') + ' ' + (e.c || []).join(' ')))
    .map(([n]) => +n);
  if (eps.length) out.push({ k: 's', t: label, e: num(eps) });
});

// every episode referenced must exist and be playable
const bad = [];
out.forEach(c => c.e.forEach(n => { if (!g.E[n] || !g.U[n]) bad.push(c.t + ' -> ' + n); }));
if (bad.length) throw new Error('collection points at a missing episode: ' + bad.slice(0, 5).join(', '));

const line = 'const COLLECTIONS=' + JSON.stringify(out) + ';';
const counts = { character: 0, theme: 0, named: 0 };
out.forEach(c => counts[c.k === 'c' ? 'character' : c.k === 't' ? 'theme' : 'named']++);

console.log('collections: ' + out.length +
  ' (' + counts.character + ' characters >=' + MIN_CHAR +
  ', ' + counts.theme + ' themes >=' + MIN_THEME +
  ', ' + counts.named + ' named arcs)');
if (added) console.log('stated extras folded in: ' + added);
console.log('inline size: ' + Math.round(line.length / 1024) + ' KB raw, ' +
  Math.round(zlib.gzipSync(Buffer.from(line), { level: 9 }).length / 1024) + ' KB gzipped');
console.log('biggest: ' + out.slice().sort((a, b) => b.e.length - a.e.length).slice(0, 5)
  .map(c => c.t + ' (' + c.e.length + ')').join(', '));

if (!WRITE) { console.log('\ndry run — pass --write to update index.html'); process.exit(0); }

const text = fs.readFileSync(guide.INDEX, 'utf8');
const lines = text.split(/\r?\n/);
const at = lines.findIndex(l => l.startsWith('const COLLECTIONS='));
if (at > -1) lines[at] = line;
else {
  const anchor = lines.findIndex(l => l.startsWith('const YEAR_META = {'));
  if (anchor < 0) throw new Error('could not find an anchor to insert COLLECTIONS');
  lines.splice(anchor, 0, line);
}
fs.writeFileSync(guide.INDEX, lines.join('\n').replace(/\r?\n/g, '\r\n'), 'utf8');
console.log('\nwrote COLLECTIONS into index.html');
