import { useEffect, useRef } from 'react';
import { PaintBucket, Sun } from 'lucide-react';
import type { Material } from '@truestroke/core';
import { defaultLight, fillStyle, lightSurface, makeSurface, isLogoLook, MATERIALS, rectPath, createObject } from '@truestroke/core';
import { deleteSelected, endMerge, selectedObjects, setTools, useDoc, useEditor } from '../state/editor';
import type { Paint } from '../state/colour';
import { clearColour, colourLayer, gapFor, paintOf, pourAll, setLight, setPaint, setPour } from '../state/colour';
import { pickedPieces, piecesName } from '../state/pieces';
import { PieceColor, ReachChoice } from './pieces';
import { toCanvas, toScreen, useViewport } from '../canvas/viewport';
import { Section, Segments, Slider, Switch } from '../ui/kit';
import { ThemeCards } from './looks';
import { ColorRow, Panel } from './parts';

/** Bright, ordinary colours that sit well together. */
const PAINTS = [
  '#e8413c',
  '#f58a1f',
  '#ffcf33',
  '#7cc242',
  '#1f9e6b',
  '#22b8cf',
  '#2f6fde',
  '#6a4bd6',
  '#c94fc0',
  '#f28bb0',
  '#8a5a36',
  '#f2d3b0',
  '#ffffff',
  '#a7abb0',
  '#4a4e55',
  '#17181b',
];

const CHIP = 88;
/** A small sample of a material, made by the same code that paints the drawing. */
function Chip({ id }: { id: Material }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const { color, ...fill } = fillStyle(id),
      o = createObject({ kind: 'shape', origin: 'fill', color, fill, paths: [rectPath({ x: -9, y: -9 }, { x: CHIP + 9, y: CHIP + 9 }, 1)] }),
      s = makeSurface(o, fill, CHIP / 7, 1, { x: 2, y: 2, width: CHIP - 4, height: CHIP - 4 });
    if (!s) return;
    const page = { width: CHIP, height: CHIP },
      r = lightSurface(s, fill, { ...defaultLight(CHIP, CHIP), strength: 0.5 }, page);
    ref.current!.getContext('2d')?.putImageData(new ImageData(r.data as Uint8ClampedArray<ArrayBuffer>, r.width, r.height), 0, 0);
  }, [id]);
  return <canvas ref={ref} width={CHIP} height={CHIP} aria-hidden />;
}

function Chips({ paint, set, logo }: { paint: Paint; set: (p: Partial<Paint>, key?: string) => void; logo: boolean }) {
  return (
    <div className="materials" role="radiogroup" aria-label={logo ? 'Logo look' : 'Pattern'}>
      {MATERIALS.filter((q) => 'logo' in q === logo).map((q) => (
        <label key={q.id}>
          <input
            type="radio"
            name="material"
            checked={paint.material === q.id}
            onChange={() => {
              // Between looks the colours stay; a pattern brings its own.
              const keep = logo && isLogoLook(paint.material) ? { color: paint.color, color2: paint.color2 } : {};
              set({ ...fillStyle(q.id), ...keep, scale: paint.scale, angle: paint.angle }, 'material');
              endMerge();
            }}
          />
          <Chip id={q.id} />
          <span>{q.name}</span>
        </label>
      ))}
    </div>
  );
}

export function PaintControls({ paint, set }: { paint: Paint; set: (p: Partial<Paint>, key?: string) => void }) {
  const m = MATERIALS.find((q) => q.id === paint.material)!;
  return (
    <>
      <Section title="Look">
        <Chips paint={paint} set={set} logo />
      </Section>
      <Section title={m.two ? 'Colours' : 'Colour'}>
        <ColorRow value={paint.color} onChange={(color) => set({ color }, 'color')} colors={PAINTS} name={m.two ? 'First colour' : 'Colour'} />
        {m.two && <ColorRow value={paint.color2} onChange={(color2) => set({ color2 }, 'color2')} colors={PAINTS} name="Second colour" />}
      </Section>
      <Section title="Patterns" open={false}>
        <Chips paint={paint} set={set} logo={false} />
      </Section>
      <Section title="Shape it">
        <Slider
          label="Rounded edges"
          hint="Makes the area swell like a cushion, so the light shades it"
          value={paint.raise * 100}
          onChange={(v) => set({ raise: v / 100 }, 'raise')}
          onEnd={endMerge}
        />
        <Slider
          label="Shine"
          hint="How brightly it reflects the light"
          value={paint.shine * 100}
          onChange={(v) => set({ shine: v / 100 }, 'shine')}
          onEnd={endMerge}
        />
        {m.id !== 'flat' && (
          <>
            {m.id !== 'gradient' && m.id !== 'glow' && !isLogoLook(m.id) && (
              <Slider label="Pattern size, ×" value={paint.scale} min={0.3} max={4} step={0.1} onChange={(scale) => set({ scale }, 'scale')} onEnd={endMerge} />
            )}
            <Slider label="Turn" unit="°" value={paint.angle} min={-180} max={180} step={5} onChange={(angle) => set({ angle }, 'angle')} onEnd={endMerge} />
          </>
        )}
      </Section>
    </>
  );
}

export function LightSection() {
  const doc = useDoc(),
    light = doc.light ?? defaultLight(doc.width, doc.height);
  return (
    <Section title="Light">
      <Switch
        label="Shade with a light"
        hint="Drag the sun on the canvas to move it"
        checked={light.on}
        onChange={(on) => setLight({ on }, on ? 'Light on' : 'Light off', '')}
      />
      {light.on && (
        <>
          <Segments
            label="Kind of shading"
            value={light.look}
            onChange={(look) => {
              setLight({ look }, 'Kind of shading');
              endMerge();
            }}
            options={[
              { value: 'soft', label: 'Soft' },
              { value: 'comic', label: 'Comic', hint: 'Hard-edged light and shadow, like a cartoon' },
            ]}
          />
          <Slider
            label="Strength"
            value={light.strength * 100}
            onChange={(v) => setLight({ strength: v / 100 }, 'Light strength', 'light-strength')}
            onEnd={endMerge}
          />
        </>
      )}
    </Section>
  );
}

export function ColourPanel() {
  const doc = useDoc(),
    { tools } = useEditor();
  useEditor((s) => s.selection);
  const filled = colourLayer(doc)?.objects.length ?? 0,
    pieces = tools.pour ? [] : pickedPieces(),
    picked = tools.pour ? undefined : selectedObjects().find((o) => o.fill),
    gap = gapFor(doc);
  return (
    <Panel
      name="Colour"
      footer={
        <button className="btn primary wide" onClick={() => void pourAll()}>
          <PaintBucket size={14} />
          Fill every empty area
        </button>
      }
    >
      <Section title="Colour the whole logo">
        <ThemeCards />
        <p className="note">One tap colours every closed area. Then change any part by itself.</p>
      </Section>
      <Section title="Bucket">
        <Segments
          label="Tapping an area"
          value={tools.pour ? 'pour' : 'take'}
          onChange={(v) => setPour(v === 'pour')}
          options={[
            { value: 'pour', label: 'Fill' },
            { value: 'take', label: 'Change', hint: 'Tap an area that has colour, then change it here' },
          ]}
        />
        <p className="note">
          {tools.pour
            ? 'Choose a look and colours, then tap inside your lines.'
            : picked
              ? pieces.length
                ? 'Pick a new colour. Its lighter and darker shades follow.'
                : 'Everything you set here now changes this area.'
              : 'Tap an area that has colour to change it.'}
        </p>
        {picked && (
          <button className="btn" onClick={deleteSelected}>
            Take this colour out
          </button>
        )}
      </Section>
      {pieces.length > 0 && (
        <Section title={piecesName(pieces)}>
          <ReachChoice />
          <PieceColor />
        </Section>
      )}
      {(tools.pour || (picked && !pieces.length)) && <PaintControls paint={paintOf(picked) ?? tools.paint} set={setPaint} />}
      <LightSection />
      <Section title="Gaps in the lines" open={false}>
        <Slider
          label="Close gaps up to, px"
          hint="Colour stops at a gap in a line that is no wider than this"
          value={gap}
          min={0}
          max={Math.round(Math.max(doc.width, doc.height) / 12)}
          onChange={(v) => setTools({ gap: v })}
        />
        <p className="note">Raise it if colour runs out of an area. Lower it if a small area cannot be filled on its own.</p>
      </Section>
      {filled > 0 && (
        <Section title="All the colour" open={false}>
          <button className="btn" onClick={clearColour}>
            Clear all colour
          </button>
        </Section>
      )}
    </Panel>
  );
}

/** The lamp on the canvas: drag it, or move it with the arrow keys. */
export function Lamp() {
  const v = useViewport(),
    doc = useDoc(),
    host = useRef<HTMLButtonElement>(null);
  const light = doc.light;
  if (!light?.on) return null;
  const at = toScreen(v, light),
    // It can stand far outside the page; its handle stays within reach.
    x = Math.min(v.width - 22, Math.max(22, at.x)),
    y = Math.min(v.height - 22, Math.max(22, at.y));
  return (
    <button
      ref={host}
      type="button"
      className="lamp"
      style={{ left: x, top: y }}
      aria-label="Light. Drag it, or use the arrow keys to move it."
      data-testid="lamp"
      onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
      onPointerMove={(e) => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
        const r = host.current!.parentElement!.getBoundingClientRect(),
          p = toCanvas(v, { x: e.clientX - r.left, y: e.clientY - r.top });
        setLight({ x: p.x, y: p.y });
      }}
      onPointerUp={endMerge}
      onPointerCancel={endMerge}
      onKeyDown={(e) => {
        const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
        if (!d) return;
        e.preventDefault();
        const step = (e.shiftKey ? 80 : 20) / v.zoom;
        setLight({ x: light.x + d[0]! * step, y: light.y + d[1]! * step });
      }}
    >
      <Sun size={20} aria-hidden />
    </button>
  );
}
