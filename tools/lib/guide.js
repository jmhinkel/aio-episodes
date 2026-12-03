/* Reading and writing the guide's own data blocks in index.html.
 *
 * index.html is a single hand-maintained file. Its data lives on four lines
 * that these helpers find by prefix, so edits stay surgical and the rest of
 * the file is never reformatted.
 */
const fs = require('fs');
const path = require('path');

const REPO = path.join(__dirname, '..', '..');
const INDEX = path.join(REPO, 'index.html');
const SEARCH_INDEX = path.join(REPO, 'search-index.json');

/* URL prefixes used in _U. Must stay in step with _d() inside index.html.
 *   A = archive.org/download/   V = archive.org/serve/
 * Some archive items get pinned by the /download/ load balancer to a replica
 * that 500s; those items use V instead. See README. */
function decodeUrl(v) {
  if (!v) return null;
  const t = v[0], r = v.slice(1);
  if (t === 'S') return 'https://cdn.subsplash.com/audios/FMDDCD/' + r + '/audio.mp3';
  if (t === 'C') return 'https://dru9izvdrxecb.cloudfront.net/episodes/' + r + '.m4a';
  if (t === 'A') { const p = r.indexOf('|'); return 'https://archive.org/download/' + r.slice(0, p) + '/' + r.slice(p + 1); }
  if (t === 'V') { const p = r.indexOf('|'); return 'https://archive.org/serve/' + r.slice(0, p) + '/' + r.slice(p + 1); }
  if (t === 'F') return 'https://www.focusonthefamily.com/wp-content/uploads/' + r;
  return v;
}
const cleanUrl = u => u && u.indexOf('cloudfront.net') > -1 && u.indexOf('?') > -1 ? u.split('?')[0] : u;

/* archive item id for an entry, or null if it is not an archive-hosted one */
function itemOf(v) {
  if (!v || (v[0] !== 'A' && v[0] !== 'V')) return null;
  const r = v.slice(1);
  return r.slice(0, r.indexOf('|'));
}

function encodeArchive(itemId, file, prefix) {
  return (prefix || 'A') + itemId + '|' + encodeURIComponent(file).replace(/%2F/g, '/');
}

function read() {
  const text = fs.readFileSync(INDEX, 'utf8');
  const lines = text.split(/\r?\n/);
  const at = {
    U: lines.findIndex(l => l.startsWith('<script>var _U=')),
    E: lines.findIndex(l => l.startsWith('var _E=')),
    albums: lines.findIndex(l => l.startsWith('const ALBUMS = [')),
    years: lines.findIndex(l => l.startsWith('const YEAR_META = {')),
  };
  at.albumsEnd = lines.findIndex((l, i) => i > at.albums && l.trim() === '];');
  at.yearsEnd = lines.findIndex((l, i) => i > at.years && l.trim() === '};');
  for (const [k, v] of Object.entries(at)) if (v < 0) throw new Error('could not locate data block: ' + k);

  const lit = (s, strip) => eval('(' + s.replace(strip, '').replace(/;?$/, '') + ')');
  return {
    lines, at,
    U: lit(lines[at.U], '<script>var _U='),
    E: lit(lines[at.E], 'var _E='),
    albums: lit(lines.slice(at.albums, at.albumsEnd + 1).join('\n'), 'const ALBUMS = '),
    years: lit(lines.slice(at.years, at.yearsEnd + 1).join('\n'), 'const YEAR_META = '),
  };
}

const serMap = o => Object.keys(o).sort((a, b) => a - b).map(k => k + ':' + JSON.stringify(o[k])).join(',');
const serAlbum = a => '{' +
  (a.num === null ? 'num:null,lbl:' + JSON.stringify(a.lbl) : 'num:' + a.num) +
  ',title:' + JSON.stringify(a.title) +
  (a.art ? ',art:' + JSON.stringify(a.art) : '') +
  ',eps:[' + a.eps.join(',') + ']}';

/* Writes the four blocks back, preserving the file's CRLF line endings.
 * Round-trips byte-identically when nothing has changed. */
function write(g, { backup = true } = {}) {
  // the splice below rebuilds ALBUMS then YEAR_META from original indexes
  if (!(g.at.albums < g.at.albumsEnd && g.at.albumsEnd < g.at.years && g.at.years < g.at.yearsEnd)) {
    throw new Error('unexpected data block order in index.html — refusing to write');
  }
  if (backup) fs.copyFileSync(INDEX, INDEX + '.bak');
  const L = g.lines.slice();
  L[g.at.U] = '<script>var _U={' + serMap(g.U) + '};';
  L[g.at.E] = 'var _E={' + serMap(g.E) + '};';

  const albumLines = ['const ALBUMS = ['].concat(
    g.albums.map((a, i) => serAlbum(a) + (i < g.albums.length - 1 ? ',' : '')), ['];']);
  const yrKeys = Object.keys(g.years).sort((a, b) => a - b);
  const yearLines = ['const YEAR_META = {'].concat(
    yrKeys.map((y, i) => '  ' + y + ':{tag:' + JSON.stringify(g.years[y].tag) + '}' + (i < yrKeys.length - 1 ? ',' : '')),
    ['};']);

  // splice the longest-running block first so earlier indexes stay valid
  const out = L.slice(0, g.at.albums)
    .concat(albumLines)
    .concat(L.slice(g.at.albumsEnd + 1, g.at.years))
    .concat(yearLines)
    .concat(L.slice(g.at.yearsEnd + 1));
  fs.writeFileSync(INDEX, out.join('\n').replace(/\r?\n/g, '\r\n'), 'utf8');
}

const maxEpisode = E => Math.max.apply(null, Object.keys(E).map(Number));

module.exports = { REPO, INDEX, SEARCH_INDEX, read, write, decodeUrl, cleanUrl, itemOf, encodeArchive, maxEpisode };
