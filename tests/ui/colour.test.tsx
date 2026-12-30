import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it } from 'vitest';
import { App } from '../../apps/studio/src/App';
import { useApp, DEFAULT_SETTINGS } from '../../apps/studio/src/state/app';
import { currentDoc, useEditor } from '../../apps/studio/src/state/editor';
import { colourLayer } from '../../apps/studio/src/state/colour';
import { db } from '../../apps/studio/src/state/db';
import { toScreen, useViewport } from '../../apps/studio/src/canvas/viewport';
import { surfaceOf } from './setup';

const canvas = () => screen.getByTestId<HTMLCanvasElement>('canvas');
const fills = () => colourLayer(currentDoc()!)?.objects ?? [];
const press = (name: string | RegExp) =>
  act(async () => {
    fireEvent.click(screen.getAllByRole('button', { name })[0]!);
  });
const tap = async (x: number, y: number) => {
  const p = toScreen(useViewport.getState(), { x, y }),
    e = { clientX: p.x, clientY: p.y, pointerId: 1, button: 0, buttons: 1 };
  await act(async () => {
    fireEvent.pointerDown(canvas(), e);
    fireEvent.pointerUp(canvas(), e);
    await new Promise((r) => setTimeout(r, 30));
  });
};
const shot = async (name: string) => {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 1200));
  });
  if (!process.env.SHOTS) return;
  mkdirSync(process.env.SHOTS, { recursive: true });
  writeFileSync(`${process.env.SHOTS}/${name}.png`, surfaceOf(canvas()).toBuffer('image/png'));
};

beforeEach(async () => {
  await db.projects.clear();
  await db.assets.clear();
  useEditor.setState({ history: null, busy: null, preview: null, selection: new Set() });
  useApp.setState({ screen: 'home', dialog: null, toasts: [], settings: { ...DEFAULT_SETTINGS, autosave: false, workingSize: 1500 } });
});

it('colours a scanned badge: fill, change, move the light, undo, save', async () => {
  render(<App />);
  const photo = new File([new Uint8Array(readFileSync('apps/studio/public/samples/game-badge.jpg'))], 'badge.jpg', { type: 'image/jpeg' });
  await act(async () => {
    fireEvent.change(document.querySelector<HTMLInputElement>('#photo-input')!, { target: { files: [photo] } });
  });
  await waitFor(() => screen.getByRole('button', { name: 'Find the lines' }), { timeout: 20_000 });
  await press('Find the lines');
  await waitFor(() => expect((screen.getByRole('button', { name: 'Refine these lines' }) as HTMLButtonElement).disabled).toBe(false), { timeout: 30_000 });
  await press('Refine these lines');
  await waitFor(() => screen.getByText('What changed'), { timeout: 20_000 });
  await press('Colour it');
  await waitFor(() => screen.getByRole('radiogroup', { name: 'Logo look' }));
  const d = currentDoc()!,
    at = (x: number, y: number) => tap((x / 1000) * d.width, (y / 1000) * d.height);

  await at(150, 300);
  await waitFor(() => expect(fills()).toHaveLength(1), { timeout: 10_000 });
  expect(fills()[0]).toMatchObject({ origin: 'fill', fill: { material: 'glossy' } });
  expect(currentDoc()!.light?.on).toBe(true);
  // The colour lies under the lines.
  const roles = currentDoc()!.layers.map((l) => l.role);
  expect(roles.indexOf('colour')).toBeLessThan(roles.indexOf('refined'));

  for (const [name, x, y] of [
    ['Night sky', 230, 300],
    ['Round fade', 660, 310],
    ['Stone', 330, 450],
    ['Stone', 620, 480],
    ['Lava', 470, 400],
    ['Grass', 500, 545],
    ['Cloth', 240, 650],
    ['Brushed metal', 275, 700],
  ] as const) {
    const n = fills().length;
    fireEvent.click(screen.getByRole('radio', { name }));
    await at(x, y);
    await waitFor(() => expect(fills()).toHaveLength(n + 1));
  }
  // The same area again takes the new paint instead of a second coat.
  fireEvent.click(screen.getByRole('radio', { name: 'Brick' }));
  await at(240, 650);
  expect(fills()).toHaveLength(9);
  expect(fills().some((o) => o.fill!.material === 'fabric')).toBe(false);
  await press(/^Undo: Repaint area/);
  expect(fills().some((o) => o.fill!.material === 'fabric')).toBe(true);
  await shot('colour-1');

  await press('Fill every empty area');
  await waitFor(() => expect(fills().length).toBeGreaterThan(14));

  // Pick one up and change it; the others stay as they are.
  fireEvent.click(screen.getByRole('radio', { name: 'Change' }));
  await at(240, 650);
  const red = fills().find((o) => useEditor.getState().selection.has(o.id))!;
  expect(red.fill!.material).toBe('fabric');
  fireEvent.click(screen.getByRole('button', { name: 'First colour #e8413c' }));
  expect(fills().filter((o) => o.color === '#e8413c')).toHaveLength(1);

  const lamp = screen.getByTestId('lamp'),
    before = currentDoc()!.light!.x;
  act(() => {
    fireEvent.keyDown(lamp, { key: 'ArrowRight' });
    fireEvent.keyDown(lamp, { key: 'ArrowRight' });
  });
  expect(currentDoc()!.light!.x).toBeGreaterThan(before);
  fireEvent.click(screen.getByRole('radio', { name: 'Comic' }));
  await shot('colour-2');
  // Drawing afterwards goes to a line layer, never among the colour.
  const count = fills().length;
  act(() => {
    fireEvent.keyDown(document.body, { key: 'p' });
  });
  await tap(20, 20);
  expect(fills()).toHaveLength(count);
});
