# Testing

| Suite               | Runs in                                   | Covers                                                                                                                                                                      |
| ------------------- | ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tests/unit`        | Node                                      | Image steps, tracing, corners, smoothing, gaps, curve fitting, shape safeguards, layers, history, SVG, PDF, project files, hostile files, colour contrast, the offline code |
| `tests/integration` | Node                                      | The whole engine on the twelve test drawings, measured against their true lines                                                                                             |
| `tests/ui`          | jsdom with a real canvas implementation   | Every tool, layers, undo, the photo workflow from import to export and back, stopping a job, broken files, automated accessibility rules                                    |
| `tests/e2e`         | Chromium, Firefox, WebKit with Playwright | The built app: the full artist's path, reload and reopen, files on disk, offline, tablet and phone sizes, touch, keyboard, accessibility rules, console errors              |
| `check-build`       | Node                                      | Every file of the production build can be fetched, from a sub-folder too                                                                                                    |

`tests/e2e/look.spec.ts` makes the screenshots that people review by eye. It asserts nothing about looks.

## Latest results

30 December 2026. Unit, integration and jsdom tests on a Linux cloud machine with Node 22; everything on GitHub Actions too.

| Check                              | Result                                              |
| ---------------------------------- | --------------------------------------------------- |
| Type check, lint, formatting       | Clean                                               |
| Unit                               | 94 of 94 pass                                       |
| Integration                        | 50 of 50 pass                                       |
| Studio in jsdom                    | 24 of 24 pass                                       |
| Production build and `check-build` | Pass                                                |
| Browser tests                      | 34 of 34 pass: Chromium, and one path in the others |
| Look in a real browser             | Three reviews of about 70 screenshots each          |
| Real photographs                   | Two and one logo, judged by eye; none measured      |

Firefox and WebKit, the engine of Safari, run the full path from photo to exported file. The other browser tests run in Chromium only. Touch is tested with an emulated phone and tablet, not with a real one, and nothing has been tried with a real pen.

### What the first browser runs found

- A small font was refused by the page's own security policy
- Pages stored for offline use were not found again after a reload
- Closing a dialog lost the keyboard focus
- The list of layers had room for one row
- "Corrected page" showed the uncorrected photo until the corrected one was ready
- Projects could not be saved in WebKit, which refuses to store Blobs in a private window

## Screenshots from GitHub

The `browsers` job in `.github/workflows/ci.yml` puts the newest screenshots on a branch of their own, `screenshots`. That branch is overwritten on every run and shares no history with `main`.
