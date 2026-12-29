import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync('apps/studio/src/styles/base.css', 'utf8');
const tokens = (theme: string) =>
  Object.fromEntries(
    [
      ...css
        .split(`:root[data-theme='${theme}'] {`)[1]!
        .split('}')[0]!
        .matchAll(/--([\w-]+): (#[0-9a-f]{6})/g),
    ].map((m) => [m[1]!, m[2]!]),
  );
const light = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a: string, b: string) => {
  const [hi, lo] = [light(a), light(b)].sort((p, q) => q - p) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};

describe.each(['dark', 'light'])('colour contrast, %s theme', (theme) => {
  const t = tokens(theme);
  it.each(['bg', 'panel', 'raised', 'hover'])('text is readable on %s (WCAG AA, 4.5)', (back) => {
    for (const ink of ['text', 'muted']) expect(ratio(t[ink]!, t[back]!), `${ink} on ${back}`).toBeGreaterThanOrEqual(4.5);
  });
  it('quiet text, accents and buttons', () => {
    for (const [a, b] of [
      ['faint', 'panel'],
      ['faint', 'bg'],
      ['on-accent', 'accent'],
      ['accent', 'panel'],
      ['proof', 'panel'],
      ['ok', 'panel'],
    ] as const)
      expect(ratio(t[a]!, t[b]!), `${a} on ${b}`).toBeGreaterThanOrEqual(4.5);
  });
});
