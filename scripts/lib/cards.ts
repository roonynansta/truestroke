import type { SKRSContext2D } from '@napi-rs/canvas';
import { createCanvas } from '@napi-rs/canvas';
import type { Path, Raster } from '@truestroke/core';
import { layoutText, segmentCount, textStyle } from '@truestroke/core';
import { fontOf } from './page';

const draw = (g: SKRSContext2D, paths: Path[]) => {
  g.beginPath();
  for (const p of paths) {
    const { nodes } = p;
    g.moveTo(nodes[0]!.x, nodes[0]!.y);
    for (let i = 0; i < segmentCount(p); i++) {
      const a = nodes[i]!,
        b = nodes[(i + 1) % nodes.length]!;
      g.bezierCurveTo(a.x + a.outX, a.y + a.outY, b.x + b.inX, b.y + b.inY, b.x, b.y);
    }
    g.closePath();
  }
};

/** How many letters each line of the card has, top to bottom. */
export const CARD_LINES = ['WIN THE BIG', 'GOLD CUP', 'IN 30 DAYS?', 'PLAY IT TODAY'] as const;

/**
 * An invented title card, as people make them for short videos: white words and glossy golden ones with one dark edge
 * around them, notes of money and a coin behind, a plain line below. `ground` null leaves it see-through.
 */
export function titleCard(width: number, height: number, ground: string | null = null): Raster {
  const c = createCanvas(width, height),
    g = c.getContext('2d'),
    k = Math.min(width / 1180, height / 820);
  if (ground) {
    g.fillStyle = ground;
    g.fillRect(0, 0, width, height);
  }
  g.translate(width / 2, height / 2);
  g.scale(k, k);
  g.lineJoin = 'round';
  const words = (value: string, font: string, size: number, x: number, y: number, slant: number) =>
      layoutText(textStyle({ value, font, size, slant, spacing: 4 }), fontOf(font)).map((p) => ({
        ...p,
        nodes: p.nodes.map((n) => ({ ...n, x: n.x + x, y: n.y + y })),
      })),
    top = words(CARD_LINES[0], 'luckiest-guy', 92, 0, -230, 10),
    gold = words(CARD_LINES[1], 'luckiest-guy', 168, 0, -60, 10),
    low = words(CARD_LINES[2], 'luckiest-guy', 104, 0, 122, 10),
    plain = words(CARD_LINES[3], 'fredoka', 62, 0, 280, 0);
  const DARK = '#04072b';

  // Notes of money behind the words.
  const note = (x: number, y: number, turn: number) => {
    g.save();
    g.translate(x, y);
    g.rotate(turn);
    g.beginPath();
    g.rect(-80, -44, 160, 88);
    g.strokeStyle = DARK;
    g.lineWidth = 20;
    g.stroke();
    g.fillStyle = '#62c437';
    g.fill();
    g.strokeStyle = '#2a7d1c';
    g.lineWidth = 9;
    g.strokeRect(-64, -29, 128, 58);
    g.beginPath();
    g.arc(0, 0, 21, 0, 7);
    g.fillStyle = '#f7a80c';
    g.fill();
    g.restore();
  };
  note(-345, -235, -0.55);
  note(365, -215, 0.5);
  note(-380, 110, 0.35);

  g.strokeStyle = DARK;
  for (const [paths, line] of [
    [top, 40],
    [gold, 48],
    [low, 40],
  ] as const) {
    draw(g, paths);
    g.lineWidth = line;
    g.stroke();
  }
  g.save();
  g.translate(5, 9);
  draw(g, gold);
  g.fillStyle = '#9a4f02';
  g.strokeStyle = '#9a4f02';
  g.lineWidth = 4;
  g.fill('nonzero');
  g.stroke();
  g.restore();
  const shade = g.createLinearGradient(0, -150, 0, 34);
  shade.addColorStop(0, '#ffe93f');
  shade.addColorStop(0.5, '#ffd21c');
  shade.addColorStop(0.56, '#fba50a');
  shade.addColorStop(1, '#f07c05');
  draw(g, gold);
  g.fillStyle = shade;
  g.fill('nonzero');
  g.save();
  g.clip('nonzero');
  g.globalAlpha = 0.85;
  g.strokeStyle = '#fff6bd';
  g.lineWidth = 9;
  g.translate(3, 4);
  draw(g, gold);
  g.stroke();
  g.restore();
  g.fillStyle = '#ffffff';
  for (const paths of [top, low, plain]) {
    draw(g, paths);
    g.fill('nonzero');
  }

  // A coin at the corner, over the edge of the last word.
  g.beginPath();
  g.arc(415, 85, 62, 0, 7);
  g.strokeStyle = DARK;
  g.lineWidth = 20;
  g.stroke();
  const coin = g.createRadialGradient(395, 60, 8, 415, 85, 66);
  coin.addColorStop(0, '#fff3a8');
  coin.addColorStop(0.5, '#ffcf25');
  coin.addColorStop(1, '#dd7f06');
  g.fillStyle = coin;
  g.fill();
  g.beginPath();
  g.arc(415, 85, 38, 0, 7);
  g.strokeStyle = '#9a4f02';
  g.lineWidth = 7;
  g.stroke();
  return { width, height, data: new Uint8ClampedArray(g.getImageData(0, 0, width, height).data.buffer) };
}
