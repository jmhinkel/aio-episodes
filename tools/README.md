# Maintenance tooling

The site is two files — `index.html` and `search-index.json` — both generated
from external sources. These scripts regenerate them. Node 18+, no dependencies.

```
node tools/check-new.js                    anything new to add?
node tools/check-links.js                  are all the audio links alive?
node tools/build-index.js [--write]        rebuild the search index
node tools/add-episodes.js [--write]       extend the guide
```

Everything is dry-run by default. `--write` on `add-episodes` saves
`index.html.bak` first.

## Routine check

Run `check-new.js` every few months. It reports three things: episodes that are
addable now, episodes Wikipedia lists but nobody has mirrored yet, and audio for
episodes Wikipedia does not list. When something is addable:

```
node tools/add-episodes.js                 read the plan
node tools/add-episodes.js --write
node tools/build-index.js --write          summaries for the new episodes
# open the page, check Album mode and the player, then commit
```

## Where the data comes from

| What | Source |
|---|---|
| Audio | archive.org items, mostly `aio-vol<NN>` |
| Cover art | `archive.org/services/img/<item>` |
| Titles, air years, album membership | Wikipedia, "List of Adventures in Odyssey episodes" |
| Summaries, cast, quotes, themes | aiowiki.com |

## Things that will bite you

**`_U` URL prefixes.** `A` = `archive.org/download/`, `V` = `archive.org/serve/`,
`S` = Subsplash, `C` = a dead CloudFront host, `F` = Focus uploads. `lib/guide.js`
must stay in step with the `_d()` function inside `index.html`.

**archive.org throttling looks exactly like dead links.** After a few hundred
requests it returns waves of 500/502 and connection resets. A 404 is real;
a 5xx is not, until it has survived several spaced retries. A sweep that
reported 197 failures once came back 100% healthy on a patient re-run. Never
report a link dead on one failed request.

**Some items get pinned to a bad `/download/` replica.** Distinct from
throttling: `/download/` sends every request for that item to one `.ca` node
that 500s nine times in ten, while `/serve/` reaches a healthy one. Fix by
switching those entries from the `A` prefix to `V`. Four items needed this
(`aio-seas01`, `aio-seas04`, `aio-seas09`, `aio-vol23`); as of Dec 2026 the
underlying fault has cleared, but the `V` prefixes are harmless and were left.

**Three filename conventions.** `NN. EEE- Title.ext` is the usual one, some
items drop the dash, and `aio-vol77` uses the episode number *as* the track
prefix (`988. The Heavens Declare.mp3`). Missing that one left a six-episode
hole that looked like absent audio.

**Duplicate episode numbers.** `aio-vol49` and `aio-vol52` each repeat a number
on the track that is really the *next* episode — vol49's "623- Wooing Wooton"
is 624, vol52's "677- Grandma's Christmas Visit" is 678. `indexEpisodes` keeps
the first file for a number, so the real one survives. Letting a later file win
silently destroys the earlier episode.

**aiowiki's API is at `/w/api.php`.** `/api.php` 404s.

**Find aiowiki pages by category, not by title.** Enumerate
`Category:<year> Season Episodes` and read the infobox `ep_num`. Guessing
`NNN: Title` fails on title variants ("Part 2" vs "Part 2 of 2").

**Slice wiki sections by index, not with one regex.** With the `/m` flag a `$`
terminator matches the end of the heading line and captures nothing — a bug
that silently produced empty summaries everywhere while the infobox fields
still looked fine.

**Two Cast templates** are in use (`{{Hybrid Cast}}` with pipe rows, and
`{{Episode Cast}}` with `CharacterN =` fields). Handling only the first loses
cast for a large share of episodes.

**Quotes run on past their template.** The last quote on a page swallows the
closing `}}` and any trailing `[[Category:...]]` links. Cut at `}}` before
cleaning.

**On Wikipedia, only the `== Episodes ==` section is season-scoped.** Later
sections re-list episodes, where the last-seen season heading is stale — which
once assigned 1999 episodes to the year 2026. Bullets also append commentary
after the closing quote, so take only what is inside the first quote pair.

**Albums are not in episode order.** Album 3 opens with episode 20, album 2 with
episode 31. Sorting albums by lowest episode number scrambles Album mode into
`1, 3, 6, 2, 4, 5…`. Sort numbered albums by number, and slot unnumbered
collections after whichever album their range follows.

**odysseyscoop.com is unusable.** It supplied cover art for albums 1–43 until
its TLS certificate went self-signed (noticed Sep 2026), at which point browsers
refused the images and those albums silently fell back to grey placeholders. All
art now comes from archive.org.

**The monthly `AIO-YYYY-MM` items are reruns**, not new episodes — they are
OnePlace broadcast recordings of the back catalogue. Not a source for new
episodes, though potentially a fallback source for old ones.
