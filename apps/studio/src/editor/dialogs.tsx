import { useEffect, useMemo, useState } from 'react';
import type { Layer, Rect } from '@truestroke/core';
import { exportPdf, exportSvg, fullBounds, unionBounds } from '@truestroke/core';
import { FILE_EXTENSION } from '@truestroke/project-format';
import { useApp } from '../state/app';
import { assetBlob, loadBitmap } from '../state/assets';
import { selectedObjects, useDoc, useEditor } from '../state/editor';
import { newProject, packCurrent, toBlob } from '../state/projects';
import { clearScale, renderDocument } from '../canvas/compose';
import type { Painted } from '../canvas/paints';
import { paintAll } from '../canvas/paints';
import { Dialog, keyText, Segments, Slider, Switch } from '../ui/kit';
import { saveFile } from '../platform/save';
import { SHORTCUTS } from './shortcuts';

const close = () => useApp.getState().set({ dialog: null });

const SIZES = [
  { name: 'Square, 2000 × 2000', w: 2000, h: 2000 },
  { name: 'A4 upright, 200 dpi', w: 1654, h: 2339 },
  { name: 'A4 sideways, 200 dpi', w: 2339, h: 1654 },
  { name: 'Screen, 1920 × 1080', w: 1920, h: 1080 },
];
export function NewDialog() {
  const [name, setName] = useState('Untitled drawing'),
    [size, setSize] = useState({ w: '2000', h: '2000' }),
    [bg, setBg] = useState<'white' | 'clear'>('white');
  const w = Number(size.w),
    h = Number(size.h),
    ok = [w, h].every((v) => Number.isInteger(v) && v >= 16 && v <= 8000);
  const create = () => ok && newProject(name, w, h, bg === 'white' ? '#ffffff' : 'transparent');
  return (
    <Dialog
      title="New drawing"
      onClose={close}
      width={420}
      footer={
        <>
          <button className="btn" onClick={close}>
            Cancel
          </button>
          <button className="btn primary" disabled={!ok} onClick={create}>
            Create
          </button>
        </>
      }
    >
      <form
        style={{ display: 'contents' }}
        onSubmit={(e) => {
          e.preventDefault();
          create();
        }}
      >
        <label className="field">
          <span>Name</span>
          <input className="input" value={name} maxLength={120} autoFocus onFocus={(e) => e.target.select()} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="field">
          <span>Size</span>
          <select
            className="select"
            value={SIZES.find((s) => s.w === w && s.h === h)?.name ?? ''}
            onChange={(e) => {
              const s = SIZES.find((q) => q.name === e.target.value);
              if (s) setSize({ w: String(s.w), h: String(s.h) });
            }}
          >
            {!SIZES.some((s) => s.w === w && s.h === h) && <option value="">Own size</option>}
            {SIZES.map((s) => (
              <option key={s.name}>{s.name}</option>
            ))}
          </select>
        </label>
        <div className="pair">
          <label className="field">
            <span>Width, px</span>
            <input className="input num" inputMode="numeric" value={size.w} aria-invalid={!ok} onChange={(e) => setSize({ ...size, w: e.target.value })} />
          </label>
          <label className="field">
            <span>Height, px</span>
            <input className="input num" inputMode="numeric" value={size.h} aria-invalid={!ok} onChange={(e) => setSize({ ...size, h: e.target.value })} />
          </label>
        </div>
        {!ok && (
          <p className="note" role="alert">
            Each side needs a whole number from 16 to 8000.
          </p>
        )}
        <Segments
          label="Background"
          value={bg}
          onChange={setBg}
          options={[
            { value: 'white', label: 'White paper' },
            { value: 'clear', label: 'Transparent' },
          ]}
        />
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}

type Format = 'png' | 'jpeg' | 'webp' | 'svg' | 'pdf' | 'project';
const FORMATS: { value: Format; label: string; about: string }[] = [
  { value: 'png', label: 'PNG', about: 'Picture without loss, with or without a background.' },
  { value: 'jpeg', label: 'JPEG', about: 'Small picture for sharing. Always has a background.' },
  { value: 'webp', label: 'WebP', about: 'Smaller than PNG; opens in modern browsers and apps.' },
  { value: 'svg', label: 'SVG', about: 'Real, editable curves for Illustrator, Inkscape, Affinity and Figma.' },
  { value: 'pdf', label: 'PDF', about: 'One page with real curves, sharp at any print size.' },
  { value: 'project', label: 'Project', about: 'Everything: photo, scan, strokes, layers and settings. Open it again in TrueStroke.' },
];
const MAX_SIDE = 12000;

/** Placed pictures that these layers show. */
const placedIn = (layers: Layer[]): string[] => [
  ...new Set(
    layers
      .flatMap((l) => (l.type === 'vector' ? l.objects : []))
      .flatMap((o) => (o.visible && o.picture && assetBlob(o.picture.asset) ? [o.picture.asset] : [])),
  ),
];
async function dataUrl(b: Blob): Promise<string> {
  const bytes = new Uint8Array(await b.arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${b.type || 'image/png'};base64,${btoa(s)}`;
}

/** A coloured area's picture on a canvas, ready to be written into a file. */
function flat(p: Painted): HTMLCanvasElement {
  const image = p.image as ImageBitmap,
    c = document.createElement('canvas');
  c.width = image.width;
  c.height = image.height;
  c.getContext('2d')!.drawImage(image, 0, 0);
  return c;
}

export function ExportDialog() {
  const doc = useDoc(),
    chosen = selectedObjects().length,
    toast = useApp((s) => s.toast);
  const [format, setFormat] = useState<Format>('png'),
    [name, setName] = useState(doc.name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'drawing'),
    best = clearScale(doc.width, doc.height),
    [scale, setScale] = useState(best);
  const [clear, setClear] = useState(doc.background === 'transparent'),
    [color, setColor] = useState(doc.background === 'transparent' ? '#ffffff' : doc.background);
  const [what, setWhat] = useState<'visible' | 'selection'>('visible'),
    [layered, setLayered] = useState(true),
    [widths, setWidths] = useState<'outline' | 'centerline'>('outline'),
    [pictures, setPictures] = useState(false),
    [quality, setQuality] = useState(92),
    [busy, setBusy] = useState(false);
  const vector = format === 'svg' || format === 'pdf';
  const region = useMemo(() => {
    const all = { x: 0, y: 0, width: doc.width, height: doc.height };
    if (what !== 'selection') return all;
    const b = unionBounds(selectedObjects().map(fullBounds)) ?? all,
      x = Math.floor(b.x - 4),
      y = Math.floor(b.y - 4);
    return { x, y, width: Math.ceil(b.x + b.width + 4) - x, height: Math.ceil(b.y + b.height + 4) - y };
  }, [doc, what]);
  const layers: Layer[] = useMemo(() => {
    const ids = useEditor.getState().selection;
    return doc.layers
      .filter((l) => l.visible)
      .map((l) => (what === 'selection' ? (l.type === 'vector' ? { ...l, objects: l.objects.filter((o) => ids.has(o.id)) } : null) : l))
      .filter((l): l is Layer => !!l);
  }, [doc, what]);
  const rasters = layers.filter((l) => l.type === 'raster' && (l.asset || l.marks.length));
  const w = Math.round(region.width * scale),
    h = Math.round(region.height * scale),
    tooBig = !vector && format !== 'project' && Math.max(w, h) > MAX_SIDE;
  const background = format !== 'jpeg' && clear ? null : color;

  const look = { light: doc.light ?? null, page: { width: doc.width, height: doc.height } },
    // Enough for print, without files that no program likes to open.
    detail = Math.min(2, Math.max(1, scale));
  const run = async () => {
    setBusy(true);
    try {
      let blob: Blob,
        ext: string = format;
      if (format === 'project') {
        blob = await packCurrent();
        ext = FILE_EXTENSION.slice(1);
      } else if (format === 'svg') {
        const fills = new Map<string, { url: string; box: Rect }>();
        for (const [id, p] of await paintAll(layers, look, detail)) fills.set(id, { url: flat(p).toDataURL('image/jpeg', 0.92), box: p.box });
        const images = new Map<string, string>();
        if (pictures)
          for (const l of rasters) images.set(l.id, (await renderDocument(doc, { layers: [{ ...l, opacity: 1 }], background: null })).toDataURL('image/png'));
        const placed = new Map<string, string>();
        for (const id of placedIn(layers)) placed.set(id, await dataUrl(assetBlob(id)!));
        blob = new Blob([exportSvg(doc, layers, { background, variableWidth: widths, layered, region, scale, images, fills, pictures: placed })], {
          type: 'image/svg+xml',
        });
      } else if (format === 'pdf') {
        const images = new Map<string, { jpeg: Uint8Array; width: number; height: number }>();
        if (pictures)
          for (const l of rasters) {
            const c = await renderDocument(doc, { layers: [{ ...l, opacity: 1 }], background: '#ffffff' });
            images.set(l.id, { jpeg: new Uint8Array(await (await toBlob(c, 'image/jpeg', 0.92)).arrayBuffer()), width: c.width, height: c.height });
          }
        const fills = new Map<string, { jpeg: Uint8Array; width: number; height: number; box: Rect }>();
        for (const [id, p] of await paintAll(layers, look, detail)) {
          const c = flat(p);
          fills.set(id, { jpeg: new Uint8Array(await (await toBlob(c, 'image/jpeg', 0.92)).arrayBuffer()), width: c.width, height: c.height, box: p.box });
        }
        const placed = new Map<string, { jpeg: Uint8Array; width: number; height: number }>();
        for (const id of placedIn(layers)) {
          const b = await loadBitmap(id),
            c = document.createElement('canvas'),
            g = c.getContext('2d')!;
          c.width = b.width;
          c.height = b.height;
          g.fillStyle = '#ffffff';
          g.fillRect(0, 0, c.width, c.height);
          g.drawImage(b, 0, 0);
          placed.set(id, { jpeg: new Uint8Array(await (await toBlob(c, 'image/jpeg', 0.92)).arrayBuffer()), width: c.width, height: c.height });
        }
        blob = new Blob([exportPdf(layers, region, background, (region.width / 200) * 72 * scale, doc, images, fills, placed) as Uint8Array<ArrayBuffer>], {
          type: 'application/pdf',
        });
      } else {
        const type = `image/${format}`;
        blob = await toBlob(await renderDocument(doc, { layers, region, scale, background }), type, quality / 100);
        if (blob.type !== type) throw new Error(`This browser cannot write ${format.toUpperCase()} files. Choose PNG instead.`);
        ext = format === 'jpeg' ? 'jpg' : format;
      }
      if (!(await saveFile(blob, `${name.trim() || 'drawing'}.${ext}`))) return;
      toast(`Exported ${name.trim() || 'drawing'}.${ext}`);
      close();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'The export did not finish.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      title="Export"
      onClose={close}
      width={520}
      footer={
        <>
          <span className="note num" style={{ marginRight: 'auto', alignSelf: 'center' }}>
            {format === 'project'
              ? ''
              : vector
                ? `${layers.reduce((s, l) => s + (l.type === 'vector' ? l.objects.filter((o) => o.visible).length : 0), 0)} vector objects`
                : `${w} × ${h} px`}
          </span>
          <button className="btn" onClick={close}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy || tooBig} onClick={() => void run()}>
            {busy ? 'Exporting…' : 'Export'}
          </button>
        </>
      }
    >
      <div className="field">
        <Segments label="Format" value={format} onChange={setFormat} options={FORMATS} />
        <p className="note">{FORMATS.find((f) => f.value === format)!.about}</p>
      </div>
      <label className="field">
        <span>File name</span>
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      {format !== 'project' && (
        <>
          <Segments
            label="What to export"
            value={what}
            onChange={setWhat}
            options={[
              { value: 'visible', label: 'Visible layers' },
              { value: 'selection', label: chosen ? `Selection (${chosen})` : 'Selection', disabled: !chosen },
            ]}
          />
          <Slider label="Scale, ×" value={scale} min={0.25} max={Math.max(4, best * 2)} step={0.25} onChange={setScale} />
          {tooBig && (
            <p className="note" role="alert">
              The longest side can be {MAX_SIDE} px. Lower the scale.
            </p>
          )}
          {(format === 'jpeg' || format === 'webp') && <Slider label="Quality" value={quality} min={30} onChange={setQuality} />}
          {format !== 'jpeg' && <Switch label="Transparent background" checked={clear} onChange={setClear} />}
          {(format === 'jpeg' || !clear) && (
            <div className="switch">
              <span>Background colour</span>
              <span className="swatch" style={{ background: color }}>
                <input type="color" aria-label="Background colour" value={color} onChange={(e) => setColor(e.target.value)} />
              </span>
            </div>
          )}
          {format === 'svg' && (
            <>
              <Switch label="Keep layers as named groups" checked={layered} onChange={setLayered} />
              <div className="field">
                <span>Lines that change thickness</span>
                <Segments
                  label="Lines that change thickness"
                  value={widths}
                  onChange={setWidths}
                  options={[
                    { value: 'outline', label: 'Exact look' },
                    { value: 'centerline', label: 'Editable centre line' },
                  ]}
                />
                <p className="note">
                  {widths === 'outline'
                    ? 'SVG strokes have one width, so these lines are written as filled outlines.'
                    : 'Every line stays a single stroke, drawn at its average thickness.'}
                </p>
              </div>
            </>
          )}
          {vector && rasters.length > 0 && (
            <div className="field">
              <Switch label="Include picture layers" checked={pictures} onChange={setPictures} />
              <p className="note">
                {pictures
                  ? `${rasters.map((l) => l.name).join(' and ')} will be embedded as pixels. Only your strokes are vectors.`
                  : `Pixel layers (${rasters.map((l) => l.name).join(', ')}) are left out, so the file is all vector.`}
              </p>
            </div>
          )}
        </>
      )}
    </Dialog>
  );
}

export function SettingsDialog() {
  const { settings, setSettings, toast } = useApp(),
    [kept, setKept] = useState<boolean | null>(null);
  useEffect(() => {
    void navigator.storage?.persisted?.().then(setKept);
  }, []);
  return (
    <Dialog title="Settings" onClose={close} width={440}>
      <div className="field">
        <span>Appearance</span>
        <Segments
          label="Appearance"
          value={settings.theme}
          onChange={(theme) => setSettings({ theme })}
          options={[
            { value: 'dark', label: 'Dark' },
            { value: 'light', label: 'Light' },
            { value: 'system', label: 'Match device' },
          ]}
        />
      </div>
      <label className="field">
        <span>Working size for photos</span>
        <select className="select" value={settings.workingSize} onChange={(e) => setSettings({ workingSize: Number(e.target.value) })}>
          <option value={1500}>1500 px, fastest</option>
          <option value={2400}>2400 px, recommended</option>
          <option value={3200}>3200 px, fine detail</option>
          <option value={4096}>4096 px, needs a strong device</option>
        </select>
        <p className="note">The longest side of the canvas made from a photo. The untouched original is always kept.</p>
      </label>
      <div>
        <Switch label="Save changes automatically" checked={settings.autosave} onChange={(autosave) => setSettings({ autosave })} />
        <Switch label="Show the original in blue under new lines" checked={settings.blueUnderlay} onChange={(blueUnderlay) => setSettings({ blueUnderlay })} />
        <Switch
          label="Draw with a finger"
          hint="Off: fingers move the canvas and only a stylus draws"
          checked={settings.fingerDraws}
          onChange={(fingerDraws) => setSettings({ fingerDraws })}
        />
      </div>
      <div className="field">
        <span>Storage on this device</span>
        <p className="note">
          Projects live in this browser only. They are not backed up or shared between devices, and clearing browser data deletes them. Export a project file to
          keep a copy.
        </p>
        {kept === false && (
          <button
            className="btn"
            onClick={() =>
              void navigator.storage.persist().then((ok) => {
                setKept(ok);
                toast(
                  ok
                    ? 'This browser will keep your projects even when space runs low.'
                    : 'The browser declined for now. It may agree once TrueStroke is installed or used more.',
                );
              })
            }
          >
            Ask the browser to protect my projects
          </button>
        )}
        {kept && <p className="note">Protected: the browser will not clear them when space runs low.</p>}
      </div>
      <p className="note">
        TrueStroke Studio 1.2 by DS Studio. Your drawings are processed on this device and never uploaded. It uses image processing and geometry, not generative
        AI.{' '}
        <a href="./third-party-licenses.txt" target="_blank" rel="noreferrer">
          Open-source licences
        </a>
      </p>
    </Dialog>
  );
}

export function ShortcutsDialog() {
  return (
    <Dialog title="Keyboard shortcuts" onClose={close} width={640}>
      <div className="shortcut-columns">
        {SHORTCUTS.map((g) => (
          <section key={g.group}>
            <h3>{g.group}</h3>
            <dl>
              {g.items.map(([k, what]) => (
                <div key={k}>
                  <dt>{what}</dt>
                  <dd>
                    <kbd>{keyText(k)}</kbd>
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Dialog>
  );
}

export function QuestionDialog() {
  const q = useApp((s) => s.question);
  if (!q) return null;
  return (
    <Dialog
      title={q.title}
      onClose={() => q.answer(false)}
      width={400}
      footer={
        <>
          <button className="btn" autoFocus onClick={() => q.answer(false)}>
            Cancel
          </button>
          <button className="btn danger" onClick={() => q.answer(true)}>
            {q.yes}
          </button>
        </>
      }
    >
      <p>{q.text}</p>
    </Dialog>
  );
}
