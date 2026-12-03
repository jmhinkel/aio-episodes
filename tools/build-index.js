#!/usr/bin/env node
/* Rebuild search-index.json from aiowiki.com.
 *
 *   node tools/build-index.js --write     rebuild and save
 *   node tools/build-index.js             dry run, reports what would change
 *   node tools/build-index.js --cache     reuse tools/.cache/wiki-raw.json
 *
 * Fetches ~1100 wiki pages, so it is slow and deliberately paced. The raw
 * wikitext is cached so re-parsing after a parser fix costs nothing.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const guide = require('./lib/guide');
const wiki = require('./lib/wiki');

const CACHE_DIR = path.join(__dirname, '.cache');
const CACHE = path.join(CACHE_DIR, 'wiki-raw.json');
const WRITE = process.argv.includes('--write');
const USE_CACHE = process.argv.includes('--cache');

(async () => {
  const g = guide.read();
  const episodes = Object.keys(g.E).map(Number).sort((a, b) => a - b);
  console.log('guide holds ' + episodes.length + ' episodes');

  let raw = {};
  if (USE_CACHE && fs.existsSync(CACHE)) {
    raw = JSON.parse(fs.readFileSync(CACHE, 'utf8'));
    console.log('using cached wikitext for ' + Object.keys(raw).length + ' pages');
  } else {
    const years = [...new Set(episodes.map(n => g.E[n][1]))].sort();
    const titles = new Set();
    for (const y of years) {
      (await wiki.seasonPages(y)).forEach(t => titles.add(t));
      process.stdout.write('  ' + y + ': ' + titles.size + ' pages\r');
    }
    console.log('\nenumerated ' + titles.size + ' pages; fetching…');
    raw = await wiki.fetchPages([...titles]);
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    fs.writeFileSync(CACHE, JSON.stringify(raw));
    console.log('cached ' + Object.keys(raw).length + ' pages to ' + CACHE);
  }

  // page -> episode, keyed off the infobox rather than the page title
  const byEp = {};
  for (const [title, wt] of Object.entries(raw)) {
    const r = wiki.parseEpisodePage(wt);
    if (!r.ep || !/^\d+$/.test(r.ep)) continue;
    const n = +r.ep;
    if (!g.E[n]) continue;
    if (byEp[n] && byEp[n].summary.length >= r.summary.length) continue;
    byEp[n] = { title, ...r };
  }

  /* Episodes the guide lists as one row but the wiki pages separately — the
     site joins two segments with "&". Fetch each half and merge. */
  const missing = episodes.filter(n => !byEp[n]);
  if (missing.length) {
    console.log('filling ' + missing.length + ' gaps from individual pages…');
    for (const n of missing) {
      const halves = g.E[n][0].split(/\s*&\s*/);
      let pages = await wiki.fetchPages(halves);
      // still nothing? the page is under a title variant — ask the wiki to search
      if (!Object.keys(pages).length) {
        /* The wiki's search is fussy: "A Lyin' Tale" and "A Lyin Tale" both
           return nothing, while "Lyin Tale" finds the page. Try progressively
           barer queries and accept only a page whose ep_num matches. */
        const bare = g.E[n][0].replace(/['’"“”.,!?]/g, ' ').replace(/\s+/g, ' ').trim();
        const queries = [bare, bare.replace(/^(a|an|the)\s+/i, ''), g.E[n][0]];
        /* Accept a lettered ep_num here (438 is "438a" on the wiki, a segment
           of a double episode). The main loop stays strict, because there a
           lettered number means a bonus track that must not claim an episode. */
        outer:
        for (const q of [...new Set(queries)]) {
          for (const t of await wiki.searchTitles(q)) {
            const p = await wiki.fetchPages([t]);
            const wt2 = Object.values(p)[0];
            if (wt2 && parseInt(wiki.parseEpisodePage(wt2).ep, 10) === n) { pages = p; break outer; }
          }
        }
      }
      const merged = { title: '', summary: '', chars: [], quotes: [], theme: '', scripture: '' };
      let got = 0;
      for (const wt of Object.values(pages)) {
        const r = wiki.parseEpisodePage(wt); got++;
        if (r.summary) merged.summary = merged.summary ? merged.summary + ' • ' + r.summary : r.summary;
        merged.chars = [...new Set(merged.chars.concat(r.chars))];
        merged.quotes = merged.quotes.concat(r.quotes);
        merged.theme = merged.theme || r.theme;
        merged.scripture = merged.scripture || r.scripture;
      }
      if (got) byEp[n] = merged;
    }
  }

  const eps = {};
  let nSum = 0, nChar = 0, nQ = 0, qTotal = 0;
  for (const n of episodes) {
    const r = byEp[n];
    if (!r) continue;
    const e = {};
    if (r.summary) { e.s = r.summary; nSum++; }
    if (r.chars && r.chars.length) { e.c = r.chars; nChar++; }
    const seen = new Set(), keep = [];
    for (const q of (r.quotes || []).map(x => x.trim()).filter(x => x.length >= 12)) {
      const key = q.toLowerCase().slice(0, 40);
      if (!seen.has(key)) { seen.add(key); keep.push(q); }
    }
    if (keep.length) { e.q = keep; nQ++; qTotal += keep.length; }
    if (r.theme) e.t = r.theme;
    if (r.scripture) e.b = r.scripture;
    if (Object.keys(e).length) eps[n] = e;
  }

  const json = JSON.stringify({ v: 1, src: 'aiowiki.com', built: new Date().toISOString().slice(0, 10), eps });
  const chars = new Set();
  Object.values(eps).forEach(e => (e.c || []).forEach(c => chars.add(c)));

  console.log('\n' + '='.repeat(62));
  console.log('episodes indexed : ' + Object.keys(eps).length + ' of ' + episodes.length);
  console.log('  summaries      : ' + nSum);
  console.log('  cast lists     : ' + nChar + ' (' + chars.size + ' distinct characters)');
  console.log('  quotes         : ' + qTotal + ' across ' + nQ + ' episodes');
  console.log('size             : ' + Math.round(json.length / 1024) + ' KB raw, ' +
    Math.round(zlib.gzipSync(Buffer.from(json), { level: 9 }).length / 1024) + ' KB gzipped');
  const missed = episodes.filter(n => !eps[n]);
  if (missed.length) console.log('NO DATA for: ' + missed.join(', '));

  if (WRITE) {
    fs.writeFileSync(guide.SEARCH_INDEX, json, 'utf8');
    console.log('\nwrote ' + guide.SEARCH_INDEX);
  } else {
    const old = fs.existsSync(guide.SEARCH_INDEX) ? fs.readFileSync(guide.SEARCH_INDEX, 'utf8') : '';
    console.log('\ndry run — ' + (old === json ? 'identical to the committed index' : 'would change the committed index'));
    console.log('pass --write to save');
  }
  console.log('='.repeat(62));
})().catch(e => { console.error('FAILED:', e.message); process.exit(1); });
