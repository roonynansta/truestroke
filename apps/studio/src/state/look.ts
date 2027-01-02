import type { LogoTheme, Tones, TrueStrokeDocument, VectorLayer, VectorObject } from '@truestroke/core';
import {
  LOGO_THEMES,
  averageWidth,
  createObject,
  defaultLight,
  distanceToObject,
  fillStyle,
  layerByRole,
  letterDepth,
  logoLook,
  looseLines,
  median,
  objectBounds,
  rectPath,
  updateLayer,
  vectorLayer,
} from '@truestroke/core';
import { useApp } from './app';
import { areas, colourLayer, fillAt, pourAt } from './colour';
import { hasPieces, pickPieces } from './pieces';
import { change, currentDoc, editSelected, endMerge, select, setTools, useEditor } from './editor';

export const themeOf = (d: TrueStrokeDocument): LogoTheme | undefined => LOGO_THEMES.find((t) => t.id === d.look?.theme);
export const backdropOf = (d: TrueStrokeDocument): VectorLayer | undefined => layerByRole(d, 'backdrop') as VectorLayer | undefined;

const inkLayer = (l: TrueStrokeDocument['layers'][number]): l is VectorLayer =>
  l.type === 'vector' && l.visible && (l.role === 'refined' || l.role === 'edits' || !l.role);
const isInk = (o: VectorObject) => o.visible && !o.fill && !o.picture && !o.text;

const traced = (o: VectorObject) => o.origin === 'scan' && o.kind === 'shape';
const shapes = (d: TrueStrokeDocument) => d.layers.filter(inkLayer).flatMap((l) => l.objects.filter(traced));
const isSimple = (d: TrueStrokeDocument) => d.scan?.extract.mode === 'logo' && d.scan.extract.simple;

/** A logo in more than one colour already has its colours: nobody should lose them by going on to the next step. */
export const hasOwnColours = (d: TrueStrokeDocument): boolean => d.scan?.extract.mode === 'logo' && new Set(shapes(d).map((o) => o.color)).size > 1;

/** Turns the traced shapes into parts that can be tapped and recoloured. They look the same as before. */
export function keepColours(): void {
  const d = currentDoc();
  if (!d || !hasOwnColours(d) || shapes(d).every((o) => o.fill)) return;
  change('Keep its colours', (doc) => ({
    ...doc,
    layers: doc.layers.map((l) =>
      inkLayer(l)
        ? { ...l, objects: l.objects.map((o) => (traced(o) && !o.fill ? { ...o, fill: { ...plain('flat'), color2: o.color, raise: 0, shine: 0 } } : o)) }
        : l,
    ),
  }));
}

/** A simple logo in a colour set: the outline in its dark tone, the inside glossy in the tones of its letters. */
const simplePart = (o: VectorObject, theme: LogoTheme): VectorObject =>
  o.role === 'frame'
    ? { ...o, color: theme.line, fill: { ...plain('flat'), color2: theme.line, raise: 0, shine: 0 } }
    : { ...o, color: theme.letters[0], fill: { ...plain('glossy'), color2: theme.letters[1] } };

/** How much thicker lines get so that they hold the colours apart, as in drawn logos. */
function lineFactor(d: TrueStrokeDocument): number {
  const w = d.layers.filter(inkLayer).flatMap((l) => l.objects.filter((o) => isInk(o) && o.kind === 'stroke').map(averageWidth));
  return w.length ? Math.min(2.6, Math.max(1, (Math.max(d.width, d.height) * 0.0062) / Math.max(0.3, median(w)))) : 1;
}

const backdrop = (d: TrueStrokeDocument, [color, color2]: Tones): VectorObject =>
  createObject({
    kind: 'shape',
    origin: 'fill',
    color,
    fill: { ...plain('glow'), color2, raise: 0, shine: 0 },
    paths: [rectPath({ x: 0, y: 0 }, { x: d.width, y: d.height }, 1)],
  });
const plain = (m: Parameters<typeof fillStyle>[0]) => {
  const { color: _color, ...fill } = fillStyle(m);
  return fill;
};

/**
 * Colours the whole drawing as a logo: every closed area by what it seems to be, the lines darker and thicker, one thick
 * edge around everything and a page behind it. One step to undo. Areas the artist recoloured keep their colour.
 */
export async function applyTheme(id: string, quiet = false): Promise<boolean> {
  const theme = LOGO_THEMES.find((t) => t.id === id),
    start = currentDoc();
  if (!theme || !start) return false;
  if (hasOwnColours(start) && !isSimple(start)) {
    useApp.getState().toast('This logo keeps its own colours. Tap a part to change it.');
    return false;
  }
  const { whole, k } = areas(start),
    r = await whole(),
    d = currentDoc();
  if (!d || d.id !== start.id) return false;
  const look = logoLook(r, theme, d, 1 / k),
    same = d.look && d.look.refineKey === (d.scan?.refineKey ?? null),
    factor = lineFactor(
      same ? { ...d, layers: d.layers.map((l) => (inkLayer(l) ? { ...l, objects: l.objects.map((o) => thicken(o, 1 / d.look!.lines)) } : l)) } : d,
    ),
    step = same ? factor / d.look!.lines : factor,
    simple = isSimple(d);
  // Clean artwork is made of solid shapes: those are the letters, and they take the colour themselves.
  const solid = d.layers.filter(inkLayer).flatMap((l) => l.objects.filter((o) => isInk(o) && o.kind === 'shape'));
  if (!look.areas.length && !solid.length && !(simple && shapes(d).length)) {
    useApp.getState().toast('No closed areas to colour yet. Lines need to meet for colour to stay inside. Raise Smoothness, or draw the missing line.');
    return false;
  }
  const mine = (colourLayer(d)?.objects ?? []).filter((o) => o.edited && o.origin === 'fill');
  const painted = look.areas.map((o) => {
    const b = objectBounds(o)!,
      old = mine.find((m) => {
        const q = objectBounds(m)!;
        return q.width < b.width * 1.25 && q.width > b.width * 0.8 && Math.hypot(q.x - b.x, q.y - b.y) < (b.width + b.height) * 0.08;
      });
    return old ? { ...o, color: old.color, fill: old.fill!, edited: true } : o;
  });
  change(quiet ? 'Colour again' : `Colours: ${theme.name}`, (doc) => {
    let layers = doc.layers.map((l) =>
      inkLayer(l)
        ? {
            ...l,
            objects: l.objects.map((o) =>
              simple && traced(o)
                ? o.edited
                  ? o
                  : simplePart(o, theme)
                : !isInk(o)
                  ? o
                  : o.kind === 'stroke'
                    ? { ...thicken(o, step), color: theme.line, opacity: 1 }
                    : {
                        ...o,
                        color: theme.letters[0],
                        fill: { ...plain('glossy'), color2: theme.letters[1] },
                        trim: solidTrim(theme, o),
                        role: 'letter' as const,
                      },
            ),
          }
        : l,
    );
    const edged = { ...look.edge },
      loose = looseLines(
        r,
        layers.filter(inkLayer).flatMap((l) => l.objects.filter(isInk)),
        k,
      );
    if (look.areas.length) {
      const have = layers.find((l) => l.role === 'colour') as VectorLayer | undefined,
        kept = (have?.objects ?? []).filter((o) => o.origin !== 'fill');
      const layer: VectorLayer = { ...(have ?? vectorLayer('Colour', { role: 'colour' })), objects: [...loose, ...painted, ...kept], edge: edged };
      if (have) layers = layers.map((l) => (l === have ? layer : l));
      else {
        const at = layers.findIndex((l) => l.type === 'vector');
        layers.splice(at < 0 ? layers.length : at, 0, layer);
      }
    } else layers = layers.map((l) => (inkLayer(l) && l.objects.some((o) => o.role === 'letter' || (simple && traced(o))) ? { ...l, edge: edged } : l));
    const back = layers.find((l) => l.role === 'backdrop') as VectorLayer | undefined,
      page = [backdrop(doc, theme.page)];
    if (back) layers = layers.map((l) => (l === back ? { ...back, objects: page } : l));
    else {
      const at = layers.findIndex((l) => l.type === 'vector');
      layers.splice(Math.max(0, at), 0, vectorLayer('Background', { role: 'backdrop', objects: page }));
    }
    return {
      ...doc,
      layers,
      light: doc.light ?? { ...defaultLight(doc.width, doc.height), x: doc.width * 0.3, y: -doc.height * 0.2 },
      look: { theme: theme.id, lines: factor, refineKey: doc.scan?.refineKey ?? null },
    };
  });
  select([]);
  return true;
}
const thicken = (o: VectorObject, k: number): VectorObject =>
  o.kind !== 'stroke' || Math.abs(k - 1) < 1e-3 ? o : { ...o, paths: o.paths.map((p) => ({ ...p, nodes: p.nodes.map((n) => ({ ...n, w: n.w * k })) })) };
const solidTrim = (theme: LogoTheme, o: VectorObject) => {
  const b = objectBounds(o);
  return b ? { outline: { color: theme.line, width: Math.min(b.height, 400) * 0.03 + 2 }, ...letterDepth(theme, Math.min(b.height, 500)) } : {};
};

/** Whether the lines changed since the colours were made to fit them. */
export const lookIsOld = (d: TrueStrokeDocument): boolean => !!d.look && !!d.scan && d.look.refineKey !== d.scan.refineKey;

/**
 * A tap on the picture in the easy view: picks up what is there to change its colour. Letters of a word, or the parts of
 * a frame, go together; a second tap on one of them takes that one alone. An area without colour gets some first.
 */
export async function tapArea(p: { x: number; y: number }): Promise<void> {
  const d = currentDoc();
  if (!d) return;
  setTools({ pour: false });
  let o = fillAt(d, p, true) ?? fillAt(d, p);
  if (hasPieces(d)) {
    if (o?.group) {
      pickPieces(d, o);
      return;
    }
    if (!o) {
      select([]);
      return;
    }
  }
  if (!o || (backdropOf(d)?.objects.includes(o) && !outside(d, p))) {
    const before = new Set((colourLayer(d)?.objects ?? []).map((q) => q.id)),
      theme = themeOf(d) ?? LOGO_THEMES[0]!,
      { color: _color, ...fill } = fillStyle('glossy');
    setTools({ paint: { ...fill, color: theme.rest[0]![0], color2: theme.rest[0]![1] } });
    await pourAt(p);
    o = (colourLayer(currentDoc()!)?.objects ?? []).find((q) => !before.has(q.id)) ?? o;
    if (!o) return;
  }
  const now = currentDoc()!,
    own = useEditor.getState().selection,
    role = o.role,
    group =
      role && ['letter', 'second', 'frame', 'tail'].includes(role)
        ? now.layers.flatMap((l) => (l.type === 'vector' ? l.objects.filter((q) => q.role === role) : []))
        : role === 'rest'
          ? // Both slopes of a hill, or whatever else was given the same colours.
            (colourLayer(now)?.objects ?? []).filter((q) => q.role === role && q.color === o.color && q.fill?.color2 === o.fill?.color2)
          : [o];
  endMerge();
  select(own.has(o.id) && own.size > 1 ? [o.id] : group.map((q) => q.id));
  if (o.fill) setTools({ paint: { ...o.fill, color: o.color } });
}
/** True where no closed area of the drawing lies. */
const outside = (d: TrueStrokeDocument, p: { x: number; y: number }): boolean => !(colourLayer(d)?.objects ?? []).some((o) => distanceToObject(o, p) === 0);

/** Gives what is picked up two new tones, or another look, and remembers that the artist chose them. */
export function paintPicked(p: { tones?: Tones; look?: Parameters<typeof fillStyle>[0] }): void {
  const { tools } = useEditor.getState(),
    fresh = p.look ? plain(p.look) : null;
  setTools({
    paint: { ...tools.paint, ...(p.tones ? { color: p.tones[0], color2: p.tones[1] } : {}), ...(fresh ? { ...fresh, color2: tools.paint.color2 } : {}) },
  });
  editSelected('Change colour', (o) => {
    if (!o.fill) return o;
    const fill = fresh ? { ...fresh, color2: o.fill.color2, ...(o.fill.over ? { over: o.fill.over } : {}) } : o.fill;
    return { ...o, edited: true, color: p.tones?.[0] ?? o.color, fill: { ...fill, color2: p.tones?.[1] ?? fill.color2 } };
  });
  endMerge();
}

export function showBackdrop(visible: boolean): void {
  change(visible ? 'Show the background' : 'Hide the background', (d) => {
    const l = backdropOf(d);
    return l ? updateLayer(d, l.id, (q) => ({ ...q, visible })) : d;
  });
}

/** For drawings without a background of their own: their plain page, or see-through. */
export const showPaper = (visible: boolean): void =>
  change(visible ? 'Show the background' : 'Hide the background', (d) => ({ ...d, background: visible ? (d.scan?.ground ?? '#ffffff') : 'transparent' }));

/** The thick edge around the whole logo, as a share of the usual one. */
export const edgeShare = (d: TrueStrokeDocument): number => {
  const e = colourLayer(d)?.edge;
  return e ? e.width / (Math.max(d.width, d.height) * 0.0115) : 0;
};
export function setEdge(share: number): void {
  change(
    'Outer edge',
    (d) => {
      const theme = themeOf(d) ?? LOGO_THEMES[0]!,
        l = colourLayer(d),
        unit = Math.max(d.width, d.height) / 100;
      if (!l) return d;
      return updateLayer(d, l.id, (q) => {
        if (q.type !== 'vector') return q;
        const { edge: _old, ...rest } = q;
        return share < 0.05
          ? rest
          : {
              ...rest,
              edge: {
                color: theme.edge,
                width: unit * 1.15 * share,
                drop: unit * 1.7 * share,
                outer: { color: theme.outer, width: unit * 0.75 * Math.min(1.5, share) },
              },
            };
      });
    },
    'edge',
  );
}

/** Makes every line thicker or thinner, keeping thick and thin parts apart. */
export function setLines(times: number): void {
  change(
    'Line thickness',
    (d) => {
      const was = d.look?.lines ?? 1;
      return {
        ...d,
        layers: d.layers.map((l) => (inkLayer(l) ? { ...l, objects: l.objects.map((o) => (isInk(o) ? thicken(o, times / was) : o)) } : l)),
        look: { theme: d.look?.theme ?? '', refineKey: d.look?.refineKey ?? d.scan?.refineKey ?? null, lines: times },
      };
    },
    'lines',
  );
}
