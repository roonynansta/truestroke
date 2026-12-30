import { useEffect, useState } from 'react';
import {
  Brush,
  Check,
  ChevronDown,
  ChevronUp,
  CircleAlert,
  Circle,
  CloudOff,
  Columns2,
  Download,
  Ellipsis,
  Eraser,
  FileDown,
  FileJson,
  Hand,
  Keyboard,
  Lasso,
  Maximize2,
  Minus,
  MousePointer2,
  PaintBucket,
  PanelRight,
  Pencil,
  PenLine,
  PenTool,
  Pipette,
  Plus,
  Redo2,
  Save,
  Settings,
  Slash,
  Spline,
  LayoutTemplate,
  Square,
  Type,
  Undo2,
  Wand2,
  ZoomIn,
} from 'lucide-react';
import { countNodes } from '@truestroke/core';
import { useApp } from '../state/app';
import type { Stage as StageName, Tool } from '../state/editor';
import { change, objectsOfRole, redoStep, setTool, setTools, setView, undoStep, useDoc, useEditor } from '../state/editor';
import { leaveProject, saveProject } from '../state/projects';
import { carryDrawing } from '../state/templates';
import { goTo } from '../state/workflow';
import { setEasy, useEasy, usePhone } from '../state/easy';
import { surface } from '../canvas/controller';
import { useViewport } from '../canvas/viewport';
import { IconButton, Menu, MenuItem } from '../ui/kit';
import { Logo } from '../ui/Logo';
import { Easy } from './Easy';
import { Layers } from './Layers';
import { DrawPanel, LinesPanel, RefinePanel, ScanPanel } from './panels';
import { Stage } from './Stage';
import { useShortcuts } from './shortcuts';

const STEPS: { id: StageName | 'colour'; name: string }[] = [
  { id: 'scan', name: 'Scan' },
  { id: 'lines', name: 'Lines' },
  { id: 'refine', name: 'Refine' },
  { id: 'draw', name: 'Draw' },
  // Colouring is drawing with the bucket in hand.
  { id: 'colour', name: 'Colour' },
];
function openStep(id: StageName | 'colour'): void {
  if (id !== 'colour') void goTo(id);
  else if (useEditor.getState().stage === 'draw') setTool('fill');
  else void goTo('draw').then(() => useEditor.getState().stage === 'draw' && setTool('fill'));
}

function Steps() {
  const stage = useEditor((s) => s.stage),
    colouring = useEditor((s) => s.stage === 'draw' && s.tool === 'fill'),
    busy = useEditor((s) => !!s.busy),
    hasScan = useDoc().scan !== null;
  if (!hasScan) return <span className="steps" />;
  return (
    <nav className="steps" aria-label="Steps">
      {STEPS.map((s) => (
        <button
          key={s.id}
          type="button"
          aria-current={s.id === (colouring ? 'colour' : stage) ? 'step' : undefined}
          disabled={busy}
          onClick={() => openStep(s.id)}
        >
          {s.name}
        </button>
      ))}
    </nav>
  );
}

function SaveState() {
  const saved = useEditor((s) => s.saved),
    autosave = useApp((s) => s.settings.autosave);
  const [icon, text, tip] = {
    saved: [
      <Check size={14} key="i" />,
      'Saved in this browser',
      'Kept on this device only. Clearing browser data removes it, so export a project file for safekeeping.',
    ],
    saving: [<Save size={14} key="i" />, 'Saving…', 'Writing to this browser'],
    unsaved: [<Circle size={9} key="i" fill="currentColor" />, autosave ? 'Changes not saved yet' : 'Not saved', 'Save now'],
    failed: [<CircleAlert size={14} key="i" />, 'Could not save', 'Export a project file to keep your work'],
  }[saved] as [React.ReactNode, string, string];
  return (
    <button type="button" className={`save-state ${saved}`} data-tip={tip} data-keys="Mod+S" aria-label={text} onClick={() => void saveProject(true)}>
      {icon}
      <span aria-live="polite">{text}</span>
    </button>
  );
}

function TopBar() {
  const doc = useDoc(),
    history = useEditor((s) => s.history!),
    view = useEditor((s) => s.view),
    stage = useEditor((s) => s.stage);
  const dialog = (d: 'export' | 'settings' | 'shortcuts' | 'save-template') => useApp.getState().set({ dialog: d });
  const [name, setName] = useState<string | null>(null);
  const past = history.past[history.past.length - 1]?.label,
    next = history.future[0]?.label;
  return (
    <header className="topbar">
      <div className="left">
        <button className="home-btn" aria-label="Home" data-tip="Home" onClick={() => void leaveProject()}>
          <Logo size={26} />
        </button>
        <input
          className="project-name"
          aria-label="Project name"
          value={name ?? doc.name}
          maxLength={120}
          size={Math.max(6, (name ?? doc.name).length)}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => {
            const n = name?.trim();
            if (n && n !== doc.name) change('Rename project', (d) => ({ ...d, name: n }));
            setName(null);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
            if (e.key === 'Escape') {
              setName(null);
            }
          }}
        />
        <span className="hide-phone" style={{ display: 'contents' }}>
          <SaveState />
        </span>
      </div>
      <Steps />
      <div className="right">
        <IconButton label={past ? `Undo: ${past}` : 'Undo'} keys="Mod+Z" disabled={!past} onClick={undoStep}>
          <Undo2 size={17} />
        </IconButton>
        <IconButton label={next ? `Redo: ${next}` : 'Redo'} keys="Mod+Shift+Z" disabled={!next} onClick={redoStep}>
          <Redo2 size={17} />
        </IconButton>
        <span className="divider hide-phone" />
        {doc.scan && (
          <IconButton
            label="Compare with the original"
            keys="C"
            aria-pressed={view.compare !== 'off'}
            disabled={stage === 'scan' || !doc.scan.stats}
            onClick={() => setView({ compare: view.compare === 'off' ? 'slider' : 'off' })}
          >
            <Columns2 size={17} />
          </IconButton>
        )}
        <IconButton
          className="hide-phone"
          label={view.panel ? 'Hide panels' : 'Show panels'}
          keys="Tab"
          aria-pressed={view.panel}
          onClick={() => setView({ panel: !view.panel })}
        >
          <PanelRight size={17} />
        </IconButton>
        <Menu label="More" icon={<Ellipsis size={17} />}>
          <MenuItem icon={<Save size={15} />} keys="Mod+S" onClick={() => void saveProject(true)}>
            Save in this browser
          </MenuItem>
          <MenuItem icon={<FileDown size={15} />} keys="Mod+E" onClick={() => dialog('export')}>
            Export…
          </MenuItem>
          <MenuItem icon={<LayoutTemplate size={15} />} onClick={carryDrawing}>
            Put it in a template…
          </MenuItem>
          <MenuItem icon={<FileJson size={15} />} onClick={() => dialog('save-template')}>
            Save page as template
          </MenuItem>
          {doc.scan && (
            <MenuItem icon={<Wand2 size={15} />} onClick={() => setEasy(true)}>
              Easy view
            </MenuItem>
          )}
          <hr />
          <MenuItem icon={<Settings size={15} />} onClick={() => dialog('settings')}>
            Settings
          </MenuItem>
          <MenuItem icon={<Keyboard size={15} />} keys="?" onClick={() => dialog('shortcuts')}>
            Keyboard shortcuts
          </MenuItem>
        </Menu>
        <IconButton className="phone-only" label="Export" onClick={() => dialog('export')}>
          <Download size={17} />
        </IconButton>
        <button className="btn primary hide-phone" style={{ marginLeft: 6 }} onClick={() => dialog('export')}>
          <Download size={14} />
          Export
        </button>
      </div>
    </header>
  );
}

const TOOLS: ({ id: Tool; name: string; keys: string; icon: typeof Hand } | null)[] = [
  { id: 'select', name: 'Select', keys: 'V', icon: MousePointer2 },
  { id: 'lasso', name: 'Lasso select', keys: 'Q', icon: Lasso },
  { id: 'node', name: 'Edit points', keys: 'A', icon: Spline },
  null,
  { id: 'pencil', name: 'Pencil', keys: 'N', icon: Pencil },
  { id: 'pen', name: 'Pen', keys: 'P', icon: PenLine },
  { id: 'brush', name: 'Brush', keys: 'B', icon: Brush },
  { id: 'eraser', name: 'Eraser', keys: 'E', icon: Eraser },
  { id: 'fill', name: 'Colour areas', keys: 'F', icon: PaintBucket },
  { id: 'text', name: 'Text', keys: 'T', icon: Type },
  null,
  { id: 'path', name: 'Curve', keys: 'K', icon: PenTool },
  { id: 'line', name: 'Line', keys: 'L', icon: Slash },
  { id: 'rect', name: 'Rectangle', keys: 'R', icon: Square },
  { id: 'ellipse', name: 'Ellipse', keys: 'O', icon: Circle },
  null,
  { id: 'picker', name: 'Pick a colour', keys: 'I', icon: Pipette },
  { id: 'hand', name: 'Move the canvas', keys: 'H', icon: Hand },
  { id: 'zoom', name: 'Zoom', keys: 'Z', icon: ZoomIn },
];

function Rail() {
  const tool = useEditor((s) => s.tool),
    color = useEditor((s) => s.tools.color);
  return (
    <div className="rail" role="toolbar" aria-label="Tools" aria-orientation="vertical">
      {TOOLS.map((t, i) =>
        t ? (
          <IconButton key={t.id} label={t.name} keys={t.keys} aria-pressed={tool === t.id} onClick={() => setTool(t.id)}>
            <t.icon size={17} strokeWidth={1.8} />
          </IconButton>
        ) : (
          <hr key={i} />
        ),
      )}
      <hr />
      <span className="swatch" style={{ background: color }} data-tip="Colour for new lines">
        <input type="color" aria-label="Colour for new lines" value={color} onChange={(e) => setTools({ color: e.target.value })} />
      </span>
    </div>
  );
}

function Side() {
  const stage = useEditor((s) => s.stage),
    view = useEditor((s) => s.view),
    doc = useDoc(),
    hasScan = !!doc.scan;
  const [width, setWidth] = useState(292),
    [tab, setTab] = useState<'controls' | 'layers'>('controls'),
    [open, setOpen] = useState(true);
  const phone = usePhone();
  if (!view.panel && !phone) return null;
  const controls =
    stage === 'scan' && hasScan ? (
      <ScanPanel />
    ) : stage === 'lines' && hasScan ? (
      <LinesPanel />
    ) : stage === 'refine' && hasScan ? (
      <RefinePanel />
    ) : (
      <DrawPanel />
    );
  const layers = stage === 'draw';
  if (phone)
    return (
      <aside className="side" aria-label="Controls" data-folded={open ? undefined : ''}>
        <div className="sheet-tabs" role="tablist">
          <button
            className="tab"
            role="tab"
            aria-selected={tab === 'controls' || !layers}
            onClick={() => {
              setTab('controls');
              setOpen(true);
            }}
          >
            {layers ? 'Settings' : STEPS.find((s) => s.id === stage)!.name}
          </button>
          {layers && (
            <button
              className="tab"
              role="tab"
              aria-selected={tab === 'layers'}
              onClick={() => {
                setTab('layers');
                setOpen(true);
              }}
            >
              Layers
            </button>
          )}
          <IconButton label={open ? 'Fold controls away' : 'Show controls'} aria-expanded={undefined} onClick={() => setOpen(!open)}>
            {open ? <ChevronDown size={18} /> : <ChevronUp size={18} />}
          </IconButton>
        </div>
        {open && (tab === 'layers' && layers ? <Layers /> : controls)}
      </aside>
    );
  return (
    <aside className="side" aria-label="Controls" style={{ ['--side-w' as string]: `${width}px` }}>
      <div
        className="side-grip"
        role="separator"
        aria-orientation="vertical"
        aria-label="Panel width"
        aria-valuenow={width}
        aria-valuemin={240}
        aria-valuemax={440}
        tabIndex={0}
        onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) setWidth(Math.min(440, Math.max(240, innerWidth - e.clientX)));
        }}
        onKeyDown={(e) => {
          const d = { ArrowLeft: 16, ArrowRight: -16 }[e.key];
          if (d) setWidth(Math.min(440, Math.max(240, width + d)));
        }}
      />
      {controls}
      {layers && <Layers />}
    </aside>
  );
}

function Status() {
  const zoom = useViewport((v) => v.zoom),
    doc = useDoc(),
    { selection, stage, engineMs, busy } = useEditor();
  const count = doc.layers.reduce((s, l) => s + (l.type === 'vector' && l.visible && l.role !== 'colour' ? l.objects.length : 0), 0);
  const refined = stage === 'lines' ? objectsOfRole(doc, 'extracted') : null;
  return (
    <footer className="status num">
      <span className="zoom">
        <IconButton label="Zoom out" keys="-" onClick={() => surface.current?.zoomBy(1 / 1.25)}>
          <Minus size={13} />
        </IconButton>
        <button
          className="num"
          data-tip="Show at 100%"
          data-keys="1"
          aria-label={`Zoom ${Math.round(zoom * 100)}%. Show at 100%`}
          onClick={() => surface.current?.zoomTo(1)}
        >
          {Math.round(zoom * 100)}%
        </button>
        <IconButton label="Zoom in" keys="+" onClick={() => surface.current?.zoomBy(1.25)}>
          <Plus size={13} />
        </IconButton>
        <IconButton label="Fit on screen" keys="0" onClick={() => surface.current?.fit()}>
          <Maximize2 size={12} />
        </IconButton>
      </span>
      {stage !== 'scan' && (
        <span>
          {doc.width} × {doc.height} px
        </span>
      )}
      {stage === 'scan' && doc.scan && (
        <span>
          {doc.scan.originalName}, {doc.scan.originalWidth} × {doc.scan.originalHeight} px
        </span>
      )}
      {stage !== 'scan' && (
        <span>
          {refined
            ? `${refined.length} ${doc.scan?.extract.mode === 'logo' ? 'shapes' : 'lines'}, ${countNodes(refined)} points`
            : selection.size
              ? `${selection.size} selected`
              : `${count} ${count === 1 ? 'stroke' : 'strokes'}`}
        </span>
      )}
      <span>
        {busy
          ? busy.label
          : engineMs >= 1
            ? `Last step took ${engineMs < 1000 ? `${Math.round(engineMs)} ms` : `${(engineMs / 1000).toFixed(1)} s`} on this device`
            : ''}
      </span>
    </footer>
  );
}

export function Editor() {
  return useEasy() ? <EasyEditor /> : <FullEditor />;
}
function EasyEditor() {
  useShortcuts();
  return <Easy />;
}

function FullEditor() {
  useShortcuts();
  const stage = useEditor((s) => s.stage),
    view = useEditor((s) => s.view),
    phone = usePhone();
  const online = useOnline(),
    steps = useDoc().scan !== null;
  return (
    <div className="editor">
      <TopBar />
      {phone && steps && (
        <div className="steps-row">
          <Steps />
        </div>
      )}
      {stage === 'draw' && (view.panel || phone) && (
        <section aria-label="Drawing tools" style={{ display: 'contents' }}>
          <Rail />
        </section>
      )}
      <Stage />
      <Side />
      <Status />
      {!online && (
        <span className="visually-hidden" role="status">
          <CloudOff />
          You are offline. Everything in TrueStroke still works.
        </span>
      )}
    </div>
  );
}

function useOnline(): boolean {
  const [on, set] = useState(navigator.onLine);
  useEffect(() => {
    const f = () => set(navigator.onLine);
    addEventListener('online', f);
    addEventListener('offline', f);
    return () => {
      removeEventListener('online', f);
      removeEventListener('offline', f);
    };
  }, []);
  return on;
}
