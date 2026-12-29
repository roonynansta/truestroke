# Test drawings

Everything in `synthetic/` is **computer-made**. `scripts/lib/drawings.ts` describes twelve drawings as exact curves. `scripts/lib/render.ts` then adds hand tremor, pencil grain, paper texture, uneven light and, for one, a photograph at an angle. Because the intended curves are known, tests can measure how far the engine's lines are from them.

![All twelve test drawings](all-twelve.jpg)

| File                | What it checks                                    |
| ------------------- | ------------------------------------------------- |
| 01-asymmetric-head  | A rough circle must stay asymmetric               |
| 02-cartoon-face     | Small features next to long curves                |
| 03-fine-pencil      | Thin, pale lines                                  |
| 04-thick-ink        | Bold lines and filled areas                       |
| 05-technical        | Straight lines and sharp corners                  |
| 06-crosshatch       | Many crossings                                    |
| 07-intentional-gaps | Wide breaks stay open                             |
| 08-accidental-gaps  | Small breaks can be joined                        |
| 09-uneven-light     | A shadow across the page                          |
| 10-angled-photo     | Page detection and straightening                  |
| 11-variable-width   | Pressure is kept                                  |
| 12-overlapping      | Several passes over the same line                 |

There are **no real photographs here yet**. Good results on these drawings do not prove that every real drawing works. To add a real one, put it in `real/` with a note naming the artist, the source and a licence that allows redistribution.

The PNG files are not stored in git. `npm run fixtures` writes them; the tests draw their own.
