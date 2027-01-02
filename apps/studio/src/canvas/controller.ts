import type { InputPoint, Matrix, Path, Point, Rect, VectorLayer, VectorObject } from '@truestroke/core';
import {
  byHand,
  createObject,
  distanceToObject,
  ellipsePath,
  eraseFromStroke,
  findLayer,
  flatOf,
  hitTest,
  inLasso,
  inRect,
  insertNode,
  linePath,
  node,
  pathFromInput,
  pickableObjects,
  rectPath,
  removeNode,
  rotation,
  scaling,
  transformObject,
  translation,
  updateObjects,
  createId,
} from '@truestroke/core';
import { useApp } from '../state/app';
import { onAssetReady } from '../state/assets';
import { areas, pourAt, takeAt } from '../state/colour';
import { easyOn } from '../state/easy';
import { pickPieces, pickedPieces, wholePieces, withPieces } from '../state/pieces';
import { keepColours, tapArea } from '../state/look';
import { addText } from '../state/text';
import type { NodeRef, Tool } from '../state/editor';
import { addStroke, change, currentDoc, drawingLayer, select, selectedObjects, setTool, setTools, useEditor } from '../state/editor';
import { onPainted } from './paints';
import type { Overlay } from './render';
import { FRAME, HANDLES, readColors, render, ROTATE_GAP, sceneSize, selectionBox, showHandle } from './render';
import { MAX_ZOOM, MIN_ZOOM, toCanvas, useViewport } from './viewport';

const ed = useEditor.getState,
  setEd = useEditor.setState;

type Drag =
  | { kind: 'pan'; x: number; y: number; vx: number; vy: number }
  | { kind: 'draw'; tool: 'pencil' | 'pen' | 'brush'; points: InputPoint[] }
  | { kind: 'erase'; trail: Point[]; raster: boolean }
  | { kind: 'form'; tool: 'line' | 'rect' | 'ellipse'; from: Point }
  | { kind: 'marquee'; from: Point; add: boolean }
  | { kind: 'lasso'; points: Point[]; add: boolean }
  | { kind: 'transform'; base: VectorObject[]; from: Point; box: Rect; mode: 'move' | 'rotate' | { fx: number; fy: number }; moved: boolean }
  | { kind: 'node'; object: VectorObject; ref: NodeRef; part: 'point' | 'in' | 'out'; from: Point; refs: NodeRef[]; moved: boolean }
  | { kind: 'path'; index: number }
  | { kind: 'zoom'; from: Point }
  | { kind: 'pour'; at: Point; p: Point }
  | { kind: 'type'; p: Point };

const CURSOR: Record<Tool, string> = {
  select: 'default',
  lasso: 'crosshair',
  node: 'default',
  pencil: 'crosshair',
  pen: 'crosshair',
  brush: 'none',
  eraser: 'none',
  path: 'crosshair',
  line: 'crosshair',
  rect: 'crosshair',
  ellipse: 'crosshair',
  picker: 'crosshair',
  fill: 'crosshair',
  text: 'text',
  hand: 'grab',
  zoom: 'zoom-in',
};

/** Owns the drawing surface: pan and zoom, pointer input for every tool, and repainting. */
export class CanvasController {
  private ctx: CanvasRenderingContext2D;
  private dpr = 1;
  private frame = 0;
  private drag: Drag | null = null;
  private pointers = new Map<number, Point>();
  private pinch: { d: number; c: Point } | null = null;
  private overlay: Overlay = { marquee: null, lasso: null, draft: null, brush: null, rotating: 0 };
  private space = false;
  private pathNodes: ReturnType<typeof node>[] = [];
  private stops: (() => void)[] = [];
  private sceneKey = '';
  private penSeen = false;
  /** Where the last fit left the view. While it is still there, a new size fits again. */
  private fitted: { zoom: number; x: number; y: number } | null = null;

  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d', { alpha: false })!;
    const on = <K extends keyof HTMLElementEventMap>(t: K, f: (e: HTMLElementEventMap[K]) => void, o?: AddEventListenerOptions) => {
      canvas.addEventListener(t, f as EventListener, o);
      this.stops.push(() => canvas.removeEventListener(t, f as EventListener));
    };
    on('pointerdown', this.down);
    on('pointermove', this.move);
    on('pointerup', this.up);
    on('pointercancel', this.cancelPointer);
    on('pointerleave', () => {
      if (!this.drag) {
        this.overlay.brush = null;
        this.paint();
      }
    });
    on('wheel', this.wheel, { passive: false });
    on('dblclick', this.double);
    on('contextmenu', (e) => e.preventDefault());
    const theme = () => {
      readColors();
      this.paint();
    };
    addEventListener('truestroke-theme', theme);
    const size = new ResizeObserver(() => this.resize());
    size.observe(canvas.parentElement!);
    this.stops.push(
      useEditor.subscribe((s, b) => {
        if (s.history !== b.history || s.stage !== b.stage || s.view.scanView !== b.view.scanView || s.preview !== b.preview) this.sceneChanged();
        if (s.tool !== b.tool) {
          if (b.tool === 'path') this.finishPath(false);
          this.overlay.brush = null;
          this.cursor();
          // Look for the areas now, so that the first tap answers at once.
          if (s.tool === 'fill' && s.history) void areas(s.history.present).map;
        }
        this.paint();
      }),
      onAssetReady(this.paint),
      () => size.disconnect(),
      () => removeEventListener('truestroke-theme', theme),
    );
    onPainted(this.paint);
    readColors();
    this.resize();
    this.cursor();
  }

  destroy(): void {
    cancelAnimationFrame(this.frame);
    this.stops.forEach((f) => f());
  }

  paint = (): void => {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      render(this.ctx, useViewport.getState(), this.dpr, this.overlay);
    });
  };

  private resize(): void {
    const box = this.canvas.parentElement!.getBoundingClientRect();
    if (!box.width || !box.height) return;
    const v = useViewport.getState(),
      first = !v.width || !this.sceneKey,
      f = this.fitted,
      untouched = !!f && v.zoom === f.zoom && v.x === f.x && v.y === f.y;
    this.dpr = Math.min(3, devicePixelRatio || 1);
    this.canvas.width = Math.round(box.width * this.dpr);
    this.canvas.height = Math.round(box.height * this.dpr);
    this.canvas.style.width = `${box.width}px`;
    this.canvas.style.height = `${box.height}px`;
    // Keep the centre of attention in the centre when panels open or the device turns.
    useViewport.setState({ width: box.width, height: box.height, x: v.x + (box.width - v.width) / 2, y: v.y + (box.height - v.height) / 2 });
    if (first) this.sceneChanged(true);
    else if (untouched) this.fit();
    this.paint();
  }

  private sceneChanged(force = false): void {
    if (!ed().history) return;
    const s = sceneSize(),
      key = `${s.kind}:${ed().history!.present.id}:${(s.width / s.height).toFixed(2)}`;
    if (key !== this.sceneKey || force) {
      this.sceneKey = key;
      this.fit();
    }
  }

  // ---- View -----------------------------------------------------------------------------------

  fit = (region?: Rect | null): void => {
    const v = useViewport.getState();
    if (!v.width || !ed().history) return;
    const s = sceneSize(),
      r = region ?? { x: 0, y: 0, width: s.width, height: s.height };
    const side = ed().view.compare === 'side' ? 0.5 : 1,
      pad = region ? 90 : v.width < 700 ? 16 : 36;
    const zoom = Math.min(
      MAX_ZOOM,
      Math.max(MIN_ZOOM, Math.min((v.width * side - pad * 2) / Math.max(r.width, 1), (v.height - pad * 2) / Math.max(r.height, 1))),
    );
    const at = { zoom, x: v.width / 2 - (r.x + r.width / 2) * zoom, y: v.height / 2 - (r.y + r.height / 2) * zoom };
    this.fitted = region ? null : at;
    useViewport.setState(at);
    this.paint();
  };
  fitSelection = (): void => this.fit(selectionBox());
  zoomTo = (zoom: number, at?: Point): void => {
    const v = useViewport.getState(),
      c = at ?? { x: v.width / 2, y: v.height / 2 },
      z = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom)),
      p = toCanvas(v, c);
    useViewport.setState({ zoom: z, x: c.x - p.x * z, y: c.y - p.y * z });
    this.paint();
  };
  zoomBy = (k: number, at?: Point): void => this.zoomTo(useViewport.getState().zoom * k, at);
  setSpace(on: boolean): void {
    if (this.space !== on) {
      this.space = on;
      this.cursor();
    }
  }

  private wheel = (e: WheelEvent): void => {
    e.preventDefault();
    const unit = e.deltaMode === 1 ? 16 : 1,
      at = this.local(e);
    // Trackpads send ctrl+wheel for pinch and small two-axis steps for scrolling.
    const mouse = !e.ctrlKey && !e.metaKey && e.deltaX === 0 && (e.deltaMode === 1 || Math.abs(e.deltaY) >= 80);
    if (e.ctrlKey || e.metaKey || (mouse && !e.shiftKey)) {
      this.zoomBy(Math.exp(-e.deltaY * unit * (e.ctrlKey && !mouse ? 0.01 : 0.0016)), at);
      return;
    }
    const v = useViewport.getState();
    useViewport.setState({ x: v.x - (e.shiftKey ? e.deltaY : e.deltaX) * unit, y: v.y - (e.shiftKey ? 0 : e.deltaY) * unit });
    this.paint();
  };

  private local(e: { clientX: number; clientY: number }): Point {
    const b = this.canvas.getBoundingClientRect();
    return { x: e.clientX - b.left, y: e.clientY - b.top };
  }
  private cursor(): void {
    const t = ed().tool;
    this.canvas.style.cursor = this.space ? 'grab' : ed().stage === 'scan' ? 'grab' : CURSOR[t];
  }

  /** The tool in effect: outside the Draw step, and during a comparison, the canvas only moves. */
  private tool(e?: PointerEvent): Tool {
    const s = ed();
    if (this.space || e?.button === 1 || s.view.compare !== 'off') return 'hand';
    if (s.stage !== 'draw') return 'hand';
    // A tap is never a stroke by accident, so the bucket takes fingers whatever the setting; dragging moves the canvas.
    if (s.tool === 'fill' || s.tool === 'text') return s.tool;
    if (e?.pointerType === 'touch' && (this.penSeen || !useApp.getState().settings.fingerDraws)) return 'hand';
    return s.tool;
  }

  // ---- Pointer input ----------------------------------------------------------------------------

  private down = (e: PointerEvent): void => {
    if (e.button === 2) return;
    this.canvas.focus({ preventScroll: true });
    if (e.pointerType === 'pen') this.penSeen = true;
    const at = this.local(e);
    this.pointers.set(e.pointerId, at);
    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch {
      /* The pointer has already gone. */
    }
    if (e.pointerType === 'touch' && this.pointers.size === 2) {
      this.abort();
      const [a, b] = [...this.pointers.values()] as [Point, Point];
      this.pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), c: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
      return;
    }
    if (this.pointers.size > 1) return;
    const v = useViewport.getState(),
      p = toCanvas(v, at),
      tool = this.tool(e),
      s = ed();
    if (tool === 'hand') {
      this.drag = { kind: 'pan', x: at.x, y: at.y, vx: v.x, vy: v.y };
      this.canvas.style.cursor = 'grabbing';
      return;
    }
    if (tool === 'zoom') {
      this.drag = { kind: 'zoom', from: p };
      return;
    }
    if (tool === 'pencil' || tool === 'pen' || tool === 'brush') {
      this.drag = { kind: 'draw', tool, points: [this.input(e, p)] };
      this.updateDraft();
      return;
    }
    if (tool === 'eraser') {
      const l = drawingLayer(currentDoc()!).layer;
      this.drag = { kind: 'erase', trail: [p], raster: findLayer(currentDoc()!, currentDoc()!.activeLayer)?.type === 'raster' && l.type === 'raster' };
      this.eraseStep();
      return;
    }
    if (tool === 'line' || tool === 'rect' || tool === 'ellipse') {
      this.drag = { kind: 'form', tool, from: p };
      return;
    }
    if (tool === 'fill') {
      // In the easy view a picked letter is moved by dragging it, and sized by its handles.
      if (movesPicked() && (this.handleAt(at) || s.selection.has(this.hit(p)?.id ?? ''))) {
        this.selectDown(p, at, e, s.selection);
        if (this.drag) return;
      }
      this.drag = { kind: 'pour', at, p };
      return;
    }
    if (tool === 'text') {
      this.drag = { kind: 'type', p };
      return;
    }
    if (tool === 'picker') {
      this.pick(at);
      return;
    }
    if (tool === 'path') {
      this.pathDown(p);
      return;
    }
    if (tool === 'lasso') {
      this.drag = { kind: 'lasso', points: [p], add: e.shiftKey };
      return;
    }
    if (tool === 'node') {
      this.nodeDown(p, at, e);
      return;
    }
    this.selectDown(p, at, e, s.selection);
  };

  private move = (e: PointerEvent): void => {
    const at = this.local(e),
      v = useViewport.getState();
    if (this.pointers.has(e.pointerId)) this.pointers.set(e.pointerId, at);
    if (this.pinch && this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()] as [Point, Point],
        d = Math.hypot(a.x - b.x, a.y - b.y),
        c = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const p = toCanvas(v, this.pinch.c),
        zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, (v.zoom * d) / (this.pinch.d || 1)));
      useViewport.setState({ zoom, x: c.x - p.x * zoom, y: c.y - p.y * zoom });
      this.pinch = { d, c };
      this.paint();
      return;
    }
    const p = toCanvas(v, at),
      s = ed();
    const ring = s.stage === 'draw' && !this.space && s.view.compare === 'off' && (s.tool === 'eraser' || s.tool === 'brush') && e.pointerType !== 'touch';
    this.overlay.brush = ring ? { ...at, r: (s.tool === 'eraser' ? s.tools.eraser : s.tools.brush) / 2 } : null;
    const g = this.drag;
    if (!g) {
      if (ring || this.pathNodes.length) {
        if (this.pathNodes.length) this.updatePathDraft(p);
        this.paint();
      } else if (s.stage === 'draw' && !this.space) this.hover(at);
      return;
    }
    switch (g.kind) {
      case 'pour':
        if (Math.hypot(at.x - g.at.x, at.y - g.at.y) < (e.pointerType === 'touch' ? 12 : 6)) return;
        this.drag = { kind: 'pan', x: at.x, y: at.y, vx: v.x, vy: v.y };
        this.canvas.style.cursor = 'grabbing';
        break;
      case 'pan':
        useViewport.setState({ x: g.vx + at.x - g.x, y: g.vy + at.y - g.y });
        break;
      case 'draw': {
        const list = e.getCoalescedEvents?.() ?? [];
        for (const q of list.length ? list : [e]) g.points.push(this.input(q, toCanvas(v, this.local(q))));
        this.updateDraft();
        break;
      }
      case 'erase':
        g.trail.push(p);
        this.eraseStep();
        break;
      case 'form':
        this.overlay.draft = this.formObject(g.tool, g.from, p, e);
        break;
      case 'marquee':
        this.overlay.marquee = rectOf(g.from, p);
        break;
      case 'lasso':
        g.points.push(p);
        this.overlay.lasso = g.points;
        break;
      case 'transform':
        this.transformStep(g, p, e);
        break;
      case 'node':
        this.nodeStep(g, p, e);
        break;
      case 'path': {
        const n = this.pathNodes[g.index]!;
        n.outX = p.x - n.x;
        n.outY = p.y - n.y;
        n.inX = -n.outX;
        n.inY = -n.outY;
        n.corner = false;
        this.updatePathDraft(null);
        break;
      }
      case 'zoom':
        this.overlay.marquee = rectOf(g.from, p);
        break;
    }
    this.paint();
  };

  private up = (e: PointerEvent): void => {
    this.pointers.delete(e.pointerId);
    if (this.pinch) {
      if (this.pointers.size < 2) this.pinch = null;
      return;
    }
    const g = this.drag;
    this.drag = null;
    if (!g) return;
    const s = ed(),
      v = useViewport.getState();
    switch (g.kind) {
      case 'pour':
        if (easyOn()) void tapArea(g.p);
        else {
          keepColours();
          if (s.tools.pour) void pourAt(g.p);
          else takeAt(g.p);
        }
        break;
      case 'type': {
        const o = this.hit(g.p);
        if (o?.text) {
          setEd({ tool: 'select' });
          select([o.id]);
          setEd({ typing: o.id });
        } else void addText(g.p);
        break;
      }
      case 'pan':
        this.cursor();
        break;
      case 'draw':
        if (this.overlay.draft)
          addStroke({ ...this.overlay.draft, id: createId('s') }, { pencil: 'Pencil stroke', pen: 'Pen stroke', brush: 'Brush stroke' }[g.tool]);
        break;
      case 'erase':
        this.eraseDone(g);
        break;
      case 'form':
        if (this.overlay.draft) addStroke(this.overlay.draft, { line: 'Line', rect: 'Rectangle', ellipse: 'Ellipse' }[g.tool]);
        break;
      case 'marquee':
      case 'lasso': {
        const all = pickableObjects(currentDoc()!);
        const hit = g.kind === 'lasso' ? inLasso(all, g.points) : this.overlay.marquee ? inRect(all, this.overlay.marquee) : [];
        select([...(g.add ? s.selection : []), ...wholePieces(currentDoc()!, hit)]);
        // A tap on a marked place asks what should go there.
        if (g.kind === 'marquee' && !this.overlay.marquee) {
          const spot = s.view.guides ? spotAt(g.from) : -1;
          if (spot >= 0) {
            setEd({ spot });
            useApp.getState().set({ dialog: 'place' });
          }
        }
        if (g.kind === 'lasso' && hit.length) setEd({ tool: 'select' });
        break;
      }
      case 'transform':
        if (g.moved && s.live) this.commitLive(g.mode === 'move' ? 'Move' : g.mode === 'rotate' ? 'Rotate' : 'Scale');
        else if (!g.moved && g.mode === 'move') {
          // A tap on one of several picked pieces takes that one up alone.
          const d = currentDoc()!,
            o = this.hit(g.from);
          if (o?.group && withPieces(d, o).length < s.selection.size) pickPieces(d, o);
        }
        break;
      case 'node':
        if (g.moved && s.live) this.commitLive(g.part === 'point' ? 'Move point' : 'Bend curve', true);
        break;
      case 'path':
        break;
      case 'zoom': {
        const m = this.overlay.marquee;
        if (m && m.width * v.zoom > 8 && m.height * v.zoom > 8) this.fit(m);
        else this.zoomBy(e.altKey ? 1 / 1.6 : 1.6, this.local(e));
        break;
      }
    }
    Object.assign(this.overlay, { marquee: null, lasso: null, ...(g.kind === 'path' ? {} : { draft: null }) });
    this.paint();
  };

  private cancelPointer = (e: PointerEvent): void => {
    this.pointers.delete(e.pointerId);
    if (this.pointers.size < 2) this.pinch = null;
    this.abort();
  };
  /** Drops an unfinished gesture without leaving a mark. */
  abort(): void {
    this.drag = null;
    Object.assign(this.overlay, { marquee: null, lasso: null, draft: null });
    if (ed().live) setEd({ live: null });
    this.cursor();
    this.paint();
  }

  private commitLive(label: string, points = false): void {
    const live = ed().live!;
    change(label, (d) => updateObjects(d, new Set(live.keys()), (o) => (points ? byHand(live.get(o.id)!) : { ...live.get(o.id)!, edited: true })));
    setEd({ live: null });
  }

  // ---- Drawing ----------------------------------------------------------------------------------

  private input(e: PointerEvent, p: Point): InputPoint {
    return { ...p, pressure: e.pointerType === 'pen' ? e.pressure : e.pointerType === 'touch' && e.pressure > 0 && e.pressure < 1 ? e.pressure : 0.5 };
  }

  private updateDraft(): void {
    const g = this.drag;
    if (g?.kind !== 'draw') return;
    const { tools } = ed(),
      zoom = useViewport.getState().zoom,
      size = tools[g.tool];
    const soft = g.points.length > 4 && !g.points.some((p) => p.pressure !== 0.5);
    const width = (p: InputPoint, t: number) => {
      if (g.tool === 'pen') return size;
      if (g.tool === 'pencil') return size * (0.7 + 0.6 * p.pressure);
      // A mouse has no pressure, so the brush tapers at both ends instead.
      const k = soft ? Math.min(1, 0.25 + Math.min(t, 1 - t) * 5) : 0.12 + 1.25 * p.pressure;
      return Math.max(0.4, size * k);
    };
    const path = pathFromInput(g.points, width, tools.steady / 100, Math.max(0.25, 1.1 / zoom));
    this.overlay.draft = createObject({
      kind: 'stroke',
      paths: [path],
      color: tools.color,
      opacity: g.tool === 'pencil' ? tools.opacity * 0.85 : tools.opacity,
      origin: g.tool,
    });
  }

  private formObject(tool: 'line' | 'rect' | 'ellipse', a: Point, to: Point, e: PointerEvent): VectorObject | null {
    let b = to;
    if (e.shiftKey) {
      if (tool === 'line') {
        const r = Math.hypot(b.x - a.x, b.y - a.y),
          q = (Math.round(Math.atan2(b.y - a.y, b.x - a.x) / (Math.PI / 12)) * Math.PI) / 12;
        b = { x: a.x + Math.cos(q) * r, y: a.y + Math.sin(q) * r };
      } else {
        const m = Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y));
        b = { x: a.x + Math.sign(b.x - a.x || 1) * m, y: a.y + Math.sign(b.y - a.y || 1) * m };
      }
    }
    if (Math.hypot(b.x - a.x, b.y - a.y) * useViewport.getState().zoom < 3) return null;
    const { tools } = ed(),
      w = tools.pen;
    const path =
      tool === 'line'
        ? linePath(a, b, w)
        : tool === 'rect'
          ? rectPath(a, b, w)
          : ellipsePath((a.x + b.x) / 2, (a.y + b.y) / 2, Math.abs(b.x - a.x) / 2, Math.abs(b.y - a.y) / 2, w);
    return createObject({ kind: 'stroke', paths: [path], color: tools.color, opacity: tools.opacity, origin: 'shape' });
  }

  private eraseStep(): void {
    const g = this.drag;
    if (g?.kind !== 'erase') return;
    const r = ed().tools.eraser / 2;
    if (g.raster) {
      const path = pathFromInput(
        g.trail.map((p) => ({ ...p, pressure: 0.5 })),
        () => r * 2,
        0,
        Math.max(0.5, r / 8),
      );
      this.overlay.draft = createObject({ kind: 'stroke', paths: [path], color: '#ffffff', erase: true, origin: 'brush' });
      return;
    }
    // Show the cut live, working from the latest bit of the trail only.
    const s = ed(),
      live = new Map(s.live ?? []),
      trail = g.trail.slice(-2),
      onColour = findLayer(currentDoc()!, currentDoc()!.activeLayer)?.role === 'colour';
    let hit = false;
    for (const o of pickableObjects(currentDoc()!)) {
      // Rubbing out a line leaves the colour under it.
      if (o.locked || !o.visible || (o.fill && !onColour)) continue;
      const now = live.get(o.id) ?? o;
      if (!now.paths.length || (!trail.some((p) => distanceToObject(now, p) <= r + 1) && trail.length < 2)) continue;
      const cut = o.kind === 'shape' ? (trail.some((p) => distanceToObject(now, p) <= r) ? [] : null) : eraseFromStroke(now, trail, r);
      if (cut) {
        live.set(o.id, { ...now, paths: cut });
        hit = true;
      }
    }
    if (hit) setEd({ live });
  }

  private eraseDone(g: Extract<Drag, { kind: 'erase' }>): void {
    if (g.raster) {
      if (this.overlay.draft) addStroke({ ...this.overlay.draft, id: createId('s') }, 'Erase on image');
      return;
    }
    const live = ed().live;
    if (!live) return;
    change('Erase', (d) =>
      updateObjects(d, new Set(live.keys()), (o) => {
        const rest = live.get(o.id)!.paths;
        if (!rest.length) return null;
        // Each remaining piece becomes a stroke of its own; the traced original no longer matches it.
        const { raw: _raw, ...base } = o;
        return rest.map((p, i) => ({ ...base, id: i ? createId('s') : o.id, paths: [p], edited: true }));
      }),
    );
    setEd({ live: null });
  }

  private pick(at: Point): void {
    const p = this.ctx.getImageData(Math.round(at.x * this.dpr), Math.round(at.y * this.dpr), 1, 1).data;
    const color = `#${[p[0]!, p[1]!, p[2]!].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
    setTools({ color });
    useApp.getState().toast(`Picked ${color}.`);
  }

  // ---- Curve tool -------------------------------------------------------------------------------

  private pathDown(p: Point): void {
    const zoom = useViewport.getState().zoom,
      first = this.pathNodes[0];
    if (first && this.pathNodes.length > 2 && Math.hypot(p.x - first.x, p.y - first.y) * zoom < 9) {
      this.finishPath(true);
      return;
    }
    this.pathNodes.push(node(p.x, p.y, ed().tools.pen, true));
    this.drag = { kind: 'path', index: this.pathNodes.length - 1 };
    this.updatePathDraft(null);
    this.paint();
  }
  private updatePathDraft(next: Point | null): void {
    const { tools } = ed(),
      nodes = next ? [...this.pathNodes, node(next.x, next.y, tools.pen, true)] : this.pathNodes;
    this.overlay.draft = createObject({
      kind: 'stroke',
      paths: [{ nodes: nodes.map((n) => ({ ...n })), closed: false }],
      color: tools.color,
      opacity: tools.opacity,
      origin: 'path',
    });
  }
  /** Ends the curve being placed. Returns false when there was none. */
  finishPath(closed = false): boolean {
    const nodes = this.pathNodes;
    if (!nodes.length) return false;
    this.pathNodes = [];
    this.overlay.draft = null;
    this.drag = null;
    if (nodes.length > 1) {
      const { tools } = ed();
      addStroke(createObject({ kind: 'stroke', paths: [{ nodes, closed }], color: tools.color, opacity: tools.opacity, origin: 'path' }), 'Curve');
    }
    this.paint();
    return true;
  }
  cancelPath(): boolean {
    if (!this.pathNodes.length) return false;
    this.pathNodes = [];
    this.overlay.draft = null;
    this.paint();
    return true;
  }

  // ---- Selecting and transforming ---------------------------------------------------------------

  private handleAt(at: Point): 'rotate' | { fx: number; fy: number } | null {
    const b = ed().selection.size ? selectionBox() : null;
    if (!b) return null;
    const v = useViewport.getState(),
      x = b.x * v.zoom + v.x - FRAME,
      y = b.y * v.zoom + v.y - FRAME,
      w = b.width * v.zoom + FRAME * 2,
      h = b.height * v.zoom + FRAME * 2,
      reach = matchMedia('(pointer: coarse)').matches ? 16 : 8;
    if (Math.hypot(at.x - x - w / 2, at.y - y + ROTATE_GAP) < reach) return 'rotate';
    for (const [fx, fy] of HANDLES)
      if (showHandle(fx, fy, w, h) && Math.abs(at.x - x - w * fx) < reach && Math.abs(at.y - y - h * fy) < reach) return { fx, fy };
    return null;
  }

  private hover(at: Point): void {
    if (ed().tool !== 'select') return;
    const h = this.handleAt(at);
    this.canvas.style.cursor = !h
      ? this.hit(toCanvas(useViewport.getState(), at))
        ? 'move'
        : 'default'
      : h === 'rotate'
        ? 'grab'
        : h.fx === 0.5
          ? 'ns-resize'
          : h.fy === 0.5
            ? 'ew-resize'
            : (h.fx === 0) === (h.fy === 0)
              ? 'nwse-resize'
              : 'nesw-resize';
  }

  private hit(p: Point): VectorObject | null {
    return hitTest(pickableObjects(currentDoc()!), p, (matchMedia('(pointer: coarse)').matches ? 14 : 6) / useViewport.getState().zoom);
  }

  private selectDown(p: Point, at: Point, e: PointerEvent, selection: ReadonlySet<string>): void {
    const handle = this.handleAt(at),
      o = handle ? null : this.hit(p);
    if (!handle && !o) {
      this.drag = { kind: 'marquee', from: p, add: e.shiftKey };
      if (!e.shiftKey && selection.size) select([]);
      return;
    }
    if (o) {
      if (e.shiftKey) {
        const next = new Set(selection);
        for (const id of withPieces(currentDoc()!, o))
          if (selection.has(o.id)) next.delete(id);
          else next.add(id);
        select(next);
        return;
      }
      if (!selection.has(o.id)) pickPieces(currentDoc()!, o);
    }
    const box = selectionBox();
    if (box) this.drag = { kind: 'transform', base: selectedObjects(), from: p, box, mode: handle ?? 'move', moved: false };
  }

  private transformStep(g: Extract<Drag, { kind: 'transform' }>, p: Point, e: PointerEvent): void {
    if (!g.moved && Math.hypot(p.x - g.from.x, p.y - g.from.y) * useViewport.getState().zoom < 3) return;
    g.moved = true;
    const { box: b } = g;
    let m: Matrix;
    if (g.mode === 'move') {
      let dx = p.x - g.from.x,
        dy = p.y - g.from.y;
      if (e.shiftKey) {
        if (Math.abs(dx) > Math.abs(dy)) dy = 0;
        else dx = 0;
      }
      m = translation(dx, dy);
    } else if (g.mode === 'rotate') {
      const c = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
      let a = Math.atan2(p.y - c.y, p.x - c.x) - Math.atan2(g.from.y - c.y, g.from.x - c.x);
      if (e.shiftKey) a = (Math.round(a / (Math.PI / 12)) * Math.PI) / 12;
      m = rotation(a, c);
    } else {
      const { fx, fy } = g.mode,
        ax = b.x + b.width * (1 - fx),
        ay = b.y + b.height * (1 - fy);
      // Measured from where the handle was grabbed, so the artwork never jumps.
      const hx = b.x + b.width * fx,
        hy = b.y + b.height * fy,
        qx = hx + p.x - g.from.x,
        qy = hy + p.y - g.from.y;
      let sx = fx === 0.5 || b.width < 1 ? 1 : (qx - ax) / (hx - ax),
        sy = fy === 0.5 || b.height < 1 ? 1 : (qy - ay) / (hy - ay);
      // Corners keep proportions; Shift frees them.
      if (fx !== 0.5 && fy !== 0.5 && !e.shiftKey) sx = sy = ((qx - ax) * (hx - ax) + (qy - ay) * (hy - ay)) / Math.max((hx - ax) ** 2 + (hy - ay) ** 2, 1e-6);
      const safe = (v: number) => (Math.abs(v) < 0.01 ? 0.01 * Math.sign(v || 1) : v);
      m = scaling(safe(sx), safe(sy), { x: ax, y: ay });
    }
    setEd({ live: new Map(g.base.map((o) => [o.id, transformObject(o, m, g.mode !== 'move')])) });
  }

  // ---- Point editing ----------------------------------------------------------------------------

  private nodeAt(at: Point): { o: VectorObject; ref: NodeRef; part: 'point' | 'in' | 'out' } | null {
    const [o] = selectedObjects();
    if (!o) return null;
    const v = useViewport.getState(),
      reach = matchMedia('(pointer: coarse)').matches ? 16 : 8,
      { nodes } = ed();
    const near = (x: number, y: number) => Math.hypot(x * v.zoom + v.x - at.x, y * v.zoom + v.y - at.y) < reach;
    for (const r of nodes) {
      const n = o.paths[r.path]?.nodes[r.node];
      if (!n) continue;
      if ((n.outX || n.outY) && near(n.x + n.outX, n.y + n.outY)) return { o, ref: r, part: 'out' };
      if ((n.inX || n.inY) && near(n.x + n.inX, n.y + n.inY)) return { o, ref: r, part: 'in' };
    }
    for (const [pi, p] of o.paths.entries())
      for (const [ni, n] of p.nodes.entries()) if (near(n.x, n.y)) return { o, ref: { path: pi, node: ni }, part: 'point' };
    return null;
  }

  private nodeDown(p: Point, at: Point, e: PointerEvent): void {
    const h = this.nodeAt(at);
    if (!h) {
      const o = this.hit(p);
      select(o ? [o.id] : []);
      return;
    }
    const same = (a: NodeRef) => a.path === h.ref.path && a.node === h.ref.node;
    let refs = ed().nodes;
    if (h.part === 'point') {
      refs = e.shiftKey ? (refs.some(same) ? refs.filter((r) => !same(r)) : [...refs, h.ref]) : refs.some(same) ? refs : [h.ref];
      setEd({ nodes: refs });
    }
    this.drag = { kind: 'node', object: h.o, ref: h.ref, part: h.part, from: p, refs, moved: false };
  }

  private nodeStep(g: Extract<Drag, { kind: 'node' }>, p: Point, e: PointerEvent): void {
    const dx = p.x - g.from.x,
      dy = p.y - g.from.y;
    if (!g.moved && Math.hypot(dx, dy) * useViewport.getState().zoom < 2) return;
    g.moved = true;
    const o: VectorObject = { ...g.object, paths: g.object.paths.map((q) => ({ ...q, nodes: q.nodes.map((n) => ({ ...n })) })) };
    if (g.part === 'point')
      for (const r of g.refs) {
        const n = o.paths[r.path]!.nodes[r.node]!;
        n.x += dx;
        n.y += dy;
      }
    else {
      const n = o.paths[g.ref.path]!.nodes[g.ref.node]!,
        out = g.part === 'out';
      const hx = (out ? n.outX : n.inX) + dx,
        hy = (out ? n.outY : n.inY) + dy;
      if (out) {
        n.outX = hx;
        n.outY = hy;
      } else {
        n.inX = hx;
        n.inY = hy;
      }
      if (!n.corner && !e.altKey) {
        const l = out ? Math.hypot(n.inX, n.inY) : Math.hypot(n.outX, n.outY),
          k = Math.hypot(hx, hy) || 1;
        if (out) {
          n.inX = (-hx / k) * l;
          n.inY = (-hy / k) * l;
        } else {
          n.outX = (-hx / k) * l;
          n.outY = (-hy / k) * l;
        }
      }
      if (e.altKey) n.corner = true;
    }
    setEd({ live: new Map([[o.id, o]]) });
  }

  private double = (e: MouseEvent): void => {
    const s = ed();
    if (s.stage !== 'draw') return;
    if (s.tool === 'path') {
      this.pathNodes.pop();
      this.finishPath(false);
      return;
    }
    const p = toCanvas(useViewport.getState(), this.local(e));
    if (s.tool === 'select') {
      const o = this.hit(p);
      if (o?.text) {
        select([o.id]);
        setEd({ typing: o.id });
      } else if (o && !o.picture) {
        setTool('node');
        select([o.id]);
      }
      return;
    }
    if (s.tool !== 'node') return;
    const at = this.nodeAt(this.local(e));
    if (at?.part === 'point') {
      toggleCorner();
      return;
    }
    const [o] = selectedObjects();
    if (!o) return;
    const spot = nearestOnPath(o, p);
    if (!spot || spot.d * useViewport.getState().zoom > 12) return;
    change('Add point', (d) =>
      updateObjects(d, new Set([o.id]), (q) => ({ ...byHand(q), paths: q.paths.map((r, i) => (i === spot.path ? insertNode(r, spot.seg, spot.t) : r)) })),
    );
    setEd({ nodes: [{ path: spot.path, node: spot.seg + 1 }] });
  };
}

/** True in the easy view while letters or parts of a traced picture are picked up. */
export const movesPicked = (): boolean => ed().tool === 'fill' && easyOn() && pickedPieces().length > 0;

/** The marked place under a point, or -1. */
export function spotAt(p: Point): number {
  return (currentDoc()?.guide?.spots ?? []).findIndex((r) => p.x >= r.x && p.y >= r.y && p.x <= r.x + r.width && p.y <= r.y + r.height);
}

function rectOf(a: Point, b: Point): Rect {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) };
}

function nearestOnPath(o: VectorObject, p: Point): { path: number; seg: number; t: number; d: number } | null {
  let best: { path: number; seg: number; t: number; d: number } | null = null;
  o.paths.forEach((q, pi) => {
    const n = q.nodes.length;
    for (let s = 0; s < (q.closed ? n : n - 1); s++) {
      const one: Path = { nodes: [q.nodes[s]!, q.nodes[(s + 1) % n]!], closed: false },
        f = flatOf(one),
        m = f.length / 3;
      for (let i = 0; i < m; i++) {
        const d = Math.hypot(f[i * 3]! - p.x, f[i * 3 + 1]! - p.y);
        if (!best || d < best.d) best = { path: pi, seg: s, t: Math.min(0.97, Math.max(0.03, i / Math.max(1, m - 1))), d };
      }
    }
  });
  return best;
}

/** Adds a point in the middle of the segment after each selected point (or the longest segment). */
export function addPoints(): void {
  const [o] = selectedObjects(),
    refs = ed().nodes;
  if (!o) return;
  change('Add point', (d) =>
    updateObjects(d, new Set([o.id]), (q) => ({
      ...byHand(q),
      paths: q.paths.map((p, pi) => {
        const last = p.closed ? p.nodes.length : p.nodes.length - 1;
        let at = refs.filter((r) => r.path === pi && r.node < last).map((r) => r.node);
        if (!refs.length && pi === 0) {
          let len = -1,
            k = 0;
          for (let i = 0; i < last; i++) {
            const a = p.nodes[i]!,
              b = p.nodes[(i + 1) % p.nodes.length]!,
              l = Math.hypot(a.x - b.x, a.y - b.y);
            if (l > len) {
              len = l;
              k = i;
            }
          }
          at = last > 0 ? [k] : [];
        }
        return at.sort((a, b) => b - a).reduce((r, i) => insertNode(r, i, 0.5), p);
      }),
    })),
  );
  setEd({ nodes: [] });
}

export function removePoints(): void {
  const [o] = selectedObjects(),
    refs = ed().nodes;
  if (!o || !refs.length) return;
  change(refs.length > 1 ? 'Remove points' : 'Remove point', (d) =>
    updateObjects(d, new Set([o.id]), (q) => {
      const paths = q.paths
        .map((p, pi) =>
          refs
            .filter((r) => r.path === pi)
            .map((r) => r.node)
            .sort((a, b) => b - a)
            .reduce((r, i) => removeNode(r, i), p),
        )
        .filter((p) => p.nodes.length > 1);
      return paths.length ? { ...byHand(q), paths } : null;
    }),
  );
  setEd({ nodes: [] });
}

export function toggleCorner(): void {
  const [o] = selectedObjects(),
    refs = ed().nodes;
  if (!o || !refs.length) return;
  change('Change point type', (d) =>
    updateObjects(d, new Set([o.id]), (q) => ({
      ...byHand(q),
      paths: q.paths.map((p, pi) => ({
        ...p,
        nodes: p.nodes.map((n, ni) => {
          if (!refs.some((r) => r.path === pi && r.node === ni)) return n;
          if (!n.corner) return { ...n, corner: true };
          // Smoothing lines both handles up with the neighbours.
          const m = p.nodes.length,
            a = p.nodes[p.closed ? (ni + m - 1) % m : Math.max(0, ni - 1)]!,
            b = p.nodes[p.closed ? (ni + 1) % m : Math.min(m - 1, ni + 1)]!;
          const dx = b.x - a.x,
            dy = b.y - a.y,
            l = Math.hypot(dx, dy) || 1,
            li = Math.hypot(n.inX, n.inY) || Math.hypot(n.x - a.x, n.y - a.y) / 3,
            lo = Math.hypot(n.outX, n.outY) || Math.hypot(b.x - n.x, b.y - n.y) / 3;
          return { ...n, corner: false, inX: (-dx / l) * li, inY: (-dy / l) * li, outX: (dx / l) * lo, outY: (dy / l) * lo };
        }),
      })),
    })),
  );
}

/** The one live controller, for the toolbar and shortcuts. */
export const surface: { current: CanvasController | null } = { current: null };
export type { VectorLayer };
