#!/usr/bin/env node
/* Extend the guide with episodes that have both metadata and mirrored audio.
 *
 *   node tools/add-episodes.js            dry run — prints exactly what it would do
 *   node tools/add-episodes.js --write    apply (writes index.html.bak first)
 *
 * Only adds episodes that pass every check: a Wikipedia title and air year, an
 * album listing, an audio file on archive.org, and a live URL. Anything that
 * fails one of those is reported and skipped rather than half-added.
 *
 * After writing:  node tools/build-index.js --write   (summaries for the new
 * episodes), then check the page in a browser, then commit.
 */
const guide = require('./lib/guide');
const arc = require('./lib/archive');
const wiki = require('./lib/wiki');
const { probe, sleep } = require('./lib/net');

const WRITE = process.argv.includes('--write');

/* Same convention as the existing year taglines: a notable album title from
 * that year. Left blank if unknown — the UI tolerates an empty tag. */
function tagFor(year, albumsThatYear) {
  const t = albumsThatYear[0];
  if (!t) return '';
  return t.charAt(0).toUpperCase() + t.slice(1).toLowerCase();
}

(async () => {
  const g = guide.read();
  const have = new Set(Object.keys(g.E).map(Number));
  console.log('guide holds ' + have.size + ' episodes, up to #' + guide.maxEpisode(g.E));

  process.stdout.write('scanning archive.org… ');
  const items = await arc.listItems();
  const full = [];
  for (const it of items) {
    try { const f = await arc.itemFiles(it.id); if (f.files.length) full.push(f); } catch (e) { /* skip */ }
    await sleep(150);                     // pace it; unpaced bulk metadata triggers throttling
  }
  const audio = arc.indexEpisodes(full);
  console.log(full.length + ' items, audio for ' + Object.keys(audio).length + ' episodes');

  process.stdout.write('reading Wikipedia… ');
  const wt = await wiki.wikipediaSource();
  const listed = wiki.parseEpisodeList(wt);
  const albums = wiki.parseAlbumList(wt);
  console.log('ok');

  const candidates = Object.keys(listed).map(Number).filter(n => !have.has(n)).sort((a, b) => a - b);
  if (!candidates.length) { console.log('\nNothing to add.'); return; }

  const albumOf = {};
  albums.forEach(a => a.eps.forEach(e => { if (albumOf[e] === undefined) albumOf[e] = a; }));

  const ready = [], skipped = [];
  for (const n of candidates) {
    const meta = listed[n], a = audio[n], alb = albumOf[n];
    const why = [];
    if (!meta.title) why.push('no title');
    if (!meta.year) why.push('no air year');
    if (!a) why.push('no mirrored audio');
    if (!alb) why.push('no album listing');
    if (why.length) { skipped.push({ n, title: meta.title, why }); continue; }
    const url = 'https://archive.org/download/' + a.item + '/' + encodeURIComponent(a.file).replace(/%2F/g, '/');
    const status = await probe(url);
    if (status === 'ERR' || status >= 400) { skipped.push({ n, title: meta.title, why: ['url ' + status] }); continue; }
    ready.push({ n, title: meta.title, year: meta.year, item: a.item, file: a.file, album: alb });
  }

  console.log('\n' + '='.repeat(62));
  console.log('READY TO ADD: ' + ready.length);
  ready.forEach(r => console.log('   #' + r.n + '  ' + r.title + '  (' + r.year + ')  ' +
    (r.album.name || '?') + '  <- ' + r.item));
  if (skipped.length) {
    console.log('\nSKIPPED: ' + skipped.length);
    skipped.forEach(s => console.log('   #' + s.n + '  ' + (s.title || '?') + '  — ' + s.why.join(', ')));
  }
  if (!ready.length) { console.log('\nNothing addable yet.'); console.log('='.repeat(62)); return; }

  // ---- stage the changes ----
  const newAlbums = [];
  for (const r of ready) {
    g.E[r.n] = [r.title, r.year];
    g.U[r.n] = guide.encodeArchive(r.item, r.file, 'A');

    const m = r.album.name.match(/^(\d+)(\s*1\/2)?\s*[-–]\s*(.+)$/);
    const num = m && !m[2] ? +m[1] : null;
    const title = m ? m[3].trim() : r.album.name;
    let target = num !== null ? g.albums.find(x => x.num === num) : g.albums.find(x => x.num === null && x.title === title);
    if (!target) {
      target = { num, title, eps: [], art: r.item };
      if (num === null) target.lbl = m && m[2] ? 'AIO Club exclusive' : 'Special collection';
      g.albums.push(target);
      newAlbums.push(target);
    }
    if (target.eps.indexOf(r.n) === -1) target.eps.push(r.n);
    if (!g.years[r.year]) g.years[r.year] = { tag: tagFor(r.year, [title]) };
  }

  // numbered albums in album order; unnumbered slot after the album they follow
  const numbered = g.albums.filter(a => a.num !== null).sort((x, y) => x.num - y.num);
  const minEp = a => Math.min.apply(null, a.eps);
  g.albums.forEach(a => {
    if (a.num !== null) { a._k = [a.num, 0, 0]; return; }
    let prev = 0;
    for (const b of numbered) if (minEp(b) <= minEp(a)) prev = b.num;
    a._k = [prev, 1, minEp(a)];
  });
  g.albums.sort((x, y) => x._k[0] - y._k[0] || x._k[1] - y._k[1] || x._k[2] - y._k[2]);
  g.albums.forEach(a => delete a._k);

  const max = guide.maxEpisode(g.E);
  g.lines = g.lines.map(l => l
    .replace(/Adventures in Odyssey — Episodes 1–\d+/g, 'Adventures in Odyssey — Episodes 1–' + max)
    .replace(/Episodes 1–\d+ · With Audio/g, 'Episodes 1–' + max + ' · With Audio')
    .replace(/episodes 1 through \d+/g, 'episodes 1 through ' + max));

  console.log('\nnew albums/collections: ' + (newAlbums.length || 'none') +
    (newAlbums.length ? ' (' + newAlbums.map(a => a.title).join(', ') + ')' : ''));
  console.log('episode ceiling: ' + max);

  if (WRITE) {
    guide.write(g);
    console.log('\nwrote index.html (backup at index.html.bak)');
    console.log('next: node tools/build-index.js --write     then check the page, then commit');
  } else {
    console.log('\ndry run — nothing written. Pass --write to apply.');
  }
  console.log('='.repeat(62));
})().catch(e => { console.error('FAILED:', e.message); process.exit(1); });
