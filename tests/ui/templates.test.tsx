import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createCanvas } from '@napi-rs/canvas';
import { beforeEach, expect, it, vi } from 'vitest';
import type { VectorLayer } from '@truestroke/core';
import { createObject, ellipsePath, fillStyle, linePath, objectBounds } from '@truestroke/core';
import { App } from '../../apps/studio/src/App';
import { DEFAULT_SETTINGS, useApp } from '../../apps/studio/src/state/app';
import { addStroke, change, currentDoc, useEditor } from '../../apps/studio/src/state/editor';
import { db } from '../../apps/studio/src/state/db';
import { newProject, openProject, saveProject } from '../../apps/studio/src/state/projects';
import { toScreen, useViewport } from '../../apps/studio/src/canvas/viewport';
import { surfaceOf } from './setup';

const canvas = () => screen.getByTestId<HTMLCanvasElement>('canvas');
const press = (name: string | RegExp, n = 0) =>
  act(async () => {
    fireEvent.click(screen.getAllByRole('button', { name })[n]!);
    await new Promise((r) => setTimeout(r, 30));
  });
const tap = async (x: number, y: number) => {
  const p = toScreen(useViewport.getState(), { x, y }),
    e = { clientX: p.x, clientY: p.y, pointerId: 1, button: 0, buttons: 1 };
  await act(async () => {
    fireEvent.pointerDown(canvas(), e);
    fireEvent.pointerUp(canvas(), e);
    await new Promise((r) => setTimeout(r, 60));
  });
};
const layers = () => currentDoc()!.layers as VectorLayer[];
const words = () => layers().flatMap((l) => l.objects.filter((o) => o.text));
const shot = async (name: string) => {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 1200));
  });
  if (!process.env.SHOTS) return;
  mkdirSync(process.env.SHOTS, { recursive: true });
  writeFileSync(`${process.env.SHOTS}/${name}.png`, surfaceOf(canvas()).toBuffer('image/png'));
};

beforeEach(async () => {
  vi.stubGlobal('fetch', async (path: string) => {
    if (!/^\.\/fonts\/[a-z0-9-]+\.json$/.test(path)) return new Response(null, { status: 404 });
    return new Response(readFileSync(`apps/studio/public/${path.slice(2)}`, 'utf8'));
  });
  await db.projects.clear();
  await db.assets.clear();
  useEditor.setState({ history: null, busy: null, preview: null, selection: new Set(), typing: null });
  useApp.setState({ screen: 'home', dialog: null, toasts: [], settings: { ...DEFAULT_SETTINGS, autosave: false } });
});

const open = async (name: RegExp, size?: string) => {
  render(<App />);
  await press('Thumbnail or logo template');
  if (size) fireEvent.click(screen.getByRole('radio', { name: size }));
  await waitFor(() => screen.getByRole('button', { name }));
  await press(name);
  await waitFor(() => expect(useApp.getState().dialog).toBe(null));
};

it('starts a thumbnail from a template and puts a saved drawing in it', async () => {
  // A small drawing: a ball with a face, coloured.
  act(() => {
    newProject('Ball', 1000, 1000, '#ffffff');
    addStroke(createObject({ kind: 'stroke', paths: [ellipsePath(500, 500, 300, 300, 14)] }), 'Circle');
    addStroke(createObject({ kind: 'stroke', paths: [linePath({ x: 400, y: 600 }, { x: 600, y: 600 }, 14)] }), 'Mouth');
    change('Colour', (d) => ({
      ...d,
      layers: [
        {
          ...d.layers[0]!,
          id: 'c',
          role: 'colour' as const,
          objects: [createObject({ kind: 'shape', origin: 'fill', color: '#7cc242', fill: fillStyle('glow'), paths: [ellipsePath(500, 500, 300, 300, 1)] })],
        } as VectorLayer,
        ...d.layers,
      ],
    }));
  });
  await act(async () => {
    await saveProject();
    useEditor.setState({ history: null });
    useApp.setState({ screen: 'home' });
  });
  await open(/^Big words/);
  expect(currentDoc()).toMatchObject({ width: 1280, height: 720, guide: { kind: 'thumbnail' } });
  expect(words().map((o) => o.text!.value)).toEqual(['WAIT,', 'WHAT?!']);
  expect(screen.getByText('How it looks small')).toBeTruthy();
  await waitFor(() => screen.getByText(/large and clear enough/));

  // A tap on the marked place asks what goes there.
  const spot = currentDoc()!.guide!.spots![0]!;
  await tap(spot.x + spot.width / 2, spot.y + spot.height * 0.7);
  await waitFor(() => screen.getByRole('button', { name: 'Ball' }));
  await press('Ball');
  await waitFor(() => expect(layers()).toHaveLength(3));
  expect(layers().map((l) => l.name)).toEqual(['Background', 'Ball', 'Words']);
  expect(layers()[1]!.edge).toMatchObject({ color: '#ffffff' });
  expect(layers()[1]!.objects).toHaveLength(3);
  expect(currentDoc()!.guide!.spots).toBeUndefined();
  expect(useEditor.getState().selection.size).toBe(3);
  await shot('template-ball');

  // Typing over the words keeps them in their room and warns when there are too many.
  const was = objectBounds(words()[1]!)!;
  await act(async () => useEditor.setState({ selection: new Set([words()[1]!.id]) }));
  const box = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Words' });
  await act(async () => {
    fireEvent.change(box, { target: { value: 'IT WORKED ON THE FIRST TRY' } });
    fireEvent.blur(box);
  });
  expect(words()[1]!.text!.value).toBe('IT WORKED ON THE FIRST TRY');
  expect(objectBounds(words()[1]!)!.width).toBeLessThan(was.width * 1.02);
  await act(async () => useEditor.setState({ selection: new Set() }));
  await waitFor(() => screen.getByRole('button', { name: /words is a lot/ }));

  // Saved and opened again, everything is still editable.
  await act(async () => {
    await saveProject();
  });
  const id = currentDoc()!.id;
  await act(async () => {
    useEditor.setState({ history: null });
    useApp.setState({ screen: 'home' });
    await openProject(id);
  });
  expect(words()[1]!.text!.fit).toBeTruthy();
});

it('writes text on any drawing, changes it and repaints it with the bucket', async () => {
  render(<App />);
  act(() => newProject('Notes', 800, 600, '#ffffff'));
  await press('Text');
  await tap(400, 300);
  await waitFor(() => expect(words()).toHaveLength(1));
  const box = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Words' });
  expect(document.activeElement).toBe(box);
  await act(async () => {
    fireEvent.change(box, { target: { value: 'GOAL!' } });
  });
  fireEvent.click(screen.getByRole('radio', { name: 'Tall' }));
  await waitFor(() => expect(words()[0]!.text).toMatchObject({ value: 'GOAL!', font: 'anton' }));
  fireEvent.click(screen.getByRole('switch', { name: /^Outline/ }));
  expect(words()[0]!.trim!.outline!.width).toBeGreaterThan(2);
  fireEvent.click(screen.getByRole('switch', { name: /^Solid block/ }));
  expect(words()[0]!.trim!.block).toBeTruthy();
  await press('Centre across');
  const b = objectBounds(words()[0]!)!;
  expect(b.x + b.width / 2).toBeCloseTo(400, 0);

  await press('Colour areas');
  fireEvent.click(screen.getByRole('radio', { name: 'Shiny metal' }));
  // Straight onto the stem of the L.
  const o = words()[0]!,
    l = o.paths.map((p) => p.nodes).find((n) => n.length === 6)!,
    x = Math.min(...l.map((n) => n.x)) + 4,
    y = Math.min(...l.map((n) => n.y)) + 8;
  await tap(x, y);
  await waitFor(() => expect(words()[0]!.fill!.material).toBe('gold'));
  await shot('text-gold');

  // Emptied text goes away.
  await press('Select');
  await act(async () => useEditor.setState({ selection: new Set([o.id]) }));
  const again = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Words' });
  await act(async () => {
    fireEvent.change(again, { target: { value: ' ' } });
    fireEvent.blur(again);
  });
  expect(words()).toHaveLength(0);
});

it('puts a cut-out picture on a page and exports it', async () => {
  await open(/^Burst/, 'Game icon');
  const c = createCanvas(200, 200),
    g = c.getContext('2d');
  g.fillStyle = '#ff00aa';
  g.beginPath();
  g.arc(100, 100, 80, 0, 7);
  g.fill();
  const file = new File([new Uint8Array(c.toBuffer('image/png'))], 'hero.png', { type: 'image/png' });
  await press('Drawing');
  await act(async () => {
    fireEvent.change(document.querySelector('#place-input')!, { target: { files: [file] } });
  });
  await waitFor(() => expect(layers()).toHaveLength(3));
  const [hero] = layers()[1]!.objects,
    b = objectBounds(hero!)!;
  expect(hero!.origin).toBe('picture');
  // Cut along the circle, not the square.
  expect(hero!.paths[0]!.nodes.length).toBeGreaterThan(3);
  expect(b.width / b.height).toBeCloseTo(1, 1);
  await shot('icon-hero');
  await act(async () => {
    await saveProject();
  });
  expect(await db.assets.count()).toBe(1);

  let written: Blob | null = null;
  URL.createObjectURL = (q) => {
    written = q as Blob;
    return 'blob:x';
  };
  act(() => useApp.setState({ dialog: 'export' }));
  const dialog = within(screen.getByRole('dialog'));
  fireEvent.click(dialog.getByRole('radio', { name: 'SVG' }));
  await act(async () => {
    fireEvent.click(dialog.getByRole('button', { name: 'Export' }));
  });
  await waitFor(() => expect(written).toBeTruthy());
  const svg = await written!.text();
  expect(svg).toContain('data:image/png');
  expect(svg).toMatch(/clip-path="url\(#cut-/);
});

it('carries the open drawing into a template', async () => {
  render(<App />);
  act(() => {
    newProject('Rocket', 600, 900, '#ffffff');
    addStroke(createObject({ kind: 'stroke', paths: [linePath({ x: 300, y: 100 }, { x: 300, y: 800 }, 30)] }), 'Line');
  });
  await press('More');
  await act(async () => {
    fireEvent.click(screen.getByRole('menuitem', { name: 'Put it in a template…' }));
  });
  fireEvent.click(await screen.findByRole('radio', { name: 'Logo' }));
  await press(/^Club badge/);
  await waitFor(() => expect(currentDoc()!.name).toBe('Rocket, Logo'));
  expect(layers().map((l) => l.name)).toEqual(['Background', 'Rocket', 'Words']);
  // The drawing it came from was kept.
  expect((await db.projects.toArray()).map((p) => p.name)).toContain('Rocket');
});

it('takes a template file from someone else, and says what is wrong with a faulty one', async () => {
  await db.templates.clear();
  render(<App />);
  await press('Thumbnail or logo template');
  const give = (name: string, text: string) =>
      act(async () => {
        fireEvent.change(document.querySelector('#template-input')!, { target: { files: [new File([text], name)] } });
        await new Promise((r) => setTimeout(r, 60));
      }),
    file = (extra: object) => JSON.stringify({ format: 'truestroke-template', version: 1, id: 'giant', name: 'Giant', about: 'One word', author: 'Ada', kind: 'icon', colours: 'sky', parts: [{ shape: 'page', color: 'back' }, { text: 'GO', x: 10, y: 60, width: 80, height: 30, color: '#ffffff', ...extra }] }); // prettier-ignore
  await give('giant.json', file({ colr: 'back' }));
  expect(screen.getByRole('alert').textContent).toContain('Part 2: "colr" is not known here. Did you mean "color"?');
  expect(screen.queryByText('Giant')).toBeNull();
  await give('giant.json', file({}));
  expect(screen.queryByRole('alert')).toBeNull();
  // It is an icon, so the dialog shows icons now.
  expect(screen.getByRole<HTMLInputElement>('radio', { name: 'Game icon' }).checked).toBe(true);
  screen.getByText('From a file, by Ada');
  expect(await db.templates.count()).toBe(1);
  await press(/^Giant/);
  await waitFor(() => expect(currentDoc()?.width).toBe(512));
  expect(words().map((o) => o.text!.value)).toEqual(['GO']);
});

it('saves a page as a template file and offers it from then on', async () => {
  await db.templates.clear();
  let saved: Blob | undefined;
  const url = vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => ((saved = b as Blob), 'blob:x'));
  await open(/^Big words/);
  await press('More');
  await act(async () => {
    fireEvent.click(screen.getByRole('menuitem', { name: 'Save page as template' }));
  });
  const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
  type('Name', 'My shout');
  type('What is on it, in one line', 'Two words');
  type('Made by', 'Ada');
  await press('Save template file');
  await waitFor(() => expect(useApp.getState().dialog).toBe(null));
  url.mockRestore();
  expect(JSON.parse(await saved!.text())).toMatchObject({ format: 'truestroke-template', id: 'my-shout', author: 'Ada', kind: 'thumbnail' });
  expect((await db.templates.toArray()).map((t) => t.id)).toEqual(['my-shout']);
});
