import { useEffect, useRef, useState } from 'react';
import { MoveHorizontal, X } from 'lucide-react';
import type { Point, Quad } from '@truestroke/core';
import { fullQuad, isConvexQuad } from '@truestroke/core';
import { assetBitmap } from '../state/assets';
import type { SourceName } from '../state/editor';
import { setView, useDoc, useEditor } from '../state/editor';
import { useEasy } from '../state/easy';
import { setGeometry } from '../state/workflow';
import { CanvasController, surface } from '../canvas/controller';
import { MOVED_SCALE } from '../canvas/render';
import { toCanvas, toScreen, useViewport } from '../canvas/viewport';
import { IconButton, Segments } from '../ui/kit';
import { Lamp } from './colour';

export function Stage() {
  const host = useRef<HTMLCanvasElement>(null);
  const { stage, view, busy, preview, tool } = useEditor();
  const doc = useDoc();
  useEffect(() => {
    const c = new CanvasController(host.current!);
    surface.current = c;
    return () => {
      c.destroy();
      surface.current = null;
    };
  }, []);
  const easy = useEasy();
  const label = `Drawing canvas, ${doc.width} by ${doc.height} pixels. ${stage === 'draw' ? 'Use the tools to draw; keyboard shortcuts are listed under Help.' : ''}`;
  return (
    <main className="stage" id="stage">
      <canvas ref={host} tabIndex={0} role="img" aria-label={label} data-testid="canvas" />
      {stage === 'scan' && doc.scan && view.scanView === 'photo' && <Corners />}
      {stage === 'draw' && tool === 'fill' && view.compare === 'off' && !easy && <Lamp />}
      {view.compare !== 'off' && doc.scan && stage !== 'scan' && <Compare />}
      {!busy && stage === 'scan' && doc.scan && view.scanView === 'page' && !preview && (
        <div className="busy" role="status">
          <span>Straightening the page</span>
          <progress aria-label="Progress" />
        </div>
      )}
      {busy && (
        <div className="busy" role="status">
          <span>{busy.label}</span>
          {busy.cancel && (
            <button className="btn quiet" onClick={busy.cancel}>
              Stop
            </button>
          )}
          <progress max={1} value={busy.fraction} aria-label="Progress" />
        </div>
      )}
    </main>
  );
}

const NAMES = ['Top left', 'Top right', 'Bottom right', 'Bottom left'];
function Corners() {
  const v = useViewport(),
    scan = useDoc().scan!,
    box = useRef<HTMLDivElement>(null);
  const W = scan.originalWidth,
    H = scan.originalHeight,
    stored = scan.geometry.quad ?? fullQuad(W, H);
  const [live, setLive] = useState<{ quad: Quad; i: number } | null>(null);
  const quad = live?.quad ?? stored,
    pts = quad.map((p) => toScreen(v, p));
  const moved = (i: number, p: Point): Quad | null => {
    const q = quad.map((c, k) => (k === i ? { x: Math.min(W, Math.max(0, p.x)), y: Math.min(H, Math.max(0, p.y)) } : c)) as Quad;
    return isConvexQuad(q) ? q : null;
  };
  const shape = pts.map((p) => `${p.x},${p.y}`).join(' '),
    a = toScreen(v, { x: 0, y: 0 }),
    b = toScreen(v, { x: W, y: H });
  return (
    <div ref={box} role="group" aria-label="Page corners">
      <svg className="page-outline" aria-hidden>
        <path d={`M${a.x} ${a.y}H${b.x}V${b.y}H${a.x}ZM${pts.map((p) => `${p.x} ${p.y}`).join('L')}Z`} />
        <polygon points={shape} />
        <polygon points={shape} />
      </svg>
      {pts.map((p, i) => (
        <button
          key={i}
          type="button"
          className="corner"
          style={{ left: p.x, top: p.y }}
          aria-label={`${NAMES[i]} corner of the page. Use the arrow keys to move it.`}
          data-testid={`corner-${i}`}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            setLive({ quad, i });
          }}
          onPointerMove={(e) => {
            if (!live) return;
            const r = box.current!.parentElement!.getBoundingClientRect(),
              q = moved(i, toCanvas(v, { x: e.clientX - r.left, y: e.clientY - r.top }));
            if (q) setLive({ quad: q, i });
          }}
          onPointerUp={() => {
            if (live && live.quad !== stored) setGeometry({ quad: live.quad });
            setLive(null);
          }}
          onPointerCancel={() => setLive(null)}
          onKeyDown={(e) => {
            const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
            if (!d) return;
            e.preventDefault();
            const k = (e.shiftKey ? 20 : 4) / v.zoom / 2,
              c = quad[i]!,
              q = moved(i, { x: c.x + d[0]! * k, y: c.y + d[1]! * k });
            if (q) setGeometry({ quad: q }, 'Adjust page corners', `corner:${i}`);
          }}
        />
      ))}
      {live && <Loupe at={quad[live.i]!} screen={pts[live.i]!} zoom={Math.max(v.zoom * 4, 1.2)} asset={scan.originalAsset} size={[W, H]} quad={quad} />}
    </div>
  );
}

/** Magnifier beside the finger or cursor while a corner is dragged. */
function Loupe({ at, screen, zoom, asset, size, quad }: { at: Point; screen: Point; zoom: number; asset: string; size: [number, number]; quad: Quad }) {
  const ref = useRef<HTMLCanvasElement>(null),
    D = 132,
    width = useViewport((v) => v.width);
  useEffect(() => {
    const c = ref.current!.getContext('2d')!,
      img = assetBitmap(asset);
    c.setTransform(2, 0, 0, 2, 0, 0);
    c.clearRect(0, 0, D, D);
    c.save();
    c.translate(D / 2, D / 2);
    c.scale(zoom, zoom);
    c.translate(-at.x, -at.y);
    if (img) c.drawImage(img, 0, 0, size[0], size[1]);
    c.beginPath();
    quad.forEach((p, i) => (i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y)));
    c.closePath();
    c.lineWidth = 2 / zoom;
    c.strokeStyle = '#1f86ad';
    c.stroke();
    c.restore();
  });
  return (
    <canvas
      ref={ref}
      width={D * 2}
      height={D * 2}
      className="loupe"
      style={{ left: screen.x + (screen.x > width / 2 ? -D - 26 : 26), top: Math.max(8, screen.y - D - 18) }}
      aria-hidden
    />
  );
}

const SOURCES: { value: SourceName; label: string }[] = [
  { value: 'original', label: 'Original photo' },
  { value: 'prepared', label: 'Prepared scan' },
  { value: 'extracted', label: 'Extracted lines' },
  { value: 'refined', label: 'Refined drawing' },
  { value: 'finished', label: 'Finished picture' },
];
const nameOf = (s: SourceName) => SOURCES.find((q) => q.value === s)!.label;

function Compare() {
  const view = useEditor((s) => s.view),
    width = useViewport((v) => v.width),
    scan = useDoc().scan!;
  const pick = (side: 'left' | 'right') => (
    <select
      className="select"
      aria-label={side === 'left' ? 'Left side' : 'Right side'}
      value={view[side]}
      onChange={(e) => setView({ [side]: e.target.value as SourceName })}
    >
      {SOURCES.map((s) => (
        <option key={s.value} value={s.value}>
          {s.label}
        </option>
      ))}
    </select>
  );
  const drag = (e: React.PointerEvent) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const b = e.currentTarget.closest('.stage')!.getBoundingClientRect();
    setView({ split: Math.min(0.98, Math.max(0.02, (e.clientX - b.left) / b.width)) });
  };
  return (
    <>
      {view.compare === 'slider' && (
        <div className="split" style={{ left: `${view.split * 100}%` }}>
          <button
            type="button"
            role="slider"
            aria-label="Comparison divider"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(view.split * 100)}
            aria-valuetext={`${Math.round(view.split * 100)}% ${nameOf(view.left)}`}
            onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
            onPointerMove={drag}
            onKeyDown={(e) => {
              const d = { ArrowLeft: -0.02, ArrowRight: 0.02 }[e.key];
              if (d) {
                e.preventDefault();
                e.stopPropagation();
                setView({ split: Math.min(0.98, Math.max(0.02, view.split + d)) });
              }
            }}
          >
            <MoveHorizontal size={18} />
          </button>
        </div>
      )}
      {view.compare !== 'moved' && (
        <>
          <span className="side-name" style={{ left: 12 }}>
            {nameOf(view.left)}
          </span>
          <span className="side-name" style={view.compare === 'side' ? { left: width / 2 + 12 } : { right: 12 }}>
            {nameOf(view.right)}
          </span>
        </>
      )}
      {view.compare === 'moved' && (
        <div className="legend">
          <span>How far each line moved</span>
          <i aria-hidden>
            {MOVED_SCALE.map((c) => (
              <span key={c} style={{ background: c }} />
            ))}
          </i>
          <small className="num">
            <span>0 px</span>
            <span>{(scan.metrics?.maxDisplacement ?? 0).toFixed(1)} px</span>
          </small>
        </div>
      )}
      <div className="stage-tab" role="toolbar" aria-label="Compare">
        <Segments
          label="Comparison"
          value={view.compare}
          onChange={(compare) => {
            setView({ compare });
            if (compare === 'side' || view.compare === 'side') surface.current?.fit();
          }}
          options={[
            { value: 'slider', label: 'Slider' },
            { value: 'side', label: 'Side by side' },
            { value: 'moved', label: 'Movement', hint: 'Colours each line by how far correction moved it' },
          ]}
        />
        {view.compare !== 'moved' && (
          <>
            <span className="hide-phone" style={{ display: 'contents' }}>
              {pick('left')}
            </span>
            {pick('right')}
          </>
        )}
        <IconButton
          label="Close comparison"
          keys="Escape"
          onClick={() => {
            const side = view.compare === 'side';
            setView({ compare: 'off' });
            if (side) surface.current?.fit();
          }}
        >
          <X size={16} />
        </IconButton>
      </div>
    </>
  );
}
