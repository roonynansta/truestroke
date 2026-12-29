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
  thumbnail: Blob | null;
}
export interface AssetRow {
  key: string;
  project: string;
  id: string;
  blob: Blob;
}

export const db = new Dexie('truestroke') as Dexie & { projects: EntityTable<ProjectRow, 'id'>; assets: EntityTable<AssetRow, 'key'> };
db.version(1).stores({ projects: 'id, modifiedAt', assets: 'key, project' });

/** Turns a storage failure into something the artist can act on. */
export function storageMessage(e: unknown): string {
  const name = e instanceof Error ? `${e.name} ${(e as { inner?: Error }).inner?.name ?? ''}` : '';
  if (/Quota/.test(name)) return 'This browser has no space left for TrueStroke. Export the project to a file, then delete older projects.';
  if (/InvalidState|MissingAPI|OpenFailed|Security/.test(name))
    return 'This browser is not letting TrueStroke store projects, as in some private windows. Export the project to a file to keep it.';
  return 'The project could not be stored in this browser. Export it to a file to keep it safe.';
}
