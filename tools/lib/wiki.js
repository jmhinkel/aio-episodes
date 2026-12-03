/* Two wikis supply everything archive.org does not.
 *
 * Wikipedia's "List of Adventures in Odyssey episodes" gives titles, air years
 * and album membership. aiowiki.com gives the summary, cast, quotes, theme and
 * scripture that feed the search index.
 *
 * Traps encoded below:
 *   - aiowiki's API is at /w/api.php, NOT /api.php (which 404s).
 *   - Look up aiowiki pages by enumerating "Category:<year> Season Episodes"
 *     and reading the infobox ep_num. Guessing "NNN: Title" fails often,
 *     because titles vary ("Part 2" vs "Part 2 of 2").
 *   - A section must be sliced by index. With the /m flag a `$` terminator
 *     matches the end of the heading line and captures nothing.
 *   - Two different Cast templates are in use.
 *   - The last quote in a page runs on into the closing }} and the trailing
 *     [[Category:...]] links.
 *   - On Wikipedia, only the "Episodes" section is season-scoped; later
 *     sections re-list episodes where the last-seen season heading is stale.
 *   - Wikipedia bullets often append commentary after the closing quote.
 */
const { getJSON, sleep } = require('./net');

const AIOWIKI = 'https://www.aiowiki.com/w/api.php';
const WIKIPEDIA = 'https://en.wikipedia.org/w/api.php';

const strip = s => (s || '')
  .replace(/<ref[^>]*>[\s\S]*?<\/ref>/gi, '').replace(/<ref[^>]*\/>/gi, '')
  .replace(/\[\[File:[^\]]*\]\]/gi, '')
  .replace(/\[\[Category:[^\]]*\]\]/gi, '')
  .replace(/\[\[([^|\]]+)\|([^\]]+)\]\]/g, '$2').replace(/\[\[|\]\]/g, '')
  .replace(/\{\{\s*!\s*\}?\}?/g, '')
  .replace(/'''?/g, '').replace(/<[^>]+>/g, '')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'")
  .replace(/\s+/g, ' ')
  .replace(/^[{}\s|]+/, '').replace(/[{}\s|]+$/, '')
  .trim();

function section(wt, name) {
  const start = new RegExp('^==\\s*' + name + '\\s*==[ \\t]*$', 'mi');
  const m = wt.match(start);
  if (!m) return null;
  const rest = wt.slice(m.index + m[0].length);
  const next = rest.search(/^==[^=][\s\S]*?==[ \t]*$/m);
  return (next === -1 ? rest : rest.slice(0, next)).trim() || null;
}

function infobox(wt, key) {
  const m = wt.match(new RegExp('(?:^|\\|)\\s*' + key + '\\s*=\\s*([^|\\n]*)', 'mi'));
  return m ? strip(m[1]) : null;
}

function castCharacters(wt) {
  const cast = section(wt, 'Cast');
  if (!cast) return [];
  const out = [];
  const clean = raw => {
    const name = strip(raw).replace(/\s*\([a-z0-9]\)\s*$/i, '').trim();
    return name && name.length < 48 && !/^\d+$/.test(name) ? name : null;
  };
  const hybrid = cast.match(/\{\{\s*Hybrid Cast([\s\S]*?)\}\}/i);
  if (hybrid) {
    hybrid[1].split('\n').forEach(line => {
      const first = (line.split('|').map(s => s.trim()).filter(Boolean))[0];
      if (!first || /=/.test(first)) return;     // S<n>=Display override row
      const n = clean(first); if (n) out.push(n);
    });
  }
  const re = /\|\s*Character(\d+)\s*=\s*([^|\n}]+)/gi;
  let m;
  while ((m = re.exec(cast))) { const n = clean(m[2]); if (n) out.push(n); }
  return [...new Set(out)];
}

function quotes(wt) {
  const q = section(wt, 'Quotes');
  if (!q) return [];
  const out = [];
  const re = /\|\s*quote(\d+[a-z]?)\s*=\s*([^\n|]*(?:\n(?!\s*\|)[^\n|]*)*)/gi;
  let m;
  while ((m = re.exec(q))) {
    const text = strip(m[2].split('}}')[0]);
    if (text && text.length > 3) out.push(text);
  }
  return out;
}

function parseEpisodePage(wt) {
  const sum = section(wt, 'Summary');
  return {
    ep: (infobox(wt, 'ep_num') || '').replace(/^0+/, ''),
    summary: sum ? strip(sum) : '',
    chars: castCharacters(wt),
    quotes: quotes(wt),
    theme: infobox(wt, 'theme') || '',
    scripture: [infobox(wt, 'book'), infobox(wt, 'verse')].filter(Boolean).join(' ').trim(),
  };
}

async function seasonPages(year) {
  const titles = [];
  let cont = null;
  do {
    let u = AIOWIKI + '?action=query&list=categorymembers&cmnamespace=0&cmlimit=500&format=json&formatversion=2' +
      '&cmtitle=' + encodeURIComponent('Category:' + year + ' Season Episodes');
    if (cont) u += '&cmcontinue=' + encodeURIComponent(cont);
    const j = await getJSON(u);
    ((j.query && j.query.categorymembers) || []).forEach(x => titles.push(x.title));
    cont = j.continue ? j.continue.cmcontinue : null;
    await sleep(700);
  } while (cont);
  return titles;
}

/* Last resort when a page is not under the title the guide uses: ask the wiki
 * to search. Episode 438 is "A Lyin' Tale" in the guide and "Lyin' Tale" on the
 * wiki, which no amount of title construction will find. */
async function searchTitles(query, limit = 5) {
  const j = await getJSON(AIOWIKI + '?action=query&list=search&format=json&formatversion=2' +
    '&srlimit=' + limit + '&srsearch=' + encodeURIComponent(query));
  return ((j.query && j.query.search) || []).map(s => s.title);
}

async function fetchPages(titles) {
  const out = {};
  for (let i = 0; i < titles.length; i += 20) {
    const j = await getJSON(AIOWIKI + '?action=query&prop=revisions&rvprop=content&rvslots=main' +
      '&format=json&formatversion=2&redirects=1&titles=' + encodeURIComponent(titles.slice(i, i + 20).join('|')));
    ((j.query && j.query.pages) || []).forEach(p => {
      const wt = p.revisions && p.revisions[0] && p.revisions[0].slots ? p.revisions[0].slots.main.content : null;
      if (wt) out[p.title] = wt;
    });
    await sleep(1500);
  }
  return out;
}

/* ---- Wikipedia: episode titles, air years and album membership ---- */

async function wikipediaSource() {
  const j = await getJSON(WIKIPEDIA + '?action=parse&page=List_of_Adventures_in_Odyssey_episodes' +
    '&prop=wikitext&format=json&formatversion=2');
  return j.parse.wikitext;
}

function parseEpisodeList(wt) {
  const all = wt.split(/\r?\n/);
  const s = all.findIndex(l => /^==\s*Episodes\s*==/i.test(l));
  const e = all.findIndex((l, i) => i > s && /^==[^=]/.test(l));
  const eps = {};
  let year = null;
  for (let i = s; i < e; i++) {
    const L = all[i];
    const h = L.match(/^===\s*Season\s+\d+\s*\((\d{4})(?:[–\-]\d{2,4})?\)\s*===/i);
    if (h) { year = +h[1]; continue; }
    const bq = L.match(/^\*\s*(\d{1,4})\s*:\s*["“”]([^"“”]+)["“”]/);
    if (bq) { const n = +bq[1]; if (!eps[n]) eps[n] = { title: strip(bq[2]), year }; continue; }
    const b = L.match(/^\*\s*(\d{1,4})\s*:\s*(.+?)\s*$/);
    if (b) { const n = +b[1]; if (!eps[n]) eps[n] = { title: strip(b[2]).replace(/^["“”]|["“”]$/g, ''), year }; }
  }
  return eps;
}

function parseAlbumList(wt) {
  const all = wt.split(/\r?\n/);
  const s = all.findIndex(l => /^==\s*Episodes by Album\s*==/i.test(l));
  const e = all.findIndex((l, i) => i > s && /^==[^=]/.test(l));
  const albums = [];
  let cur = null;
  for (let i = s + 1; i < e; i++) {
    const h = all[i].match(/^'{3,5}(.+?)'{3,5}\s*(?:\((\d{4})[^)]*\))?\s*$/);
    if (h) { cur = { name: h[1].replace(/'{2,}/g, '').trim(), year: h[2] ? +h[2] : null, eps: [] }; albums.push(cur); continue; }
    const b = all[i].match(/^\*\s*(\d{1,4})\s*:/);
    if (b && cur) cur.eps.push(+b[1]);
  }
  return albums;
}

module.exports = {
  AIOWIKI, WIKIPEDIA, strip, section, infobox, parseEpisodePage,
  seasonPages, fetchPages, searchTitles, wikipediaSource, parseEpisodeList, parseAlbumList,
};
