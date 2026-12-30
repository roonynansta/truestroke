# Architecture

## Three parts

- **`packages/core`** is the engine, the document model and the SVG and PDF writers. It has no dependencies and never touches the DOM, so it runs in a worker, in Node and in tests.
- **`packages/project-format`** reads and writes `.truestroke` files and treats every file as untrusted.
- **`apps/studio`** is the app.

## The document

A `TrueStrokeDocument` is plain data: a canvas size, a background, a stack of layers and, for scans, the settings of each step. It is never changed in place. Every edit makes a new document that shares its unchanged parts with the old one, so undo is a list of documents and costs little memory (`document/history.ts`).

A layer holds vector objects, or a picture with marks painted on top. A `VectorObject` is a stroke or a filled shape made of Bezier paths whose points carry a thickness. Objects that came from a photo also keep their traced line (`raw`), so their correction can be changed or undone at any time.

The workflow owns five layers, known by role: original, prepared, extracted, refined and edits. The original can be hidden but not deleted.

## What happens when a setting changes

`state/workflow.ts` connects panels, engine and document.

1. Moving a slider asks a second worker for a small preview, always the latest one only.
2. Letting go runs the real step in the main worker.
3. The result replaces that step's layer as one undoable edit. Strokes you changed by hand carry `edited` and are left alone.

`extractKey` and `refineKey` record which settings the current lines came from. When they no longer match, the app says that a step is out of date.

Stopping a job ends the worker and starts a new one. That is the only reliable way to interrupt a tight loop, and it leaves the document untouched.

## Drawing on screen

`canvas/render.ts` draws the document on one canvas and keeps pictures of the layers that are not being changed. `canvas/controller.ts` turns pointer events into edits for every tool. React draws only the panels, so moving a pen does not re-render the interface.

## State

Zustand stores: `app` (settings, dialogs, messages), `editor` (document, history, selection, tool, view) and `viewport` (zoom and position).

## Storage

IndexedDB through Dexie holds three tables: projects, their pictures, and template files added on this device. The original upload is stored byte for byte. Saving is delayed a moment after each edit and forced when the page is hidden.

## Offline

The build lists every file it made and writes that list into a small service worker (`vite.config.ts`, `src/sw.js`). After the first visit, the app is served from the device. A new version waits until you agree to load it.

## Choices worth knowing

| Choice                           | Instead of     | Because                                                                   |
| -------------------------------- | -------------- | ------------------------------------------------------------------------- |
| Own image code                   | OpenCV.js      | Small, offline, nothing to free by hand, each step readable and tested    |
| Own canvas renderer              | Paper.js       | Thickness along a stroke is a first-class value, and layers can be cached |
| Documents as immutable snapshots | Command stack  | Undo cannot drift from what the edit really did                           |
| Two packages                     | Four or more   | A separate UI or vector package would have held little and added ceremony |
| Plain CSS with tokens            | A UI framework | The tool should look like itself                                          |
