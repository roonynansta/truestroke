import { readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { Template, TrueStrokeDocument, VectorObject } from '@truestroke/core';
import { checkPage, fontsOf, fromTemplate, fullBounds, missingLetters, objectBounds, PAGE_SIZES, PALETTES, readTemplate } from '@truestroke/core';
import { drawPage, fontOf } from './page';

export const TEMPLATE_DIR = join(import.meta.dirname, '../../templates');
export const templateFiles = (): string[] =>
  readdirSync(TEMPLATE_DIR)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => join(TEMPLATE_DIR, f));

/** A template from the project's folder, by its id. */
export function templateOf(id: string): Template {
  const { template, problems } = readTemplate(readFileSync(join(TEMPLATE_DIR, `${id}.json`), 'utf8'));
  if (!template) throw new Error(problems.join('\n'));
  return template;
}

const bare = (d: TrueStrokeDocument): TrueStrokeDocument => ({
  ...d,
  layers: d.layers.map((l) => (l.type === 'vector' ? { ...l, objects: l.objects.filter((o) => !o.text) } : l)),
});

/** What the app's own advice says about a page, with the colours really behind the words. */
export function advice(d: TrueStrokeDocument) {
  const g = drawPage(bare(d), 0.2).getContext('2d');
  return checkPage(d, (o: VectorObject) => {
    const b = objectBounds(o)!,
      p = g.getImageData(b.x * 0.2, b.y * 0.2, Math.max(1, b.width * 0.2), Math.max(1, b.height * 0.2)).data,
      s = [0, 0, 0];
    for (let i = 0; i < p.length; i += 4) for (let c = 0; c < 3; c++) s[c]! += p[i + c]! / (p.length / 4);
    return s;
  });
}

/** Everything that would keep one file out of the project: the reader's findings, and how it looks when it is used. */
export function checkTemplateFile(path: string): { template: Template | null; problems: string[] } {
  const { template: t, problems } = readTemplate(readFileSync(path, 'utf8'));
  if (!t) return { template: null, problems };
  const say = (p: string) => problems.includes(p) || problems.push(p);
  if (basename(path) !== `${t.id}.json`) say(`The file should be called ${t.id}.json, after its "id".`);
  for (const id of fontsOf(t)) {
    const lost = missingLetters(
      t.parts
        .filter((p) => p.font === id)
        .map((p) => p.text)
        .join(''),
      fontOf(id),
    );
    if (lost.length) say(`The lettering "${id}" cannot draw ${lost.join(' ')}`);
  }
  for (const size of PAGE_SIZES.filter((s) => s.kind === t.kind))
    for (const palette of PALETTES) {
      const d = fromTemplate({ template: t, size, palette }, fontOf);
      for (const o of d.layers.flatMap((l) => (l.type === 'vector' ? l.objects : []))) {
        const b = fullBounds(o);
        if (o.text && (!b || b.x < 0 || b.y < 0 || b.x + b.width > d.width || b.y + b.height > d.height)) say(`The words "${o.text.value}" run off the page.`);
      }
      for (const n of advice(d)) say(`In the colours "${palette.name}": ${n.text}`);
    }
  return { template: t, problems };
}
