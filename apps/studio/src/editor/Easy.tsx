import { useEffect, useState } from 'react';
import {
  ChevronLeft,
  Copy,
  Crop,
  Download,
  Eye,
  FileDown,
  LayoutTemplate,
  PaintBucket,
  Redo2,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Type,
  Undo2,
  Wand2,
} from 'lucide-react';
import { EXTRACT_MODES } from '@truestroke/core';
import { useApp } from '../state/app';
import { colourLayer } from '../state/colour';
import {
  deleteSelected,
  duplicateSelected,
  endMerge,
  redoStep,
  select,
  selectedObjects,
  setTool,
  setTools,
  setView,
  undoStep,
  useDoc,
  useEditor,
} from '../state/editor';
import { setEasy } from '../state/easy';
import { applyTheme, backdropOf, edgeShare, hasOwnColours, keepColours, lookIsOld, setEdge, setLines, showBackdrop, showPaper } from '../state/look';
import { leaveProject, toBlob } from '../state/projects';
import { hasPieces, pickedPieces, piecesName } from '../state/pieces';
import { carryDrawing } from '../state/templates';
import { goTo, refineFor, setExtract, setMode, setRefine } from '../state/workflow';
import { clearScale, renderDocument } from '../canvas/compose';
import { saveFile } from '../platform/save';
import { IconButton, Menu, MenuItem, Segments, Slider, Switch } from '../ui/kit';
import { Logo } from '../ui/Logo';
import { partName, ThemeCards, ToneCards } from './looks';
import { PieceColor, ReachChoice } from './pieces';
import { ShadeChoice } from './Shades';
import { Stage } from './Stage';

type Step = 'crop' | 'clean' | 'colour' | 'finish';
const STEPS = [
  { id: 'clean', name: 'Clean', icon: Wand2 },
  { id: 'colour', name: 'Colour', icon: PaintBucket },
  { id: 'finish', name: 'Finish', icon: Sparkles },
] as const;

const state = useEditor.getState;

/** From a photo to a coloured picture in three steps, with one or two controls each. Everything else is a tap away. */
export function Easy() {
  const doc = useDoc(),
    scan = doc.scan!,
    stage = useEditor((s) => s.stage),
    busy = useEditor((s) => !!s.busy),
    history = useEditor((s) => s.history!),
    compare = useEditor((s) => s.view.compare);
  const [step, setStep] = useState<Step>(() => (doc.look ? 'colour' : 'clean')),
    // From one step to the next there is a moment between two pieces of work.
    [opening, setOpening] = useState(false),
    toast = useApp((s) => s.toast);

  /** Brings the drawing to where a step needs it. */
  const open = async (to: Step) => {
    setOpening(true);
    try {
      await bring(to);
    } finally {
      setOpening(false);
    }
  };
  const bring = async (to: Step) => {
    endMerge();
    select([]);
    setView({ compare: 'off', reference: 'off' });
    setStep(to);
    if (to === 'crop') {
      setView({ scanView: 'photo' });
      await goTo('scan');
    } else if (to === 'clean') await goTo('refine');
    else {
      await goTo('draw');
      if (state().stage !== 'draw') {
        setStep('clean');
        return;
      }
      setTool('fill');
      setTools({ pour: false });
      const now = state().history!.present;
      if (!now.look && hasOwnColours(now)) keepColours();
      else if (!now.look) {
        if (await applyTheme('blaze')) toast('Coloured. Tap any part to change its colour.');
      } else if (lookIsOld(now)) await applyTheme(now.look.theme, true);
    }
  };
  useEffect(() => {
    void open(step);
    // Once, when the view opens: from then on the buttons decide.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc.id]);

  const past = history.past.at(-1)?.label,
    next = history.future[0]?.label,
    ready = !!scan.stats && !busy && !opening;
  return (
    <div className="editor easy">
      <header className="easy-top">
        {step === 'crop' ? (
          <span />
        ) : (
          <button className="home-btn" aria-label="Home" onClick={() => void leaveProject()}>
            <Logo size={26} />
          </button>
        )}
        <IconButton label={past ? `Undo: ${past}` : 'Undo'} disabled={!past || busy} onClick={undoStep}>
          <Undo2 size={20} />
        </IconButton>
        <IconButton label={next ? `Redo: ${next}` : 'Redo'} disabled={!next || busy} onClick={redoStep}>
          <Redo2 size={20} />
        </IconButton>
        <button
          type="button"
          className="btn quiet before"
          aria-pressed={compare !== 'off'}
          disabled={!ready || step === 'crop'}
          onClick={() =>
            setView(compare === 'off' ? { compare: 'slider', left: 'original', right: step === 'clean' ? 'refined' : 'finished' } : { compare: 'off' })
          }
        >
          <Eye size={18} aria-hidden />
          Before
        </button>
        <Menu label="More" icon={<SlidersHorizontal size={20} />}>
          <MenuItem icon={<SlidersHorizontal size={15} />} onClick={() => setEasy(false)}>
            All tools
          </MenuItem>
          <MenuItem icon={<Crop size={15} />} onClick={() => void open('crop')}>
            Crop the photo
          </MenuItem>
          <MenuItem icon={<LayoutTemplate size={15} />} onClick={carryDrawing}>
            Put it in a template
          </MenuItem>
          <MenuItem icon={<FileDown size={15} />} onClick={() => useApp.getState().set({ dialog: 'export' })}>
            Other file types
          </MenuItem>
          <hr />
          <MenuItem icon={<Settings size={15} />} onClick={() => useApp.getState().set({ dialog: 'settings' })}>
            Settings
          </MenuItem>
        </Menu>
      </header>
      <Stage />
      <aside className="easy-sheet" aria-label="Controls">
        {step === 'crop' && <CropSheet done={() => void open('clean')} ready={stage === 'scan' && !busy} />}
        {step === 'clean' && <CleanSheet next={() => void open('colour')} crop={() => void open('crop')} ready={ready} />}
        {step === 'colour' && <ColourSheet next={() => void open('finish')} ready={ready} />}
        {step === 'finish' && <FinishSheet />}
      </aside>
      {step !== 'crop' && (
        <nav className="easy-steps" aria-label="Steps">
          {STEPS.map((s, i) => (
            <button key={s.id} type="button" aria-current={s.id === step ? 'step' : undefined} disabled={busy} onClick={() => void open(s.id)}>
              <s.icon size={20} aria-hidden />
              <span>
                <small aria-hidden>{i + 1}</small> {s.name}
              </span>
            </button>
          ))}
        </nav>
      )}
    </div>
  );
}

function CropSheet({ done, ready }: { done: () => void; ready: boolean }) {
  return (
    <>
      <p>Drag the dots to the corners of your page.</p>
      <button className="btn primary big" disabled={!ready} onClick={done}>
        Use this
      </button>
    </>
  );
}

const AMOUNTS = { fewer: -22, normal: 0, more: 22 };
function CleanSheet({ next, crop, ready }: { next: () => void; crop: () => void; ready: boolean }) {
  const doc = useDoc(),
    { extract, refine, stats } = doc.scan!,
    base = extract.mode === 'custom' ? 58 : EXTRACT_MODES[extract.mode].sensitivity,
    shift = extract.sensitivity - base,
    amount = shift < -10 ? 'fewer' : shift > 10 ? 'more' : 'normal',
    logo = extract.mode === 'logo';
  const none = ready && !!stats && !stats.flooded && !doc.layers.some((l) => l.role === 'extracted' && l.type === 'vector' && l.objects.length);
  return (
    <>
      {none && <p role="status">No lines found. Try More lines, or a brighter photo.</p>}
      {!!stats?.flooded && (
        <>
          <p role="status">
            {stats.blobs
              ? 'This picture has wide areas of colour, which pencil lines cannot show.'
              : 'Too much of this photo looks like ink. Crop it to the drawing, or take it again in even light.'}
          </p>
          <button className="btn" disabled={!ready} onClick={() => setMode('logo', 'Logo or flat art')}>
            It is a logo
          </button>
        </>
      )}
      {logo && <ShadeChoice simple={extract.simple} />}
      {!(logo && extract.simple) && (
        <div className="ends">
          <Slider
            label="Smoothness"
            value={refine.strength}
            disabled={!ready}
            onChange={(strength) =>
              setRefine({ strength, maxDisplacement: refineFor(extract.mode, doc.width, doc.height).maxDisplacement * (strength > 75 ? 1.6 : 1) }, 'Smoothness')
            }
            onEnd={endMerge}
          />
          <small aria-hidden>
            <span>As drawn</span>
            <span>Very smooth</span>
          </small>
        </div>
      )}
      {!logo && (
        <Switch
          label="Make circles round"
          checked={refine.round}
          disabled={!ready}
          onChange={(round) => {
            setRefine({ round }, round ? 'Make circles round' : 'Leave circles as drawn');
            endMerge();
          }}
        />
      )}
      <div className="easy-row">
        {!logo && (
          <Segments
            label="How many lines to pick up"
            value={amount}
            onChange={(v) => {
              setExtract({ sensitivity: Math.min(95, Math.max(5, base + AMOUNTS[v])) }, 'Lines picked up');
              endMerge();
            }}
            options={[
              { value: 'fewer', label: 'Fewer lines' },
              { value: 'normal', label: 'Normal' },
              { value: 'more', label: 'More lines' },
            ]}
          />
        )}
        <IconButton label="Crop the photo" onClick={crop}>
          <Crop size={20} />
        </IconButton>
      </div>
      <button className="btn primary big" disabled={!ready} onClick={next}>
        Colour it
      </button>
    </>
  );
}

function ColourSheet({ next, ready }: { next: () => void; ready: boolean }) {
  useEditor((s) => s.selection);
  const doc = useDoc(),
    pieces = pickedPieces(),
    picked = selectedObjects().filter((o) => o.fill),
    first = picked[0];
  if (pieces.length)
    return (
      <>
        <div className="easy-head pieces">
          <IconButton label="Let go of it" onClick={() => select([])}>
            <ChevronLeft size={20} />
          </IconButton>
          <b>{piecesName(pieces)}</b>
          <IconButton label="Copy it" onClick={duplicateSelected}>
            <Copy size={18} />
          </IconButton>
          <IconButton label="Delete it" onClick={deleteSelected}>
            <Trash2 size={18} />
          </IconButton>
        </div>
        <ReachChoice />
        <PieceColor />
        <p>Drag it to move it.</p>
      </>
    );
  if (hasPieces(doc))
    return (
      <>
        <p>Tap a letter or any other part to recolour or move it.</p>
        <ReachChoice />
        <button className="btn primary big" disabled={!ready} onClick={next}>
          Finish it
        </button>
      </>
    );
  if (first)
    return (
      <>
        <div className="easy-head">
          <IconButton label="Back to the colour sets" onClick={() => select([])}>
            <ChevronLeft size={20} />
          </IconButton>
          <b>{backdropOf(doc)?.objects.includes(first) ? 'The background' : partName(first.role, picked.length)}</b>
          {!backdropOf(doc)?.objects.includes(first) && (
            <IconButton label="Take this colour out" onClick={deleteSelected}>
              <Trash2 size={18} />
            </IconButton>
          )}
        </div>
        <ToneCards now={[first.color, first.fill!.color2]} look={first.fill!.material} />
      </>
    );
  return (
    <>
      <p>{colourLayer(doc)?.objects.length || hasOwnColours(doc) ? 'Tap a part of the picture to change it, or pick a colour set.' : 'Pick a colour set.'}</p>
      <ThemeCards />
      <button className="btn primary big" disabled={!ready} onClick={next}>
        Finish it
      </button>
    </>
  );
}

function FinishSheet() {
  const doc = useDoc(),
    toast = useApp((s) => s.toast),
    back = backdropOf(doc),
    [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    try {
      const name = `${doc.name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'drawing'}.png`,
        clear = back ? !back.visible : doc.background === 'transparent',
        blob = await toBlob(await renderDocument(doc, { background: clear ? null : doc.background, scale: clearScale(doc.width, doc.height) }), 'image/png');
      if (await saveFile(blob, name)) toast(`Saved ${name}`);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'The picture could not be saved.', 'error');
    } finally {
      setSaving(false);
    }
  };
  return (
    <>
      {back ? (
        <Switch label="Background" checked={back.visible} onChange={showBackdrop} />
      ) : (
        <Switch label="Background" checked={doc.background !== 'transparent'} onChange={showPaper} />
      )}
      {doc.look && (
        <Slider label="Line thickness" value={Math.round(doc.look.lines * 50)} min={20} max={200} onChange={(v) => setLines(v / 50)} onEnd={endMerge} />
      )}
      {!!colourLayer(doc)?.objects.length && (
        <Slider label="Outer edge" value={Math.round(edgeShare(doc) * 50)} max={100} onChange={(v) => setEdge(v / 50)} onEnd={endMerge} />
      )}
      <div className="easy-row two">
        <button
          className="btn"
          onClick={() => {
            setEasy(false);
            setTool('text');
          }}
        >
          <Type size={16} aria-hidden />
          Add words
        </button>
        <button className="btn" onClick={carryDrawing}>
          <LayoutTemplate size={16} aria-hidden />
          Use a template
        </button>
      </div>
      <button className="btn primary big" disabled={saving} onClick={() => void save()}>
        <Download size={18} aria-hidden />
        {saving ? 'Saving…' : 'Save picture'}
      </button>
    </>
  );
}
