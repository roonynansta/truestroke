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

29 December 2026, on a Linux cloud machine with Node 22.

| Check                              | Result                            |
| ---------------------------------- | --------------------------------- |
| Type check, lint, formatting       | Clean                             |
| Unit                               | 94 of 94 pass                     |
| Integration                        | 29 of 29 pass                     |
| Studio in jsdom                    | 22 of 22 pass                     |
| Production build and `check-build` | Pass                              |
| Browser tests                      | **31 written, not run yet**       |
| Look in a real browser             | **Not reviewed yet**              |
| Real photographs                   | Two, judged by eye; none measured |

Browser tests could not run on that machine, because it has no browser. They run in GitHub Actions (`.github/workflows/ci.yml`) once the repository is there. Until they have, layout, touch, real offline use and browser differences count as unproven.
