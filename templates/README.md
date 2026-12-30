# Make a template

Every template in TrueStroke is one small text file in this folder. Add a file, and it is in the app. You do not need to change any code.

There are two ways to make one.

## In the app, without writing anything

1. Open TrueStroke and start a page: a template you like, or a blank drawing.
2. Change the words, colours and shapes until it is yours.
3. Open the menu, choose **Save page as template**, and give it a name.

You get a file such as `big-boss.json`. It is also added to the list of templates in your own copy of the app, so you can use it straight away.

Photos and pictures are never put in the file. It holds shapes, colours and words only.

## By hand

Copy a file from this folder and change it. This is a whole template:

```json
{
  "format": "truestroke-template",
  "version": 1,
  "id": "big-boss",
  "name": "Big boss",
  "about": "A giant face on the right, two words on the left",
  "author": "Ada",
  "kind": "thumbnail",
  "colours": "night",
  "parts": [
    { "shape": "page", "look": "gradient", "color": "back", "color2": "deep" },
    { "shape": "rays", "x": 72, "y": 50, "count": 14, "color": "#ffffff", "opacity": 0.15 },
    {
      "text": "BOSS",
      "font": "luckiest-guy",
      "x": 5,
      "y": 20,
      "width": 48,
      "height": 34,
      "look": "glossy",
      "color": "pop",
      "color2": "#ff9a1f",
      "outline": { "color": "ink", "width": 2.5 }
    }
  ],
  "spots": [{ "x": 55, "y": 6, "width": 42, "height": 94 }]
}
```

### Where things go

Think of the page as 100 wide and 100 high, whatever its real size.

- `x` and `width` are parts of the page's width, `y` and `height` of its height. `"x": 50, "y": 50` is the middle.
- Every other length (thickness, corner, depth, letter size) is a part of the page's **height**, so a circle stays round.
- Angles are in degrees.
- Parts are drawn in the order you write them: the first lies at the back. Shapes go behind the words. Add `"front": true` to put a shape among the words instead.

### The top of the file

| Name      | What to write                                                                        |
| --------- | ------------------------------------------------------------------------------------ |
| `id`      | Small letters, digits and dashes. The file must have the same name: `big-boss.json`. |
| `name`    | What people see, 32 characters at most.                                              |
| `about`   | One line on what is on it, 90 characters at most.                                    |
| `author`  | The name you want people to see.                                                     |
| `kind`    | `thumbnail` (wide), `icon` (square) or `logo` (see-through).                         |
| `colours` | The set it opens with: `sun`, `night`, `grass`, `candy`, `sky` or `coal`.            |
| `spots`   | Boxes where a drawing goes. Up to 6, or `[]`.                                        |
| `clear`   | `true` for a page without a background. Logos are always clear.                      |

### Shapes

| `shape`                  | What it needs                                        | What it may have                                           |
| ------------------------ | ---------------------------------------------------- | ---------------------------------------------------------- |
| `page`                   | nothing, it fills the page                           |                                                            |
| `box`                    | `x` `y` `width` `height`                             | `round`: size of the corners                               |
| `ellipse`                | `x` `y` `width` `height`                             |                                                            |
| `circle`                 | `x` `y` of its middle, `size`                        |                                                            |
| `polygon`                | `points`: `[[10, 10], [90, 10], [50, 80]]`           |                                                            |
| `rays`                   | `x` `y` of the middle, `count`                       | `turn`, `size`, `inside`: points of the shape they stay in |
| `star`                   | `x` `y` of its middle, `size`                        | `count` of points, `inner` from 0 to 1, `turn`             |
| `shield`, `arrow`        | `x` `y` `width` `height`                             |                                                            |
| `ribbon`, `ribbon-tails` | `x` `y` `width` `height`, the same for both          |                                                            |
| `bolt`                   | `x`, `width`; it runs from top to bottom             |                                                            |
| `path`                   | `d`: any shape, with `M`, `L`, `C` and `Z` as in SVG | `line`: thickness, for a line instead of an area           |

### Words

`"text"` instead of `"shape"`, with `x` `y` `width` `height`. The words grow until they fill that box.

- `font`: `anton`, `luckiest-guy`, `bangers`, `fredoka`, `bungee`, `black-ops-one`, `saira-stencil-one`, `permanent-marker` or `pixelify-sans`
- `align`: `left`, `center` or `right`
- `slant` in degrees, `curve` for an arch, `spacing` between letters
- `ring` with a `size`: words around a circle of that radius, with `x` and `y` at its middle

### Paint, for shapes and words

- `color`, and `color2` for looks with two: `"#ff8800"`, or the name of a colour in the set: `back`, `deep`, `word`, `pop`, `low`, `ink`. **Use names where you can.** Then people can switch the whole template to another set.
- `look`: `glossy`, `metal`, `carved` and `sunk` have the light and depth of a drawn game logo. `flat`, `gradient` and `glow` are plain. The app's other patterns work too.
- `raise` and `shine`, 0 to 1: how much it swells, and how bright its highlights are.
- `opacity`, 0 to 1.
- `outline`: `{ "color": "ink", "width": 2 }`
- `block`: `{ "color": "deep", "x": 1, "y": 3 }`, the solid depth under letters. Give it an `"edge"` like an outline for a line around it.

## Try it

**In the app:** Thumbnail or logo template, then **Add a template file**. If something is wrong, the app says which part and what to change. The file stays on your device.

**On your computer,** with the project checked out:

```bash
npm run templates -- path/to/big-boss.json
```

This checks the file and draws it in all six sets of colours on `templates-preview.png`. Look at that picture: a check can tell that words are readable, not that they look good.

It must pass these checks, and they run again on every pull request:

- the format is right, with no misspelt names
- the words can be drawn in that lettering and stay on the page
- the app's own advice has nothing to say in any of the six sets: words large enough to read on a phone, not too many, enough contrast, and nothing under the running time in the bottom right corner

## Add it to TrueStroke

1. Put the file in this folder, `templates/`.
2. Run `npm run templates` and `npm run test:unit`.
3. Open a pull request with the picture of your template.

Before you do, make sure that:

- **you made it yourself.** No logos, characters, team badges or names that belong to someone else, and nothing traced from them. A look that many games share, such as shiny gold letters, is fine.
- you agree that others may use, change and share it under the project's licence.
- the words in it are examples that suit everyone.
- it brings something the others do not.
