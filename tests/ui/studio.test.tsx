import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { countNodes } from '@truestroke/core';
import { unpackProject } from '@truestroke/project-format';
import { App } from '../../apps/studio/src/App';
import { useApp, DEFAULT_SETTINGS } from '../../apps/studio/src/state/app';
import { currentDoc, objectsOfRole, useEditor } from '../../apps/studio/src/state/editor';
import { db } from '../../apps/studio/src/state/db';
import { saveProject, leaveProject } from '../../apps/studio/src/state/projects';
import { toScreen, useViewport } from '../../apps/studio/src/canvas/viewport';
import { selectionBox } from '../../apps/studio/src/canvas/render';
import { surfaceOf } from './setup';

const sample = (n: string) => new File([new Uint8Array(readFileSync(`apps/studio/public/samples/${n}.jpg`))], `${n}.jpg`, { type: 'image/jpeg' });
const drop = async (f: File) => {
  const input = document.querySelector<HTMLInputElement>('#photo-input, #open-any')!;
  await act(async () => {
    fireEvent.change(input, { target: { files: [f] } });
  });
};
const canvas = () => screen.getByTestId<HTMLCanvasElement>('canvas');
const at = (x: number, y: number) => {
  const p = toScreen(useViewport.getState(), { x, y });
  return { clientX: p.x, clientY: p.y, pointerId: 1, button: 0, buttons: 1 };
};
const stroke = (pts: [number, number][], more = {}) =>
  act(() => {
    fireEvent.pointerDown(canvas(), { ...at(...pts[0]!), ...more });
    for (const p of pts.slice(1)) fireEvent.pointerMove(canvas(), { ...at(...p), ...more });
    fireEvent.pointerUp(canvas(), { ...at(...pts[pts.length - 1]!), ...more });
  });
const key = (k: string, more = {}) =>
  act(() => {
    fireEvent.keyDown(document.body, { key: k, ...more });
  });
const press = (name: string | RegExp) =>
  act(async () => {
    fireEvent.click(screen.getAllByRole('button', { name })[0]!);
  });
const doc = () => currentDoc()!;
const strokes = () => doc().layers.flatMap((l) => (l.type === 'vector' && l.role !== 'extracted' ? l.objects : []));
const shot = (name: string) => {
  if (!process.env.SHOTS) return;
  mkdirSync(process.env.SHOTS, { recursive: true });
  writeFileSync(`${process.env.SHOTS}/${name}.png`, surfaceOf(canvas()).toBuffer('image/png'));
};
const frame = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 60));
  });
const saved: { name: string; blob: Blob }[] = [];

beforeEach(async () => {
  await db.projects.clear();
  await db.assets.clear();
  saved.length = 0;
  useEditor.setState({ history: null, busy: null, preview: null, selection: new Set() });
  useApp.setState({ screen: 'home', dialog: null, toasts: [], settings: { ...DEFAULT_SETTINGS, autosave: false, workingSize: 1000 } });
  vi.stubGlobal('fetch', () => Promise.reject(new Error('offline')));
  let last: Blob;
  URL.createObjectURL = (b) => {
    last = b as Blob;
    return 'blob:x';
  };
  HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
    saved.push({ name: this.download, blob: last });
  };
});

async function blank() {
  render(<App />);
  await press(/New blank/);
  await press('Create');
  await frame();
}

describe('blank drawing', () => {
  it('creates a project and draws with pencil, pen and brush', async () => {
    await blank();
    expect(doc().width).toBe(2000);
    for (const [k, y] of [
      ['n', 300],
      ['p', 600],
      ['b', 900],
    ] as const) {
      key(k);
      stroke([
        [300, y],
        [600, y + 120],
        [900, y - 60],
        [1300, y + 40],
      ]);
    }
    expect(strokes().map((o) => o.origin)).toEqual(['pencil', 'pen', 'brush']);
    expect(strokes().every((o) => o.paths[0]!.nodes.length < 15)).toBe(true);
    await frame();
    shot('blank-strokes');
  });
  it('undoes and redoes by button and keyboard', async () => {
    await blank();
    key('p');
    stroke([
      [200, 200],
      [700, 500],
    ]);
    stroke([
      [200, 900],
      [700, 600],
    ]);
    expect(strokes()).toHaveLength(2);
    await press(/^Undo/);
    expect(strokes()).toHaveLength(1);
    key('z', { ctrlKey: true });
    expect(strokes()).toHaveLength(0);
    key('z', { ctrlKey: true, shiftKey: true });
    await press(/^Redo/);
    expect(strokes()).toHaveLength(2);
  });
  it('selects, moves, scales, recolours, duplicates and deletes', async () => {
    await blank();
    key('p');
    stroke([
      [400, 400],
      [800, 400],
    ]);
    key('v');
    stroke([[600, 400]]);
    expect(useEditor.getState().selection.size).toBe(1);
    stroke([
      [600, 400],
      [650, 500],
    ]);
    expect(strokes()[0]!.paths[0]!.nodes[0]!).toMatchObject({ y: expect.closeTo(500, 0) as number });
    const right = strokes()[0]!.paths[0]!.nodes.at(-1)!.x;
    const z = useViewport.getState().zoom,
      corner = selectionBox()!;
    stroke([
      [corner.x + corner.width + 7 / z, corner.y + corner.height + 7 / z],
      [corner.x + corner.width + 207 / z, corner.y + corner.height + 7 / z],
    ]);
    expect(strokes()[0]!.paths[0]!.nodes.at(-1)!.x).toBeGreaterThan(right + 150);
    await press('Colour #b5452c');
    expect(strokes()[0]!.color).toBe('#b5452c');
    key('d', { ctrlKey: true });
    expect(strokes()).toHaveLength(2);
    key('Delete');
    expect(strokes()).toHaveLength(1);
    key('a', { ctrlKey: true });
    key('Backspace');
    expect(strokes()).toHaveLength(0);
  });
  it('edits points: add, move, change type, remove', async () => {
    await blank();
    key('l');
    stroke([
      [400, 400],
      [1000, 400],
    ]);
    key('a');
    stroke([[700, 400]]);
    expect(useEditor.getState().selection.size).toBe(1);
    await press('Add');
    expect(strokes()[0]!.paths[0]!.nodes).toHaveLength(3);
    stroke([
      [700, 400],
      [700, 640],
    ]);
    expect(strokes()[0]!.paths[0]!.nodes[1]!.y).toBeCloseTo(640, 0);
    await press('Corner or smooth');
    expect(strokes()[0]!.paths[0]!.nodes[1]!.corner).toBe(true);
    await press('Remove');
    expect(strokes()[0]!.paths[0]!.nodes).toHaveLength(2);
  });
  it('rubs out part of a stroke, leaving two', async () => {
    await blank();
    key('p');
    stroke([
      [300, 500],
      [900, 500],
      [1500, 500],
    ]);
    key('e');
    stroke([
      [900, 400],
      [900, 600],
    ]);
    expect(strokes()).toHaveLength(2);
    key('z', { ctrlKey: true });
    expect(strokes()).toHaveLength(1);
  });
  it('draws forms and a placed curve', async () => {
    await blank();
    key('r');
    stroke([
      [200, 200],
      [500, 400],
    ]);
    key('o');
    stroke(
      [
        [600, 200],
        [900, 500],
      ],
      { shiftKey: true },
    );
    key('k');
    stroke([[300, 1000]]);
    stroke([[600, 800]]);
    stroke([[900, 1000]]);
    key('Enter');
    expect(strokes()).toHaveLength(3);
    const o = strokes()[1]!.paths[0]!;
    expect(o.closed).toBe(true);
    expect(strokes()[2]!.paths[0]!.nodes).toHaveLength(3);
    await frame();
    shot('forms');
  });
  it('marquee and lasso select several', async () => {
    await blank();
    key('p');
    for (const y of [300, 400, 500])
      stroke([
        [400, y],
        [700, y],
      ]);
    key('v');
    stroke([
      [300, 250],
      [800, 450],
    ]);
    expect(useEditor.getState().selection.size).toBe(2);
    key('Escape');
    key('q');
    stroke([
      [300, 200],
      [900, 200],
      [900, 700],
      [300, 700],
    ]);
    expect(useEditor.getState().selection.size).toBe(3);
  });
  it('ignores shortcuts while typing', async () => {
    await blank();
    const name = screen.getByLabelText('Project name');
    act(() => name.focus());
    act(() => {
      fireEvent.keyDown(name, { key: 'b' });
    });
    expect(useEditor.getState().tool).toBe('pen');
    act(() => {
      fireEvent.change(name, { target: { value: 'Hands' } });
      fireEvent.blur(name);
    });
    expect(doc().name).toBe('Hands');
  });
  it('two fingers move and zoom without drawing', async () => {
    await blank();
    key('p');
    const v = useViewport.getState(),
      touch = (id: number, x: number, y: number) => ({ pointerId: id, pointerType: 'touch', clientX: x, clientY: y, button: 0 });
    act(() => {
      fireEvent.pointerDown(canvas(), touch(1, 300, 300));
      fireEvent.pointerDown(canvas(), touch(2, 500, 300));
      fireEvent.pointerMove(canvas(), touch(2, 700, 300));
      fireEvent.pointerUp(canvas(), touch(1, 300, 300));
      fireEvent.pointerUp(canvas(), touch(2, 700, 300));
    });
    expect(useViewport.getState().zoom).toBeCloseTo(v.zoom * 2);
    expect(strokes()).toHaveLength(0);
  });
});

describe('layers', () => {
  it('adds, renames, hides, locks, reorders and deletes', async () => {
    await blank();
    await press('Add layer');
    await act(async () => {
      fireEvent.click(screen.getByRole('menuitem', { name: 'Stroke layer' }));
    });
    expect(doc().layers).toHaveLength(2);
    act(() => {
      fireEvent.doubleClick(screen.getByRole('button', { name: 'Layer 2' }));
    });
    const f = screen.getByLabelText('Layer name');
    act(() => {
      fireEvent.change(f, { target: { value: 'Ink' } });
      fireEvent.blur(f);
    });
    expect(doc().layers[1]!.name).toBe('Ink');
    await press('Hide Ink');
    expect(doc().layers[1]!.visible).toBe(false);
    await press('Show Ink');
    await press('Lock Ink');
    expect(doc().layers[1]!.locked).toBe(true);
    key('p');
    stroke([
      [300, 300],
      [600, 300],
    ]);
    expect(doc().layers.find((l) => l.name === 'Ink')).toMatchObject({ objects: [] });
    await press('Layer actions');
    await act(async () => {
      fireEvent.click(screen.getByRole('menuitem', { name: 'Move down' }));
    });
    await press('Layer actions');
    await act(async () => {
      fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
    });
    expect(doc().layers.length).toBeGreaterThanOrEqual(1);
  });
  it('paint layers take marks and real erasing', async () => {
    await blank();
    await press('Add layer');
    await act(async () => {
      fireEvent.click(screen.getByRole('menuitem', { name: 'Paint layer' }));
    });
    key('b');
    stroke([
      [300, 600],
      [1500, 600],
    ]);
    key('e');
    stroke([
      [900, 400],
      [900, 800],
    ]);
    const l = doc().layers.at(-1)!;
    expect(l.type === 'raster' && l.marks.map((m) => !!m.erase)).toEqual([false, true]);
    await frame();
    shot('paint');
  });
});

describe('photo workflow', () => {
  it('goes from photo to refined, edited, saved, reopened and exported artwork', async () => {
    render(<App />);
    await drop(sample('cat-angled'));
    await waitFor(() => expect(useApp.getState().screen).toBe('editor'));
    expect(useEditor.getState().stage).toBe('scan');
    expect(doc().scan!.geometry.quad).not.toBeNull();
    await frame();
    shot('1-scan');
    // Adjust the scan.
    act(() => {
      fireEvent.change(screen.getByRole('slider', { name: 'Clear paper' }), { target: { value: '70' } });
    });
    expect(doc().scan!.tone.background).toBe(70);
    await waitFor(() => expect(useEditor.getState().preview).not.toBeNull());
    await frame();
    shot('2-page');
    await press('Find the lines');
    await waitFor(() => expect(useEditor.getState().stage).toBe('lines'), { timeout: 20_000 });
    const found = objectsOfRole(doc(), 'extracted').length;
    expect(found).toBeGreaterThan(15);
    await frame();
    shot('3-lines');
    expect(doc().layers.map((l) => l.name)).toEqual(['Original Photograph', 'Prepared Scan', 'Extracted Drawing', 'Refined Drawing', 'Artist Edits']);
    await press('Refine these lines');
    await waitFor(() => expect(useEditor.getState().stage).toBe('refine'));
    await waitFor(() => expect(objectsOfRole(doc(), 'refined').length).toBeGreaterThan(10));
    const before = doc().scan!.metrics!;
    act(() => {
      fireEvent.change(screen.getByRole('slider', { name: 'Smoothness' }), { target: { value: '90' } });
    });
    await waitFor(() => expect(doc().scan!.metrics!.meanDisplacement).toBeGreaterThan(before.meanDisplacement));
    expect(countNodes(objectsOfRole(doc(), 'refined'))).toBeLessThan(countNodes(objectsOfRole(doc(), 'extracted')));
    await frame();
    shot('4-refine');
    for (const mode of ['Slider', 'Side by side', 'Movement']) {
      if (mode === 'Slider') await press('Compare with the original');
      else
        act(() => {
          fireEvent.click(screen.getByLabelText(mode));
        });
      await frame();
      shot(`5-${mode}`);
    }
    key('Escape');
    expect(useEditor.getState().view.compare).toBe('off');
    await press('Draw on it');
    await waitFor(() => expect(useEditor.getState().stage).toBe('draw'));
    // Edit one refined stroke, add a new one, then undo and redo it.
    const target = objectsOfRole(doc(), 'refined').find((o) => o.kind === 'stroke')!,
      n = target.paths[0]!.nodes[1]!;
    key('v');
    stroke([[n.x, n.y]]);
    expect(useEditor.getState().selection.size).toBe(1);
    await press('Colour #1f86ad');
    key('b');
    stroke([
      [60, 60],
      [160, 90],
      [260, 60],
    ]);
    const total = strokes().length;
    key('z', { ctrlKey: true });
    expect(strokes()).toHaveLength(total - 1);
    key('z', { ctrlKey: true, shiftKey: true });
    expect(strokes()).toHaveLength(total);
    await frame();
    shot('6-draw');
    // Changing the correction afterwards keeps the artist's edit.
    // Save, leave, reopen.
    const name = doc().name;
    expect(await saveProject()).toBe(true);
    // Files are stored as bytes: Safari's private windows refuse Blobs.
    const files = await db.assets.toArray();
    expect(files.length).toBeGreaterThan(1);
    for (const f of files) expect(f.blob).toMatchObject({ type: expect.stringMatching(/^image\//) as string, bytes: expect.anything() as ArrayBuffer });
    await act(() => leaveProject());
    expect(useApp.getState().screen).toBe('home');
    await waitFor(() => screen.getByRole('button', { name: `Open ${name}` }));
    await press(`Open ${name}`);
    await waitFor(() => expect(useApp.getState().screen).toBe('editor'));
    expect(strokes()).toHaveLength(total);
    expect(strokes().some((o) => o.color === '#1f86ad')).toBe(true);
    expect(doc().scan!.originalAsset).toBeTruthy();
    await frame();
    shot('7-reopened');
    // Export every format.
    for (const f of ['PNG', 'JPEG', 'SVG', 'PDF', 'Project']) {
      key('e', { ctrlKey: true });
      act(() => {
        fireEvent.click(within(screen.getByRole('radiogroup', { name: 'Format' })).getByLabelText(f));
      });
      const dialog = document.querySelector('dialog')!;
      await act(async () => {
        fireEvent.click(within(dialog).getByRole('button', { name: 'Export', hidden: true }));
      });
      await waitFor(
        () =>
          expect([
            useApp.getState().dialog,
            f,
            ...useApp
              .getState()
              .toasts.filter((t) => t.tone === 'error')
              .map((t) => t.text),
          ]).toEqual([null, f]),
        { timeout: 5_000, onTimeout: () => new Error(JSON.stringify(useApp.getState().toasts)) },
      );
    }
    expect(saved.map((s) => s.name.split('.').pop())).toEqual(['png', 'jpg', 'svg', 'pdf', 'truestroke']);
    const bytes = await Promise.all(saved.map(async (s) => new Uint8Array(await s.blob.arrayBuffer())));
    expect([...bytes[0]!.slice(1, 4)]).toEqual([80, 78, 71]);
    expect([...bytes[1]!.slice(0, 2)]).toEqual([255, 216]);
    const svg = new DOMParser().parseFromString(new TextDecoder().decode(bytes[2]), 'image/svg+xml');
    expect(svg.querySelector('parsererror')).toBeNull();
    expect(svg.querySelectorAll('path').length).toBe(total);
    expect(svg.querySelector('image')).toBeNull();
    const back = await unpackProject(bytes[4]!);
    expect(back.document.layers.at(-1)!.name).toBe('Artist Edits');
    expect(back.assets).toHaveLength(3);
    await act(() => leaveProject());
    await drop(new File([bytes[4]!], 'again.truestroke'));
    await waitFor(() => expect(currentDoc()?.name).toBe(name));
    expect(strokes()).toHaveLength(total);
  }, 90_000);
  it('keeps hand edits when correction changes, and undo returns replaced lines', async () => {
    render(<App />);
    await drop(sample('hatched-pear'));
    await waitFor(() => expect(useEditor.getState().stage).toBe('scan'));
    await press('Find the lines');
    await waitFor(() => expect(useEditor.getState().stage).toBe('lines'), { timeout: 20_000 });
    await press('Refine these lines');
    await waitFor(() => expect(useEditor.getState().stage).toBe('refine'));
    await press('Draw on it');
    await waitFor(() => expect(useEditor.getState().stage).toBe('draw'));
    const o = objectsOfRole(doc(), 'refined').find((q) => q.kind === 'stroke')!;
    act(() => useEditor.setState({ selection: new Set([o.id]) }));
    key('ArrowRight', { shiftKey: true });
    const moved = objectsOfRole(doc(), 'refined').find((q) => q.id === o.id)!;
    expect(moved.edited).toBe(true);
    await press('Refine');
    act(() => {
      fireEvent.change(screen.getByRole('slider', { name: 'Smoothness' }), { target: { value: '95' } });
    });
    await waitFor(() => expect(JSON.parse(doc().scan!.refineKey!)[1].strength).toBe(95));
    expect(objectsOfRole(doc(), 'refined').find((q) => q.id === o.id)!.paths).toEqual(moved.paths);
    await press('Lines');
    act(() => {
      fireEvent.click(screen.getByLabelText(/Fine line art/));
    });
    await waitFor(() => expect(doc().scan!.extract.mode === 'fine' && !useEditor.getState().busy && doc().scan!.extractKey!.includes('"fine"')).toBe(true), {
      timeout: 20_000,
    });
    expect(objectsOfRole(doc(), 'refined').some((q) => q.edited)).toBe(false);
  }, 60_000);
  it('shows the pens it found, leaves one out and brings it back, and can keep one colour', async () => {
    const { penDrawing, PENS } = await import('../../scripts/lib/pens');
    const { renderDrawing } = await import('../../scripts/lib/render');
    const { encodePng } = await import('../../scripts/lib/png');
    const base = penDrawing('red', 'firm');
    const page = renderDrawing({ ...base, lines: base.lines.map((l, i) => (i % 2 ? { ...l, ink: PENS.blue! } : l)) }, 700).image;
    render(<App />);
    await drop(new File([new Uint8Array(encodePng(page))], 'two-pens.png', { type: 'image/png' }));
    await waitFor(() => expect(useApp.getState().screen).toBe('editor'));
    await press('Find the lines');
    await waitFor(() => expect(useEditor.getState().stage).toBe('lines'), { timeout: 20_000 });
    const lines = () => objectsOfRole(doc(), 'extracted');
    const all = lines().length;
    expect(new Set(lines().map((o) => o.color)).size).toBe(2);
    const pen = (n: RegExp) => screen.getByRole('checkbox', { name: n });
    act(() => {
      fireEvent.click(pen(/^Blue/));
    });
    await waitFor(() => expect(new Set(lines().map((o) => o.color)).size).toBe(1));
    expect(lines().length).toBeLessThan(all);
    expect(screen.getByText('left out')).toBeTruthy();
    act(() => {
      fireEvent.click(pen(/^Blue/));
    });
    await waitFor(() => expect(lines().length).toBe(all));
    act(() => {
      fireEvent.click(screen.getByLabelText(/Keep the pens/));
    });
    await waitFor(() => expect(new Set(lines().map((o) => o.color)).size).toBe(1));
    expect(screen.getByText('No printed lines found on this paper.')).toBeTruthy();
  });

  it('recolours a whole scan, or every line of one pen, by touch alone', async () => {
    const { penDrawing, PENS } = await import('../../scripts/lib/pens');
    const { renderDrawing } = await import('../../scripts/lib/render');
    const { encodePng } = await import('../../scripts/lib/png');
    const base = penDrawing('red', 'firm');
    const page = renderDrawing({ ...base, lines: base.lines.map((l, i) => (i % 2 ? { ...l, ink: PENS.blue! } : l)) }, 700).image;
    render(<App />);
    await drop(new File([new Uint8Array(encodePng(page))], 'recolour.png', { type: 'image/png' }));
    await waitFor(() => expect(useApp.getState().screen).toBe('editor'));
    await press('Find the lines');
    await waitFor(() => expect(useEditor.getState().stage).toBe('lines'), { timeout: 20_000 });
    await press('Refine these lines');
    await waitFor(() => expect(useEditor.getState().stage).toBe('refine'));
    await press('Draw on it');
    await waitFor(() => expect(useEditor.getState().stage).toBe('draw'));
    const lines = () => objectsOfRole(doc(), 'refined'),
      count = (c: string) => lines().filter((o) => o.color === c).length,
      total = lines().length,
      scanned = lines().map((o) => o.color);
    expect(new Set(scanned).size).toBe(2);
    // One pen at a time.
    const byPen = screen.getByRole('button', { name: /^Select every blue line/ });
    act(() => {
      fireEvent.click(byPen);
    });
    const blue = useEditor.getState().selection.size;
    expect(blue).toBeGreaterThan(0);
    expect(blue).toBeLessThan(total);
    await press('Colour #4c7a4a');
    expect(count('#4c7a4a')).toBe(blue);
    // Everything, undone and redone as one step.
    await press('Select all');
    expect(useEditor.getState().selection.size).toBe(total);
    await press('Colour #7a4a7d');
    expect(count('#7a4a7d')).toBe(total);
    await press(/^Undo/);
    expect(count('#4c7a4a')).toBe(blue);
    await press(/^Undo/);
    expect(lines().map((o) => o.color)).toEqual(scanned);
    await press(/^Redo/);
    await press(/^Redo/);
    expect(count('#7a4a7d')).toBe(total);
    await press('Select none');
    expect(useEditor.getState().selection.size).toBe(0);
    // It outlives a change of correction, and saving.
    await press('Refine');
    act(() => {
      fireEvent.change(screen.getByRole('slider', { name: 'Smoothness' }), { target: { value: '80' } });
    });
    await waitFor(() => expect(JSON.parse(doc().scan!.refineKey!)[1].strength).toBe(80));
    expect(count('#7a4a7d')).toBe(lines().length);
    const name = doc().name;
    expect(await saveProject()).toBe(true);
    await act(() => leaveProject());
    await waitFor(() => screen.getByRole('button', { name: `Open ${name}` }));
    await press(`Open ${name}`);
    await waitFor(() => expect(useApp.getState().screen).toBe('editor'));
    expect(count('#7a4a7d')).toBe(lines().length);
    // The exports carry it too.
    for (const f of ['PNG', 'SVG']) {
      key('e', { ctrlKey: true });
      act(() => {
        fireEvent.click(within(screen.getByRole('radiogroup', { name: 'Format' })).getByLabelText(f));
      });
      await act(async () => {
        fireEvent.click(within(document.querySelector('dialog')!).getByRole('button', { name: 'Export', hidden: true }));
      });
      await waitFor(() => expect(useApp.getState().dialog).toBeNull());
    }
    const [png, svg] = await Promise.all(saved.map(async (s) => Buffer.from(await s.blob.arrayBuffer())));
    const marks = [...new DOMParser().parseFromString(svg!.toString(), 'image/svg+xml').querySelectorAll('path')];
    expect(marks).toHaveLength(lines().length);
    expect(marks.every((m) => [m.getAttribute('fill'), m.getAttribute('stroke')].includes('#7a4a7d'))).toBe(true);
    const picture = await loadImage(png!),
      flat = createCanvas(picture.width, picture.height).getContext('2d');
    flat.drawImage(picture, 0, 0);
    const px = flat.getImageData(0, 0, picture.width, picture.height).data;
    let purple = 0,
      left = 0;
    for (let i = 0; i < px.length; i += 4) {
      const [r, g, b] = [px[i]!, px[i + 1]!, px[i + 2]!];
      if (Math.abs(r - 0x7a) + Math.abs(g - 0x4a) + Math.abs(b - 0x7d) < 12) purple++;
      // Red ink is far redder than blue, blue ink far bluer than red: neither may be left.
      else if (Math.abs(r - b) > 40) left++;
    }
    expect(purple).toBeGreaterThan(500);
    expect(left).toBe(0);
    // Tracing again starts from the pens' own colours, and says so.
    await press('Lines');
    act(() => {
      fireEvent.click(screen.getByLabelText(/Fine line art/));
    });
    await waitFor(() => expect(useApp.getState().toasts.some((t) => t.text.includes('Undo brings them back'))).toBe(true), { timeout: 20_000 });
  }, 60_000);
  it('sees that a picture is a white logo on black, traces it as shapes, and explains a wrong setting', async () => {
    const { emblem } = await import('../../scripts/lib/logos');
    const { encodePng } = await import('../../scripts/lib/png');
    render(<App />);
    await drop(new File([new Uint8Array(encodePng(emblem(800, '#000000', { main: '#ffffff' })))], 'emblem.png', { type: 'image/png' }));
    await waitFor(() => expect(useApp.getState().screen).toBe('editor'));
    expect(useApp.getState().toasts.some((t) => t.text.includes('looks like a logo'))).toBe(true);
    expect(doc().background).toBe('#000000');
    await press('Find the lines');
    await waitFor(() => expect(useEditor.getState().stage).toBe('lines'), { timeout: 20_000 });
    const found = () => objectsOfRole(doc(), 'extracted');
    expect(screen.getByLabelText<HTMLInputElement>(/Logo or flat art/).checked).toBe(true);
    expect(found()).toHaveLength(5);
    expect(found().every((o) => o.kind === 'shape' && o.color === '#ffffff')).toBe(true);
    await frame();
    shot('8-logo-lines');
    // The wrong kind and the wrong ground: nothing is drawn, and the way out is offered.
    act(() => {
      fireEvent.click(screen.getByLabelText(/Pencil sketch/));
    });
    await waitFor(() => expect(doc().scan!.extractKey).toContain('"pencil"'), { timeout: 20_000 });
    expect(doc().scan!.stats).toMatchObject({ blobs: 1, strokes: 0 });
    expect(screen.getByText('This picture has wide areas of colour')).toBeTruthy();
    act(() => {
      fireEvent.click(screen.getByLabelText('Dark on light'));
    });
    await waitFor(() => expect(doc().scan!.stats!.flooded).toBeGreaterThan(45), { timeout: 20_000 });
    expect(found()).toHaveLength(0);
    expect(screen.getByText(/of the page into ink/)).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Refine these lines' }).disabled).toBe(true);
    await press('It is a logo or flat art');
    await waitFor(() => expect(found()).toHaveLength(5), { timeout: 20_000 });
    expect(doc().background).toBe('#000000');
    await press('Refine these shapes');
    await waitFor(() => expect(useEditor.getState().stage).toBe('refine'));
    await waitFor(() => expect(objectsOfRole(doc(), 'refined')).toHaveLength(5));
    await frame();
    shot('9-logo-refined');
    expect(await saveProject()).toBe(true);
  }, 60_000);
  it('gives a shiny logo one outline and one colour, and every shade on request', async () => {
    const { glossyIcon } = await import('../../scripts/lib/logos');
    const { encodePng } = await import('../../scripts/lib/png');
    render(<App />);
    await drop(new File([new Uint8Array(encodePng(await glossyIcon('bolt', 200)))], 'bolt.png', { type: 'image/png' }));
    await waitFor(() => expect(useApp.getState().screen).toBe('editor'));
    expect(useApp.getState().toasts.some((t) => t.text.includes('looks like a shiny logo'))).toBe(true);
    await press('Find the lines');
    const found = () => objectsOfRole(doc(), 'extracted');
    await waitFor(() => expect(found()).toHaveLength(2), { timeout: 20_000 });
    await waitFor(() => expect(useEditor.getState().stage).toBe('lines'));
    expect(screen.getByLabelText<HTMLInputElement>(/Logo or flat art/).checked).toBe(true);
    expect(screen.getByLabelText<HTMLInputElement>('Simple').checked).toBe(true);
    await frame();
    shot('14-shiny-logo');
    // Every shade gives many pieces; Simple brings the two back.
    act(() => {
      fireEvent.click(screen.getByLabelText('All shades'));
    });
    await waitFor(() => expect(found().length).toBeGreaterThan(3), { timeout: 20_000 });
    act(() => {
      fireEvent.click(screen.getByLabelText('Simple'));
    });
    await waitFor(() => expect(found()).toHaveLength(2), { timeout: 20_000 });
    // Pencil lines would paint it over, so they stop and offer the way back.
    act(() => {
      fireEvent.click(screen.getByLabelText(/Pencil sketch/));
    });
    await waitFor(() => expect(doc().scan!.stats!.blobs).toBe(1), { timeout: 20_000 });
    expect(found()).toHaveLength(0);
    await press('It is a logo or flat art');
    await waitFor(() => expect(found()).toHaveLength(2), { timeout: 20_000 });
    await press('Refine these shapes');
    await waitFor(() => expect(useEditor.getState().stage).toBe('refine'));
    await waitFor(() => expect(objectsOfRole(doc(), 'refined')).toHaveLength(2));
    expect(screen.queryByLabelText('Smoothness')).toBeNull();
    expect(await saveProject()).toBe(true);
  }, 60_000);
  it('opens a scan saved by an earlier version, without the newer settings', async () => {
    render(<App />);
    await drop(sample('leafy-sprig'));
    await waitFor(() => expect(useApp.getState().screen).toBe('editor'));
    await press('Find the lines');
    await waitFor(() => expect(useEditor.getState().stage).toBe('lines'), { timeout: 20_000 });
    await saveProject();
    const row = (await db.projects.toArray())[0]!;
    const old = JSON.parse(JSON.stringify(row.document)) as { scan: { extract: Record<string, unknown>; stats: Record<string, unknown> } };
    for (const k of ['colors', 'printed', 'pageOnly', 'skipInks']) delete old.scan.extract[k];
    for (const k of ['printedLines', 'inks']) delete old.scan.stats[k];
    await db.projects.put({ ...row, document: old as unknown as typeof row.document });
    await act(() => leaveProject());
    await waitFor(() => screen.getByRole('button', { name: /^Open leafy-sprig/ }));
    await press(/^Open leafy-sprig/);
    await waitFor(() => expect(useApp.getState().screen).toBe('editor'));
    await press('Lines');
    expect(doc().scan!.extract.printed).toBe('auto');
    expect(screen.getByText('Pens and paper')).toBeTruthy();
  });

  it('stops a running job on request and leaves the project as it was', async () => {
    render(<App />);
    await drop(sample('leafy-sprig'));
    await waitFor(() => expect(useEditor.getState().stage).toBe('scan'));
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Find the lines' }));
    });
    await waitFor(() => expect(useEditor.getState().busy).not.toBeNull());
    act(() => useEditor.getState().busy!.cancel!());
    await waitFor(() => expect(useEditor.getState().busy).toBeNull());
    expect(useEditor.getState().stage).toBe('scan');
    expect(doc().scan!.stats).toBeNull();
    expect(useApp.getState().toasts.some((t) => /Stopped/.test(t.text))).toBe(true);
    await press('Find the lines');
    await waitFor(() => expect(useEditor.getState().stage).toBe('lines'), { timeout: 20_000 });
  }, 60_000);
  it.each([
    ['notes.txt', 'text/plain', 'hello', /PNG, JPEG/],
    ['broken.png', 'image/png', 'not a picture', /could not be read/],
    ['empty.png', 'image/png', '', /empty/],
    ['x.truestroke', '', 'junk', /not a TrueStroke/],
  ])('explains why %s cannot be opened', async (name, type, body, message) => {
    render(<App />);
    await drop(new File([body], name, { type }));
    await waitFor(() => expect(useApp.getState().toasts.some((t) => t.tone === 'error' && message.test(t.text))).toBe(true));
    expect(useApp.getState().screen).toBe('home');
  });
});

describe('projects on the home screen', () => {
  it('renames, duplicates and deletes', async () => {
    await blank();
    key('p');
    stroke([
      [100, 100],
      [500, 500],
    ]);
    await saveProject();
    await act(() => leaveProject());
    const menu = (n: string) => press(`Actions for ${n}`),
      item = (n: string) =>
        act(async () => {
          fireEvent.click(screen.getByRole('menuitem', { name: n }));
        });
    await waitFor(() => screen.getByRole('button', { name: 'Open Untitled drawing' }));
    await menu('Untitled drawing');
    await item('Duplicate');
    await waitFor(() => screen.getByRole('button', { name: 'Open Untitled drawing copy' }));
    await menu('Untitled drawing copy');
    await item('Rename');
    const f = screen.getByLabelText('Project name');
    act(() => {
      fireEvent.change(f, { target: { value: 'Second' } });
      fireEvent.blur(f);
    });
    await waitFor(() => screen.getByRole('button', { name: 'Open Second' }));
    await menu('Second');
    await item('Delete');
    await press('Delete');
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Open Second' })).toBeNull());
    expect(await db.projects.count()).toBe(1);
  });
});
