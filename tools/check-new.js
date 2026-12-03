#!/usr/bin/env node
/* Is there anything to add to the guide?
 *
 *   node tools/check-new.js
 *
 * Reports episodes that exist beyond the guide's current ceiling, splitting
 * them into ones with mirrored audio (addable now) and ones Wikipedia knows
 * about but nobody has uploaded yet (wait).
 */
const guide = require('./lib/guide');
const arc = require('./lib/archive');
const wiki = require('./lib/wiki');
const { sleep } = require('./lib/net');

(async () => {
  const g = guide.read();
  const have = new Set(Object.keys(g.E).map(Number));
  const ceiling = guide.maxEpisode(g.E);
  console.log('guide currently holds ' + have.size + ' episodes, up to #' + ceiling + '\n');

  process.stdout.write('scanning archive.org items… ');
  const items = await arc.listItems();
  console.log(items.length + ' candidates');
  const full = [];
  for (let i = 0; i < items.length; i++) {
    try { const f = await arc.itemFiles(items[i].id); if (f.files.length) full.push(f); } catch (e) { /* skip */ }
    if (i % 40 === 0) process.stdout.write('.');
    await sleep(150);                     // pace it; unpaced bulk metadata triggers throttling
  }
  console.log('\n' + full.length + ' items with audio');

  const byEp = arc.indexEpisodes(full);
  const audioFor = n => byEp[n];

  process.stdout.write('reading Wikipedia episode list… ');
  const wt = await wiki.wikipediaSource();
  const listed = wiki.parseEpisodeList(wt);
  const listedNums = Object.keys(listed).map(Number).sort((a, b) => a - b);
  console.log('lists up to #' + listedNums[listedNums.length - 1]);

  const missing = listedNums.filter(n => !have.has(n));
  const addable = missing.filter(n => audioFor(n));
  const waiting = missing.filter(n => !audioFor(n));

  console.log('\n' + '='.repeat(62));
  if (!missing.length) {
    console.log('Nothing new. The guide covers every episode Wikipedia lists.');
  } else {
    console.log('ADDABLE NOW (metadata + mirrored audio): ' + addable.length);
    addable.forEach(n => console.log('   #' + n + '  ' + listed[n].title +
      '  (' + listed[n].year + ')  <- ' + byEp[n].item));
    console.log('\nWAITING ON AUDIO (listed, not yet mirrored): ' + waiting.length);
    waiting.forEach(n => console.log('   #' + n + '  ' + listed[n].title + '  (' + listed[n].year + ')'));
    if (addable.length) console.log('\nRun:  node tools/add-episodes.js        (dry run)');
  }

  // audio that exists for episodes the guide does not list at all
  const orphanAudio = Object.keys(byEp).map(Number)
    .filter(n => !have.has(n) && !listed[n] && n <= ceiling + 200).sort((a, b) => a - b);
  if (orphanAudio.length) {
    console.log('\nAudio found for episodes Wikipedia does not list: ' + orphanAudio.join(', '));
  }
  console.log('='.repeat(62));
})().catch(e => { console.error('FAILED:', e.message); process.exit(1); });
