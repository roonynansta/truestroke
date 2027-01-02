import type { Reach, TrueStrokeDocument, VectorObject } from '@truestroke/core';
import { isFrame, mainColor, piecesLike, recolour, updateObjects } from '@truestroke/core';
import { change, currentDoc, endMerge, select, selectable, selectedObjects, setTools, useEditor } from './editor';

/** What the buttons for it say. */
export const REACHES: { value: Reach; label: string; hint: string }[] = [
  { value: 'part', label: 'Letter', hint: 'One letter or thing, in all its shades' },
  { value: 'word', label: 'Word', hint: 'All letters of a word' },
  { value: 'line', label: 'Line', hint: 'All words in a row' },
  { value: 'colour', label: 'Colour', hint: 'Everything in this colour' },
  { value: 'shape', label: 'Shape', hint: 'Only this one shape' },
];

/** True when the drawing is traced artwork whose letters and things are known. In a colour set, its parts go by what they are. */
export const hasPieces = (d: TrueStrokeDocument): boolean => !d.look && d.layers.some((l) => l.type === 'vector' && l.objects.some((o) => o.group));

/** Those picked up that are pieces of traced artwork. */
export function pickedPieces(): VectorObject[] {
  const d = currentDoc();
  return d && hasPieces(d) ? selectedObjects().filter((o) => o.group) : [];
}

/** What goes with a shape at the reach that is set. */
export const withPieces = (d: TrueStrokeDocument, o: VectorObject): string[] =>
  o.group && hasPieces(d) ? piecesLike(selectable(d), o, useEditor.getState().tools.reach).map((q) => q.id) : [o.id];

/** The shape that was tapped last; another reach starts from it. */
let tapped: string | null = null;
export function pickPieces(d: TrueStrokeDocument, o: VectorObject): void {
  tapped = o.id;
  endMerge();
  select(withPieces(d, o));
}

export function setReach(reach: Reach): void {
  setTools({ reach });
  const d = currentDoc(),
    chosen = pickedPieces(),
    from = chosen.find((o) => o.id === tapped) ?? chosen[0];
  if (d && from) pickPieces(d, from);
}

/** Of everything under a frame drawn over the page: whole letters, and the edge around them only when nothing else is there. */
export function wholePieces(d: TrueStrokeDocument, hit: VectorObject[]): string[] {
  if (useEditor.getState().tools.reach === 'shape' || !hasPieces(d) || !hit.some((o) => o.group)) return hit.map((o) => o.id);
  const on = hit.some((o) => !isFrame(o)) ? hit.filter((o) => !isFrame(o)) : hit,
    parts = new Set(on.map((o) => o.group?.part)),
    ids = new Set(on.map((o) => o.id));
  return selectable(d)
    .filter((o) => ids.has(o.id) || (o.group && parts.has(o.group.part)))
    .map((o) => o.id);
}

/** What the picked shapes are, in a word or two. */
export function piecesName(list: VectorObject[]): string {
  const first = list[0];
  if (!first) return '';
  if (list.every(isFrame)) return 'The edge around it all';
  const count = (key: 'part' | 'word' | 'line') => new Set(list.map((o) => o.group?.[key])).size,
    { reach } = useEditor.getState().tools,
    letters = list.every((o) => o.group?.word);
  if (reach === 'colour' && count('part') > 1) return 'One colour';
  if (list.length === 1 && reach === 'shape') return 'One shape';
  if (!letters) return count('part') === 1 ? 'This part' : `${count('part')} parts`;
  if (count('part') === 1) return 'One letter';
  if (count('word') === 1) return 'One word';
  return count('line') === 1 ? `${count('word')} words` : `${count('line')} lines`;
}

/** The picked shapes as they were before the first new colour, so that trying colours does not wear the shades out. */
let before: { ids: string; list: VectorObject[]; given: string } | null = null;
const idsOf = (list: VectorObject[]) => list.map((o) => o.id).join(),
  colorsOf = (list: VectorObject[]) => list.map((o) => o.color).join();

/** The colour the picked shapes have as a whole. */
export function pickedColor(list: VectorObject[]): string {
  const edge = new Set((currentDoc() ? selectable(currentDoc()!) : []).filter(isFrame).map((o) => o.color)),
    art = list.filter((o) => isFrame(o) || !edge.has(o.color));
  return mainColor(art.length ? art : list);
}

/** Gives what is picked another colour; lighter and darker shades follow it. */
export function recolourPicked(to: string): void {
  const d = currentDoc(),
    list = pickedPieces();
  if (!d || !list.length) return;
  const ids = idsOf(list),
    fresh = !before || before.ids !== ids || before.given !== colorsOf(list),
    base = fresh ? list : before!.list,
    colors = recolour(base, to, selectable(d));
  change('Change colour', (q) => updateObjects(q, new Set(colors.keys()), (o) => paintAs(o, colors.get(o.id)!)), 'recolour');
  before = { ids, list: base, given: colorsOf(pickedPieces()) };
}
export const paintAs = (o: VectorObject, color: string): VectorObject => ({ ...o, color, ...(o.fill ? { fill: { ...o.fill, color2: color } } : {}) });
