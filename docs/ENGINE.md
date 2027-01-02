# The engine

Everything here is in `packages/core`. It is ordinary image processing and geometry: no trained model and no generative AI. The same input and settings always give the same result.

## From photo to strokes

```
photo -> page -> scan -> ink -> skeleton -> traced lines -> refined strokes
```

### 1. Page (`image/paper.ts`, `image/perspective.ts`)

The largest bright region is found, its convex hull is reduced to four corners, and those corners give a perspective transform. The result is cut 1.2% inside the page so that the edge of the paper is not traced. If the shape is not a believable sheet, the whole photo is used and the app says so.

### 2. Scan (`image/background.ts`, `image/prepare.ts`)

The brightness of the paper is estimated cell by cell and smoothed, separately for red, green and blue. Dividing by it removes shadows, coloured light and yellow paper while coloured ink keeps its contrast. Cells that are mostly ink are filled in from their neighbours, so a black shape is not mistaken for dark paper. Then come exposure, contrast, white point, noise and paper texture. The noise step removes isolated specks but keeps one-pixel lines, which an ordinary median filter would erase.

### 3. Ink (`image/ink.ts`, `extract/evidence.ts`, `extract/mask.ts`)

**By colour, not only by darkness.** Red ink reflects red light almost as well as paper does, so in black and white it is pale. Every pixel is compared with the paper around it in five ways, each suited to one family of inks, and the strongest answer counts.

**By line, not only by pixel.** A lightly drawn line is hardly darker than the paper's noise at any single pixel, but it goes on being so along its length. At each promising pixel twelve directions are tried: the ink along a short run has to exceed the ink on both sides. The threshold follows from what blank paper scores in the same photo. Clearly dark marks need no such evidence.

**Only on the page** (`extract/surroundings.ts`). Large dark areas that run off the edge of the picture, such as a table or a knee, are ignored together with what they cut off.

**Without the printed lines** (`extract/rules.ts`). Rules, squares and margins are found by following long lines from strip to strip and keeping those that repeat at an even distance. They may lean and bend. Inks laid over each other each take their share of the light, so the printing can be divided out: its usual strength is measured along the line, and only what goes beyond it stays. A stroke that enters on one side and leaves on the other is carried across. On _Auto_ this needs at least five long lines at a steady distance, steadier than a hand rules them, so that a table or a form is not taken apart; _Remove_ settles for three; _Keep_ switches it off.

### 4. Lines (`extract/skeleton.ts`, `extract/trace.ts`, `extract/contours.ts`)

Areas much thicker than the drawing's usual line become filled shapes. The rest is thinned to a one-pixel skeleton (Zhang-Suen) and read as a graph. Short side twigs are trimmed. At a crossing, the two arms that continue each other best are paired, so an X becomes two lines and not four. Points are then moved to the centre of the ink with sub-pixel accuracy, and each keeps the thickness measured there. The narrow gap between two strokes drawn side by side stays open, unless _Blend passes_ is above 60.

**Pens** (`extract/colors.ts`). Strokes are grouped by the light their ink takes away, whatever the pressure, so one pen gives one colour. A line that runs from one pen into another is cut there. Phones store colour coarsely and turn a thin red line into a grey core with a pink glow, so the colour is gathered over the glow. Black and grey pens get the artist's own dark colour, and pale strokes are pale through their opacity.

**Small marks.** Dust and paper grain leave specks, and so do dots. A speck stays when it stands in a row of at least five like it, at an even distance and about as dark as the pen, as in a dotted line, or when it is as dark as the pen and right beside a longer line, as the dot of an i. Dashes in such a row are never joined. A twig as wide as the pen is an arrow's barb or the arm of a cross and is not trimmed, and a hole that goes down to the bare paper is the eye of a letter and is not filled.

### Light on dark, and logos (`extract/artwork.ts`)

A picture is looked at once when it is imported, before anything is traced.

**Light on dark.** Chalk on a board is ink on paper in the negative, so the scan and the lines are worked out on the negative and turned back, colours included. Whether that applies is judged by which side of their surroundings the fine marks lie on. _The drawing is_ in the Scan and Lines steps shows the answer and changes it.

**Logos and flat art.** One even ground without any paper grain, a few even colours and mostly wide areas mean clean artwork. It is not thinned to lines. Every area becomes a filled shape in its own colour. A pixel on an edge is a blend of the two colours that meet there, and its share of each puts the edge where it was drawn, to a fraction of a pixel. Corners that the pixel grid rounded off are put back where their two sides meet, and sides that are straight to within a pixel become straight. Shapes that touch reach a little way under each other, so no hairline shows between them.

**Finished pictures.** A title card has shine and fades, so it is not flat, and its even ground can be taken for paper. It counts as finished artwork when its surfaces are smooth, more than half of it lies in wide solid areas, and it is either cut out (see-through around it) or has the same colour all along its border. None of 900 drawings and notes on paper passes that.

**Soft edges.** The width of the edges is measured first. When they are wide, as in an enlarged screenshot, the middle of an edge would pass for a colour of its own, so each pixel on a slope is followed down both sides to the two even colours it lies between. Corners are then sharpened less.

**Letters, words and lines** (`extract/parts.ts`). Titles often have one dark edge around all letters, which ties everything to one piece. That edge is the colour that touches the ground most and has others on its inner side; it is taken out, and what is left falls into letters and things. Pieces that run into each other are cut at their necks: the piece is pared down from all sides until it falls into parts about as tall as the whole, and these grow back until they meet. Dots join their letter. Letters of like height and colour next to each other make a line, and the clearly wider gaps, measured with the slant taken out, part its words. Each shape keeps this as its `group`. The edge itself is laid under all letters as one piece.

**New colours for a letter** (`fill/recolour.ts`). Its main colour becomes the new one. Every other shade keeps its share of the way to white or black, its share of the strength, and a part of its turn of hue, in OKLCH. Letters of one line start from the same main colour.

**Shiny logos** (`extract/simple.ts`). Shine, shadows and fades have no edges, so following every tone of them gives ragged patches. A picture counts as a shiny logo when its border is one even colour, at least one area is wider than 6% of the picture, and half of the art or more is strongly coloured. Photos of paper fail on the first count and pens on the other two. What is certain in such a logo is where it stops and where its outline stops:

1. Everything unlike the border's colour is the logo. Its edge is placed by how far each pixel's colour has gone from the ground.
2. Starting from the rim and from the middle, two areas grow into each other, always over the smallest change of colour first. They meet where the outline meets the inside, also where shine or shadow touches it. If no clear edge lies between them, there is no outline and the logo is one shape.
3. Each edge is laid as a circle, or as straight sides that meet in a point, or as an arc where a corner was clearly drawn round, or as a curve.
4. If the outline is equally thick nearly everywhere and has straight sides, the inside gets the same sides, each moved in by the middle of the thickness measured along it. Shading blurs such an edge in places, but never all along.

The picture opens this way if the result says all there is to say: one piece, in the tones of one colour, without lettering or holes. Otherwise it opens with every shade, and _Simple_ is a choice.

**When it cannot be right.** If more than 45% of the page would become ink, or a line would be thicker than 7% of the picture, nothing is traced. The Lines step says so and offers the likely fixes, or tracing it anyway. The boldest line in the 480 photos and drawings looked at for this reached 4%.

### 5. Refinement (`stroke/corners.ts`, `stroke/refine.ts`, `stroke/circle.ts`, `stroke/fair.ts`, `stroke/ends.ts`, `stroke/bezier.ts`)

This is the part that must not redraw your art.

1. **Corners are found first.** Sharp ones by the turn within a short distance, blunt ones by fitting a curve to each side of a point and comparing the directions in which the two arrive. The line is taken apart there, so a corner is never rounded.
2. **Between corners, the line becomes a stiff strip.** Picture a thin strip of metal held near the traced points: it bends evenly and has no room for a wobble, however long the wobble is. In numbers, the result is the curve with the least change in curvature that still stays near the points.
3. **Where the strip would leave your line, it is made softer.** The line has a band around it, set by _Smoothness_ and narrower for small shapes. Wherever the strip strays out of the band, it is softened there until it follows your line again. That is how a wobble goes and a bend stays.
4. **Movement is capped.** No point may move further than _Furthest move_.
5. **The result is checked.** If the enclosed area or the overall size of a line changed by more than 3%, the correction of that line is reduced until it has not.
6. **Line ends are tidied.** An end that stops just short of a line it points at runs on to it. A tail that sticks out beyond a crossing goes. Two ends of an almost closed shape meet. _Tidy line ends_ switches this off. Where two lines run together their ink looks like one thick line; that stretch gets the thickness of the rest.
7. **Curves are fitted** (Schneider's method) with as few points as the tolerance allows. Thickness is carried along.

**Circles.** A line that was plainly meant as a circle is laid on a true one (`stroke/circle.ts`). The circle that fits the line best is found with the ends left out, since those hook, overlap or stop short. The line has to follow it all the way, be about as wide as it is high, not be drawn out to one side, and have no corners. An open line counts only if its ends meet, or if both rest on other lines: then it is a circle behind something, like a sun behind a hill, and it ends exactly where it meets what hides it. A C, a crescent and a smile stay open, and rings as small as a letter o are left alone. A bow that is half round and half angular, like the bowls of a B in block letters, loses its soft corners for the same reason. _Make circles round_ switches both off, and this is the one place where a point may move further than _Furthest move_.

The limits were set on 23,000 drawings from the [Quick, Draw!](https://github.com/googlecreativelab/quickdraw-dataset) collection, which people drew in seconds with a mouse or a finger. The longest line of each was judged on its own:

| Drawn as                         | Made round |
| -------------------------------- | ---------: |
| Circle, clock, wheel, basketball | 23% to 26% |
| Face, sun                        | 14% to 15% |
| Onion, moon, apple, potato       |   3% to 6% |
| Pear, bread                      | below 0.5% |
| Octagon, hexagon, square, cloud  |         0% |

Most of those quick circles are far from round, and those are left alone on purpose. The apples and potatoes that were made round are the ones drawn as a circle.

_Smoothness_ 0 keeps the traced line, apart from pixel stair-steps.

### 6. Breaks in lines (`stroke/gaps.ts`)

Two loose ends are joined when they are near, point at each other, have similar thickness and, most telling, when faint ink lies between them. Every candidate has a score, and _Readiness to join_ sets how high it must be. Breaks wider than _Widest gap_ always stay open. Across bare paper, only lines much longer than the break are joined: two short marks near each other are two marks.

## Measurements

### Real photos and scans

1,039 real photos and scans of drawings, none of them made by a computer, were run through the app's own steps with its default settings, once with version 1.0 and once with 1.1.

**704 hand-drawn charts** (hdBPMN by Schäfer, van der Aa, Leopold and Stuckenschmidt, CC BY 4.0), by about a hundred people, on plain, ruled and squared paper. People marked every arrow, box and word, so the result can be scored without looking at it. `scripts/score-diagrams.ts` does that.

| Share found, mean of all pages                            | 1.0 | 1.1 |
| --------------------------------------------------------- | --: | --: |
| Arrows and connecting lines                               | 77% | 87% |
| Boxes and symbols                                         | 82% | 95% |
| Words                                                     | 88% | 98% |
| Traced lines that belong to nothing that was marked       | 10% |  8% |
| Pages with 90% or more of the arrows, boxes and words     |  97 | 287 |
| Pages with less than half of the arrows, boxes or words   |  93 |   4 |
| Pages where the page finder cut off a part of the drawing | 124 |   6 |

Version 1.2 changes how lines are smoothed, not how they are found. On every 22nd of these pages, 32 in all, it was measured again beside 1.1: arrows 86% both times, words 99% both times, boxes 94% instead of 95%, because small wobbly boxes move a little more.

Not everything unmarked is a mistake: the frames and titles of the charts are not marked either. The worst of these photos also showed what to repair, so new photos may do a little less well.

**186 pages of pen and pencil sketches** (oitkenmen, CC0) **and 149 drawings of screens** (Sketch2Code by Microsoft, MIT) have no marks. There, a second and much simpler look for ink says how much of it the traced lines cover (`scripts/many.ts`): 84.0% before and 90.3% now for the sketches, 96.1% and 98.0% for the screens.

The pictures are not part of this repository.

### Drawings made by a computer

On invented logos in one to three colours, the traced shapes cover the same area as the original to 99.5% or better from a clean file and 97.8% or better from a JPEG at quality 80 (`tests/integration/artwork.test.ts` holds them to 99.3% and 97.5%). Tips that fade out below half a pixel end slightly early, and colour gradients are cut into a few flat steps. Chalk on a dark board, in two simulated phone photos, reaches an F1 above 99.

Measured with `npm run bench` on the test drawings in `scripts/lib/drawings.ts`, where the true lines are known. **These drawings are computer-made.** Good results on them do not prove that every real photo works.

### Finding the lines

F1 is the balance between lines found and lines invented; 100 is perfect. A point counts when it is within 3.5 px of a true line on a 1000 px drawing.

| Drawing            | One global threshold | Adaptive mean | TrueStroke |
| ------------------ | -------------------: | ------------: | ---------: |
| Asymmetric head    |                100.0 |         100.0 |      100.0 |
| Cartoon face       |                 99.7 |          97.1 |      100.0 |
| Fine pencil        |                 99.2 |          99.8 |      100.0 |
| Thick ink          |                 86.1 |          83.1 |       93.3 |
| Technical          |                 96.3 |         100.0 |      100.0 |
| Crosshatching      |                 82.2 |          99.9 |       99.6 |
| Intentional gaps   |                100.0 |         100.0 |      100.0 |
| Accidental gaps    |                100.0 |         100.0 |       99.8 |
| Uneven light       |                 74.7 |          92.9 |       97.0 |
| Variable thickness |                100.0 |         100.0 |      100.0 |
| Overlapping passes |                 99.6 |          99.6 |       96.1 |
| **Mean**           |             **94.3** |      **97.5** |   **98.7** |

On overlapping passes TrueStroke scores lower than the simple methods. Its _Rough_ mode blends several passes into one line on purpose, so some of the original passes count as missing. On uneven light, the hard edge of a shadow still leaves a few false lines. The angled photo is left out because its lines are in the photo's own perspective; integration tests cover it.

### Coloured pens and light pressure

`npm run bench:pens`: one drawing, eleven pens, three pressures, two simulated phone photos with noise, warm light, a shadow and JPEG compression, all with the app's default settings. Share of the true lines found, faint pressure (22% of the pen's strength):

| Pen      | Daylight, before | Daylight, now | Indoors, before | Indoors, now |
| -------- | ---------------: | ------------: | --------------: | -----------: |
| Red      |               90 |           100 |              95 |          100 |
| Orange   |               17 |            98 |              52 |           95 |
| Sky blue |               73 |            99 |              78 |           94 |
| Green    |               87 |           100 |              92 |          100 |
| Pencil   |               94 |           100 |              93 |           98 |

"Before" is the first version of this engine, which judged by darkness. Indoors it also invented about 10% of its lines; now it is 1% or less. Faint yellow remains hard: 70% indoors.

Two real phone photos of red pen on ruled notebook paper, with shadows and a knee in the picture, were used for tuning. They belong to the artist and are not in this repository. Their true lines are not known, so they were judged by eye: before, mostly the printed rules were traced; now the drawing is, in red, with the rules gone and a few short bits of printing left at the fold of the page.

### Refining them

Mean distance between the result and the curve that was intended before tremor was added, and the number of points left to edit:

| Drawing            | Traced           | Smoothness 25   | 50              | 75              | 100             |
| ------------------ | ---------------- | --------------- | --------------- | --------------- | --------------- |
| Asymmetric head    | 0.66 px, 163 pts | 0.42 px, 19 pts | 0.56 px, 16 pts | 0.73 px, 13 pts | 1.38 px, 13 pts |
| Variable thickness | 0.43 px, 165 pts | 0.46 px, 29 pts | 0.81 px, 25 pts | 1.01 px, 21 pts | 1.09 px, 20 pts |

Version 1.2 chooses calm curves over the last half pixel. From 50 up, its lines lie a little further from the intended curve than those of 1.1 did (0.57 and 0.42 px at 50), and they are visibly free of waves, which 1.1 could not do at any setting. People see a wave of two pixels in a long curve at once, and a shift of half a pixel not at all.

### Time

Median of three runs on the cat drawing, in Node 22 on a shared 4-core 2.1 GHz Xeon cloud machine without a GPU. Decoding the file, drawing and storage are not included, and a phone will be slower.

| Photo       | Straighten and light |  Lines | Refine |  Total |
| ----------- | -------------------: | -----: | -----: | -----: |
| 512 x 512   |               0.14 s | 0.62 s | 0.05 s | 0.81 s |
| 1024 x 1024 |               0.42 s |  1.7 s | 0.08 s |  2.2 s |
| 2048 x 2048 |                1.6 s |  3.2 s | 0.10 s |  4.9 s |
| 4000 x 3000 |                4.3 s |  8.2 s | 0.12 s | 12.7 s |

In a real browser it takes longer, because the file is also decoded and the results are stored: 9.9 s for 2048 x 2048, in Chromium on GitHub's Linux machine. `npm run test:speed` measures it.

The app works at 2400 px on the long side unless told otherwise, and runs all of this in a worker, so the screen stays responsive and a running job can be stopped.

## Where it struggles

- **Pencil as pale as the squares it is drawn on.** Dashes and thin lines go together with the printing.
- **Handwriting smaller than about 25 px** keeps its place and rhythm, but letters lose parts.
- **Small pictures.** Under about 1,000 px on the long side a pen line is one pixel wide and breaks. The app says so.
- **Spiral bindings, punched holes and the edge of a table** are traced when they touch the page.
- **Shading and washes.** The engine looks for lines. Soft tone becomes patches, broken bits or nothing.
- **Dense scribbles.** Where strokes merge into one dark area there is no line left to find, and the area becomes a filled shape.
- **Passes over the same line.** They are blended or kept apart by distance alone. The engine cannot know which pass was meant.
- **Smoothing has no idea what you meant.** A small deliberate dent in a long curve can go with the wobbles. Lower _Smoothness_, or restore that line with _Back to the traced line_.
- **Shallow crossings.** Two lines that cross at a very small angle share pixels for a long way and can swap at the end.
- **Ruled paper** is recognised by even spacing. A stroke drawn exactly along a rule can lose its pale parts, and short bits may be left where the paper folds. Dotted paper, stamps and stains are traced like ink.
- **Hard shadow edges** can be read as a faint line.
- **Very faint yellow** gets lost in dim photos, because blue light, which shows it, is the noisiest part of a photo.
- **Page detection** needs contrast between paper and table. White paper on a white desk needs its corners set by hand.

## Colour (`fill/regions.ts`, `fill/tidy.ts`, `fill/look.ts`, `fill/logo.ts`, `fill/paint.ts`)

**Areas** are what a bucket would fill, with small gaps bridged. For colouring a whole drawing, shapes that only close across wider gaps are taken in where nothing else is, and flocks of small cells, as shading makes them, count as one area.

**What an area is** follows from measurements: islands of like height in a row are letters; the ground they stand on is a banner; what touches its ends is a tail; a long band around other areas is a frame; the largest area inside a frame is the view; an area nearly as large as the circle in it is round. A colour set has a pair of tones for each.

**The logo look** is worked out from two values at each pixel: how far it is from the outline, and which way the outline faces there. Light comes from above, so edges that face up get light and a crisp highlight, and edges that face down get shade with a thin bounce of light. Distances are measured to the outline itself, not to whole pixels, or highlights would run in steps.

It is all arithmetic on your own shapes. Nothing is added that is not an area in your drawing.

## Why there is no OpenCV

OpenCV.js would have added several megabytes that must be stored for offline use, and memory that has to be freed by hand. The steps used here are small, are tested on their own, and can be read by anyone who wants to change them.
