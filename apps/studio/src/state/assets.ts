import { createId } from '@truestroke/core';

interface Asset {
  blob: Blob;
  bitmap: ImageBitmap | null;
  loading: Promise<ImageBitmap> | null;
}

/** Images of the open project. Documents only hold ids, so undo history never copies pixels. */
const store = new Map<string, Asset>();
const listeners = new Set<() => void>();
export const onAssetReady = (fn: () => void): (() => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

export function putAsset(blob: Blob, bitmap: ImageBitmap | null = null, id = createId('a')): string {
  store.set(id, { blob, bitmap, loading: null });
  return id;
}

export const assetBlob = (id: string): Blob | undefined => store.get(id)?.blob;

/** The decoded image, or null while it loads; listeners are told when it is ready. */
export function assetBitmap(id: string): ImageBitmap | null {
  const a = store.get(id);
  if (!a) return null;
  if (!a.bitmap && !a.loading) void loadBitmap(id).catch(() => undefined);
  return a.bitmap;
}

export function loadBitmap(id: string): Promise<ImageBitmap> {
  const a = store.get(id);
  if (!a) return Promise.reject(new Error('Image not found'));
  if (a.bitmap) return Promise.resolve(a.bitmap);
  return (a.loading ??= createImageBitmap(a.blob, { imageOrientation: 'from-image' }).then((b) => {
    a.bitmap = b;
    a.loading = null;
    listeners.forEach((f) => f());
    return b;
  }));
}

export function clearAssets(): void {
  for (const a of store.values()) a.bitmap?.close();
  store.clear();
}
