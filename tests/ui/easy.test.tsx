import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { packProject, unpackProject } from '@truestroke/project-format';
import type { VectorLayer } from '@truestroke/core';
import { exportPdf, exportSvg, fillStyle, isRound, layerByRole } from '@truestroke/core';
import { App } from '../../apps/studio/src/App';
import { useApp, DEFAULT_SETTINGS } from '../../apps/studio/src/state/app';
import { currentDoc, undoStep, useEditor } from '../../apps/studio/src/state/editor';
import { colourLayer } from '../../apps/studio/src/state/colour';
import { db } from '../../apps/studio/src/state/db';
import { toScreen, useViewport } from '../../apps/studio/src/canvas/viewport';
import { renderDocument } from '../../apps/studio/src/canvas/compose';
import { surfaceOf } from './setup';

const press = (name: string | RegExp, role: 'button' | 'radio' = 'button') =>
  act(async () => {
    fireEvent.click(screen.getAllByRole(role, { name })[0]!);
  });
const fills = () => colourLayer(currentDoc()!)?.objects ?? [];
const ink = () => (layerByRole(currentDoc()!, 'refined') as VectorLayer).objects;
const tap = async (x: number, y: number) => {
  const canvas = screen.getByTestId('canvas'),
    d = currentDoc()!,
    p = toScreen(useViewport.getState(), { x: (x / 1000) * d.width, y: (y / 1000) * d.height }),
    e = { clientX: p.x, clientY: p.y, pointerId: 1, button: 0, buttons: 1 };
  await act(async () => {
    fireEvent.pointerDown(canvas, e);
    fireEvent.pointerUp(canvas, e);
    await new Promise((r) => setTimeout(r, 60));
  });
};
const shot = async (name: string) => {
  if (!process.env.SHOTS) return;
  const d = currentDoc()!;
  mkdirSync(process.env.SHOTS, { recursive: true });
  writeFileSync(`${process.env.SHOTS}/${name}.png`, surfaceOf(await renderDocument(d, { maxSide: 1000, background: d.background })).toBuffer('image/png'));
};

beforeEach(async () => {
  vi.stubGlobal('fetch', async (path: string) =>
    /^\.\/fonts\/[a-z0-9-]+\.json$/.test(path)
      ? new Response(readFileSync(`apps/studio/public/${path.slice(2)}`, 'utf8'))
      : new Response(null, { status: 404 }),
  );
  await db.projects.clear();
  await db.assets.clear();
  useEditor.setState({ history: null, busy: null, preview: null, selection: new Set() });
  useApp.setState({ screen: 'home', dialog: null, toasts: [], settings: { ...DEFAULT_SETTINGS, autosave: false, workingSize: 1500, easy: true } });
});

it('goes from a photo to a coloured logo in the easy view', async () => {
  render(<App />);
  const photo = new File([new Uint8Array(readFileSync('apps/studio/public/samples/game-badge.jpg'))], 'badge.jpg', { type: 'image/jpeg' });
  await act(async () => {
    fireEvent.change(document.querySelector('#photo-input')!, { target: { files: [photo] } });
  });
  await waitFor(() => expect((screen.getByRole('button', { name: 'Colour it' }) as HTMLButtonElement).disabled).toBe(false), { timeout: 30_000 });
  await waitFor(() => expect(ink().length).toBeGreaterThan(15));
  const thin = ink().find((o) => o.kind === 'stroke')!.paths[0]!.nodes[0]!.w;

  await press('Colour it');
  await waitFor(() => expect(fills().length).toBeGreaterThan(15), { timeout: 20_000 });
  expect(currentDoc()!.look!.theme).toBe('blaze');
  const roles = fills().map((o) => o.role);
  for (const r of ['letter', 'banner', 'tail', 'frame', 'back', 'round']) expect(roles, r).toContain(r);
  expect(roles.filter((r) => r === 'letter')).toHaveLength(5);
  expect(roles.filter((r) => r === 'tail')).toHaveLength(2);
  expect(ink().find((o) => o.kind === 'stroke')!.paths[0]!.nodes[0]!.w).toBeGreaterThan(thin * 1.2);
  await shot('easy-blaze');

  // One tap takes the whole word, a second one a single letter.
  await tap(275, 700);
  expect(useEditor.getState().selection.size).toBe(5);
  await press('Green', 'radio');
  expect(fills().filter((o) => o.role === 'letter' && o.color === '#a4e05c')).toHaveLength(5);
  await tap(275, 700);
  expect(useEditor.getState().selection.size).toBe(1);
  await press('Back to the colour sets');

  // Another set keeps what was chosen by hand, and does not thicken the lines twice.
  const wide = ink().find((o) => o.kind === 'stroke')!.paths[0]!.nodes[0]!.w;
  await press('Ocean', 'radio');
  await waitFor(() => expect(currentDoc()!.look!.theme).toBe('ocean'));
  expect(fills().filter((o) => o.role === 'letter' && o.color === '#a4e05c')).toHaveLength(5);
  expect(ink().find((o) => o.kind === 'stroke')!.paths[0]!.nodes[0]!.w).toBeCloseTo(wide, 3);
  await shot('easy-ocean');

  // Smoother lines later on: the colours follow them.
  await press(/Clean/);
  await waitFor(() => expect(useEditor.getState().stage).toBe('refine'));
  // The sun half behind the mountain is round, until the switch is turned off; undo brings that back.
  const round = () => ink().filter((o) => o.kind === 'stroke' && !o.paths[0]!.closed && isRound(o.paths[0]!)).length;
  expect(round()).toBe(1);
  const flip = () => screen.getByRole('switch', { name: 'Make circles round' });
  expect((flip() as HTMLInputElement).checked).toBe(true);
  await act(async () => {
    fireEvent.click(flip());
  });
  await waitFor(() => expect(round()).toBe(0));
  await act(async () => undoStep());
  await waitFor(() => expect(round()).toBe(1));
  await act(async () => {
    fireEvent.change(screen.getByRole('slider', { name: 'Smoothness' }), { target: { value: '85' } });
    await new Promise((r) => setTimeout(r, 600));
  });
  await press('Colour it');
  await waitFor(() => expect(currentDoc()!.look!.refineKey).toBe(currentDoc()!.scan!.refineKey), { timeout: 20_000 });
  expect(ink().find((o) => o.kind === 'stroke')!.paths[0]!.nodes[0]!.w).toBeGreaterThan(thin * 1.2);

  // The look survives a project file, and every export draws it.
  const doc = currentDoc()!,
    back = (
      await unpackProject(
        await packProject({
          document: { ...doc, scan: null, layers: doc.layers.filter((l) => l.type === 'vector'), activeLayer: colourLayer(doc)!.id },
          assets: [],
        }),
      )
    ).document;
  expect(back.look).toEqual(doc.look);
  expect((layerByRole(back, 'colour') as VectorLayer).edge).toEqual(colourLayer(doc)!.edge);
  expect((layerByRole(back, 'colour') as VectorLayer).objects.map((o) => o.trim)).toEqual(colourLayer(doc)!.objects.map((o) => o.trim));
  const layers = doc.layers.filter((l) => l.visible && l.type === 'vector'),
    region = { x: 0, y: 0, width: doc.width, height: doc.height };
  const svg = exportSvg(doc, layers, { background: null, variableWidth: 'outline', layered: true, region, scale: 1 });
  expect(svg).toContain(colourLayer(doc)!.edge!.outer!.color);
  expect(exportPdf(layers, region, null, 500, doc).length).toBeGreaterThan(5000);

  // Undo goes back step by step; the background can be left out.
  await press(/Finish/);
  await waitFor(() => screen.getByRole('switch', { name: 'Background' }));
  await act(async () => {
    fireEvent.click(screen.getByRole('switch', { name: 'Background' }));
  });
  expect(layerByRole(currentDoc()!, 'backdrop')!.visible).toBe(false);

  // On a template it keeps its own thick edge, made smaller along with it.
  const edge = colourLayer(currentDoc()!)!.edge!;
  await press('Use a template');
  await waitFor(() => screen.getByRole('button', { name: /^Big number/ }));
  await press(/^Big number/);
  await waitFor(() => expect(currentDoc()!.width).toBe(1280), { timeout: 20_000 });
  await waitFor(() => expect(currentDoc()!.layers).toHaveLength(3));
  const placed = currentDoc()!.layers.find((l) => l.type === 'vector' && l.edge) as VectorLayer;
  expect(placed.edge!.color).toBe(edge.color);
  expect(placed.edge!.outer!.width).toBeLessThan(edge.outer!.width);
  await shot('on-a-template');
}, 90_000);

it('gives a shiny logo a clean outline and one colour in the easy view', async () => {
  const { glossyIcon } = await import('../../scripts/lib/logos');
  const { encodePng } = await import('../../scripts/lib/png');
  render(<App />);
  const picture = new File([new Uint8Array(encodePng(await glossyIcon('bolt', 200)))], 'bolt.png', { type: 'image/png' });
  await act(async () => {
    fireEvent.change(document.querySelector('#photo-input')!, { target: { files: [picture] } });
  });
  await waitFor(() => expect((screen.getByRole('button', { name: 'Colour it' }) as HTMLButtonElement).disabled).toBe(false), { timeout: 30_000 });
  await waitFor(() => expect(ink()).toHaveLength(2));
  expect((screen.getByRole('radio', { name: 'Simple' }) as HTMLInputElement).checked).toBe(true);
  expect(screen.queryByRole('slider', { name: 'Smoothness' })).toBeNull();
  await shot('easy-shiny-simple');
  await press('All shades', 'radio');
  await waitFor(() => expect(ink().length).toBeGreaterThan(3), { timeout: 20_000 });
  await press('Simple', 'radio');
  await waitFor(() => expect(ink()).toHaveLength(2), { timeout: 20_000 });
  // Going on keeps its own two colours; each part can be tapped and changed.
  const own = ink().map((o) => o.color),
    parts = () => currentDoc()!.layers.flatMap((l) => (l.type === 'vector' && l.role === 'refined' ? l.objects : []));
  await press('Colour it');
  await waitFor(() => expect(parts().every((o) => o.fill)).toBe(true), { timeout: 20_000 });
  expect(parts().map((o) => o.color)).toEqual(own);
  await tap(450, 350);
  expect(useEditor.getState().selection).toEqual(new Set([parts()[1]!.id]));
  await press('Blue', 'radio');
  expect(parts().map((o) => o.color)).toEqual([own[0], '#3fb6ff']);
  await shot('easy-shiny-blue');
  await press('Back to the colour sets');
  // A colour set is still one tap away, and leaves alone what was chosen by hand.
  await press('Ocean', 'radio');
  await waitFor(() => expect(currentDoc()!.look?.theme).toBe('ocean'));
  expect(parts()[1]!.color).toBe('#3fb6ff');
  expect(parts()[0]!.color).not.toBe(own[0]);
  await shot('easy-shiny-ocean');
  await press('Finish it');
  await waitFor(() => expect(screen.getByRole('switch', { name: 'Background' })).toBeTruthy());
});

it('recolours a shiny logo with the bucket in the full view', async () => {
  const { glossyIcon } = await import('../../scripts/lib/logos');
  const { encodePng } = await import('../../scripts/lib/png');
  useApp.setState({ settings: { ...useApp.getState().settings, easy: false } });
  useEditor.setState((s) => ({ tools: { ...s.tools, pour: true, paint: fillStyle('glossy') } }));
  render(<App />);
  const picture = new File([new Uint8Array(encodePng(await glossyIcon('bolt', 200)))], 'bolt.png', { type: 'image/png' });
  await act(async () => {
    fireEvent.change(document.querySelector('#photo-input')!, { target: { files: [picture] } });
  });
  await waitFor(() => screen.getByRole('button', { name: 'Find the lines' }));
  await press('Find the lines');
  await waitFor(() => expect(useEditor.getState().stage).toBe('lines'), { timeout: 20_000 });
  await press('Refine these shapes');
  await waitFor(() => expect(useEditor.getState().stage).toBe('refine'));
  await press('Colour it');
  await waitFor(() => expect(useEditor.getState().tool).toBe('fill'));
  const parts = () => currentDoc()!.layers.flatMap((l) => (l.type === 'vector' && l.role === 'refined' ? l.objects : [])),
    own = parts().map((o) => o.color);
  await tap(450, 350);
  await waitFor(() => expect(parts()[1]!.color).not.toBe(own[1]));
  expect(parts()[1]!.fill!.material).toBe('glossy');
  expect(parts()[0]!.color).toBe(own[0]);
  // The outline too.
  const mine = parts()[1]!.color;
  await tap(195, 560);
  await waitFor(() => expect(parts()[0]!.color).toBe(mine));
  expect(currentDoc()!.layers.find((l) => l.role === 'colour')).toBeUndefined();
});
