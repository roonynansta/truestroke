import { useEffect, useRef, useState } from 'react';
import { ImagePlus, Type } from 'lucide-react';
import type { PageNote, PageSize, Palette, TemplateId, TrueStrokeDocument } from '@truestroke/core';
import { checkPage, fromTemplate, fullBounds, PAGE_SIZES, PALETTES, SHOWN_AT, TEMPLATES, timeStamp } from '@truestroke/core';
import { useApp } from '../state/app';
import type { ProjectRow } from '../state/db';
import { unpack } from '../state/db';
import { select, setView, useDoc, useEditor } from '../state/editor';
import { listProjects } from '../state/projects';
import { carriedNow, dropCarried, openTemplate, placePicture, placeProject, templateFonts } from '../state/templates';
import { addText } from '../state/text';
import { renderDocument } from '../canvas/compose';
import { Dialog, Section, Segments, Switch } from '../ui/kit';

const close = () => {
  dropCarried();
  useApp.getState().set({ dialog: null });
};

const pictures = new Map<string, HTMLCanvasElement>();
/** One after another, so that a phone never paints them all at once. */
let queue: Promise<unknown> = Promise.resolve();
function preview(id: TemplateId, size: PageSize, palette: Palette | undefined, wanted: () => boolean): Promise<HTMLCanvasElement | null> {
  const key = `${id} ${size.width} ${palette?.id ?? ''}`,
    have = pictures.get(key);
  if (have) return Promise.resolve(have);
  const p = queue.then(async () => {
    // Lets the dialog answer to a tap between two pictures.
    await new Promise((r) => setTimeout(r));
    if (!wanted()) return null;
    const c = await renderDocument(fromTemplate({ id, size, ...(palette ? { palette } : {}) }, await templateFonts(id)), {
      maxSide: size.width === size.height ? 260 : 400,
      quick: true,
    });
    pictures.set(key, c);
    return c;
  });
  queue = p.catch(() => undefined);
  return p;
}

function Preview({ id, size, palette }: { id: TemplateId; size: PageSize; palette: Palette | undefined }) {
  const ref = useRef<HTMLCanvasElement>(null),
    [failed, setFailed] = useState(false);
  useEffect(() => {
    let on = true;
    preview(id, size, palette, () => on).then(
      (c) => {
        const to = ref.current;
        if (!on || !c || !to) return;
        to.width = c.width;
        to.height = c.height;
        to.getContext('2d')!.drawImage(c, 0, 0);
      },
      () => on && setFailed(true),
    );
    return () => {
      on = false;
    };
  }, [id, size, palette]);
  return failed ? <span className="note">No picture</span> : <canvas ref={ref} aria-hidden style={{ aspectRatio: `${size.width} / ${size.height}` }} />;
}

export function TemplateDialog() {
  const [size, setSize] = useState<PageSize>(PAGE_SIZES[0]),
    [palette, setPalette] = useState<Palette | undefined>(),
    [busy, setBusy] = useState(false),
    art = carriedNow();
  const list = TEMPLATES.filter((t) => t.kind === size.kind);
  return (
    <Dialog title={art ? 'Put your drawing in a template' : 'Start from a template'} onClose={close} width={860}>
      <div className="made-for">
        <Segments
          label="Made for"
          value={size.id}
          onChange={(id) => setSize(PAGE_SIZES.find((s) => s.id === id)!)}
          options={PAGE_SIZES.map((s) => ({ value: s.id, label: s.name }))}
        />
      </div>
      <div className="sets" role="radiogroup" aria-label="Colours">
        <label>
          <input type="radio" name="palette" checked={!palette} onChange={() => setPalette(undefined)} />
          <span>As designed</span>
        </label>
        {PALETTES.map((p) => (
          <label key={p.id}>
            <input type="radio" name="palette" checked={palette === p} onChange={() => setPalette(p)} />
            <i style={{ background: `linear-gradient(90deg, ${p.back} 0 40%, ${p.deep} 40% 75%, ${p.pop} 75%)` }} aria-hidden />
            <span>{p.name}</span>
          </label>
        ))}
      </div>
      <ul className={`templates ${size.kind}`}>
        {list.map((t) => (
          <li key={t.id}>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setBusy(true);
                void openTemplate(t.id, size, palette ?? PALETTES.find((p) => p.id === t.palette)!).finally(() => setBusy(false));
              }}
            >
              <Preview id={t.id} size={size} palette={palette} />
              <b>{t.name}</b>
              <small>{t.about}</small>
            </button>
          </li>
        ))}
      </ul>
      <p className="note">
        {size.width} × {size.height} px. The words, colours and every part can be changed. All of them were drawn for TrueStroke, so they are free to use.
      </p>
    </Dialog>
  );
}

function Shot({ blob, name }: { blob: Blob | null; name: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!blob) return;
    const u = URL.createObjectURL(blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);
  return url ? <img src={url} alt="" /> : <span className="note">{name.slice(0, 1).toUpperCase()}</span>;
}

/** Chooses what goes into a marked place: a drawing saved here, or a picture file. */
export function PlaceDialog() {
  const doc = useDoc(),
    spot = useEditor((s) => s.spot),
    file = useRef<HTMLInputElement>(null),
    [rows, setRows] = useState<ProjectRow[] | null>(null);
  useEffect(() => {
    listProjects().then(
      (l) => setRows(l.filter((r) => r.id !== doc.id)),
      () => setRows([]),
    );
  }, [doc.id]);
  return (
    <Dialog title="Put in a drawing" onClose={() => useApp.getState().set({ dialog: null })} width={620}>
      <button className="btn" onClick={() => file.current!.click()}>
        <ImagePlus size={15} />
        Choose a picture file
      </button>
      <p className="note">A PNG with a see-through background is cut out along its own edge. Pictures stay on this device.</p>
      <input
        ref={file}
        id="place-input"
        type="file"
        accept="image/png,image/jpeg,image/webp,image/bmp,.png,.jpg,.jpeg,.webp,.bmp"
        hidden
        onChange={(e) => {
          const [f] = [...(e.target.files ?? [])];
          e.target.value = '';
          if (f) void placePicture(f, spot);
        }}
      />
      {rows && rows.length > 0 && (
        <>
          <h3 className="group">Drawings saved here</h3>
          <ul className="templates place">
            {rows.map((r) => (
              <li key={r.id}>
                <button type="button" onClick={() => void placeProject(r, spot)}>
                  <Shot blob={r.thumbnail ? unpack(r.thumbnail) : null} name={r.name} />
                  <b>{r.name}</b>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {rows && !rows.length && <p className="note">Drawings that you scan and save here will show up in this list.</p>}
    </Dialog>
  );
}

const without = (d: TrueStrokeDocument): TrueStrokeDocument => ({
  ...d,
  layers: d.layers.map((l) => (l.type === 'vector' ? { ...l, objects: l.objects.filter((o) => !o.text) } : l)),
});

/** The page at the sizes people meet it, with what will be hard to read there. */
export function PageSections() {
  const doc = useDoc(),
    guides = useEditor((s) => s.view.guides),
    guide = doc.guide!,
    [shot, setShot] = useState<HTMLCanvasElement | null>(null),
    [notes, setNotes] = useState<PageNote[]>([]);
  useEffect(() => {
    let on = true;
    const timer = setTimeout(async () => {
      try {
        const ground = doc.background === 'transparent' ? null : doc.background,
          c = await renderDocument(doc, { maxSide: 480, background: ground, quick: true }),
          bare = (await renderDocument(without(doc), { maxSide: 200, background: ground ?? '#ffffff', quick: true })).getContext('2d')!,
          k = bare.canvas.width / doc.width;
        if (!on) return;
        setShot(c);
        setNotes(
          checkPage(doc, (o) => {
            const b = fullBounds(o);
            if (!b) return null;
            const x = Math.max(0, Math.floor(b.x * k)),
              y = Math.max(0, Math.floor(b.y * k)),
              w = Math.min(bare.canvas.width - x, Math.ceil(b.width * k)),
              h = Math.min(bare.canvas.height - y, Math.ceil(b.height * k));
            if (w < 1 || h < 1) return null;
            const p = bare.getImageData(x, y, w, h).data,
              s = [0, 0, 0];
            for (let i = 0; i < p.length; i += 4) for (let c = 0; c < 3; c++) s[c]! += p[i + c]!;
            return s.map((v) => v / (p.length / 4));
          }),
        );
      } catch {
        /* The next change tries again. */
      }
    }, 450);
    return () => {
      on = false;
      clearTimeout(timer);
    };
  }, [doc]);
  return (
    <>
      <Section title="On this page">
        <div className="buttons">
          <button
            className="btn"
            onClick={() => {
              useEditor.setState({ spot: 0 });
              useApp.getState().set({ dialog: 'place' });
            }}
          >
            <ImagePlus size={14} />
            Drawing
          </button>
          <button className="btn" onClick={() => void addText()}>
            <Type size={14} />
            Text
          </button>
        </div>
        <p className="note">Tap words to change them. The bucket repaints the background and every other part.</p>
        <Switch
          label="Show marks"
          hint="Where a drawing goes and what gets covered. They are never exported."
          checked={guides}
          onChange={(v) => setView({ guides: v })}
        />
      </Section>
      <Section title="How it looks small">
        <div className="small-views">
          {SHOWN_AT[guide.kind].map((s) => (
            <figure key={s.name}>
              <Small shot={shot} doc={doc} width={s.width} stamp={guide.kind === 'thumbnail'} round={guide.kind === 'icon'} />
              <figcaption>
                {s.name}, {s.width} px wide
              </figcaption>
            </figure>
          ))}
        </div>
        {notes.length > 0 ? (
          <ul className="page-notes" aria-label="Hard to read">
            {notes.map((n) => (
              <li key={n.kind}>
                <button type="button" onClick={() => showThem(n.ids)}>
                  {n.text}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          shot && guide.kind !== 'logo' && <p className="note">The words are large and clear enough to read at these sizes.</p>
        )}
      </Section>
    </>
  );
}
function showThem(ids: string[]): void {
  useEditor.setState({ tool: 'select' });
  select(ids);
}

function Small({ shot, doc, width, stamp, round }: { shot: HTMLCanvasElement | null; doc: TrueStrokeDocument; width: number; stamp: boolean; round: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null),
    height = Math.round((width * doc.height) / doc.width);
  useEffect(() => {
    const c = ref.current?.getContext('2d');
    if (!c || !shot) return;
    c.imageSmoothingQuality = 'high';
    c.clearRect(0, 0, width, height);
    c.drawImage(shot, 0, 0, width, height);
    if (!stamp) return;
    const t = timeStamp({ width, height }),
      size = Math.max(9, height * 0.066);
    c.font = `600 ${size}px "Instrument Sans Variable", system-ui, sans-serif`;
    const w = c.measureText('12:34').width + size * 0.7,
      h = size * 1.5;
    c.fillStyle = 'rgba(0,0,0,0.8)';
    c.beginPath();
    c.roundRect(Math.max(t.x, width - w - 4), height - h - 4, w, h, 2);
    c.fill();
    c.fillStyle = '#ffffff';
    c.textBaseline = 'middle';
    c.fillText('12:34', Math.max(t.x, width - w - 4) + size * 0.35, height - h / 2 - 3.5);
  }, [shot, width, height, stamp]);
  return (
    <canvas
      ref={ref}
      width={width}
      height={height}
      style={{ width, borderRadius: round ? '14%' : 4 }}
      role="img"
      aria-label={`The page at ${width} pixels wide`}
    />
  );
}
