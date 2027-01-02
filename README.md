<p align="center"><img src="apps/studio/public/icons/icon.svg" width="88" alt="" /></p>

<h1 align="center">TrueStroke Studio</h1>
<p align="center"><strong>Your art. Your lines. Refined, not regenerated.</strong></p>

TrueStroke turns a photo of a drawing on paper into clean strokes you can edit. It finds the lines you drew, steadies the small tremors of a hand, and leaves the drawing itself alone. It runs in the browser, works offline, and never sends your art anywhere.

**[Open TrueStroke in your browser](https://truestroke-five.vercel.app/)**

If that address does not open for you, try [the copy on GitHub](https://roonynansta.github.io/truestroke/).

![A tilted phone photo of a cat drawing on a table, and the clean strokes made from it](docs/media/before-after-angled-cat.jpg)
![A brush drawing of a fish, and the strokes made from it](docs/media/before-after-brush-fish.jpg)
![A hatched pear, and the strokes made from it](docs/media/before-after-hatched-pear.jpg)

_Left: input. Right: what the engine in this repository made from it with its default settings. The inputs are computer-made test drawings, not real photographs; see [Test drawings](tests/fixtures/README.md)._

![The studio: a cat drawn from a photo, one line opened to show its points](docs/media/studio-points.png)

|                                                                        |                                                        |                                                   |
| ---------------------------------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------- |
| ![The photo beside the refined drawing](docs/media/studio-compare.png) | ![A logo traced as shapes](docs/media/studio-logo.png) | ![Layers on a phone](docs/media/studio-phone.png) |

|                                                                                                     |                                                                   |
| --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| ![On a phone: clean lines, one tap of colour, and the finished badge](docs/media/studio-colour.jpg) | ![The templates that come with the app](docs/media/templates.jpg) |

## What it is for

Artists who draw on paper usually have two choices: trace everything again by hand, or give the drawing to an image generator that returns a different one. TrueStroke is a third way.

- **It measures, it does not imagine.** There is no generative AI. Every stroke starts from ink that is in your photo.
- **It is careful with shape.** A lopsided head stays lopsided. Corners stay corners. Only what is plainly meant as a circle, like a sun or a wheel, comes out truly round, and one switch leaves that as drawn too.
- **Nothing is lost.** The photo you import is kept byte for byte, every step can be undone, and every setting can be changed later.
- **You are the judge.** Compare with the original at any time, or have the canvas show how far each line moved.

## Features

| Step        | What you can do                                                                                                                                                                                                                                                                                                                                                                                 |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Scan**    | Import JPG, PNG, WebP or BMP, take a photo, drop or paste. The page is found and straightened; drag the corners to crop or correct it by hand. Rotate, even out shadows, whiten the paper, adjust exposure and contrast, reduce noise                                                                                                                                                           |
| **Lines**   | Modes for pencil, ink, technical, fine and rough drawings, logos and flat art, or your own settings. Handles dark on light and light on dark. Finds light and coloured pens, keeps each pen's colour, and takes out the printed lines of notebook paper. Centre lines with thickness, or filled outlines                                                                                        |
| **Refine**  | One **Smoothness** slider irons out wobbles and keeps corners; line ends meet the lines they were heading for, and circles come out round, also when something hides a part of them. Detail, corners, furthest movement, number of points, thickness and breaks are under Fine control                                                                                                          |
| **Draw**    | Pencil, pen, brush, eraser, curve, line, rectangle, ellipse; select, lasso, scale, rotate, edit points, colour picker; pressure from a stylus                                                                                                                                                                                                                                                   |
| **Colour**  | Colour a whole drawing like a game logo in one tap, in six colour sets: glossy fades, highlights, bevels, thick double outlines and depth. In a traced logo or title card, tap a letter, word or colour and change it with all its shades. Or go part by part with the bucket, plain colours and patterns, and a light you can drag. Text in nine lettering styles with outline, depth and bend |
| **Pages**   | Templates for YouTube thumbnails, game thumbnails, game icons and logos; add a [template file](templates/README.md) or save a page as one; put one drawing on another page; see how it looks at small sizes. See [Colouring, text and templates](docs/COLOUR_AND_TEMPLATES.md)                                                                                                                  |
| **Layers**  | Original, corrected page, extracted lines, refined strokes and your own; hide, lock, fade, reorder, duplicate; paint layers with a real eraser                                                                                                                                                                                                                                                  |
| **Compare** | Slider or side by side between photo, scan, lines and result; your drawing in faint blue under the new lines; and a map of how far every line moved                                                                                                                                                                                                                                             |
| **Keep**    | Saves by itself in the browser, with a gallery, search and project files                                                                                                                                                                                                                                                                                                                        |
| **Export**  | PNG, JPG, WebP, SVG, PDF and `.truestroke`                                                                                                                                                                                                                                                                                                                                                      |

It installs like an app, works offline after the first visit, has a dark and a light theme, and is laid out for desktop, tablet and phone. On a phone it opens in an easy view with three steps: Clean, Colour and Finish.

## Run it

You need [Node.js](https://nodejs.org) 22 or newer.

```bash
npm ci
npm run dev
```

Then open the address it prints. To make the version you would put on a web host:

```bash
npm run build     # writes apps/studio/dist
npm run preview   # serves that folder on your computer
```

The build is a folder of static files. [Deployment](docs/DEPLOYMENT.md) covers GitHub Pages, Netlify, Cloudflare Pages and Vercel.

## Test it

```bash
npm run typecheck
npm run lint
npm test                      # engine, project files and the studio's logic
npx playwright install        # once, downloads test browsers
npm run test:e2e              # the built app in Chromium, Firefox and WebKit
npm run bench                 # accuracy and speed
```

What each suite covers, and the latest real results, are in [Testing](docs/TESTING.md).

## How it is put together

```
apps/studio               The app: React for panels, a canvas renderer for the art, a worker for the engine
packages/core             The engine and the document model. Plain TypeScript, no DOM, no dependencies
packages/project-format   Reading, checking and writing .truestroke files
tests                     unit, integration, ui (jsdom with real canvas pixels), e2e (browsers)
scripts                   Test drawings, benchmark, contact sheets
```

- [The engine](docs/ENGINE.md): how lines are found and refined, with measurements
- [Architecture](docs/ARCHITECTURE.md): the app, its state, and why it is built this way
- [Project file format](docs/PROJECT_FORMAT.md)
- [Accessibility](docs/ACCESSIBILITY.md)
- [Delivery report for 1.0](docs/DELIVERY_REPORT.md)

## Files

| In                                                 | Out                                                                                                    |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| JPG, PNG, WebP, BMP up to 80 MB, and `.truestroke` | PNG, WebP (with or without background), JPG, SVG with real curves, PDF with real curves, `.truestroke` |

iPhone photos in HEIC format are not opened, because most browsers cannot read them. Save them as JPEG first.

## Offline and private

After one visit the app is stored on the device and opens without a connection. Projects live in that browser's own storage: they are not backed up, not synced, and are deleted if you clear the browser's data. Export a project file to keep a copy.

There is no server, account, analytics or tracking. The page's security policy only allows it to talk to the place it was loaded from, so your drawings cannot be sent elsewhere.

## Known limits

- **Real photos are harder than clean drawings.** On 704 real photos of hand-drawn charts, version 1.1 finds on average 95% of the boxes, 98% of the words and 87% of the arrows with its default settings. See [Measurements](docs/ENGINE.md#real-photos-and-scans).
- **Soft shading, smudges and washes** are not lines. They come out as noise, as filled patches, or not at all.
- **Lines drawn over each other several times** are blended into one or left as several, depending on the _Blend_ setting. The engine cannot know which pass you meant.
- **Logos and title cards** become flat shapes, so soft fades turn into steps of colour. From a small or blurred picture the finest details, such as a clock face, look rough; the original file gives a cleaner result than a screenshot. The words are shapes, not text: to say something else, delete them and add new text. Shiny icons in one colour come out simple, as an outline and one colour.
- **Coloured pens** keep their colour, one colour for each pen. Very faint yellow can get lost.
- **Ruled and squared paper** is recognised and its lines are taken out, but short bits can remain at folds. You can switch this off.
- **Crossings at a very small angle** can swap which line continues where.
- **Very large photos** are worked on at up to 4096 px on the long side. The full original is still kept.
- **Project files and settings stay on one device.** There is no cloud.

More detail is in [The engine](docs/ENGINE.md#where-it-struggles).

## Roadmap

1. **Better strokes:** tell apart overlapping passes, and use stroke speed and direction cues at crossings
2. **Local machine learning, only as an option:** a small model that runs on the device to separate shading, ruled paper and lines
3. **Drawing feel:** tilt, pressure curves, more brushes
4. **Tablet and desktop apps:** the same studio in a native shell such as Tauri
5. **More formats:** DXF for technical drawings, layered PSD, OpenRaster
6. **Plugins:** a stable interface for new extractors, brushes and exporters
7. **Community:** a set of real drawings, shared by artists under a free licence, to measure against

## Taking part

See [CONTRIBUTING](CONTRIBUTING.md) and [SECURITY](SECURITY.md). Changes are listed in the [CHANGELOG](CHANGELOG.md).

## Licence

TrueStroke is free to use, change and share under the [MIT licence](LICENSE). The software TrueStroke builds on is listed in [Third-party licences](docs/THIRD_PARTY.md), and all of it is compatible with MIT.

TrueStroke is made by DS Studio.
