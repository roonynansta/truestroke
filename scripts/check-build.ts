/** Serves the production build and checks that every file the offline list names can be fetched, from a sub-folder too. No browser needed. */
import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';

const dist = 'apps/studio/dist';
const server = createServer((q, r) => {
  let f = join(dist, decodeURIComponent(q.url!.replace(/^\/app/, '').split('?')[0]!));
  if (f.endsWith('/')) f += 'index.html';
  if (!existsSync(f) || !statSync(f).isFile()) return void r.writeHead(404).end();
  r.end(readFileSync(f));
}).listen(0);
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/app/`;
const sw = readFileSync(`${dist}/sw.js`, 'utf8');
const files = JSON.parse(/const FILES = (\[.*?\]);/s.exec(sw)![1]!) as string[];
const html = await (await fetch(base)).text();
const linked = [...html.matchAll(/(?:src|href)="(\.\/[^"]+)"/g)].map((m) => m[1]!);
const missing: string[] = [];
let bytes = 0;
for (const f of new Set([...files, ...linked])) {
  const r = await fetch(new URL(f, base));
  if (r.ok) bytes += (await r.arrayBuffer()).byteLength;
  else missing.push(f);
}
const uncached = linked.filter((l) => !files.includes(l.slice(2)));
server.close();
console.log(
  `${files.length} files in the offline list, ${(bytes / 1e6).toFixed(1)} MB; missing: ${missing.join(', ') || 'none'}; linked but not cached: ${uncached.join(', ') || 'none'}`,
);
if (missing.length || uncached.length || /https?:\/\/(?!www\.w3\.org)/.test(html)) process.exit(1);
