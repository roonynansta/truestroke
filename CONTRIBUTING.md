# Contributing to TrueStroke

Thank you for helping. TrueStroke has one promise, and every change is held to it: **the drawing belongs to the artist.** The software may steady a line. It may not decide what the line should have been.

## Rules that do not bend

1. No generative AI touches a drawing.
2. No drawing leaves the device.
3. Every change to a drawing can be undone, and the original photo is never altered.
4. A shape keeps its form. The one exception is a line that anyone would call a circle: it comes out round. In doubt it stays as drawn, a switch turns this off, and the traced line is always kept.
5. No button that does nothing, and no result that was not computed.

## Getting started

```bash
npm ci
npm run dev
```

Before you open a pull request:

```bash
npm run typecheck && npm run lint && npm test && npm run build
npx playwright install && npm run test:e2e
```

`npm run format` formats the code.

## Adding a template

The easiest way to help. A template is one small file in [`templates/`](templates/README.md), and you can make it in the app without writing code. The guide there explains the format, how to try your file and what is checked.

## Where things go

- Image and stroke maths: `packages/core`. No DOM and no dependencies there.
- File reading and writing: `packages/project-format`. Treat every file as hostile.
- Interface: `apps/studio`. Use the tokens in `styles/base.css`, not new colours or sizes.

## Changing the engine

Run `npm run bench` before and after, and put both results in the pull request. `npx tsx scripts/look.ts <folder>` writes a sheet for each test drawing with the photo, the scan, the traced lines and the result. Look at them: numbers miss things that eyes catch.

A fix for a drawing that goes wrong should come with a test that failed before.

## Sharing real drawings

Real photographs of drawings are the most useful thing you can give. Share only your own work, and only if you agree to its being stored in the project under a free licence. Say what paper, pen and light you used.

## Reporting a problem

Say what you did, what you expected and what happened, with your browser and device. An exported `.truestroke` file helps a lot, but it holds your original photo, so attach one only if you are happy for others to see it.
