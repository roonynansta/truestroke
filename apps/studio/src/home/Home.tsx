import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Copy,
  Ellipsis,
  FileDown,
  FilePlus2,
  FolderOpen,
  ImagePlus,
  Keyboard,
  LayoutTemplate,
  Moon,
  MoveHorizontal,
  Pencil,
  Settings,
  Sun,
  Trash2,
} from 'lucide-react';
import type { VectorObject } from '@truestroke/core';
import { DEFAULT_GEOMETRY, DEFAULT_TONE, DEFAULT_EXTRACT, pixelUnit, refineDefaultsFor } from '@truestroke/core';
import { packProject } from '@truestroke/project-format';
import { Engine } from '../engine/client';
import { useApp } from '../state/app';
import type { ProjectRow } from '../state/db';
import { db, unpack } from '../state/db';
import { deleteProject, duplicateProject, listProjects, openAny, openProject, openSample, renameProject } from '../state/projects';
import { drawObject } from '../canvas/compose';
import { saveFile } from '../platform/save';
import { IconButton, keyText, Menu, MenuItem } from '../ui/kit';
import { Logo } from '../ui/Logo';
import { SAMPLES } from './samples';

export const IMAGE_TYPES = 'image/png,image/jpeg,image/webp,image/bmp,.png,.jpg,.jpeg,.webp,.bmp';

export function Home() {
  const [projects, setProjects] = useState<ProjectRow[] | null>(null),
    photo = useRef<HTMLInputElement>(null),
    camera = useRef<HTMLInputElement>(null),
    project = useRef<HTMLInputElement>(null);
  const { settings, setSettings, set } = useApp();
  const refresh = useCallback(() => void listProjects().then(setProjects, () => setProjects([])), []);
  useEffect(refresh, [refresh]);
  const pick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = [...(e.target.files ?? [])];
    e.target.value = '';
    void openAny(f);
  };
  const light = document.documentElement.dataset.theme === 'light',
    touch = matchMedia('(pointer: coarse)').matches;
  return (
    <div className="home">
      <aside className="home-side">
        <div className="brand">
          <Logo size={46} title="TrueStroke" />
          <div>
            <h1>TrueStroke</h1>
            <p>Your art. Your lines.</p>
          </div>
        </div>
        <nav className="start" aria-label="Start">
          <button className="lead" onClick={() => photo.current!.click()}>
            <ImagePlus size={18} />
            Import a drawing<kbd>{keyText('Mod+O')}</kbd>
          </button>
          {touch && (
            <button onClick={() => camera.current!.click()}>
              <Camera size={18} />
              Take a photo
            </button>
          )}
          <button onClick={() => set({ dialog: 'new' })}>
            <FilePlus2 size={18} />
            New blank drawing
          </button>
          <button onClick={() => set({ dialog: 'templates' })}>
            <LayoutTemplate size={18} />
            Thumbnail or logo template
          </button>
          <button onClick={() => project.current!.click()}>
            <FolderOpen size={18} />
            Open project file
          </button>
        </nav>
        <input ref={photo} id="photo-input" type="file" accept={IMAGE_TYPES} hidden onChange={pick} />
        <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={pick} />
        <input ref={project} id="project-input" type="file" accept=".truestroke,application/zip" hidden onChange={pick} />
        <div className="home-foot">
          <Storage count={projects?.length ?? 0} />
          <div className="home-tools">
            <IconButton label="Settings" onClick={() => set({ dialog: 'settings' })}>
              <Settings size={16} />
            </IconButton>
            <IconButton label={light ? 'Dark appearance' : 'Light appearance'} onClick={() => setSettings({ theme: light ? 'dark' : 'light' })}>
              {light ? <Moon size={16} /> : <Sun size={16} />}
            </IconButton>
            <IconButton label="Keyboard shortcuts" keys="?" onClick={() => set({ dialog: 'shortcuts' })}>
              <Keyboard size={16} />
            </IconButton>
            <small>by DS Studio</small>
          </div>
        </div>
      </aside>
      <main className="home-main">
        {projects && projects.length > 0 && (
          <section>
            <h2 className="group">Recent projects</h2>
            <ul className="shelf">
              {projects.map((p) => (
                <Project key={p.id} row={p} refresh={refresh} />
              ))}
            </ul>
          </section>
        )}
        <Demo />
        <section>
          <h2 className="group">Sample drawings</h2>
          <ul className="shelf samples">
            {SAMPLES.map((s) => (
              <li key={s.file} className="piece">
                <button className="piece-open" aria-label={`Open sample: ${s.title}`} onClick={() => void openSample(s.file, s.title)}>
                  <img src={s.thumb} alt="" loading="lazy" />
                </button>
                <div className="piece-line">
                  <div>
                    <b>{s.title}</b>
                    <small>{s.about}</small>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </section>
      </main>
      <span hidden>{settings.theme}</span>
    </div>
  );
}

const day = (t: number) => {
  const d = Math.floor((Date.now() - t) / 86_400_000);
  return d < 1 && new Date(t).getDate() === new Date().getDate()
    ? `Today, ${new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
    : new Date(t).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
};

function Project({ row, refresh }: { row: ProjectRow; refresh: () => void }) {
  const [url, setUrl] = useState<string>(),
    [renaming, setRenaming] = useState(false),
    toast = useApp((s) => s.toast);
  useEffect(() => {
    if (!row.thumbnail) return;
    const u = URL.createObjectURL(unpack(row.thumbnail));
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [row.thumbnail]);
  const remove = async () => {
    if (
      await useApp
        .getState()
        .ask(`Delete “${row.name}”?`, 'It is removed from this browser and cannot be brought back. Export the project file first if you may need it.', 'Delete')
    )
      await deleteProject(row.id).then(refresh);
  };
  const pack = async () => {
    try {
      const assets = await Promise.all(
        (await db.assets.where('project').equals(row.id).toArray()).map(async (a) => ({
          id: a.id,
          type: a.blob.type,
          bytes: new Uint8Array(await unpack(a.blob).arrayBuffer()),
        })),
      );
      void saveFile(
        new Blob([
          (await packProject({
            document: row.document,
            assets,
            thumbnail: row.thumbnail ? new Uint8Array(await unpack(row.thumbnail).arrayBuffer()) : undefined,
          })) as Uint8Array<ArrayBuffer>,
        ]),
        `${row.name.replace(/[\\/:*?"<>|]+/g, ' ')}.truestroke`,
      );
    } catch (e) {
      toast(e instanceof Error ? e.message : 'The project could not be exported.', 'error');
    }
  };
  return (
    <li className="piece">
      <button className="piece-open" aria-label={`Open ${row.name}`} onClick={() => void openProject(row.id)}>
        {url && <img src={url} alt="" />}
      </button>
      <div className="piece-line">
        <div>
          {renaming ? (
            <input
              className="input"
              aria-label="Project name"
              defaultValue={row.name}
              autoFocus
              onFocus={(e) => e.target.select()}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur();
                if (e.key === 'Escape') {
                  e.currentTarget.value = row.name;
                  e.currentTarget.blur();
                }
              }}
              onBlur={(e) => {
                const n = e.target.value.trim();
                setRenaming(false);
                if (n && n !== row.name) void renameProject(row.id, n).then(refresh);
              }}
            />
          ) : (
            <>
              <b title={row.name}>{row.name}</b>
              <small className="num">{day(row.modifiedAt)}</small>
            </>
          )}
        </div>
        <Menu label={`Actions for ${row.name}`} icon={<Ellipsis size={16} />} small>
          <MenuItem icon={<Pencil size={15} />} onClick={() => setRenaming(true)}>
            Rename
          </MenuItem>
          <MenuItem icon={<Copy size={15} />} onClick={() => void duplicateProject(row.id).then(refresh)}>
            Duplicate
          </MenuItem>
          <MenuItem icon={<FileDown size={15} />} onClick={() => void pack()}>
            Export project file
          </MenuItem>
          <hr />
          <MenuItem icon={<Trash2 size={15} />} onClick={() => void remove()}>
            Delete
          </MenuItem>
        </Menu>
      </div>
    </li>
  );
}

function Storage({ count }: { count: number }) {
  const [use, setUse] = useState<{ used: number; quota: number } | null>(null);
  useEffect(() => {
    void navigator.storage?.estimate?.().then((e) => setUse({ used: e.usage ?? 0, quota: e.quota ?? 0 }));
  }, [count]);
  const size = (n: number) => (n > 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.max(0.1, n / 1e6).toFixed(n > 1e7 ? 0 : 1)} MB`);
  return (
    <div className="storage">
      <span>Stored in this browser only{use && <span className="num">: {size(use.used)} used</span>}</span>
      {use && use.quota > 0 && <meter min={0} max={1} value={use.used / use.quota} aria-label="Browser storage used" />}
    </div>
  );
}

const DEMO = SAMPLES[0]!;
/** Runs the engine on a bundled sample each time the page opens; nothing here is a stored result. */
function Demo() {
  const canvas = useRef<HTMLCanvasElement>(null),
    [split, setSplit] = useState(0.46),
    [result, setResult] = useState<{ page: ImageBitmap; objects: VectorObject[]; width: number; height: number; ms: number } | null>(null),
    [failed, setFailed] = useState(false);
  useEffect(() => {
    const engine = new Engine();
    let gone = false;
    void (async () => {
      try {
        const blob = await (await fetch(DEMO.file)).blob(),
          start = performance.now();
        const { paper } = await engine.run('open', { key: 'demo', blob, maxPixels: 4e6 });
        const scan = await engine.run('prepare', {
          key: 'demo',
          geometry: { ...DEFAULT_GEOMETRY, quad: paper?.quad ?? null },
          tone: DEFAULT_TONE,
          maxSide: 1300,
        });
        const lines = await engine.run('extract', {
          scan: scan.prepared.blob,
          params: DEFAULT_EXTRACT,
          lightOnDark: false,
        });
        const refined = await engine.run('refine', {
          extracted: lines.objects,
          gaps: lines.gaps,
          params: { ...refineDefaultsFor(scan.width, scan.height), strength: 65 },
          unit: pixelUnit(scan.width, scan.height),
          previous: null,
        });
        if (!gone) setResult({ page: scan.straight.bitmap, objects: refined.objects, width: scan.width, height: scan.height, ms: performance.now() - start });
      } catch {
        if (!gone) setFailed(true);
      } finally {
        engine.cancel();
      }
    })();
    return () => {
      gone = true;
      engine.cancel();
    };
  }, []);
  useEffect(() => {
    const c = canvas.current!;
    const draw = () => {
      const b = c.getBoundingClientRect(),
        dpr = Math.min(2, devicePixelRatio || 1);
      if (!b.width || !result) return;
      c.width = b.width * dpr;
      c.height = b.height * dpr;
      const ctx = c.getContext('2d')!,
        { width: w, height: h } = result,
        k = Math.max(c.width / w, c.height / (h * 0.62)),
        x = (c.width - w * k) / 2,
        y = -h * k * 0.1;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, c.width * split, c.height);
      ctx.clip();
      ctx.drawImage(result.page, x, y, w * k, h * k);
      ctx.restore();
      ctx.save();
      ctx.beginPath();
      ctx.rect(c.width * split, 0, c.width, c.height);
      ctx.clip();
      ctx.setTransform(k, 0, 0, k, x, y);
      for (const o of result.objects) drawObject(ctx, { ...o, opacity: 1 });
      ctx.restore();
    };
    draw();
    const r = new ResizeObserver(draw);
    r.observe(c);
    return () => r.disconnect();
  }, [result, split]);
  if (failed) return null;
  const move = (e: React.PointerEvent) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const b = canvas.current!.getBoundingClientRect();
    setSplit(Math.min(0.97, Math.max(0.03, (e.clientX - b.left) / b.width)));
  };
  return (
    <section className="demo" aria-label="Sample demonstration">
      <div className="demo-view">
        <canvas ref={canvas} role="img" aria-label="A sample cat drawing: the photographed pencil lines on the left, the refined strokes on the right" />
        {result ? (
          <>
            <div className="split" style={{ left: `${split * 100}%` }}>
              <button
                type="button"
                role="slider"
                aria-label="Before and after"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(split * 100)}
                onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
                onPointerMove={move}
                onKeyDown={(e) => {
                  const d = { ArrowLeft: -0.03, ArrowRight: 0.03 }[e.key];
                  if (d) {
                    e.preventDefault();
                    setSplit(Math.min(0.97, Math.max(0.03, split + d)));
                  }
                }}
              >
                <MoveHorizontal size={18} />
              </button>
            </div>
            <span className="side-name" style={{ left: 12 }}>
              On paper
            </span>
            <span className="side-name" style={{ right: 12 }}>
              Refined strokes
            </span>
          </>
        ) : (
          <span className="side-name" style={{ left: 12 }} role="status">
            Tracing the sample…
          </span>
        )}
      </div>
      <div className="demo-text">
        <h2>From shaky pencil to strokes you can edit</h2>
        <p>
          This is a sample, not your work. The right side was traced
          {result ? ` just now on this device${result.ms < 3000 ? `, in ${(result.ms / 1000).toFixed(1)} seconds` : ''}` : ' on this device'}.
        </p>
        <p>It follows the drawn lines and never invents new ones.</p>
        <button className="btn" onClick={() => void openSample(DEMO.file, DEMO.title)}>
          Open this sample
        </button>
      </div>
    </section>
  );
}
