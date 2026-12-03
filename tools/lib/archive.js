/* archive.org: finding the items that hold Adventures in Odyssey audio, and
 * working out which episode each file is.
 *
 * Naming facts learned the hard way:
 *   - Item `aio-vol<NN>` is official album NN. The item titles confirm it
 *     ("Adventures in Odyssey Volume 53: The Green Ring Conspiracy").
 *   - Episodes that never made an album live in aio-vol00 (Lost Episodes) and
 *     aio-ofcharley (the Officer Harley Collection).
 *   - Episodes between album releases live in aio-seas01..12 (Odyssey
 *     Adventure Club), aio-passages and aio-ttc.
 *   - Three filename conventions are in use; vol77 is the odd one out.
 *   - A lettered suffix (047A, 988a) marks a bonus track, not an episode.
 *   - Two items repeat an episode number on the track that is really the NEXT
 *     episode (vol49's "623- Wooing Wooton" is 624; vol52's "677- Grandma's
 *     Christmas Visit" is 678). First file wins, so the real one survives.
 */
const { getJSON, sleep } = require('./net');

const SEARCH = 'https://archive.org/advancedsearch.php';

/* "01. 1006- School of Hard Knocks.m4a"  track no. + episode no.
   "01. 679 The Green Ring Conspiracy..."  the same without the dash
   "988. The Heavens Declare.mp3"          episode no. AS the track prefix (vol77) */
function parseFilename(name) {
  let m = name.match(/^\s*\d{1,3}[.\-]\s+(\d{1,4})([A-Za-z]?)\s*[-–.]\s*(.+)\.(mp3|m4a)$/i);
  if (m) return { ep: +m[1], suffix: m[2], title: m[3].replace(/_/g, ':') };
  m = name.match(/^\s*\d{1,3}[.\-]\s+(\d{1,4})([A-Za-z]?)\s+(.+)\.(mp3|m4a)$/i);
  if (m) return { ep: +m[1], suffix: m[2], title: m[3].replace(/_/g, ':') };
  m = name.match(/^\s*(\d{3,4})([A-Za-z]?)[.\-]\s+(.+)\.(mp3|m4a)$/i);
  if (m) return { ep: +m[1], suffix: m[2], title: m[3].replace(/_/g, ':') };
  return null;
}

async function listItems() {
  const ids = new Map();
  for (const q of ['identifier:(aio-*)', 'identifier:(AIO-*)', 'identifier:(*adventures-in-odyssey*)']) {
    const url = SEARCH + '?q=' + encodeURIComponent(q) +
      '&fl%5B%5D=identifier&fl%5B%5D=title&fl%5B%5D=mediatype&rows=400&output=json';
    const j = await getJSON(url);
    (j.response.docs || []).forEach(d => {
      if (d.mediatype === 'audio' || !d.mediatype) ids.set(d.identifier, d.title || '');
    });
    await sleep(900);
  }
  return [...ids].map(([id, title]) => ({ id, title }));
}

async function itemFiles(id) {
  const m = await getJSON('https://archive.org/metadata/' + id);
  return {
    id,
    title: (m.metadata || {}).title || '',
    files: (m.files || []).filter(f => /\.(mp3|m4a)$/i.test(f.name))
      .map(f => ({ name: f.name, size: +f.size || 0, length: f.length })),
  };
}

/* Map every episode number found across the given items to one audio file.
 * First file wins, which is what defuses the duplicate-number trap above. */
function indexEpisodes(items) {
  const byEp = {};
  for (const it of items) {
    for (const f of it.files) {
      const p = parseFilename(f.name);
      if (!p || p.suffix) continue;
      if (byEp[p.ep]) continue;
      byEp[p.ep] = { ep: p.ep, item: it.id, itemTitle: it.title, file: f.name, title: p.title, size: f.size };
    }
  }
  return byEp;
}

/* Cover art. A uniform ~180px thumbnail, and it resolves even for items whose
 * cover.jpg is unlisted. (odysseyscoop.com used to supply albums 1-43 but now
 * serves a self-signed certificate, so browsers refuse its images.) */
const coverUrl = itemId => 'https://archive.org/services/img/' + itemId;

module.exports = { listItems, itemFiles, indexEpisodes, parseFilename, coverUrl };
