import type { EntityTable } from 'dexie';
import Dexie from 'dexie';
import type { TrueStrokeDocument } from '@truestroke/core';

export interface ProjectRow {
  id: string;
  name: string;
  createdAt: number;
  modifiedAt: number;
  width: number;
  height: number;
  strokes: number;
  document: TrueStrokeDocument;
  thumbnail: Stored | null;
}
export interface AssetRow {
  key: string;
  project: string;
  id: string;
  blob: Stored;
}
/** Safari in a private window refuses to store Blobs, so files are kept as their bytes. Older rows may still hold Blobs. */
export type Stored = Blob | { type: string; bytes: ArrayBuffer };
export const pack = async (b: Blob): Promise<Stored> => ({ type: b.type, bytes: await b.arrayBuffer() });
export const unpack = (s: Stored): Blob => (s instanceof Blob ? s : new Blob([s.bytes], { type: s.type }));

export interface TemplateRow {
  id: string;
  /** The file as it was given. */
  source: string;
  addedAt: number;
}
export const db = new Dexie('truestroke') as Dexie & {
  projects: EntityTable<ProjectRow, 'id'>;
  assets: EntityTable<AssetRow, 'key'>;
  templates: EntityTable<TemplateRow, 'id'>;
};
db.version(1).stores({ projects: 'id, modifiedAt', assets: 'key, project' });
db.version(2).stores({ templates: 'id, addedAt' });

/** Turns a storage failure into something the artist can act on. */
export function storageMessage(e: unknown): string {
  const name = e instanceof Error ? `${e.name} ${(e as { inner?: Error }).inner?.name ?? ''}` : '';
  if (/Quota/.test(name)) return 'This browser has no space left for TrueStroke. Export the project to a file, then delete older projects.';
  if (/InvalidState|MissingAPI|OpenFailed|Security/.test(name))
    return 'This browser is not letting TrueStroke store projects, as in some private windows. Export the project to a file to keep it.';
  return 'The project could not be stored in this browser. Export it to a file to keep it safe.';
}
