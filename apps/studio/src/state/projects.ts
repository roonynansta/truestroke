import type { TrueStrokeDocument } from '@truestroke/core';
import { assetsOf, createDocument, createId, DEFAULT_EXTRACT, DEFAULT_REFINE } from '@truestroke/core';
import { FILE_EXTENSION, MIME_TYPE, packProject, ProjectFormatError, unpackProject } from '@truestroke/project-format';
import type { ProjectRow } from './db';
import { db, pack, storageMessage, unpack } from './db';
import { assetBlob, clearAssets, putAsset } from './assets';
import { useApp } from './app';
import { closeDocument, currentDoc, openDocument, useEditor } from './editor';
import { importPhoto, preloadImages } from './workflow';
import { renderDocument } from '../canvas/compose';

const say = useApp.getState().toast;

export function newProject(name: string, width: number, height: number, background: string): void {
  clearAssets();
  openDocument(createDocument(name.trim() || 'Untitled drawing', width, height, background), Date.now(), 'unsaved', 'draw');
  useApp.getState().set({ screen: 'editor', dialog: null });
}

const countStrokes = (d: TrueStrokeDocument) => d.layers.reduce((s, l) => s + (l.type === 'vector' && l.role !== 'extracted' ? l.objects.length : 0), 0);

async function thumbnail(d: TrueStrokeDocument): Promise<Blob | null> {
  try {
    return await toBlob(
      await renderDocument(d, { maxSide: 420, quick: true, background: d.background === 'transparent' ? (d.scan?.ground ?? '#ffffff') : d.background }),
      'image/png',
    );
  } catch {
    return null;
  }
}
export const toBlob = (c: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> =>
  new Promise((ok, fail) => c.toBlob((b) => (b ? ok(b) : fail(new Error('The picture is too large for this browser to write.'))), type, quality));

let saving: Promise<void> | null = null;
/** Stores the project in this browser. Edits made while it writes are saved by the next call. */
export async function saveProject(manual = false): Promise<boolean> {
  if (saving) await saving;
  const { history, createdAt } = useEditor.getState();
  if (!history) return false;
  const doc = history.present;
  useEditor.setState({ saved: 'saving' });
  let ok = false;
  saving = (async () => {
    try {
      const thumb = await thumbnail(doc);
      const need = assetsOf(doc);
      const stored = new Set((await db.assets.where('project').equals(doc.id).toArray()).map((a) => a.id));
      // Read before the transaction opens: it closes by itself while anything else is awaited.
      const fresh = await Promise.all(
        need.flatMap((id) => {
          const b = stored.has(id) ? undefined : assetBlob(id);
          return b ? [pack(b).then((blob) => ({ key: `${doc.id}/${id}`, project: doc.id, id, blob }))] : [];
        }),
      );
      const small = thumb && (await pack(thumb));
      await db.transaction('rw', db.projects, db.assets, async () => {
        const have = await db.assets.where('project').equals(doc.id).toArray();
        await db.assets.bulkDelete(have.filter((a) => !need.includes(a.id)).map((a) => a.key));
        await db.assets.bulkPut(fresh);
        await db.projects.put({
          id: doc.id,
          name: doc.name,
          createdAt,
          modifiedAt: Date.now(),
          width: doc.width,
          height: doc.height,
          strokes: countStrokes(doc),
          document: doc,
          thumbnail: small,
        });
      });
      ok = true;
      if (currentDoc()?.id === doc.id) useEditor.setState({ saved: currentDoc() === doc ? 'saved' : 'unsaved' });
      if (manual) say('Saved in this browser.');
    } catch (e) {
      useEditor.setState({ saved: 'failed' });
      if (manual || !warned) say(storageMessage(e), 'error');
      warned = true;
    }
  })();
  await saving;
  saving = null;
  return ok;
}
let warned = false;

let timer = 0;
/** Autosave: waits for a pause in the work, then writes. */
export function startAutosave(): () => void {
  const stop = useEditor.subscribe((s, before) => {
    if (s.saved !== 'unsaved' || s.history === before.history || !useApp.getState().settings.autosave) return;
    clearTimeout(timer);
    timer = window.setTimeout(() => void saveProject(), 1600);
  });
  const flush = () => {
    if (document.visibilityState === 'hidden' && useEditor.getState().saved === 'unsaved' && useApp.getState().settings.autosave) {
      clearTimeout(timer);
      void saveProject();
    }
  };
  const warn = (e: BeforeUnloadEvent) => {
    if (['unsaved', 'saving', 'failed'].includes(useEditor.getState().saved) && currentDoc()) e.preventDefault();
  };
  document.addEventListener('visibilitychange', flush);
  addEventListener('beforeunload', warn);
  return () => {
    stop();
    document.removeEventListener('visibilitychange', flush);
    removeEventListener('beforeunload', warn);
  };
}

export async function openProject(id: string): Promise<void> {
  try {
    const row = await db.projects.get(id);
    if (!row) {
      say('That project is no longer in this browser.', 'error');
      return;
    }
    clearAssets();
    for (const a of await db.assets.where('project').equals(id).toArray()) putAsset(unpack(a.blob), null, a.id);
    show(row.document, row.createdAt, 'saved');
  } catch (e) {
    say(storageMessage(e), 'error');
  }
}

/** Projects saved by an earlier version lack the newer settings; give them their usual values. */
function upgraded(doc: TrueStrokeDocument): TrueStrokeDocument {
  if (!doc.scan) return doc;
  const { extract, stats } = doc.scan;
  return {
    ...doc,
    scan: {
      ...doc.scan,
      ground: doc.scan.ground ?? '#ffffff',
      extract: { ...DEFAULT_EXTRACT, ...extract },
      refine: { ...DEFAULT_REFINE, ...doc.scan.refine },
      stats: stats && { ...stats, printedLines: stats.printedLines ?? 0, inks: stats.inks ?? [], flooded: stats.flooded ?? 0, blobs: stats.blobs ?? 0 },
    },
  };
}

function show(stored: TrueStrokeDocument, createdAt: number, saved: 'saved' | 'unsaved'): void {
  const doc = upgraded(stored);
  openDocument(doc, createdAt, saved, doc.scan && !doc.scan.stats ? 'scan' : 'draw');
  void preloadImages(doc);
  useApp.getState().set({ screen: 'editor', dialog: null });
}

export async function leaveProject(): Promise<void> {
  if (useEditor.getState().saved !== 'saved' && useApp.getState().settings.autosave) {
    clearTimeout(timer);
    if (
      !(await saveProject()) &&
      !(await useApp
        .getState()
        .ask('Leave without saving?', 'This project could not be saved in this browser. Export it to a file first if you want to keep it.', 'Leave'))
    )
      return;
  } else if (
    useEditor.getState().saved !== 'saved' &&
    !(await useApp.getState().ask('Leave without saving?', 'Changes since the last save will be lost.', 'Leave'))
  )
    return;
  closeDocument();
  clearAssets();
  useApp.getState().set({ screen: 'home', dialog: null });
}

export const listProjects = (): Promise<ProjectRow[]> => db.projects.orderBy('modifiedAt').reverse().toArray();
export const renameProject = async (id: string, name: string): Promise<void> => {
  await db.projects
    .where('id')
    .equals(id)
    .modify((r) => {
      r.name = name;
      r.document = { ...r.document, name };
    });
};
export const deleteProject = (id: string): Promise<void> =>
  db.transaction('rw', db.projects, db.assets, async () => {
    await db.projects.delete(id);
    await db.assets.where('project').equals(id).delete();
  });

export async function duplicateProject(id: string): Promise<void> {
  const row = await db.projects.get(id);
  if (!row) return;
  const copy = createId('p'),
    name = `${row.name} copy`;
  await db.transaction('rw', db.projects, db.assets, async () => {
    const assets = await db.assets.where('project').equals(id).toArray();
    await db.assets.bulkPut(assets.map((a) => ({ ...a, key: `${copy}/${a.id}`, project: copy })));
    await db.projects.put({ ...row, id: copy, name, createdAt: Date.now(), modifiedAt: Date.now(), document: { ...row.document, id: copy, name } });
  });
}

export async function packCurrent(): Promise<Blob> {
  const { history, createdAt } = useEditor.getState();
  const doc = history!.present;
  const assets = await Promise.all(
    assetsOf(doc).flatMap((id) => {
      const b = assetBlob(id);
      return b ? [b.arrayBuffer().then((buf) => ({ id, type: b.type || 'image/png', bytes: new Uint8Array(buf) }))] : [];
    }),
  );
  const thumb = await thumbnail(doc);
  const bytes = await packProject({
    document: doc,
    assets,
    thumbnail: thumb ? new Uint8Array(await thumb.arrayBuffer()) : undefined,
    createdAt: new Date(createdAt).toISOString(),
  });
  return new Blob([bytes as Uint8Array<ArrayBuffer>], { type: MIME_TYPE });
}

export async function openProjectFile(file: File): Promise<boolean> {
  try {
    const p = await unpackProject(new Uint8Array(await file.arrayBuffer()));
    clearAssets();
    for (const a of p.assets) putAsset(new Blob([a.bytes as Uint8Array<ArrayBuffer>], { type: a.type }), null, a.id);
    // A copy with its own id, so opening a file never overwrites a project already in the browser.
    show({ ...p.document, id: createId('p') }, p.createdAt ? Date.parse(p.createdAt) || Date.now() : Date.now(), 'unsaved');
    void saveProject();
    return true;
  } catch (e) {
    say(e instanceof ProjectFormatError ? e.message : 'This project file could not be opened.', 'error');
    return false;
  }
}

/** Opens whatever was dropped, pasted or picked. */
export async function openAny(files: Iterable<File>): Promise<void> {
  const [file] = files;
  if (!file) return;
  if (useEditor.getState().history) {
    if (useEditor.getState().saved !== 'saved') await saveProject();
  }
  if (file.name.endsWith(FILE_EXTENSION)) await openProjectFile(file);
  else await importPhoto(file);
}

export async function openSample(path: string, title: string): Promise<void> {
  try {
    const r = await fetch(path);
    if (!r.ok) throw new Error();
    const blob = await r.blob();
    await importPhoto(new File([blob], path.split('/').pop()!, { type: blob.type || 'image/jpeg' }), `${title} (sample)`);
  } catch {
    say('The sample could not be loaded.', 'error');
  }
}
