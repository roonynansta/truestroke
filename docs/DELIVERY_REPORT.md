# TrueStroke V1.0: delivery report

30 December 2026

## In short

TrueStroke V1.0 is built and working. A photo of a drawing goes in, editable strokes come out, and nothing leaves the device. All 168 engine and studio tests and all 34 browser tests pass. The weak side is proof on real drawings: only two notebook photos and one logo have been tried.

## What was built

An app that runs in the browser and works offline, with its own engine for finding and refining lines. It uses no generative AI, no paid service, no account and no tracking.

![From photo to export, in six steps](media/steps.jpg)

_Made by the app itself in a browser test. The photo is a computer-made test picture, not a real one. The last picture used a stronger correction than the fourth, and has a recoloured tail and one added brush line._

### Works fully

- **Scan:** find the page, drag its corners, straighten it, even out light, clean the paper
- **Lines:** pencil, ink, coloured pens, light pressure, ruled paper, logos, light art on dark
- **Refine:** steady the lines with every setting open, join small breaks, see how far each line moved
- **Draw:** pencil, pen, brush, eraser, curves, shapes, point editing, layers, undo, recolouring
- **Compare:** slider, side by side, and a movement map
- **Keep:** saves by itself in the browser, project files, recovery after a crash
- **Export:** PNG, JPG, WebP, SVG, PDF and the project file
- **Offline:** opens and works without a connection after the first visit

### Works in part

- **Overlapping passes:** strokes drawn over each other are blended or kept apart by distance alone
- **Page finding:** needs contrast between the paper and the table, otherwise the corners are set by hand
- **Pen pressure:** the code reads it, but no real pen has been tried
- **Paint layers:** basic brush and eraser only

### Left for later

HEIC photos, DXF and layered PSD export, brush tilt, plugins, local machine learning, and native apps.

## Where it is

- **Source code:** the private repository `roonynansta/truestroke`, branch `main`
- **Try it:** the private page "TrueStroke Studio", which leaves out offline use
- **Built app:** `truestroke-web-build.zip` in the project files, or `npm run build`, which writes `apps/studio/dist`

When this report was written, nothing was public and MIT was proposed. On 2 January 2027 the repository was made public under the MIT licence, with the app at [roonynansta.github.io/truestroke](https://roonynansta.github.io/truestroke/). Some internet providers do not reach GitHub Pages, so there is a second copy at [truestroke-five.vercel.app](https://truestroke-five.vercel.app/).

## Screenshots

|                                    |                                            |
| ---------------------------------- | ------------------------------------------ |
| ![Home](media/studio-home.png)     | ![Compare](media/studio-compare.png)       |
| ![Logo](media/studio-logo.png)     | ![Editing points](media/studio-points.png) |
| ![Tablet](media/studio-tablet.png) | ![Phone](media/studio-phone.png)           |

## Test results

| Check                            | Result        |
| -------------------------------- | ------------- |
| Unit                             | 94 of 94 pass |
| Whole engine on test drawings    | 50 of 50 pass |
| Studio, simulated browser        | 24 of 24 pass |
| Real browsers                    | 34 of 34 pass |
| Offline, in Chromium             | Pass          |
| Accessibility rules, both themes | Pass          |
| Type check, lint, build          | Pass          |

No failures are known. Chromium runs everything. Firefox and WebKit, the engine of Safari, run the full path from photo to export and nothing else.

The first browser runs found faults that the other tests had missed, such as projects that could not be saved in WebKit. [Testing](TESTING.md) lists them.

Three reviews of about 70 screenshots each, on desktop, tablet and phone sizes and in both themes, led to about 20 fixes in the layout.

## Accuracy

On eleven computer-made drawings, whose true lines are known, the average F1 score is 98.1 out of 100 at default settings. F1 counts both missed and invented lines. The hardest, overlapping passes, scores 89.8, because several passes are partly blended into one line. Invented logos match their originals by at least 97.8%. [The engine](ENGINE.md) has every number.

## Speed

From pressing _Find the lines_ to seeing them, in Chromium on GitHub's Linux machine without a graphics card, one job at a time:

| Picture     | Time  |
| ----------- | ----- |
| 512 x 512   | 2.7 s |
| 1024 x 1024 | 6.1 s |
| 2048 x 2048 | 9.9 s |
| 4000 x 3000 | 9.9 s |

Large photos take no longer because the app works at 2400 px unless told otherwise. The engine alone needs about 4 s for the 2048 picture in Node on another cloud machine (Xeon, 4 cores). Changing the refinement afterwards takes about a quarter of a second. No ordinary computer or phone has been timed.

## Limits

- **Works well:** clean pencil or ink outlines, technical drawings, cross-hatching, brush ink, flat logos
- **Difficult:** soft shading, smudges, washes, dense scribbles, hard shadows, gradients in logos
- **Can go wrong:** lines that cross at a very small angle, very faint yellow, printed rules at a paper fold
- **Storage:** projects live in one browser on one device, and clearing its data deletes them
- **Not tried:** real phones, real tablets, real pens

## What next

1. **Better strokes:** tell overlapping passes apart, and follow direction through crossings
2. **Local machine learning, as an option:** a small model on the device to separate shading, paper and lines
3. **Drawing feel:** tilt, pressure curves and more brushes, tested with real pens
4. **Native apps:** the same studio for tablets, and for desktops with Tauri
5. **More formats:** HEIC in, DXF and layered PSD out
6. **Plugins:** a stable way to add line finders, brushes and exporters
7. **Community:** a set of real drawings shared under a free licence, to measure against
