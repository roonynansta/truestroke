import { strFromU8, strToU8, unzip, zip } from 'fflate';
import type { FillStyle, Layer, Matrix, Path, TrueStrokeDocument, VectorObject } from '@truestroke/core';
import {
  assetsOf,
  compactObject,
  createId,
  DEFAULT_EXTRACT,
  DEFAULT_GEOMETRY,
  DEFAULT_REFINE,
  DEFAULT_TONE,
  fillStyle,
  MATERIALS,
  AREA_ROLES,
  MAX_TEXT,
  textStyle,
} from '@truestroke/core';

/** Raised when a file is not a usable project. The message is written for the artist. */
export class ProjectFormatError extends Error {
  override name = 'ProjectFormatError';
}

export const FORMAT_NAME = 'truestroke-project';
export const FORMAT_VERSION = 1;
export const FILE_EXTENSION = '.truestroke';
export const MIME_TYPE = 'application/vnd.truestroke+zip';

/** Limits that keep a hostile or broken file from exhausting memory. */
export const LIMITS = { fileBytes: 300e6, unpackedBytes: 900e6, entries: 200, layers: 200, objects: 200_000, nodes: 4_000_000, side: 20_000 };

export interface ProjectAsset {
  id: string;
  /** e.g. image/png */
  type: string;
  bytes: Uint8Array;
}

export interface ProjectBundle {
  document: TrueStrokeDocument;
  assets: ProjectAsset[];
  thumbnail?: Uint8Array | undefined;
  createdAt?: string | undefined;
  modifiedAt?: string | undefined;
}

interface Manifest {
  format: string;
  version: number;
  app: string;
  name: string;
  createdAt?: string;
  modifiedAt?: string;
  canvas: { width: number; height: number };
  assets: { id: string; type: string; path: string; bytes: number }[];
}

const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/bmp': 'bmp' };

/** Rounds stored geometry so files stay small without a visible difference. */
export function compactDocument(d: TrueStrokeDocument): TrueStrokeDocument {
  return {
    ...d,
    layers: d.layers.map((l) => (l.type === 'vector' ? { ...l, objects: l.objects.map(compactObject) } : { ...l, marks: l.marks.map(compactObject) })),
  };
}

export function packProject(bundle: ProjectBundle): Promise<Uint8Array> {
  const doc = compactDocument(bundle.document);
  const need = new Set(assetsOf(doc));
  const files: Record<string, Uint8Array | [Uint8Array, { level: 0 }]> = {};
  const listed: Manifest['assets'] = [];
  bundle.assets
    .filter((a) => need.has(a.id))
    .forEach((a, i) => {
      const path = `assets/${i + 1}.${EXT[a.type] ?? 'bin'}`;
      listed.push({ id: a.id, type: a.type, path, bytes: a.bytes.length });
      files[path] = [a.bytes, { level: 0 }];
    });
  const missing = [...need].filter((id) => !listed.some((a) => a.id === id));
  if (missing.length) return Promise.reject(new ProjectFormatError('Part of this project (an image) is missing from this browser, so it cannot be packed.'));
  const manifest: Manifest = {
    format: FORMAT_NAME,
    version: FORMAT_VERSION,
    app: 'TrueStroke Studio 1.1',
    name: doc.name,
    ...(bundle.createdAt ? { createdAt: bundle.createdAt } : {}),
    modifiedAt: bundle.modifiedAt ?? new Date().toISOString(),
    canvas: { width: doc.width, height: doc.height },
    assets: listed,
  };
  files['manifest.json'] = strToU8(JSON.stringify(manifest, null, 2));
  files['document.json'] = strToU8(JSON.stringify(doc));
  if (bundle.thumbnail) files['thumbnail.png'] = [bundle.thumbnail, { level: 0 }];
  return new Promise((ok, fail) =>
    zip(files, { level: 6 }, (e, data) => (e ? fail(new ProjectFormatError('The project file could not be written.')) : ok(data))),
  );
}

export async function unpackProject(bytes: Uint8Array): Promise<ProjectBundle> {
  if (bytes.length > LIMITS.fileBytes) throw new ProjectFormatError('This file is larger than 300 MB, which is more than TrueStroke opens.');
  if (bytes.length < 22 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new ProjectFormatError('This is not a TrueStroke project file.');
  let total = 0,
    count = 0,
    tooBig = false;
  const entries = await new Promise<Record<string, Uint8Array>>((ok, fail) => {
    try {
      unzip(
        bytes,
        {
          filter: (f) => {
            count++;
            total += f.originalSize;
            if (count > LIMITS.entries || total > LIMITS.unpackedBytes) {
              tooBig = true;
              return false;
            }
            return /^(manifest\.json|document\.json|thumbnail\.png|assets\/[\w.-]{1,80})$/.test(f.name);
          },
        },
        (e, d) => (e ? fail(e) : ok(d)),
      );
    } catch (e) {
      fail(e as Error);
    }
  }).catch(() => {
    throw new ProjectFormatError('This project file is damaged and cannot be opened.');
  });
  if (tooBig) throw new ProjectFormatError('This project file unpacks to far more data than a drawing should, so it was not opened.');
  const manifest = parse(entries['manifest.json'], 'its description') as Partial<Manifest>;
  if (manifest.format !== FORMAT_NAME) throw new ProjectFormatError('This is not a TrueStroke project file.');
  if (typeof manifest.version !== 'number' || manifest.version > FORMAT_VERSION)
    throw new ProjectFormatError('This project was made with a newer version of TrueStroke.');
  const document = validateDocument(parse(entries['document.json'], 'its drawing'));
  const assets: ProjectAsset[] = [];
  for (const a of Array.isArray(manifest.assets) ? manifest.assets : []) {
    const data = typeof a?.path === 'string' ? entries[a.path] : undefined;
    if (data && typeof a.id === 'string' && typeof a.type === 'string' && a.type in EXT) assets.push({ id: a.id, type: a.type, bytes: data });
  }
  const have = new Set(assets.map((a) => a.id));
  if (assetsOf(document).some((id) => !have.has(id))) throw new ProjectFormatError('This project file is missing one of its images.');
  return { document, assets, thumbnail: entries['thumbnail.png'], createdAt: str(manifest.createdAt), modifiedAt: str(manifest.modifiedAt) };
}

function parse(data: Uint8Array | undefined, what: string): unknown {
  if (!data) throw new ProjectFormatError(`This project file is missing ${what}.`);
  try {
    return JSON.parse(strFromU8(data));
  } catch {
    throw new ProjectFormatError(`This project file is damaged: ${what} cannot be read.`);
  }
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v.slice(0, 200) : undefined);
const num = (v: unknown, fallback: number, lo = -1e6, hi = 1e6): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;
const color = (v: unknown, fallback: string): string =>
  typeof v === 'string' && (/^#[0-9a-f]{6}$/i.test(v) || (v === 'transparent' && fallback === '#ffffff')) ? v : fallback;

/**
 * Rebuilds a document from untrusted JSON, copying known fields only. Bad numbers and colours fall
 * back to safe values; a structure that cannot be a drawing is refused.
 */
export function validateDocument(input: unknown): TrueStrokeDocument {
  const bad = (why: string) => new ProjectFormatError(`This project file is damaged: ${why}.`);
  if (!isObj(input) || !Array.isArray(input.layers)) throw bad('it has no layers');
  const width = num(input.width, 0),
    height = num(input.height, 0);
  if (width < 1 || height < 1 || width > LIMITS.side || height > LIMITS.side) throw bad('its canvas size is not usable');
  if (!input.layers.length || input.layers.length > LIMITS.layers) throw bad('its layer list is not usable');
  let objects = 0,
    nodes = 0;

  const path = (v: unknown): Path | null => {
    if (!isObj(v) || !Array.isArray(v.nodes)) return null;
    nodes += v.nodes.length;
    if (nodes > LIMITS.nodes) throw bad('it holds too many points');
    const list = v.nodes.filter(isObj).map((q) => ({
      x: num(q.x, 0),
      y: num(q.y, 0),
      w: num(q.w, 1, 0, 5000),
      inX: num(q.inX, 0),
      inY: num(q.inY, 0),
      outX: num(q.outX, 0),
      outY: num(q.outY, 0),
      corner: q.corner === true,
    }));
    return list.length ? { nodes: list, closed: v.closed === true } : null;
  };
  const matrix = (v: unknown): Matrix => {
    const m = Array.isArray(v) && v.length === 6 ? v.map((q) => num(q, NaN)) : [];
    return m.length === 6 && m.every(Number.isFinite) ? (m as Matrix) : [1, 0, 0, 1, 0, 0];
  };
  const fill = (v: Record<string, unknown>): FillStyle => {
    const { color: _own, ...base } = fillStyle(MATERIALS.find((m) => m.id === v.material)?.id ?? 'flat');
    return {
      material: base.material,
      color2: color(v.color2, base.color2),
      scale: num(v.scale, 1, 0.1, 10),
      angle: num(v.angle, 0, -360, 360),
      raise: num(v.raise, base.raise, 0, 1),
      shine: num(v.shine, base.shine, 0, 1),
      ...(isObj(v.over)
        ? { over: { x: num(v.over.x, 0), y: num(v.over.y, 0), width: num(v.over.width, 1, 0.1, 1e6), height: num(v.over.height, 1, 0.1, 1e6) } }
        : {}),
    };
  };
  const object = (v: unknown): VectorObject | null => {
    if (!isObj(v) || !Array.isArray(v.paths)) return null;
    if (++objects > LIMITS.objects) throw bad('it holds too many strokes');
    const paths = v.paths.map(path).filter((p): p is Path => !!p);
    if (!paths.length) return null;
    const out: VectorObject = {
      id: str(v.id) ?? createId('s'),
      kind: v.kind === 'shape' ? 'shape' : 'stroke',
      paths,
      color: color(v.color, '#1c1b1a'),
      opacity: num(v.opacity, 1, 0, 1),
      visible: v.visible !== false,
      locked: v.locked === true,
      origin: (['scan', 'pencil', 'pen', 'brush', 'path', 'shape', 'fill', 'text', 'picture'] as const).find((o) => o === v.origin) ?? 'pen',
    };
    if (isObj(v.fill)) out.fill = fill(v.fill);
    const role = AREA_ROLES.find((r) => r === v.role);
    if (role) out.role = role;
    if (isObj(v.group)) {
      const name = (q: unknown) => (typeof q === 'string' && /^[\w-]{1,60}$/.test(q) ? q : undefined),
        part = name(v.group.part),
        word = name(v.group.word),
        line = name(v.group.line);
      if (part) out.group = { part, ...(word ? { word } : {}), ...(line ? { line } : {}) };
    }
    if (isObj(v.trim)) {
      const { outline: a, block: b } = v.trim;
      out.trim = {
        ...(isObj(a) ? { outline: { color: color(a.color, '#000000'), width: num(a.width, 0, 0, 5000) } } : {}),
        ...(isObj(b)
          ? {
              block: {
                color: color(b.color, '#000000'),
                x: num(b.x, 0, -20_000, 20_000),
                y: num(b.y, 0, -20_000, 20_000),
                ...(isObj(b.edge) ? { edge: { color: color(b.edge.color, '#000000'), width: num(b.edge.width, 0, 0, 5000) } } : {}),
              },
            }
          : {}),
      };
    }
    if (isObj(v.text) && typeof v.text.value === 'string') {
      const t = v.text,
        base = textStyle();
      out.text = {
        value: (t.value as string).slice(0, MAX_TEXT),
        font: typeof t.font === 'string' && /^[a-z0-9-]{1,40}$/.test(t.font) ? t.font : base.font,
        size: num(t.size, base.size, 0.1, LIMITS.side),
        spacing: num(t.spacing, 0, -100, 500),
        leading: num(t.leading, base.leading, 0.1, 10),
        align: t.align === 'left' || t.align === 'right' ? t.align : 'center',
        curve: num(t.curve, 0, -100, 100),
        ...(typeof t.ring === 'number' && t.ring > 0 ? { ring: num(t.ring, 1, 1, 1e5) } : {}),
        ...(isObj(t.fit) ? { fit: { width: num(t.fit.width, width, 1, 1e5), height: num(t.fit.height, height, 1, 1e5) } } : {}),
        slant: num(t.slant, 0, -60, 60),
        place: matrix(t.place),
      };
    }
    if (isObj(v.picture)) {
      const q = v.picture;
      // A picture without its image cannot be drawn.
      if (typeof q.asset !== 'string') return null;
      out.picture = { asset: q.asset.slice(0, 200), width: num(q.width, 1, 1, LIMITS.side), height: num(q.height, 1, 1, LIMITS.side), place: matrix(q.place) };
    }
    if (Array.isArray(v.raw)) {
      const raw = v.raw
        .filter(isObj)
        .filter((r) => Array.isArray(r.points))
        .map((r) => {
          const p = (r.points as unknown[]).map((q) => num(q, 0));
          p.length -= p.length % 3;
          nodes += p.length / 3;
          return { points: p, closed: r.closed === true };
        });
      if (nodes > LIMITS.nodes) throw bad('it holds too many points');
      if (raw.length && raw.every((r) => r.points.length >= 3)) out.raw = raw;
    }
    if (Array.isArray(v.sources)) out.sources = v.sources.filter((s): s is string => typeof s === 'string');
    if (v.edited === true) out.edited = true;
    if (v.erase === true) out.erase = true;
    return out;
  };
  const list = (v: unknown): VectorObject[] => (Array.isArray(v) ? v.map(object).filter((o): o is VectorObject => !!o) : []);

  const layers = input.layers.map((v, i): Layer => {
    if (!isObj(v)) throw bad('a layer cannot be read');
    const role = (['original', 'prepared', 'extracted', 'refined', 'edits', 'colour', 'backdrop'] as const).find((r) => r === v.role);
    const base = {
      id: str(v.id) ?? createId('l'),
      name: str(v.name) ?? `Layer ${i + 1}`,
      visible: v.visible !== false,
      locked: v.locked === true,
      opacity: num(v.opacity, 1, 0, 1),
      ...(role ? { role } : {}),
    };
    return v.type === 'raster'
      ? { ...base, type: 'raster', asset: str(v.asset) ?? null, marks: list(v.marks) }
      : {
          ...base,
          type: 'vector',
          objects: list(v.objects),
          ...(isObj(v.edge)
            ? {
                edge: {
                  color: color(v.edge.color, '#ffffff'),
                  width: num(v.edge.width, 0, 0, 5000),
                  ...(typeof v.edge.drop === 'number' ? { drop: num(v.edge.drop, 0, 0, 5000) } : {}),
                  ...(isObj(v.edge.outer) ? { outer: { color: color(v.edge.outer.color, '#000000'), width: num(v.edge.outer.width, 0, 0, 5000) } } : {}),
                },
              }
            : {}),
        };
  });

  const doc: TrueStrokeDocument = {
    id: str(input.id) ?? createId('p'),
    name: str(input.name) ?? 'Untitled',
    width: Math.round(width),
    height: Math.round(height),
    background: color(input.background, '#ffffff'),
    layers,
    activeLayer: layers.find((l) => l.id === input.activeLayer)?.id ?? layers[layers.length - 1]!.id,
    scan: null,
  };
  const lamp = input.light;
  if (isObj(lamp))
    doc.light = {
      on: lamp.on !== false,
      x: num(lamp.x, width * 0.22, -10 * width, 11 * width),
      y: num(lamp.y, height * 0.12, -10 * height, 11 * height),
      strength: num(lamp.strength, 0.6, 0, 1),
      look: lamp.look === 'comic' ? 'comic' : 'soft',
    };
  const look = input.look;
  if (isObj(look) && typeof look.theme === 'string')
    doc.look = {
      theme: look.theme.slice(0, 40),
      lines: num(look.lines, 1, 0.1, 20),
      refineKey: typeof look.refineKey === 'string' ? look.refineKey.slice(0, 2000) : null,
    };
  const g = input.guide;
  if (isObj(g)) {
    const spots = (Array.isArray(g.spots) ? g.spots : [])
      .filter(isObj)
      .slice(0, 8)
      .map((b) => ({ x: num(b.x, 0), y: num(b.y, 0), width: num(b.width, width, 1, LIMITS.side), height: num(b.height, height, 1, LIMITS.side) }));
    doc.guide = {
      kind: (['thumbnail', 'icon', 'logo'] as const).find((q) => q === g.kind) ?? 'picture',
      ...(spots.length ? { spots } : {}),
    };
  }
  const s = input.scan;
  if (isObj(s) && typeof s.originalAsset === 'string') {
    const g = isObj(s.geometry) ? s.geometry : {};
    const quad =
      Array.isArray(g.quad) && g.quad.length === 4 && g.quad.every(isObj) ? g.quad.map((p) => ({ x: num((p as Obj).x, 0), y: num((p as Obj).y, 0) })) : null;
    doc.scan = {
      originalAsset: s.originalAsset,
      originalName: str(s.originalName) ?? 'photo',
      originalWidth: num(s.originalWidth, width),
      originalHeight: num(s.originalHeight, height),
      ground: HEX.test(String(s.ground)) ? String(s.ground) : '#ffffff',
      straightAsset: str(s.straightAsset) ?? null,
      preparedAsset: str(s.preparedAsset) ?? null,
      geometry: { ...DEFAULT_GEOMETRY, quad: quad as never, turns: num(g.turns, 0, 0, 3), straighten: num(g.straighten, 0, -45, 45) },
      tone: known(DEFAULT_TONE, s.tone),
      extract: {
        ...known(DEFAULT_EXTRACT, s.extract),
        color: color(isObj(s.extract) ? s.extract.color : null, '#1c1b1a'),
        skipInks: colors(isObj(s.extract) ? s.extract.skipInks : null),
      },
      refine: known(DEFAULT_REFINE, s.refine),
      gaps: Array.isArray(s.gaps)
        ? s.gaps
            .filter(isObj)
            .slice(0, 100_000)
            .map((q) => ({
              a: str(q.a) ?? '',
              b: str(q.b) ?? '',
              aEnd: q.aEnd === 1 ? 1 : 0,
              bEnd: q.bEnd === 1 ? 1 : 0,
              distance: num(q.distance, 1e6),
              bend: num(q.bend, 3),
              widthMatch: num(q.widthMatch, 0),
              evidence: num(q.evidence, 0),
            }))
        : [],
      stats: isObj(s.stats) ? ({ printedLines: 0, flooded: 0, blobs: 0, ...numbers(s.stats), inks: inks(s.stats.inks) } as never) : null,
      metrics: isObj(s.metrics) ? (numbers(s.metrics) as never) : null,
      gapsJoined: num(s.gapsJoined, 0),
      extractKey: typeof s.extractKey === 'string' ? s.extractKey.slice(0, 1000) : null,
      refineKey: typeof s.refineKey === 'string' ? s.refineKey.slice(0, 1000) : null,
    };
  }
  return doc;
}

const HEX = /^#[0-9a-f]{6}$/i;
const colors = (v: unknown): string[] => (Array.isArray(v) ? v.filter((c): c is string => typeof c === 'string' && HEX.test(c)).slice(0, 50) : []);
const inks = (v: unknown): { color: string; strokes: number; skipped: boolean }[] =>
  (Array.isArray(v) ? v.filter(isObj) : [])
    .filter((q) => typeof q.color === 'string' && HEX.test(q.color))
    .slice(0, 50)
    .map((q) => ({ color: q.color as string, strokes: num(q.strokes, 0, 0), skipped: q.skipped === true }));

/** Copies the fields of `base` from untrusted `v` where the type matches. */
function known<T extends object>(base: T, v: unknown): T {
  const out = { ...base } as Obj;
  if (isObj(v))
    for (const k of Object.keys(base))
      if (typeof v[k] === typeof out[k] && (typeof v[k] !== 'number' || Number.isFinite(v[k])))
        out[k] = typeof v[k] === 'string' ? (v[k] as string).slice(0, 40) : v[k];
  return out as T;
}

const numbers = (v: Obj): Obj => Object.fromEntries(Object.entries(v).filter(([, q]) => typeof q === 'number' && Number.isFinite(q)));
