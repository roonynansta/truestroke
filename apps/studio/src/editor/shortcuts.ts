import { useEffect } from 'react';
import { useApp } from '../state/app';
import type { Tool } from '../state/editor';
import { deleteSelected, duplicateSelected, editSelected, redoStep, select, selectAll, setTool, setTools, setView, undoStep, useEditor } from '../state/editor';
import { saveProject } from '../state/projects';
import { removePoints, surface } from '../canvas/controller';
import { transformObject, translation } from '@truestroke/core';

export const TOOL_KEYS: Record<string, Tool> = {
  v: 'select',
  q: 'lasso',
  a: 'node',
  n: 'pencil',
  p: 'pen',
  b: 'brush',
  e: 'eraser',
  k: 'path',
  l: 'line',
  r: 'rect',
  o: 'ellipse',
  i: 'picker',
  f: 'fill',
  t: 'text',
  h: 'hand',
  z: 'zoom',
};

/** Shown in the shortcut reference. `Mod` is Cmd on a Mac and Ctrl elsewhere. */
export const SHORTCUTS: { group: string; items: [string, string][] }[] = [
  {
    group: 'Everywhere',
    items: [
      ['Mod+Z', 'Undo'],
      ['Mod+Shift+Z', 'Redo'],
      ['Mod+S', 'Save'],
      ['Mod+O', 'Open a drawing or project'],
      ['Mod+E', 'Export'],
      ['Tab', 'Hide or show panels'],
      ['?', 'This list'],
    ],
  },
  {
    group: 'View',
    items: [
      ['Space', 'Hold to move the canvas'],
      ['+', 'Zoom in'],
      ['-', 'Zoom out'],
      ['0', 'Fit on screen'],
      ['1', 'Show at 100%'],
      ['2', 'Zoom to selection'],
      ['C', 'Compare with the original'],
      ['G', 'Grid'],
    ],
  },
  {
    group: 'Tools',
    items: [
      ['V', 'Select'],
      ['Q', 'Lasso select'],
      ['A', 'Edit points'],
      ['N', 'Pencil'],
      ['P', 'Pen'],
      ['B', 'Brush'],
      ['E', 'Eraser'],
      ['K', 'Curve'],
      ['L', 'Line'],
      ['R', 'Rectangle'],
      ['O', 'Ellipse'],
      ['I', 'Pick a colour'],
      ['F', 'Colour areas'],
      ['T', 'Text'],
      ['H', 'Move the canvas'],
      ['Z', 'Zoom'],
      ['[', 'Smaller tool'],
      [']', 'Larger tool'],
    ],
  },
  {
    group: 'Editing',
    items: [
      ['Mod+A', 'Select all'],
      ['Mod+D', 'Duplicate'],
      ['Delete', 'Delete selection or points'],
      ['Escape', 'Deselect or cancel'],
      ['Enter', 'Finish a curve'],
      ['Arrows', 'Nudge; with Shift, 10 px'],
    ],
  },
];

const typing = (t: EventTarget | null) =>
  t instanceof HTMLElement &&
  (t.isContentEditable ||
    t instanceof HTMLTextAreaElement ||
    t instanceof HTMLSelectElement ||
    (t instanceof HTMLInputElement && !['checkbox', 'radio', 'range', 'color', 'button'].includes(t.type)));

export function useShortcuts(): void {
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      const app = useApp.getState(),
        ed = useEditor.getState();
      if (app.dialog || typing(e.target) || e.isComposing) return;
      const mod = e.metaKey || e.ctrlKey,
        k = e.key.length === 1 ? e.key.toLowerCase() : e.key,
        c = surface.current;
      const onControl = e.target instanceof HTMLElement && !!e.target.closest('button, input, summary, [role=separator], [role=menu]');
      const act = (fn: () => void) => {
        e.preventDefault();
        fn();
      };
      if (mod) {
        if (k === 'z') act(e.shiftKey ? redoStep : undoStep);
        else if (k === 'y') act(redoStep);
        else if (k === 's') act(() => void saveProject(true));
        else if (k === 'e') act(() => app.set({ dialog: 'export' }));
        else if (ed.stage === 'draw' && k === 'a') act(() => selectAll());
        else if (ed.stage === 'draw' && k === 'd') act(duplicateSelected);
        return;
      }
      if (e.altKey) return;
      if (k === ' ' && !onControl) {
        e.preventDefault();
        c?.setSpace(true);
        return;
      }
      if (k === '?') return act(() => app.set({ dialog: 'shortcuts' }));
      if (k === '+' || k === '=') return act(() => c?.zoomBy(1.25));
      if (k === '-' || k === '_') return act(() => c?.zoomBy(1 / 1.25));
      if (k === '0') return act(() => c?.fit());
      if (k === '1') return act(() => c?.zoomTo(1));
      if (k === '2') return act(() => c?.fitSelection());
      if (k === 'Tab' && (e.target === document.body || (e.target as HTMLElement).tagName === 'CANVAS')) return act(() => setView({ panel: !ed.view.panel }));
      if (k === 'c' && ed.history?.present.scan?.stats && ed.stage !== 'scan')
        return act(() => setView({ compare: ed.view.compare === 'off' ? 'slider' : 'off' }));
      if (k === 'g') return act(() => setView({ grid: !ed.view.grid }));
      if (k === 'Escape') {
        if (ed.view.compare !== 'off') {
          setView({ compare: 'off' });
          return;
        }
        if (c?.cancelPath()) return;
        if (ed.live) {
          c?.abort();
          return;
        }
        if (ed.nodes.length) useEditor.setState({ nodes: [] });
        else select([]);
        return;
      }
      if (ed.stage !== 'draw') return;
      if (TOOL_KEYS[k] && !e.shiftKey) return act(() => setTool(TOOL_KEYS[k]!));
      if (k === 'Enter' && !onControl && c?.finishPath()) return e.preventDefault();
      if (k === 'Delete' || k === 'Backspace') return act(() => (ed.tool === 'node' && ed.nodes.length ? removePoints() : deleteSelected()));
      if (k === '[' || k === ']')
        return act(() => {
          const t = ed.tool === 'pencil' || ed.tool === 'brush' || ed.tool === 'eraser' ? ed.tool : 'pen';
          setTools({ [t]: Math.min(200, Math.max(0.5, Math.round(ed.tools[t] * (k === ']' ? 1.2 : 1 / 1.2) * 2) / 2 + (k === ']' ? 0.5 : -0.5))) });
        });
      const nudge = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[k];
      if (nudge && ed.selection.size && !onControl)
        act(() => {
          const s = e.shiftKey ? 10 : 1;
          editSelected('Nudge', (o) => ({ ...transformObject(o, translation(nudge[0]! * s, nudge[1]! * s)), edited: true }), 'nudge');
        });
    };
    const up = (e: KeyboardEvent) => {
      if (e.key === ' ') surface.current?.setSpace(false);
    };
    const blur = () => surface.current?.setSpace(false);
    addEventListener('keydown', down);
    addEventListener('keyup', up);
    addEventListener('blur', blur);
    return () => {
      removeEventListener('keydown', down);
      removeEventListener('keyup', up);
      removeEventListener('blur', blur);
    };
  }, []);
}
