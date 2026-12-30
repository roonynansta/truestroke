import type { Rect } from '../types';
import type { Layer } from '../document/document';
import type { Path } from '../stroke/bezier';
import { segmentCount } from '../stroke/bezier';
import { averageWidth, hasVariableWidth } from '../vector/object';
import type { VectorObject } from '../vector/object';
import { strokeOutline } from '../vector/outline';
import { bandsOf, edgeOf, edgePasses } from '../vector/trim';

export interface PdfImage {
  jpeg: Uint8Array;
  width: number;
  height: number;
}

const n = (v: number): string => (Math.round(v * 1000) / 1000).toString();

function rgb(hex: string): string {
  const v = /^#([0-9a-f]{6})$/i.exec(hex) ? parseInt(hex.slice(1), 16) : 0;
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255].map((c) => n(c / 255)).join(' ');
}

function curves(p: Path): string {
  const { nodes } = p;
  let s = `${n(nodes[0]!.x)} ${n(nodes[0]!.y)} m\n`;
  if (nodes.length === 1) return `${s}${n(nodes[0]!.x)} ${n(nodes[0]!.y)} l\n`;
  for (let i = 0; i < segmentCount(p); i++) {
    const a = nodes[i]!,
      b = nodes[(i + 1) % nodes.length]!;
    s += `${n(a.x + a.outX)} ${n(a.y + a.outY)} ${n(b.x + b.inX)} ${n(b.y + b.inY)} ${n(b.x)} ${n(b.y)} c\n`;
  }
  return p.closed ? `${s}h\n` : s;
}

const loose = (loops: number[][]): string =>
  loops
    .map((q) => {
      let s = `${n(q[0]!)} ${n(q[1]!)} m\n`;
      for (let i = 2; i < q.length; i += 2) s += `${n(q[i]!)} ${n(q[i + 1]!)} l\n`;
      return `${s}h\n`;
    })
    .join('');
/** A shape in one colour, grown on every side: filled, then stroked in one go. */
const grown = (d: string, evenOdd: boolean, color: string, grow: number): string =>
  `${rgb(color)} rg ${rgb(color)} RG ${n(grow * 2)} w\n${d}${grow > 0 ? (evenOdd ? 'B*' : 'B') : evenOdd ? 'f*' : 'f'}\n`;
function under(o: VectorObject, edge?: { color: string; width: number }): string {
  const own = () => o.paths.map(curves).join(''),
    more = edge?.width ?? 0;
  let s = bandsOf(o)
    .map((b) => grown(b.loops ? loose(b.loops) : own(), !b.loops, edge?.color ?? b.color, b.grow + more))
    .join('');
  if (!edge) return s;
  if (o.kind === 'shape') s += grown(own(), true, edge.color, more);
  else if (o.paths.some(hasVariableWidth)) s += grown(loose(o.paths.flatMap(strokeOutline)), false, edge.color, more);
  else s += `${rgb(edge.color)} RG ${n(averageWidth(o) + more * 2)} w\n${own()}S\n`;
  return s;
}

/**
 * Writes a one-page PDF with real vector paths. `images` holds raster layers as JPEG.
 * `points` is the page width in PDF points (1/72 inch).
 */
export function exportPdf(
  layers: Layer[],
  region: Rect,
  background: string | null,
  points: number,
  canvas: { width: number; height: number },
  images: Map<string, PdfImage> = new Map(),
  /** Painted areas by object id, cut out along the area's own curve. */
  fills: Map<string, PdfImage & { box: Rect }> = new Map(),
  /** Placed pictures by asset id. */
  pictures: Map<string, PdfImage> = new Map(),
): Uint8Array {
  const k = points / region.width;
  const alphas: number[] = [];
  const gs = (a: number) => {
    const v = Math.round(a * 100) / 100;
    let i = alphas.indexOf(v);
    if (i < 0) i = alphas.push(v) - 1;
    return `/G${i} gs\n`;
  };
  const used: PdfImage[] = [];
  let c = `q\n${n(k)} 0 0 ${n(-k)} ${n(-region.x * k)} ${n((region.y + region.height) * k)} cm\n1 J 1 j\n`;
  if (background) c += `${rgb(background)} rg ${n(region.x)} ${n(region.y)} ${n(region.width)} ${n(region.height)} re f\n`;
  for (const l of layers) {
    if (l.type === 'raster') {
      const img = images.get(l.id);
      if (!img) continue;
      used.push(img);
      c += `q\n${gs(l.opacity)}${canvas.width} 0 0 ${-canvas.height} 0 ${canvas.height} cm\n/I${used.length - 1} Do\nQ\n`;
      continue;
    }
    const edge = edgeOf(l);
    if (edge)
      for (const p of edgePasses(edge)) {
        const s = l.objects.map((o) => (o.visible ? under(o, p) : '')).join('');
        c += `${gs(l.opacity)}${p.dy ? `q 1 0 0 1 0 ${n(p.dy)} cm\n${s}Q\n` : s}`;
      }
    for (const o of l.objects) {
      if (!o.visible) continue;
      c += gs(o.opacity * l.opacity);
      if (o.trim) c += under(o);
      if (o.picture) {
        const img = pictures.get(o.picture.asset);
        if (!img) continue;
        used.push(img);
        const { place: m, width: pw, height: ph } = o.picture;
        // The unit square of a PDF image stands upside down in this page's downward axes.
        c += `q\n${o.paths.map(curves).join('')}W* n\n${m.map(n).join(' ')} cm\n${pw} 0 0 ${-ph} 0 ${ph} cm\n/I${used.length - 1} Do\nQ\n`;
        continue;
      }
      const paint = fills.get(o.id);
      if (paint) {
        used.push(paint);
        const b = paint.box;
        c += `q\n${o.paths.map(curves).join('')}W* n\n${n(b.width)} 0 0 ${n(-b.height)} ${n(b.x)} ${n(b.y + b.height)} cm\n/I${used.length - 1} Do\nQ\n`;
      } else if (o.kind === 'shape') c += `${rgb(o.color)} rg\n${o.paths.map(curves).join('')}f*\n`;
      else if (o.paths.some(hasVariableWidth)) c += `${rgb(o.color)} rg\n${loose(o.paths.flatMap(strokeOutline))}f\n`;
      else c += `${rgb(o.color)} RG ${n(averageWidth(o))} w\n${o.paths.map(curves).join('')}S\n`;
    }
  }
  c += 'Q\n';

  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let size = 0;
  const put = (v: string | Uint8Array) => {
    const b = typeof v === 'string' ? enc.encode(v) : v;
    chunks.push(b);
    size += b.length;
  };
  const object = (id: number, head: string, stream?: Uint8Array) => {
    offsets[id] = size;
    put(`${id} 0 obj\n`);
    if (stream) {
      put(`<<${head}/Length ${stream.length}>>\nstream\n`);
      put(stream);
      put('\nendstream\nendobj\n');
    } else put(`<<${head}>>\nendobj\n`);
  };
  put('%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n');
  object(1, '/Type/Catalog/Pages 2 0 R');
  object(2, '/Type/Pages/Kids[3 0 R]/Count 1');
  const states = alphas.map((a, i) => `/G${i}<</CA ${a}/ca ${a}>>`).join('');
  const names = used.map((_, i) => `/I${i} ${5 + i} 0 R`).join('');
  object(
    3,
    `/Type/Page/Parent 2 0 R/MediaBox[0 0 ${n(points)} ${n(region.height * k)}]/Contents 4 0 R/Resources<</ExtGState<<${states}>>/XObject<<${names}>>>>`,
  );
  object(4, '', enc.encode(c));
  used.forEach((img, i) =>
    object(5 + i, `/Type/XObject/Subtype/Image/Width ${img.width}/Height ${img.height}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode`, img.jpeg),
  );
  const count = 5 + used.length,
    at = size;
  put(
    `xref\n0 ${count}\n0000000000 65535 f \n${Array.from({ length: count - 1 }, (_, i) => `${String(offsets[i + 1]).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<</Size ${count}/Root 1 0 R>>\nstartxref\n${at}\n%%EOF\n`,
  );
  const out = new Uint8Array(size);
  let p = 0;
  for (const b of chunks) {
    out.set(b, p);
    p += b.length;
  }
  return out;
}
