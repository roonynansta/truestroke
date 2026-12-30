import type { FontData, TextStyle, TrueStrokeDocument, VectorObject } from '@truestroke/core';
import { addLayer, capHeight, findLayer, fromHex, setText, textAt, textObject, updateLayer, vectorLayer } from '@truestroke/core';
import { useApp } from './app';
import { change, currentDoc, editSelected, select, useEditor } from './editor';

/** Lettering that comes with the app, in the order it is offered. */
export const FONTS = [
  { id: 'anton', name: 'Tall' },
  { id: 'luckiest-guy', name: 'Cartoon' },
  { id: 'bangers', name: 'Comic' },
  { id: 'fredoka', name: 'Round' },
  { id: 'bungee', name: 'Block' },
  { id: 'black-ops-one', name: 'Stencil' },
  { id: 'saira-stencil-one', name: 'Sport' },
  { id: 'permanent-marker', name: 'Marker' },
  { id: 'pixelify-sans', name: 'Pixel' },
] as const;

const ready = new Map<string, FontData>(),
  loading = new Map<string, Promise<FontData>>();
export const fontNow = (id: string): FontData | undefined => ready.get(id);

export function loadFont(id: string): Promise<FontData> {
  const have = ready.get(id);
  if (have) return Promise.resolve(have);
  let p = loading.get(id);
  if (!p) {
    const known = FONTS.some((f) => f.id === id) ? id : FONTS[0].id;
    p = fetch(`./fonts/${known}.json`)
      .then((r) => {
        if (!r.ok) throw new Error();
        return r.json() as Promise<FontData>;
      })
      .then((f) => {
        ready.set(id, f);
        return f;
      })
      .catch(() => {
        loading.delete(id);
        throw new Error('This lettering could not be loaded. Check the connection and try again.');
      });
    loading.set(id, p);
  }
  return p;
}
const failed = (e: unknown): void => useApp.getState().toast(e instanceof Error ? e.message : 'The text could not be set.', 'error');

/** Where new words go: the layer being drawn on, or one of their own. */
function wordLayer(d: TrueStrokeDocument): { doc: TrueStrokeDocument; id: string } {
  const active = findLayer(d, d.activeLayer);
  if (active?.type === 'vector' && active.visible && !active.locked && !active.role) return { doc: d, id: active.id };
  const layer = vectorLayer('Words');
  return { doc: addLayer(d, layer), id: layer.id };
}

/** Puts new text on the page and selects it, ready to be typed over. */
export async function addText(at?: { x: number; y: number }): Promise<void> {
  const d = currentDoc();
  if (!d) return;
  try {
    const last = [...d.layers].reverse().flatMap((l) => (l.type === 'vector' ? l.objects.filter((o) => o.text) : []))[0],
      font = await loadFont(last?.text?.font ?? 'luckiest-guy'),
      size = Math.min(d.width, d.height) * 0.12,
      dark = d.background !== 'transparent' && fromHex(d.background).reduce((s, v) => s + v, 0) < 384,
      o = textObject(textAt(at?.x ?? d.width / 2, at?.y ?? d.height / 2, { value: 'Your text', font: font.id, size }), font, {
        color: d.guide || dark ? '#ffffff' : '#1c1b1a',
        fill: { material: 'flat', color2: '#8a4b12', scale: 1, angle: 0, raise: 0, shine: 0 },
        ...(d.guide ? { trim: { outline: { color: '#17181b', width: size * 0.075 } } } : {}),
      });
    if (!o || currentDoc()?.id !== d.id) return;
    change('Add text', (q) => {
      const { doc, id } = wordLayer(q);
      return updateLayer(doc, id, (l) => (l.type === 'vector' ? { ...l, objects: [...l.objects, o] } : l));
    });
    useEditor.setState({ tool: 'select' });
    select([o.id]);
    useEditor.setState({ typing: o.id });
  } catch (e) {
    failed(e);
  }
}

/** Changes the words or how the selected text is set. */
export function changeText(p: Partial<TextStyle>, key = 'text'): void {
  const apply = (f: FontData) => editSelected('Change text', (o) => (o.text ? setText(o, p, f) : o), key);
  const o = useEditor.getState(),
    first = currentDoc()
      ?.layers.flatMap((l) => (l.type === 'vector' ? l.objects : []))
      .find((q) => o.selection.has(q.id) && q.text);
  const id = p.font ?? first?.text?.font;
  if (!id) return;
  const f = fontNow(id);
  if (f) apply(f);
  else void loadFont(id).then(apply, failed);
}

/** An outline that reads well at this size. */
export const goodOutline = (o: VectorObject): number => (o.text ? capHeight(o.text) * 0.08 : 6);
