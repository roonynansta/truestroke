import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';

type Handler = (e: unknown) => void;

/** Runs the real service worker against an in-memory cache and a network that can be cut. */
function worker(version: string, stores: Map<string, Map<string, string>>) {
  const on: Record<string, Handler> = {},
    net = { up: true };
  const url = (r: string | { url: string }) => new URL(typeof r === 'string' ? r : r.url, 'https://art.test/app/').href.split('?')[0]!;
  const fetch = (r: string | { url: string }) => (net.up ? Promise.resolve(`net ${url(r)}`) : Promise.reject(new Error('offline')));
  const caches = {
    open: (n: string) => {
      const m = stores.get(n) ?? stores.set(n, new Map()).get(n)!;
      return Promise.resolve({
        addAll: (l: string[]) => Promise.all(l.map(async (f) => m.set(url(f), await fetch(f)))),
        match: (r: string | { url: string }) => Promise.resolve(m.get(url(r))),
      });
    },
    keys: () => Promise.resolve([...stores.keys()]),
    delete: (k: string) => Promise.resolve(stores.delete(k)),
  };
  const self = {
    addEventListener: (n: string, f: Handler) => (on[n] = f),
    clients: { claim: () => Promise.resolve() },
    location: new URL('https://art.test/app/sw.js'),
    registration: { scope: 'https://art.test/app/' },
    skipWaiting: () => {},
  };
  const source = readFileSync('apps/studio/src/sw.js', 'utf8').replaceAll('__FILES__', '["./","assets/app.js"]').replaceAll('__VERSION__', version);
  runInNewContext(source, { self, caches, fetch, URL, Promise });
  const run = async (n: string, e: Record<string, unknown> = {}) => {
    let wait: Promise<unknown> | undefined;
    on[n]!({ ...e, waitUntil: (p: Promise<unknown>) => (wait = p), respondWith: (p: Promise<unknown>) => (wait = p) });
    return wait;
  };
  const get = (path: string, mode = 'no-cors', method = 'GET') => run('fetch', { request: { url: new URL(path, 'https://art.test/app/').href, mode, method } });
  return { run, get, net };
}

describe('offline code', () => {
  it('serves the app without a network after one visit, whatever the address ends with', async () => {
    const w = worker('1', new Map());
    await w.run('install');
    await w.run('activate');
    w.net.up = false;
    expect(await w.get('./?from=home', 'navigate')).toBe('net https://art.test/app/');
    expect(await w.get('assets/app.js')).toBe('net https://art.test/app/assets/app.js');
    await expect(w.get('unknown.png')).rejects.toThrow('offline');
  });
  it('a new version clears its own old cache and nothing else', async () => {
    const stores = new Map([['someone-else', new Map<string, string>()]]);
    await worker('1', stores).run('install');
    const w = worker('2', stores);
    await w.run('install');
    await w.run('activate');
    expect([...stores.keys()].sort()).toEqual(['someone-else', 'truestroke-2']);
  });
  it('stays out of other sites and of anything but reading', async () => {
    const w = worker('1', new Map());
    expect(await w.get('https://other.test/x')).toBeUndefined();
    expect(await w.get('./', 'cors', 'POST')).toBeUndefined();
  });
});
