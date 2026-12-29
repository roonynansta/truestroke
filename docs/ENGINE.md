# The engine

Everything here is in `packages/core`. It is ordinary image processing and geometry: no trained model and no generative AI. The same input and settings always give the same result.

## From photo to strokes

```
photo -> page -> scan -> ink -> skeleton -> traced lines -> refined strokes
```

### 1. Page (`image/paper.ts`, `image/perspective.ts`)

The largest bright region is found, its convex hull is reduced to four corners, and those corners give a perspective transform. The result is cut 1.2% inside the page so that the edge of the paper is not traced. If the shape is not a believable sheet, the whole photo is used and the app says so.

### 2. Scan (`image/background.ts`, `image/prepare.ts`)

The brightness of the paper is estimated cell by cell and smoothed, which removes shadows. Cells that are mostly ink are filled in from their neighbours, so a black shape is not mistaken for dark paper. Then come exposure, contrast, white point, noise and paper texture. The noise step removes isolated specks but keeps one-pixel lines, which an ordinary median filter would erase.

### 3. Ink (`extract/extract.ts`, `extract/mask.ts`)

Each pixel gets a darkness relative to the paper around it. Two tests decide what is ink: a global split (Otsu) for dark marks, and local contrast against measured paper grain for pale hairlines. Both use hysteresis, so a line that starts clearly may fade and still be followed.

### 4. Lines (`extract/skeleton.ts`, `extract/trace.ts`, `extract/contours.ts`)

Areas much thicker than the drawing's usual line become filled shapes. The rest is thinned to a one-pixel skeleton (Zhang-Suen) and read as a graph. Short side twigs are trimmed. At a crossing, the two arms that continue each other best are paired, so an X becomes two lines and not four. Points are then moved to the centre of the ink with sub-pixel accuracy, and each keeps the thickness measured there.

### 5. Refinement (`stroke/corners.ts`, `stroke/refine.ts`, `stroke/bezier.ts`)

This is the part that must not redraw your art.

1. **Corners are found first,** at two distances, and are never moved or rounded.
2. **Tremor is told apart from shape.** A tremor swings to both sides of the line within a short distance. A deliberate bend leans one way. Smoothing is applied only where the first is true, and it follows curvature, so a circle does not shrink.
3. **Movement is capped.** No point may move further than _Furthest move_.
4. **The result is checked.** If the enclosed area or the overall size of a line changed by more than 3%, the correction of that line is reduced until it has not.
5. **Curves are fitted** (Schneider's method) with as few points as the tolerance allows. Thickness is carried along.

_Correction strength_ 0 keeps the traced line, apart from pixel stair-steps.

### 6. Breaks in lines (`stroke/gaps.ts`)

Two loose ends are joined when they are near, point at each other, have similar thickness and, most telling, when faint ink lies between them. Every candidate has a score, and _Readiness to join_ sets how high it must be. Breaks wider than _Widest gap_ always stay open.

## Measurements

Measured with `npm run bench` on the test drawings in `scripts/lib/drawings.ts`, where the true lines are known. **These drawings are computer-made. Real photographs have not been measured.**

### Finding the lines

F1 is the balance between lines found and lines invented; 100 is perfect. A point counts when it is within 3.5 px of a true line on a 1000 px drawing.

| Drawing            | One global threshold | Adaptive mean | TrueStroke |
| ------------------ | -------------------: | ------------: | ---------: |
| Asymmetric head    |                100.0 |         100.0 |       99.9 |
| Cartoon face       |                 99.7 |          97.1 |       99.9 |
| Fine pencil        |                 99.2 |          99.8 |       99.3 |
| Thick ink          |                 86.1 |          83.1 |       94.3 |
| Technical          |                 96.3 |         100.0 |      100.0 |
| Crosshatching      |                 82.2 |          99.9 |      100.0 |
| Intentional gaps   |                100.0 |         100.0 |      100.0 |
| Accidental gaps    |                100.0 |         100.0 |      100.0 |
| Uneven light       |                 74.7 |          92.9 |       99.2 |
| Variable thickness |                100.0 |         100.0 |      100.0 |
| Overlapping passes |                 99.6 |          99.6 |       94.8 |
| **Mean**           |             **94.3** |      **97.5** |   **98.8** |

On overlapping passes TrueStroke scores lower than the simple methods. Its _Rough_ mode blends several passes into one line on purpose, so some of the original passes count as missing. The angled photo is left out because its lines are in the photo's own perspective; integration tests cover it.

### Refining them

Mean distance between the result and the curve that was intended before tremor was added:

| Drawing            | Traced           | Strength 25     | Strength 50     | Strength 75     | Strength 100    |
| ------------------ | ---------------- | --------------- | --------------- | --------------- | --------------- |
| Asymmetric head    | 0.66 px, 164 pts | 0.63 px, 96 pts | 0.57 px, 56 pts | 0.51 px, 30 pts | 0.49 px, 25 pts |
| Variable thickness | 0.43 px, 161 pts | 0.42 px, 66 pts | 0.42 px, 35 pts | 0.39 px, 30 pts | 0.41 px, 27 pts |

The gain in distance is modest, about a quarter at best. The larger change is in smoothness and in how few points are left to edit.

### Time

Median of three runs on the cat drawing, in Node 22 on a shared 4-core 2.3 GHz Xeon cloud machine without a GPU. Decoding the file, drawing and storage are not included, and a phone will be slower.

| Photo       | Straighten and light |  Lines | Refine |  Total |
| ----------- | -------------------: | -----: | -----: | -----: |
| 512 x 512   |               0.11 s | 0.14 s | 0.02 s | 0.27 s |
| 1024 x 1024 |               0.23 s | 0.37 s | 0.05 s | 0.65 s |
| 2048 x 2048 |               0.90 s | 1.14 s | 0.05 s |  2.1 s |
| 4000 x 3000 |                2.5 s |  3.6 s | 0.06 s |  6.1 s |

The app works at 2400 px on the long side unless told otherwise, and runs all of this in a worker, so the screen stays responsive and a running job can be stopped.

## Where it struggles

- **Shading and washes.** The engine looks for lines. Soft tone becomes patches, broken bits or nothing.
- **Dense scribbles.** Where strokes merge into one dark area there is no line left to find, and the area becomes a filled shape.
- **Passes over the same line.** They are blended or kept apart by distance alone. The engine cannot know which pass was meant.
- **Shallow crossings.** Two lines that cross at a very small angle share pixels for a long way and can swap at the end.
- **Tremor as large as the drawing's details.** At high strength, small deliberate bumps can be read as tremor. Raise _Keep small shapes_, or restore single strokes with _Back to the traced line_.
- **Lined paper, stamps and other marks** are ink too. Erase them afterwards, or lower _Sensitivity_ if they are paler than your lines.
- **Page detection** needs contrast between paper and table. White paper on a white desk needs its corners set by hand.

## Why there is no OpenCV

OpenCV.js would have added several megabytes that must be stored for offline use, and memory that has to be freed by hand. The steps used here are small, are tested on their own, and can be read by anyone who wants to change them.
