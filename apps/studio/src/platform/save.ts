/** Set by hosts that show the app in a sandboxed frame, where ordinary downloads are blocked. */
interface FrameHost {
  use(name: 'downloads'): Promise<{ save(file: { filename: string; data: Blob }): Promise<unknown> } | null>;
}

/** Hands a finished file to the person. Resolves to false when they decline it. */
export async function saveFile(blob: Blob, filename: string): Promise<boolean> {
  const host = (window as { claude?: FrameHost }).claude;
  if (host?.use && window.self !== window.top) {
    const downloads = await host.use('downloads');
    if (!downloads) throw new Error('This preview cannot save files here. Open TrueStroke in its own tab to export.');
    try {
      await downloads.save({ filename, data: blob });
      return true;
    } catch {
      return false;
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
  return true;
}
