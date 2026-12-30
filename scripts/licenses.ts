/** Collects the licence texts of everything that ships inside the app. */
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';

const SHIPPED = ['react', 'react-dom', 'scheduler', 'zustand', 'dexie', 'fflate', 'lucide-react', '@fontsource-variable/instrument-sans'],
  // Lettering for the text tool: the shapes in public/fonts are made from these.
  LETTERING = ['anton', 'bangers', 'black-ops-one', 'bungee', 'fredoka', 'luckiest-guy', 'permanent-marker', 'pixelify-sans', 'saira-stencil-one'].map(
    (f) => `@fontsource/${f}`,
  );
const parts = [...SHIPPED, ...LETTERING].map((name) => {
  const dir = `node_modules/${name}`,
    pkg = JSON.parse(readFileSync(`${dir}/package.json`, 'utf8')) as { version: string; license: string };
  const file = readdirSync(dir).find((f) => /^licen[cs]e/i.test(f));
  if (!file || !existsSync(`${dir}/${file}`)) throw new Error(`No licence file in ${name}`);
  return `${'='.repeat(78)}\n${name} ${pkg.version} (${pkg.license})\n${'='.repeat(78)}\n\n${readFileSync(`${dir}/${file}`, 'utf8').trim()}\n`;
});
writeFileSync('apps/studio/public/third-party-licenses.txt', `TrueStroke Studio includes the following open-source software and fonts.\n\n${parts.join('\n')}`);
