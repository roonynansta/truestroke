import type { Rect } from '../types';
import type { Layer, TrueStrokeDocument } from '../document/document';
import type { Path } from '../stroke/bezier';
import { segmentCount } from '../stroke/bezier';
import type { VectorObject } from '../vector/object';
import { averageWidth, hasVariableWidth } from '../vector/object';
import { strokeOutline } from '../vector/outline';
import { bandsOf, edgeOf, edgePasses } from '../vector/trim';

export interface SvgOptions {
  /** Null leaves the background transparent. */
  background: string | null;
  /** Lines whose width changes: true to scale (`outline`), or as plain centre lines with one width (`centerline`). */
  variableWidth: 'outline' | 'centerline';
  /** One named group per layer (Inkscape and Illustrator show them as layers). */
  layered: boolean;
  region: Rect;
  scale: number;
  /** Data URLs for raster layers to embed. Layers that are missing here are left out. */
  images?: Map<string, string>;
  title?: string;
  /** Painted areas by object id: a picture, cut out along the area's own curve. */
  fills?: Map<string, { url: string; box: Rect }>;
  /** Data URLs of placed pictures by asset id. */
  pictures?: Map<string, string>;
}

const n = (v: number): string => String(Math.round(v * 100) / 100);
const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');

/** SVG path data with true cubic Beziers. */
export function pathData(p: Path): string {
  const { nodes } = p;
  if (!nodes.length) return '';
  let d = `M${n(nodes[0]!.x)} ${n(nodes[0]!.y)}`;
  if (nodes.length === 1) return `${d}l0 0`;
  for (let i = 0; i < segmentCount(p); i++) {
    const a = nodes[i]!,
      b = nodes[(i + 1) % nodes.length]!;
    d +=
      a.outX || a.outY || b.inX || b.inY
        ? `C${n(a.x + a.outX)} ${n(a.y + a.outY)} ${n(b.x + b.inX)} ${n(b.y + b.inY)} ${n(b.x)} ${n(b.y)}`
        : `L${n(b.x)} ${n(b.y)}`;
  }
  return p.closed ? `${d}Z` : d;
}

const loopData = (loops: number[][]): string =>
  loops
    .map((l) => {
      let s = `M${n(l[0]!)} ${n(l[1]!)}`;
      for (let i = 2; i < l.length; i += 2) s += `L${n(l[i]!)} ${n(l[i + 1]!)}`;
      return `${s}Z`;
    })
    .join('');
const grown = (d: string, rule: string, color: string, grow: number): string =>
  `<path d="${d}" fill="${esc(color)}" fill-rule="${rule}"${grow > 0 ? ` stroke="${esc(color)}" stroke-width="${n(grow * 2)}" stroke-linecap="round" stroke-linejoin="round"` : ''}/>`;
/** What lies under an object: its outline and block, or, in one colour, the part of a layer's edge that it makes. */
function bandsToSvg(o: VectorObject, edge?: { color: string; width: number }): string {
  const own = () => o.paths.map(pathData).join(''),
    list = bandsOf(o).map((b) =>
      grown(b.loops ? loopData(b.loops) : own(), b.loops ? 'nonzero' : 'evenodd', edge?.color ?? b.color, b.grow + (edge?.width ?? 0)),
    );
  if (!edge) return list.join('');
  if (o.kind === 'shape') list.push(grown(own(), 'evenodd', edge.color, edge.width));
  else if (o.paths.some(hasVariableWidth)) list.push(grown(loopData(o.paths.flatMap(strokeOutline)), 'nonzero', edge.color, edge.width));
  else
    list.push(
      `<path d="${own()}" fill="none" stroke="${esc(edge.color)}" stroke-width="${n(averageWidth(o) + edge.width * 2)}" stroke-linecap="round" stroke-linejoin="round"/>`,
    );
  return list.join('');
}

export function objectToSvg(o: VectorObject, variableWidth: SvgOptions['variableWidth'], fills?: SvgOptions['fills'], pictures?: Map<string, string>): string {
  const body = inkToSvg(o, variableWidth, fills, pictures),
    under = o.trim ? bandsToSvg(o) : '';
  if (!under) return body;
  return o.opacity < 1 ? `<g opacity="${n(o.opacity)}">${under}${inkToSvg({ ...o, opacity: 1 }, variableWidth, fills, pictures)}</g>` : under + body;
}

function inkToSvg(o: VectorObject, variableWidth: SvgOptions['variableWidth'], fills?: SvgOptions['fills'], pictures?: Map<string, string>): string {
  const alpha = o.opacity < 1 ? ` opacity="${n(o.opacity)}"` : '';
  const color = esc(o.color);
  if (o.picture) {
    const url = pictures?.get(o.picture.asset),
      id = `cut-${esc(o.id)}`,
      m = o.picture.place.map((v) => Math.round(v * 1e5) / 1e5).join(' ');
    return url
      ? `<clipPath id="${id}"><path d="${o.paths.map(pathData).join('')}" clip-rule="evenodd"/></clipPath><g clip-path="url(#${id})"${alpha}><image href="${esc(url)}" width="${o.picture.width}" height="${o.picture.height}" preserveAspectRatio="none" transform="matrix(${m})"/></g>`
      : '';
  }
  const paint = fills?.get(o.id);
  if (paint) {
    const id = `area-${esc(o.id)}`,
      b = paint.box;
    return `<clipPath id="${id}"><path d="${o.paths.map(pathData).join('')}" clip-rule="evenodd"/></clipPath><g clip-path="url(#${id})"${alpha}><image href="${esc(paint.url)}" x="${n(b.x)}" y="${n(b.y)}" width="${n(b.width)}" height="${n(b.height)}" preserveAspectRatio="none"/></g>`;
  }
  if (o.kind === 'shape') return `<path d="${o.paths.map(pathData).join('')}" fill="${color}" fill-rule="evenodd"${alpha}/>`;
  if (variableWidth === 'outline' && o.paths.some(hasVariableWidth)) {
    const d = o.paths
      .flatMap(strokeOutline)
      .map((l) => {
        let s = `M${n(l[0]!)} ${n(l[1]!)}`;
        for (let i = 2; i < l.length; i += 2) s += `L${n(l[i]!)} ${n(l[i + 1]!)}`;
        return `${s}Z`;
      })
      .join('');
    return `<path d="${d}" fill="${color}" fill-rule="nonzero"${alpha}/>`;
  }
  return `<path d="${o.paths.map(pathData).join('')}" fill="none" stroke="${color}" stroke-width="${n(averageWidth(o))}" stroke-linecap="round" stroke-linejoin="round"${alpha}/>`;
}

export function exportSvg(doc: TrueStrokeDocument, layers: Layer[], opt: SvgOptions): string {
  const { region: r } = opt;
  const out = [
    `<svg xmlns="http://www.w3.org/2000/svg"${opt.layered ? ' xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape"' : ''} width="${n(r.width * opt.scale)}" height="${n(r.height * opt.scale)}" viewBox="${n(r.x)} ${n(r.y)} ${n(r.width)} ${n(r.height)}">`,
    `<title>${esc(opt.title ?? doc.name)}</title>`,
  ];
  if (opt.background) out.push(`<rect x="${n(r.x)}" y="${n(r.y)}" width="${n(r.width)}" height="${n(r.height)}" fill="${esc(opt.background)}"/>`);
  layers.forEach((l, i) => {
    const alpha = l.opacity < 1 ? ` opacity="${n(l.opacity)}"` : '';
    let body = '';
    if (l.type === 'vector') {
      const seen = l.objects.filter((o) => o.visible),
        edge = edgeOf(l);
      body = [
        ...(edge
          ? edgePasses(edge).map((p) => {
              const s = seen.map((o) => bandsToSvg(o, p)).join('');
              return p.dy ? `<g transform="translate(0 ${n(p.dy)})">${s}</g>` : s;
            })
          : []),
        ...seen.map((o) => objectToSvg(o, opt.variableWidth, opt.fills, opt.pictures)),
      ].join('\n');
    } else {
      const url = opt.images?.get(l.id);
      if (url) body = `<image href="${esc(url)}" x="0" y="0" width="${doc.width}" height="${doc.height}"/>`;
    }
    if (!body) return;
    const names = opt.layered ? ` id="layer-${i + 1}" inkscape:groupmode="layer" inkscape:label="${esc(l.name)}"` : '';
    out.push(names || alpha ? `<g${names}${alpha}>\n${body}\n</g>` : body);
  });
  out.push('</svg>');
  return out.join('\n');
}
