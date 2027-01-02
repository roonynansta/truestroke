import { describe, expect, it } from 'vitest';
import type { VectorObject } from '@truestroke/core';
import { createObject, fromHex, mainColor, piecesLike, recolour, rectPath, shadeLike } from '@truestroke/core';

const light = (hex: string) => fromHex(hex).reduce((s, v) => s + v, 0);
const box = (color: string, x: number, w: number, part: string, word?: string): VectorObject =>
  createObject({
    kind: 'shape',
    origin: 'scan',
    color,
    paths: [rectPath({ x, y: 0 }, { x: x + w, y: 20 }, 1)],
    group: { part, ...(word ? { word, line: 'g-l1' } : {}) },
  });

describe('shades that follow a new colour', () => {
  it('keeps the main colour exact and the others lighter or darker than it', () => {
    for (const to of ['#2f7dff', '#35c759', '#ff4fa0', '#1c1b1a', '#808080']) {
      expect(shadeLike('#ffd928', '#ffd928', to)).toBe(to);
      expect(light(shadeLike('#fff3b0', '#ffd928', to))).toBeGreaterThan(light(to));
      expect(light(shadeLike('#9a5200', '#ffd928', to))).toBeLessThan(light(to));
    }
  });
  it('leaves white shine white, and turns shades of grey into shades of a colour', () => {
    expect(light(shadeLike('#ffffff', '#ffd928', '#2f7dff'))).toBeGreaterThan(755);
    const [r, , b] = fromHex(shadeLike('#999999', '#ffffff', '#2f7dff'));
    expect(b!).toBeGreaterThan(r! + 40);
  });
});

describe('pieces of traced artwork', () => {
  const list = [
      box('#000033', 0, 400, 'g-0'),
      box('#ffd928', 0, 40, 'g-1', 'g-w1'),
      box('#9a5200', 40, 10, 'g-1', 'g-w1'),
      box('#000033', 10, 5, 'g-1', 'g-w1'),
      // The darker shade is the larger one in this letter.
      box('#ffd928', 60, 15, 'g-2', 'g-w1'),
      box('#9a5200', 75, 30, 'g-2', 'g-w1'),
      box('#ffd928', 200, 30, 'g-3', 'g-w2'),
      box('#35c759', 300, 30, 'g-4'),
    ],
    [edge, gold, brown, eye, gold2, brown2, other] = list as [VectorObject, VectorObject, VectorObject, VectorObject, VectorObject, VectorObject, VectorObject];
  it('finds what goes with a shape', () => {
    expect(piecesLike(list, gold, 'shape')).toEqual([gold]);
    expect(piecesLike(list, brown, 'part')).toHaveLength(3);
    expect(piecesLike(list, brown, 'word')).toHaveLength(5);
    expect(piecesLike(list, brown, 'line')).toHaveLength(6);
    expect(piecesLike(list, gold, 'colour')).toEqual([gold, gold2, other]);
    // A thing that is no letter has no word.
    expect(piecesLike(list, list[7]!, 'word')).toEqual([list[7]]);
  });
  it('recolours a word as one, and leaves the edge in the eye of a letter alone', () => {
    const word = piecesLike(list, gold, 'word'),
      out = recolour(word, '#2f7dff', list);
    expect(mainColor(word)).toBe('#ffd928');
    expect(out.get(gold.id)).toBe('#2f7dff');
    expect(out.get(gold2.id)).toBe('#2f7dff');
    expect(out.get(brown2.id)).toBe(out.get(brown.id));
    expect(out.has(eye.id)).toBe(false);
    expect(recolour([edge], '#ffffff', list).get(edge.id)).toBe('#ffffff');
  });
});
