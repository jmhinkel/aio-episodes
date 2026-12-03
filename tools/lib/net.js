/* Paced, retrying HTTP.
 *
 * archive.org throttles hard: after a few hundred requests it returns waves of
 * 500/502 and connection resets that look exactly like dead links. A 404 is
 * real; a 5xx or a network error is not trustworthy until it has survived
 * several spaced retries. Everything here is deliberately slow for that reason
 * — and because aiowiki.com is a small fan wiki, not a CDN.
 */
const UA = { 'User-Agent': 'aio-episode-guide/1.0 (personal fan project; github.com/jmhinkel/aio-episodes)' };
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function getJSON(url, { tries = 4, gap = 2500 } = {}) {
  let last;
  for (let t = 0; t < tries; t++) {
    try {
      const r = await fetch(url, { headers: UA });
      if (r.ok) return await r.json();
      last = 'HTTP ' + r.status;
    } catch (e) { last = String((e.cause && e.cause.code) || e.message); }
    await sleep(gap * (t + 1));
  }
  throw new Error('getJSON failed after ' + tries + ' tries (' + last + '): ' + url);
}

/* Probe a media URL. Returns a status number, or 'ERR'.
 * 404 short-circuits: it is a real miss and retrying only wastes time. */
async function probe(url, { tries = 5, gap = 5000 } = {}) {
  let last;
  for (let t = 0; t < tries; t++) {
    try {
      const r = await fetch(url, { method: 'GET', headers: { ...UA, Range: 'bytes=0-1' } });
      if (r.status < 400 || r.status === 404) return r.status;
      last = r.status;
    } catch (e) { last = 'ERR'; }
    await sleep(gap * (t + 1));
  }
  return last;
}

/* Run jobs with a small worker pool and a gap between requests. */
async function pool(items, worker, { concurrency = 3, gap = 400, onProgress } = {}) {
  const out = [];
  let i = 0;
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (i < items.length) {
      const idx = i++;
      out[idx] = await worker(items[idx], idx);
      if (onProgress && out.filter(x => x !== undefined).length % 100 === 0) {
        onProgress(out.filter(x => x !== undefined).length, items.length);
      }
      await sleep(gap);
    }
  }));
  return out;
}

module.exports = { UA, sleep, getJSON, probe, pool };
