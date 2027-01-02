# The `.truestroke` file

Version 1. The file is a ZIP, so it can be opened with any archive tool.

```
manifest.json      What the file is
document.json      The drawing
thumbnail.png      Optional small picture
assets/1.jpg ...   The original photo and other pictures, byte for byte
```

## manifest.json

```json
{
  "format": "truestroke-project",
  "version": 1,
  "app": "TrueStroke Studio 1.1",
  "name": "Cat",
  "createdAt": "2026-12-29T15:00:00.000Z",
  "modifiedAt": "2026-12-29T15:20:00.000Z",
  "canvas": { "width": 2400, "height": 1800 },
  "assets": [{ "id": "a_x1", "type": "image/jpeg", "path": "assets/1.jpg", "bytes": 512000 }]
}
```

A reader refuses a `version` higher than the one it knows. Pictures may be PNG, JPEG, WebP or BMP.

## document.json

The `TrueStrokeDocument` type in `packages/core/src/document/document.ts`. In short:

- `width`, `height`, `background` (`#rrggbb` or `transparent`)
- `layers`, bottom to top. A `vector` layer has `objects`. A `raster` layer has an `asset` id and `marks` painted over it
- an object has `kind` (`stroke` or `shape`), `paths`, `color`, `opacity`, `origin` and, for scanned lines, `raw`
- a filled shape may have a `fill`: `material`, its two colours, pattern size and angle, how raised and shiny it is, and `over`, the box a fade runs across when it is not the shape's own
- letters have `text`: the words, the lettering style, size, spacing, bend and slant. Their shapes are stored too, so a reader that ignores `text` still draws them right
- an object may have a `trim` (an outline and a block behind it) or a `picture` (an asset cut out along the shape)
- an object may have a `role` that says what it was taken for when the drawing was coloured in one tap (`letter`, `banner`, `frame` and so on)
- a traced shape may have a `group`: the `part` (letter or thing) it is a piece of, and the `word` and `line` that part stands in. A `part` that ends in `-0` is the edge around everything
- a vector layer may have an `edge`, one outline around everything on it, with a `drop` that gives it depth and an `outer` line around that
- `look` remembers the colour set, how much thicker the lines were made, and which refinement the colours were fitted to
- `light` is the lamp that shades the fills: where it stands, how strong, soft or in steps
- `guide` says what a page is for (`thumbnail`, `picture`, `icon` or `logo`) and where drawings go. It is never exported
- a path has `closed` and `nodes`. A node has `x`, `y`, thickness `w`, the handles `inX inY outX outY` relative to the point, and `corner`
- `raw` keeps the traced line as a flat list: x, y, thickness, x, y, thickness, ...
- `scan` holds the settings of every step, or `null` for a blank drawing

Coordinates are canvas pixels with y pointing down.

## Safety

A project file may come from anyone, so `unpackProject` copies known fields only. It checks every number and colour, reads only the file names above, and refuses files that are larger than 300 MB, unpack to more than 900 MB, or hold more than 200 entries, 200 layers, 200,000 strokes or 4 million points. Nothing in a file is ever run.

## Using it from code

```ts
import { packProject, unpackProject, ProjectFormatError } from '@truestroke/project-format';

const { document, assets } = await unpackProject(bytes); // throws ProjectFormatError with a message for people
const file = await packProject({ document, assets });
```
