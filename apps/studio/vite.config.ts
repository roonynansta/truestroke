import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import { defineConfig } from 'vite';

/** Writes sw.js with the exact list of built files, so the whole app is available offline after one visit. */
function offline(): Plugin {
  const root = import.meta.dirname;
  const walk = (dir: string): string[] => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? walk(join(dir, f)) : [join(dir, f)]));
  return {
    name: 'truestroke-offline',
    apply: 'build',
    generateBundle(_, bundle) {
      const pub = join(root, 'public');
      const files = ['./', ...Object.keys(bundle).filter((f) => f !== 'index.html'), ...walk(pub).map((f) => relative(pub, f).replaceAll('\\', '/'))];
      const hash = createHash('sha256');
      for (const c of Object.values(bundle)) hash.update(c.type === 'chunk' ? c.code : c.source);
      for (const f of walk(pub)) hash.update(readFileSync(f));
      const source = readFileSync(join(root, 'src/sw.js'), 'utf8')
        .replaceAll('__FILES__', JSON.stringify(files))
        .replaceAll('__VERSION__', hash.digest('hex').slice(0, 12));
      this.emitFile({ type: 'asset', fileName: 'sw.js', source });
    },
  };
}

export default defineConfig({
  root: import.meta.dirname,
  // Relative addresses let the build run from any folder, such as GitHub Pages.
  base: './',
  plugins: [react(), offline()],
  worker: { format: 'es' },
  // Nothing is inlined: the page's security policy allows files from its own address only.
  build: { target: 'es2022', assetsInlineLimit: 0, sourcemap: false, chunkSizeWarningLimit: 900 },
});
