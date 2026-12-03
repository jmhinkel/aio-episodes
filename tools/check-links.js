#!/usr/bin/env node
/* Verify every audio link the guide serves.
 *
 *   node tools/check-links.js            all of them (~25 min, paced)
 *   node tools/check-links.js --sample 60
 *   node tools/check-links.js --from 800 --to 900
 *
 * Only 404s and failures that survive five spaced retries are reported.
 * archive.org throttling produces 5xx waves that look identical to dead
 * links, so anything less patient than this lies to you.
 */
const guide = require('./lib/guide');
const { probe, pool } = require('./lib/net');

const arg = (name, dflt) => {
  const i = process.argv.indexOf('--' + name);
  return i > -1 ? process.argv[i + 1] : dflt;
};

(async () => {
  const g = guide.read();
  let nums = Object.keys(g.U).map(Number).sort((a, b) => a - b);
  const from = +arg('from', 0), to = +arg('to', Infinity);
  nums = nums.filter(n => n >= from && n <= to);
  const sample = +arg('sample', 0);
  if (sample && sample < nums.length) {
    const step = nums.length / sample;
    nums = Array.from({ length: sample }, (_, i) => nums[Math.floor(i * step)]);
  }

  console.log('checking ' + nums.length + ' links…');
  const t0 = Date.now();
  const results = await pool(nums, async n => {
    const url = guide.cleanUrl(guide.decodeUrl(g.U[n]));
    return { n, url, title: (g.E[n] || [])[0] || '?', status: await probe(url) };
  }, { concurrency: 3, gap: 350, onProgress: (d, t) => process.stdout.write('  ' + d + '/' + t + '\n') });

  const bad = results.filter(r => r.status === 'ERR' || r.status >= 400);
  const byStatus = {};
  results.forEach(r => { byStatus[r.status] = (byStatus[r.status] || 0) + 1; });

  console.log('\n' + '='.repeat(62));
  console.log('checked ' + results.length + ' in ' + Math.round((Date.now() - t0) / 1000) + 's — ' + JSON.stringify(byStatus));
  if (!bad.length) { console.log('All links healthy.'); }
  else {
    console.log('BROKEN: ' + bad.length);
    const byItem = {};
    bad.forEach(b => {
      const it = guide.itemOf(g.U[b.n]) || 'other';
      (byItem[it] = byItem[it] || []).push(b.n);
    });
    Object.entries(byItem).forEach(([it, eps]) =>
      console.log('   ' + it + ' — ' + eps.length + ' ep(s): ' + eps.join(', ')));
    console.log('\nIf a whole archive item fails, it is probably pinned to a bad');
    console.log('/download/ replica. Switch those entries to the "V" (/serve/)');
    console.log('prefix — see tools/README.md.');
    bad.slice(0, 20).forEach(b => console.log('   #' + b.n + ' ' + b.status + ' ' + b.title));
  }
  console.log('='.repeat(62));
  process.exit(bad.length ? 1 : 0);
})().catch(e => { console.error('FAILED:', e.message); process.exit(1); });
