import { mkdirSync, writeFileSync } from 'node:fs';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { VectorObject } from '@truestroke/core';
import { isFrame, objectBounds, unionBounds } from '@truestroke/core';
import { beforeEach, expect, it } from 'vitest';
import { App } from '../../apps/studio/src/App';
import { toScreen, useViewport } from '../../apps/studio/src/canvas/viewport';
import { DEFAULT_SETTINGS, useApp } from '../../apps/studio/src/state/app';
import { db } from '../../apps/studio/src/state/db';
import { currentDoc, selectedObjects, setTools, undoStep, useEditor } from '../../apps/studio/src/state/editor';
import { titleCard } from '../../scripts/lib/cards';
import { encodePng } from '../../scripts/lib/png';
import { surfaceOf } from './setup';

const canvas = () => screen.getByTestId<HTMLCanvasElement>('canvas');
const press = (name: string | RegExp) =>
  act(async () => {
    fireEvent.click(screen.getAllByRole('button', { name })[0]!);
  });
const choose = (name: string) =>
  act(async () => {
    fireEvent.click(within(screen.getByRole('radiogroup', { name: 'What a tap picks' })).getByRole('radio', { name }));
  });
const pull = async (x: number, y: number, dx = 0, dy = 0) => {
  const v = useViewport.getState(),
    at = (ox: number, oy: number) => {
      const p = toScreen(v, { x: x + ox, y: y + oy });
      return { clientX: p.x, clientY: p.y, pointerId: 1, button: 0, buttons: 1 };
    };
  await act(async () => {
    fireEvent.pointerDown(canvas(), at(0, 0));
    if (dx || dy) for (const k of [0.3, 0.7, 1]) fireEvent.pointerMove(canvas(), at(dx * k, dy * k));
    fireEvent.pointerUp(canvas(), at(dx, dy));
    await new Promise((r) => setTimeout(r, 30));
  });
};
const shot = async (name: string) => {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 600));
  });
  if (!process.env.SHOTS) return;
  mkdirSync(process.env.SHOTS, { recursive: true });
  writeFileSync(`${process.env.SHOTS}/${name}.png`, surfaceOf(canvas()).toBuffer('image/png'));
};
const shapes = () => currentDoc()!.layers.flatMap((l) => (l.type === 'vector' && l.visible && l.role === 'refined' ? l.objects : []));
/** A point in the main stroke of a letter of the golden line: a place where its largest shape is. */
const golden = () => {
  const gold = shapes().filter((o) => o.group?.word && !isFrame(o) && o.color !== '#ffffff'),
    byPart = new Map<string, VectorObject[]>();
  for (const o of gold) byPart.set(o.group!.part, [...(byPart.get(o.group!.part) ?? []), o]);
  // The L of GOLD is a plain bar on its left side.
  const list = [...byPart.values()].filter((p) => p.length > 2).sort((p, q) => unionBounds(p.map(objectBounds))!.x - unionBounds(q.map(objectBounds))!.x),
    b = unionBounds(list[2]!.map(objectBounds))!;
  return { letters: list.length, at: { x: b.x + b.width * 0.3, y: b.y + b.height * 0.55 } };
};
const open = async () => {
  render(<App />);
  const picture = new File([new Uint8Array(encodePng(titleCard(900, 900)))], 'card.png', { type: 'image/png' });
  await act(async () => {
    fireEvent.change(document.querySelector('#photo-input')!, { target: { files: [picture] } });
  });
};

beforeEach(async () => {
  await db.projects.clear();
  await db.assets.clear();
  useEditor.setState({ history: null, busy: null, preview: null, selection: new Set() });
  useApp.setState({ screen: 'home', dialog: null, toasts: [], settings: { ...DEFAULT_SETTINGS, autosave: false } });
  setTools({ reach: 'part' });
});

it('edits a title card in the full view: letter, word, colour, move, undo', async () => {
  useApp.setState({ settings: { ...useApp.getState().settings, easy: false } });
  await open();
  await waitFor(() => screen.getByRole('button', { name: 'Find the lines' }));
  expect(useApp.getState().toasts.some((t) => t.text.includes('looks like a logo'))).toBe(true);
  // See-through pictures stay see-through.
  expect(currentDoc()!.background).toBe('transparent');
  await press('Find the lines');
  await waitFor(() => expect(useEditor.getState().stage).toBe('lines'), { timeout: 25_000 });
  await press('Refine these shapes');
  await waitFor(() => expect(useEditor.getState().stage).toBe('refine'), { timeout: 10_000 });
  await press('Draw on it');
  await waitFor(() => expect(useEditor.getState().stage).toBe('draw'));
  await act(async () => useEditor.setState({ tool: 'select' }));

  const { letters, at } = golden(),
    before = shapes();
  expect(letters).toBe(7);
  await pull(at.x, at.y);
  const letter = selectedObjects();
  expect(new Set(letter.map((o) => o.group!.part)).size).toBe(1);
  expect(letter.length).toBeGreaterThan(2);
  expect(screen.getByText('One letter')).toBeTruthy();
  await choose('Word');
  expect(new Set(selectedObjects().map((o) => o.group!.part)).size).toBe(4);
  expect(screen.getByText('One word')).toBeTruthy();
  await choose('Line');
  expect(new Set(selectedObjects().map((o) => o.group!.part)).size).toBe(7);
  await choose('Word');
  await shot('card-word');

  // Blue, with its shades; another colour starts from the gold again and not from the blue.
  await press('Colour #2f7dff');
  const blue = selectedObjects().map((o) => o.color);
  expect(blue).toContain('#2f7dff');
  expect(new Set(blue).size).toBeGreaterThan(2);
  await press('Colour #1c1b1a');
  await press('Colour #2f7dff');
  expect(selectedObjects().map((o) => o.color)).toEqual(blue);
  const other = shapes().filter((o) => !useEditor.getState().selection.has(o.id));
  expect(other.every((o) => o.color === before.find((q) => q.id === o.id)!.color)).toBe(true);

  await choose('Letter');
  const was = unionBounds(selectedObjects().map(objectBounds))!;
  await pull(at.x, at.y, 0, -60);
  const now = unionBounds(selectedObjects().map(objectBounds))!;
  expect(now.y - was.y).toBeCloseTo(-60, 0);
  expect(now.width).toBeCloseTo(was.width, 1);
  await shot('card-moved');
  await act(async () => undoStep());
  expect(unionBounds(selectedObjects().map(objectBounds))!.y).toBeCloseTo(was.y, 1);

  await choose('Colour');
  expect(new Set(selectedObjects().map((o) => o.color)).size).toBe(1);
  await choose('Shape');
  expect(selectedObjects()).toHaveLength(1);
}, 60_000);

it('edits a title card in the easy view: tap a letter, recolour its word, drag it', async () => {
  useApp.setState({ settings: { ...useApp.getState().settings, easy: true } });
  await open();
  await waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Colour it' }).disabled).toBe(false), { timeout: 40_000 });
  await press('Colour it');
  await waitFor(() => expect(useEditor.getState().tool).toBe('fill'), { timeout: 20_000 });
  await waitFor(() => screen.getByText('Tap a letter or any other part to recolour or move it.'));
  const { at } = golden();
  await pull(at.x, at.y);
  expect(screen.getByText('One letter')).toBeTruthy();
  await choose('Word');
  await press('Colour #35c759');
  expect(selectedObjects().map((o) => o.color)).toContain('#35c759');
  expect(selectedObjects().every((o) => !o.fill || o.fill.color2 === o.color)).toBe(true);
  await shot('card-easy');
  const was = unionBounds(selectedObjects().map(objectBounds))!;
  await pull(at.x, at.y, 40, 20);
  expect(unionBounds(selectedObjects().map(objectBounds))!.x - was.x).toBeCloseTo(40, 0);
  // A tap beside the card lets go of it.
  await pull(5, 5);
  expect(selectedObjects()).toHaveLength(0);
  await press('Finish it');
  await waitFor(() => expect(screen.getByRole<HTMLInputElement>('switch', { name: 'Background' }).checked).toBe(false));
  // Going back to Clean and on again keeps what was changed.
  const made = shapes().map((o) => o.color);
  expect(made).toContain('#35c759');
  await press('Clean');
  await waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Colour it' }).disabled).toBe(false), { timeout: 20_000 });
  await press('Colour it');
  await waitFor(() => expect(useEditor.getState().tool).toBe('fill'), { timeout: 20_000 });
  expect(shapes().map((o) => o.color)).toEqual(made);
}, 60_000);
