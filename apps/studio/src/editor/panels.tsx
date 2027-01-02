import { useState } from 'react';
import {
  Copy,
  CornerUpRight,
  Eraser,
  FlipHorizontal2,
  FlipVertical2,
  Lock,
  Maximize,
  Minus,
  PaintBucket,
  Plus,
  RotateCcw,
  RotateCw,
  ScanLine,
  Trash2,
  Undo2,
} from 'lucide-react';
import type { ExtractMode, ExtractParams, RefineParams, SnapShape, ToneParams } from '@truestroke/core';
import {
  averageWidth,
  countNodes,
  DEFAULT_TONE,
  NEUTRAL_TONE,
  pixelUnit,
  refineDefaultsFor,
  scaling,
  setObjectWidth,
  snapPath,
  transformObject,
} from '@truestroke/core';
import { previewEngine } from '../engine/client';
import { useApp } from '../state/app';
import { assetBlob } from '../state/assets';
import {
  change,
  currentDoc,
  deleteSelected,
  duplicateSelected,
  editSelected,
  endMerge,
  objectsOfRole,
  select,
  selectable,
  selectAll,
  selectedObjects,
  setTool,
  setTools,
  setView,
  useDoc,
  useEditor,
  centreSelected,
  orderSelected,
} from '../state/editor';
import {
  cleanScan,
  extractLines,
  goTo,
  refineFor,
  refineSelection,
  restoreSelection,
  setExtract,
  setGeometry,
  setLightOnDark,
  setMode,
  setRefine,
  setTone,
} from '../state/workflow';
import { addPoints, removePoints, toggleCorner } from '../canvas/controller';
import { selectionBox } from '../canvas/render';
import { IconButton, Section, Segments, Slider, Switch } from '../ui/kit';
import { ShadeChoice } from './Shades';
import { paintOf, setPaint } from '../state/colour';
import { hasPieces, pickedPieces, piecesName } from '../state/pieces';
import { ColourPanel, LightSection, PaintControls } from './colour';
import { ColorRow, Panel } from './parts';
import { PieceColor, ReachChoice } from './pieces';
import { PageSections } from './templates';
import { TextSection, TrimSection } from './text';

const TONE_PRESETS: { name: string; tone: ToneParams }[] = [
  { name: 'Automatic', tone: DEFAULT_TONE },
  { name: 'Faint pencil', tone: { ...DEFAULT_TONE, background: 35, contrast: 25, detail: 95, noise: 10, texture: 10 } },
  { name: 'Phone photo, bad light', tone: { ...DEFAULT_TONE, shadows: 100, background: 75, noise: 40, texture: 40 } },
  { name: 'Flatbed scan', tone: { ...DEFAULT_TONE, shadows: 30, background: 30, noise: 0, texture: 5, whiteBalance: 30 } },
  { name: 'No correction', tone: NEUTRAL_TONE },
];

export function ScanPanel() {
  const scan = useDoc().scan!;
  const view = useEditor((s) => s.view.scanView);
  const { tone, geometry } = scan;
  const tones = (key: keyof ToneParams) => ({ value: tone[key] as number, onChange: (v: number) => setTone({ [key]: v }), onEnd: endMerge });
  const preset = TONE_PRESETS.find((p) => (Object.keys(p.tone) as (keyof ToneParams)[]).every((k) => k === 'invert' || p.tone[k] === tone[k]));
  const find = async () => {
    const blob = assetBlob(scan.originalAsset),
      d = currentDoc();
    if (!blob || !d) return;
    const { paper } = await previewEngine.run('open', { key: d.id, blob, maxPixels: 26e6 });
    if (paper) setGeometry({ quad: paper.quad }, 'Find page edges');
    else useApp.getState().toast('No clear page edge in this photo. Drag the corners yourself, or use the whole photo.');
    setView({ scanView: 'photo' });
  };
  return (
    <Panel
      name="Scan"
      footer={
        <button className="btn primary wide" onClick={() => void goTo('lines')}>
          Find the lines
        </button>
      }
    >
      <Section title="Page">
        <Segments
          label="Show"
          value={view}
          onChange={(scanView) => setView({ scanView })}
          options={[
            { value: 'photo', label: 'Photo', hint: 'Your photo with its corner handles' },
            { value: 'page', label: 'Corrected page' },
          ]}
        />
        <div className="buttons">
          <button className="btn" onClick={() => void find()}>
            <ScanLine size={14} />
            Find edges
          </button>
          <button
            className="btn"
            onClick={() => {
              setGeometry({ quad: null }, 'Use whole photo');
              setView({ scanView: 'photo' });
            }}
          >
            <Maximize size={14} />
            Whole photo
          </button>
          <button
            className="btn"
            onClick={() => {
              setGeometry({ turns: (geometry.turns + 3) % 4 }, 'Turn left');
              setView({ scanView: 'page' });
            }}
          >
            <RotateCcw size={14} />
            Turn left
          </button>
          <button
            className="btn"
            onClick={() => {
              setGeometry({ turns: (geometry.turns + 1) % 4 }, 'Turn right');
              setView({ scanView: 'page' });
            }}
          >
            <RotateCw size={14} />
            Turn right
          </button>
        </div>
        <GroundChoice light={tone.invert} />
        <Slider
          label="Straighten"
          value={geometry.straighten}
          min={-15}
          max={15}
          step={0.1}
          unit="°"
          onChange={(straighten) => {
            setGeometry({ straighten }, 'Straighten', 'straighten');
            setView({ scanView: 'page' });
          }}
          onEnd={endMerge}
        />
      </Section>
      <Section title="Light and paper">
        <label className="field">
          <span>Start from</span>
          <select
            className="select"
            value={preset?.name ?? ''}
            onChange={(e) => {
              const p = TONE_PRESETS.find((q) => q.name === e.target.value);
              if (p) {
                setTone({ ...p.tone, invert: tone.invert }, `Preset: ${p.name}`);
                endMerge();
              }
            }}
          >
            {!preset && <option value="">Your own settings</option>}
            {TONE_PRESETS.map((p) => (
              <option key={p.name}>{p.name}</option>
            ))}
          </select>
        </label>
        <Slider label="Even out shadows" hint="Divides out uneven light across the page" {...tones('shadows')} />
        <Slider label="Clear paper" hint="Pushes grey paper towards white. Too much can lift faint lines." {...tones('background')} />
        <Slider label="Protect faint marks" hint="Holds back every cleaning step where the pencil is light" {...tones('detail')} />
        <Slider label="Neutral white" hint="Takes out yellow or blue paper tint" {...tones('whiteBalance')} />
      </Section>
      <Section title="Tone" open={false}>
        <Slider label="Exposure" min={-100} {...tones('exposure')} />
        <Slider label="Brightness" min={-100} {...tones('brightness')} />
        <Slider label="Contrast" min={-100} {...tones('contrast')} />
        <Slider label="White threshold" hint="Everything lighter than this becomes white" {...tones('threshold')} />
        <Switch
          label="Greyscale"
          checked={tone.grayscale}
          onChange={(grayscale) => {
            setTone({ grayscale });
            endMerge();
          }}
        />
      </Section>
      <Section title="Grain" open={false}>
        <Slider label="Camera noise" hint="Smooths speckle without softening edges" {...tones('noise')} />
        <Slider label="Paper texture" hint="Smooths the tooth of the paper between lines" {...tones('texture')} />
      </Section>
    </Panel>
  );
}

/** Which of the two is the art. Found on import; a wrong guess is one tap to put right. */
function GroundChoice({ light }: { light: boolean }) {
  return (
    <div className="field">
      <span>The drawing is</span>
      <Segments
        label="The drawing is"
        value={light ? 'light' : 'dark'}
        onChange={(v) => setLightOnDark(v === 'light')}
        options={[
          { value: 'dark', label: 'Dark on light', hint: 'Pencil or ink on paper' },
          { value: 'light', label: 'Light on dark', hint: 'Chalk, white pencil, or a white logo on black' },
        ]}
      />
    </div>
  );
}

/** Shown in place of a result that could not be the drawing. */
function Flooded({ share, light, blobs }: { share: number; light: boolean; blobs: boolean }) {
  if (blobs)
    return (
      <div className="warning" role="status">
        <b>This picture has wide areas of colour</b>
        <p>Pen and pencil lines cannot show those, they would come out as big blobs. So nothing was traced.</p>
        <button className="btn primary" onClick={() => setMode('logo', 'Logo or flat art')}>
          It is a logo or flat art
        </button>
        <button className="btn quiet" onClick={() => setExtract({ dense: true }, 'Trace it anyway')}>
          Trace it anyway
        </button>
      </div>
    );
  return (
    <div className="warning" role="status">
      <b>This would turn {share}% of the page into ink</b>
      <p>That is far more than a drawing has, so nothing was traced. One of these usually puts it right.</p>
      <button className="btn" onClick={() => setLightOnDark(!light)}>
        {light ? 'It is dark on light' : 'It is light on dark'}
      </button>
      <button className="btn" onClick={() => setMode('logo', 'Logo or flat art')}>
        It is a logo or flat art
      </button>
      <button className="btn quiet" onClick={() => setExtract({ dense: true }, 'Trace it anyway')}>
        Trace it anyway
      </button>
    </div>
  );
}

const MODES: { id: ExtractMode; name: string; about: string }[] = [
  { id: 'pencil', name: 'Pencil sketch', about: 'Follows soft, grainy lines and keeps their tone' },
  { id: 'ink', name: 'Ink drawing', about: 'Dark lines; filled areas become shapes' },
  { id: 'fine', name: 'Fine line art', about: 'Hairlines and small detail, hardly any blending' },
  { id: 'technical', name: 'Technical drawing', about: 'Straight runs and corners, fewer stray marks' },
  { id: 'rough', name: 'Rough concept', about: 'Blends repeated passes into fewer lines' },
  { id: 'logo', name: 'Logo or flat art', about: 'Solid shapes with crisp edges, each in its own colour' },
  { id: 'custom', name: 'Custom', about: 'Your own settings' },
];

/** An everyday word for a colour, for people who cannot tell the swatches apart. */
function colorName(hex: string, pens = false): string {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
  const top = Math.max(r, g, b),
    low = Math.min(r, g, b),
    c = top - low;
  if (c < 32) return top < 90 ? (pens ? 'Black or pencil' : 'Black') : low > 215 ? 'White' : 'Grey';
  const hue = (60 * (top === r ? ((g - b) / c + 6) % 6 : top === g ? (b - r) / c + 2 : (r - g) / c + 4)) % 360;
  if (hue < 45 && hue >= 12 && top < 175) return 'Brown';
  const names: [number, string][] = [
    [12, 'Red'],
    [42, 'Orange'],
    [70, 'Yellow'],
    [165, 'Green'],
    [200, 'Turquoise'],
    [255, 'Blue'],
    [295, 'Purple'],
    [335, 'Pink'],
    [361, 'Red'],
  ];
  return names.find(([to]) => hue < to)![1];
}

export function LinesPanel() {
  const doc = useDoc(),
    scan = doc.scan!,
    p = scan.extract,
    stats = scan.stats;
  const busy = useEditor((s) => !!s.busy);
  const logo = p.mode === 'logo',
    simple = logo && p.simple,
    own = logo ? {} : { mode: 'custom' as const };
  const tune = (key: keyof ExtractParams) => ({ value: p[key] as number, onChange: (v: number) => setExtract({ [key]: v, ...own }), onEnd: endMerge });
  const centre = p.strategy === 'centerline' && !logo;
  return (
    <Panel
      name="Lines"
      footer={
        <>
          <button className="btn primary wide" disabled={busy || !stats || !!stats.flooded} onClick={() => void goTo('refine')}>
            {logo ? 'Refine these shapes' : 'Refine these lines'}
          </button>
          <button className="btn quiet wide" onClick={cleanScan}>
            <Eraser size={14} />
            Rub marks off the scan
          </button>
        </>
      }
    >
      {!!stats?.flooded && <Flooded share={stats.flooded} light={scan.tone.invert} blobs={!!stats.blobs} />}
      <Section title="Kind of drawing">
        <div className="modes" role="radiogroup" aria-label="Kind of drawing">
          {MODES.map((m) => (
            <label key={m.id}>
              <input type="radio" name="mode" checked={p.mode === m.id} onChange={() => setMode(m.id, m.name)} />
              <b>{m.name}</b>
              <small>{m.about}</small>
            </label>
          ))}
        </div>
      </Section>
      <Section title={logo ? 'Colours' : 'Pens and paper'}>
        {logo && (
          <>
            <ShadeChoice simple={p.simple} />
            <p className="note">
              {p.simple
                ? 'The outline is measured from your picture and the inside becomes one colour. Shine and shadows are left out.'
                : 'Every even area becomes a shape in its own colour. Shiny pictures come out in many pieces.'}
            </p>
          </>
        )}
        {!logo && (
          <>
            <GroundChoice light={scan.tone.invert} />
            <div className="field">
              <span>Printed lines on the paper</span>
              <Segments
                label="Printed lines on the paper"
                value={p.printed}
                onChange={(printed) => {
                  setExtract({ printed }, 'Printed lines');
                  endMerge();
                }}
                options={[
                  { value: 'auto', label: 'Auto', hint: 'Takes out ruled or squared lines when they are plain to see' },
                  { value: 'remove', label: 'Remove', hint: 'Looks harder for printed lines' },
                  { value: 'keep', label: 'Keep' },
                ]}
              />
            </div>
            <p className="note">
              {p.printed === 'keep'
                ? 'Lines printed on the paper are traced like your own.'
                : stats?.printedLines
                  ? `${stats.printedLines} printed lines taken out. Your strokes are carried across them.`
                  : stats
                    ? 'No printed lines found on this paper.'
                    : 'Ruled and squared paper is recognised by its even spacing.'}
            </p>
          </>
        )}
        {stats && stats.inks.length > 0 && (
          <ul className="inks" aria-label={logo ? 'Colours found' : 'Pens found'}>
            {stats.inks.map((ink) => (
              <li key={ink.color}>
                <label data-off={ink.skipped || undefined}>
                  <input
                    type="checkbox"
                    checked={!ink.skipped}
                    onChange={() => {
                      const others = p.skipInks.filter((k) => k !== ink.color);
                      setExtract({ skipInks: ink.skipped ? others : [...others, ink.color] }, ink.skipped ? 'Bring back a colour' : 'Leave out a colour');
                      endMerge();
                    }}
                  />
                  <i style={{ background: ink.color }} aria-hidden />
                  <span>{colorName(ink.color, !logo)}</span>
                  <small className="num">{ink.skipped ? 'left out' : ink.strokes}</small>
                </label>
              </li>
            ))}
          </ul>
        )}
        {!simple && (
          <Switch
            label={logo ? 'Keep these colours' : 'Keep the pens’ colours'}
            hint={logo ? 'Off: every shape gets one colour' : 'Off: every line gets one dark colour'}
            checked={p.colors === 'drawn'}
            onChange={(on) => {
              setExtract({ colors: on ? 'drawn' : 'one' }, 'Pen colours');
              endMerge();
            }}
          />
        )}
        {!logo && (
          <Switch
            label="Ignore what is beside the page"
            hint="A table, a hand or a knee around the paper"
            checked={p.pageOnly}
            onChange={(pageOnly) => {
              setExtract({ pageOnly }, 'Beside the page');
              endMerge();
            }}
          />
        )}
      </Section>
      {!logo && (
        <Section title="Turn ink into">
          <Segments
            label="Turn ink into"
            value={p.strategy}
            onChange={(strategy) => {
              setExtract({ strategy });
              endMerge();
            }}
            options={[
              { value: 'centerline', label: 'Strokes' },
              { value: 'outline', label: 'Shapes' },
            ]}
          />
          <p className="note">
            {centre
              ? 'Finds the middle of every line and its thickness, so you can bend and restyle it like a stroke you drew.'
              : 'Follows both edges of the ink. Best for bold brushwork and silhouettes.'}
          </p>
        </Section>
      )}
      {!simple && (
        <Section title={logo ? 'What counts as a shape' : 'What counts as a line'}>
          {!logo && (
            <>
              <Slider label="Sensitivity" hint="Higher picks up lighter marks" {...tune('sensitivity')} />
              <Slider label="Follow fading lines" hint="How far a line is followed as it gets fainter" {...tune('faint')} />
              <Slider label="Blend passes" hint="Merges pencil grain and lines drawn over each other" {...tune('blend')} />
            </>
          )}
          <Slider label="Ignore specks" hint="Skips dust and small dots" {...tune('specks')} />
          {centre && (
            <>
              <Slider label="Shortest line" hint="Drops lines shorter than this" {...tune('minLength')} />
              <Slider label="Trim side twigs" hint="Removes tiny branches along a line" {...tune('spurs')} />
              <Switch
                label="Follow through crossings"
                hint="Two lines that cross stay two lines"
                checked={p.joinCrossings}
                onChange={(joinCrossings) => {
                  setExtract({ joinCrossings, mode: 'custom' });
                  endMerge();
                }}
              />
              <Switch
                label="Fill solid areas"
                hint="Inked-in areas become shapes"
                checked={p.solidAreas}
                onChange={(solidAreas) => {
                  setExtract({ solidAreas, mode: 'custom' });
                  endMerge();
                }}
              />
              <Switch
                label="Keep pencil tone"
                hint="Pale lines stay pale"
                checked={p.keepTone}
                onChange={(keepTone) => {
                  setExtract({ keepTone, mode: 'custom' });
                  endMerge();
                }}
              />
            </>
          )}
        </Section>
      )}
      {stats && (
        <Section title="Found">
          <dl className="facts num">
            {!logo && (
              <>
                <dt>Strokes</dt>
                <dd>{stats.strokes}</dd>
              </>
            )}
            <dt>Filled shapes</dt>
            <dd>{stats.shapes}</dd>
            {!logo && (
              <>
                <dt>Crossings and joints</dt>
                <dd>{stats.junctions}</dd>
              </>
            )}
            {centre && (
              <>
                <dt>Usual thickness</dt>
                <dd>{stats.medianWidth.toFixed(1)} px</dd>
              </>
            )}
            <dt>Specks ignored</dt>
            <dd>{stats.specksRemoved}</dd>
          </dl>
          <button className="btn" onClick={() => void extractLines(true)}>
            Trace again
          </button>
        </Section>
      )}
    </Panel>
  );
}

function RefineSliders({ p, set }: { p: RefineParams; set: (q: Partial<RefineParams>) => void }) {
  const tune = (key: keyof RefineParams) => ({ value: p[key] as number, onChange: (v: number) => set({ [key]: v }), onEnd: endMerge });
  return (
    <>
      <Slider label="Smoothness" hint="Irons out the shake of the hand. 0 keeps the traced line." {...tune('strength')} />
    </>
  );
}
function MoreRefine({ p, set }: { p: RefineParams; set: (q: Partial<RefineParams>) => void }) {
  const unit = pixelUnit(useDoc().width, useDoc().height);
  const tune = (key: keyof RefineParams) => ({ value: p[key] as number, onChange: (v: number) => set({ [key]: v }), onEnd: endMerge });
  return (
    <>
      <Slider label="Keep small shapes" hint="Protects deliberate bumps, curls and dents" {...tune('detail')} />
      <Slider label="Keep corners" hint="Higher keeps gentler corners sharp" {...tune('corners')} />
      <Slider
        label="Furthest move, px"
        hint="No point ever moves further than this, apart from circles that are made round"
        {...tune('maxDisplacement')}
        min={0.2}
        max={Math.round(24 * unit)}
        step={0.1}
      />
      <Slider
        label="Straighten sides, px"
        hint="A side between two corners that strays less than this from a straight line becomes one. 0 is off."
        {...tune('straight')}
        min={0}
        max={Math.round(4 * unit)}
        step={0.1}
      />
      <Slider label="Curve flow" hint="How long a wobble can be and still be smoothed" {...tune('smoothness')} />
      <Slider label="Fewer points" hint="Simpler curves are easier to edit" {...tune('simplify')} />
    </>
  );
}

export function RefinePanel() {
  const doc = useDoc(),
    scan = doc.scan!,
    p = scan.refine,
    m = scan.metrics;
  const unit = pixelUnit(doc.width, doc.height),
    logo = scan.extract.mode === 'logo',
    simple = logo && scan.extract.simple;
  const refined = objectsOfRole(doc, 'refined');
  return (
    <Panel
      name="Refine"
      footer={
        <>
          <button className="btn primary wide" onClick={() => void goTo('draw')}>
            Draw on it
          </button>
          <button
            className="btn wide"
            onClick={() => {
              void goTo('draw').then(() => setTool('fill'));
            }}
          >
            <PaintBucket size={14} />
            Colour it
          </button>
        </>
      }
    >
      <Section title="Smoothness">
        {simple ? (
          <p className="note">These shapes are measured straight from your picture, so there is nothing to smooth. Draw on it to move their points.</p>
        ) : (
          <RefineSliders p={p} set={setRefine} />
        )}
        {!logo && (
          <Switch
            label="Make circles round"
            hint="A line plainly meant as a circle becomes a true one, also when part of it is hidden. Ovals, faces and other shapes stay as you drew them"
            checked={p.round}
            onChange={(round) => {
              setRefine({ round }, round ? 'Make circles round' : 'Leave circles as drawn');
              endMerge();
            }}
          />
        )}
        {!logo && (
          <Switch
            label="Tidy line ends"
            hint="Closes shapes that are almost closed, leads lines up to the one they meet, and takes off short tails"
            checked={p.tidyEnds}
            onChange={(tidyEnds) => {
              setRefine({ tidyEnds }, tidyEnds ? 'Tidy line ends' : 'Leave line ends');
              endMerge();
            }}
          />
        )}
      </Section>
      {!simple && (
        <Section title="Fine control" open={false}>
          <MoreRefine p={p} set={setRefine} />
          <button
            className="btn"
            onClick={() => {
              setRefine(refineFor(scan.extract.mode, doc.width, doc.height), 'Reset correction');
              endMerge();
            }}
          >
            Reset to defaults
          </button>
        </Section>
      )}{' '}
      {!logo && (
        <>
          <Section title="Thickness">
            <Segments
              label="Line thickness"
              value={p.widthMode}
              onChange={(widthMode) => {
                setRefine({ widthMode });
                endMerge();
              }}
              options={[
                { value: 'original', label: 'As drawn' },
                { value: 'uniform', label: 'All the same' },
              ]}
            />
            {p.widthMode === 'original' ? (
              <>
                <Slider
                  label="Even out"
                  hint="Softens accidental thick and thin spots"
                  value={p.widthConsistency}
                  onChange={(widthConsistency) => setRefine({ widthConsistency })}
                  onEnd={endMerge}
                />
                <Slider
                  label="Scale"
                  value={p.widthScale}
                  min={0.2}
                  max={3}
                  step={0.05}
                  unit="×"
                  onChange={(widthScale) => setRefine({ widthScale })}
                  onEnd={endMerge}
                />
              </>
            ) : (
              <Slider
                label="Thickness, px"
                value={p.uniformWidth}
                min={0.5}
                max={Math.round(24 * unit)}
                step={0.1}
                onChange={(uniformWidth) => setRefine({ uniformWidth })}
                onEnd={endMerge}
              />
            )}
          </Section>
          <Section title="Small gaps">
            <Switch
              label="Join accidental gaps"
              hint="Only where direction, distance and thickness agree"
              checked={p.gaps}
              onChange={(gaps) => {
                setRefine({ gaps });
                endMerge();
              }}
            />
            <Slider
              label="Widest gap, px"
              disabled={!p.gaps}
              value={p.maxGap}
              min={2}
              max={Math.round(60 * unit)}
              onChange={(maxGap) => setRefine({ maxGap })}
              onEnd={endMerge}
            />
            <Slider
              label="Readiness to join"
              hint="Higher joins on weaker evidence"
              disabled={!p.gaps}
              value={p.gapSensitivity}
              onChange={(gapSensitivity) => setRefine({ gapSensitivity })}
              onEnd={endMerge}
            />
          </Section>
        </>
      )}
      {m && (
        <Section title="What changed">
          <dl className="facts num">
            <dt>Average move</dt>
            <dd>{m.meanDisplacement.toFixed(2)} px</dd>
            <dt>Largest move</dt>
            <dd>{m.maxDisplacement.toFixed(1)} px</dd>
            <dt>Corners kept</dt>
            <dd>
              {m.cornersAfter} of {m.cornersBefore}
            </dd>
            <dt>Wobble left</dt>
            <dd>{Math.round(m.roughness * 100)}%</dd>
            <dt>Gaps joined</dt>
            <dd>{scan.gapsJoined}</dd>
            <dt>Editing points</dt>
            <dd>
              {countNodes(objectsOfRole(doc, 'extracted'))} → {countNodes(refined)}
            </dd>
          </dl>
          <button className="btn" onClick={() => setView({ compare: 'moved' })}>
            Show where lines moved
          </button>
        </Section>
      )}
    </Panel>
  );
}

function SelectionPanel() {
  const doc = useDoc(),
    selection = useEditor((s) => s.selection),
    nodes = useEditor((s) => s.nodes),
    tool = useEditor((s) => s.tool);
  const chosen = selectedObjects(),
    [own, setOwn] = useState<RefineParams>(() => doc.scan?.refine ?? refineDefaultsFor(doc.width, doc.height));
  const first = chosen[0],
    pieces = pickedPieces().length > 0;
  if (!first || !selection.size) return null;
  const strokes = chosen.filter((o) => o.kind === 'stroke'),
    filled = chosen.filter((o) => o.fill),
    onlyFilled = filled.length === chosen.length;
  const flip = (sx: number, sy: number) => {
    const b = selectionBox();
    if (b) editSelected('Flip', (o) => ({ ...transformObject(o, scaling(sx, sy, { x: b.x + b.width / 2, y: b.y + b.height / 2 }), false), edited: true }));
  };
  const snap = (shape: SnapShape) =>
    editSelected('Make geometric', (o) => (o.kind === 'stroke' ? { ...o, edited: true, paths: o.paths.map((p) => snapPath(p, shape)) } : o));
  return (
    <>
      {chosen.length === 1 && first.text && <TextSection key={first.id} o={first} />}
      <Section
        title={
          pieces
            ? piecesName(chosen)
            : chosen.length > 1
              ? `${chosen.length} ${strokes.length ? 'strokes' : 'shapes'} selected`
              : first.kind === 'shape'
                ? first.text
                  ? 'Selected text'
                  : first.picture
                    ? 'Selected picture'
                    : first.origin === 'fill'
                      ? 'Coloured area'
                      : 'Selected shape'
                : 'Selected stroke'
        }
      >
        {pieces && (
          <>
            <ReachChoice />
            <PieceColor />
            <p className="note">Lighter and darker shades follow the colour. Drag to move it, or pull a corner to size it.</p>
          </>
        )}
        {!pieces && chosen.some((o) => !o.fill && !o.picture) && (
          // Coloured areas keep their own paint when lines are recoloured along with them.
          <ColorRow
            value={chosen.find((o) => !o.fill && !o.picture)!.color}
            onChange={(color) => editSelected('Colour', (o) => (o.fill ? o : { ...o, color }), 'color')}
          />
        )}
        {strokes.length > 0 && (
          <Slider
            label="Thickness, px"
            value={averageWidth(strokes[0]!)}
            min={0.2}
            max={60}
            step={0.1}
            onChange={(w) => editSelected('Thickness', (o) => (o.kind === 'stroke' ? { ...setObjectWidth(o, w), edited: true } : o), 'width')}
            onEnd={endMerge}
          />
        )}
        <Slider
          label="Opacity"
          value={first.opacity * 100}
          onChange={(v) => editSelected('Opacity', (o) => ({ ...o, opacity: v / 100 }), 'opacity')}
          onEnd={endMerge}
        />
        <div style={{ display: 'flex', gap: 2, margin: '0 -6px' }}>
          <IconButton label="Duplicate" keys="Mod+D" onClick={duplicateSelected}>
            <Copy size={16} />
          </IconButton>
          <IconButton label="Flip left to right" onClick={() => flip(-1, 1)}>
            <FlipHorizontal2 size={16} />
          </IconButton>
          <IconButton label="Flip top to bottom" onClick={() => flip(1, -1)}>
            <FlipVertical2 size={16} />
          </IconButton>
          <IconButton
            label="Lock"
            onClick={() => {
              editSelected('Lock', (o) => ({ ...o, locked: true }));
              useEditor.setState({ selection: new Set() });
            }}
          >
            <Lock size={16} />
          </IconButton>
          {chosen.some((o) => o.raw?.length && o.origin === 'scan') && (
            <IconButton label="Back to the traced line" onClick={restoreSelection}>
              <Undo2 size={16} />
            </IconButton>
          )}
          <IconButton label="Delete" keys="Delete" onClick={deleteSelected}>
            <Trash2 size={16} />
          </IconButton>
        </div>
      </Section>
      {tool === 'node' && chosen.length === 1 && (
        <Section title="Points">
          <div className="buttons">
            <button className="btn" onClick={addPoints}>
              <Plus size={14} />
              Add
            </button>
            <button className="btn" disabled={!nodes.length} onClick={removePoints}>
              <Minus size={14} />
              Remove
            </button>
          </div>
          <button className="btn" disabled={!nodes.length} onClick={toggleCorner}>
            <CornerUpRight size={14} />
            Corner or smooth
          </button>
          <p className="note">Double-click the line to add a point there. Drag a round handle to bend the curve; hold Alt to move one side only.</p>
        </Section>
      )}
      {!(pieces && chosen.length > 1) && chosen.some((o) => o.kind === 'shape' && !o.picture) && !chosen.every((o) => o.origin === 'fill') && (
        <TrimSection list={chosen.filter((o) => o.kind === 'shape')} />
      )}
      {onlyFilled && !(pieces && chosen.length > 1) && (
        <>
          <PaintControls paint={paintOf(first)!} set={setPaint} />
          <LightSection />
        </>
      )}
      <Section title="Place on the page" open={false}>
        <div className="buttons">
          <button className="btn" onClick={() => centreSelected('across')}>
            Centre across
          </button>
          <button className="btn" onClick={() => centreSelected('down')}>
            Centre down
          </button>
          <button className="btn" onClick={() => orderSelected('front')}>
            To the front
          </button>
          <button className="btn" onClick={() => orderSelected('back')}>
            To the back
          </button>
        </div>
      </Section>
      {chosen.some((o) => !o.text && !o.picture && !o.fill) && (
        <Section title="Refine selection" open={false}>
          <RefineSliders p={own} set={(q) => setOwn({ ...own, ...q })} />
          <MoreRefine p={own} set={(q) => setOwn({ ...own, ...q })} />
          <button className="btn" onClick={() => refineSelection(own)}>
            Apply to selection
          </button>
        </Section>
      )}
      {strokes.length > 0 && (
        <Section title="Make geometric" open={false}>
          <p className="note">Replaces your line with a perfect form. Only clear circles are made round without asking, and Refine has a switch for that.</p>
          <div className="buttons">
            {(['line', 'arc', 'circle', 'ellipse', 'rectangle'] as const).map((s) => (
              <button key={s} className="btn" onClick={() => snap(s)}>
                {{ line: 'Straight line', arc: 'Arc', circle: 'Circle', ellipse: 'Ellipse', rectangle: 'Rectangle' }[s]}
              </button>
            ))}
          </div>
        </Section>
      )}
    </>
  );
}

const SIZED = { pencil: 'Pencil', pen: 'Pen', brush: 'Brush', eraser: 'Eraser', path: 'Curve', line: 'Line', rect: 'Rectangle', ellipse: 'Ellipse' } as const;

/** Selecting without a keyboard: everything, nothing, or every line of one colour. */
function SelectSection() {
  const doc = useDoc(),
    selection = useEditor((s) => s.selection);
  const all = selectable(doc),
    lines = all.filter((o) => !o.fill || (o.group && hasPieces(doc))),
    colors = new Map<string, number>();
  if (!all.length) return null;
  for (const o of lines) colors.set(o.color, (colors.get(o.color) ?? 0) + 1);
  const list = [...colors].sort((a, b) => b[1] - a[1]).slice(0, 8);
  return (
    <Section title="Select">
      {!selection.size && hasPieces(doc) && (
        <>
          <ReachChoice />
          <p className="note">Tap a letter or any other part of the picture. Then recolour it, move it or size it.</p>
        </>
      )}
      <div className="buttons">
        <button className="btn" disabled={selection.size === all.length} onClick={() => selectAll()}>
          Select all
        </button>
        <button className="btn" disabled={!selection.size} onClick={() => select([])}>
          Select none
        </button>
      </div>
      {colors.size > 1 && (
        <div className="same-color" role="group" aria-label="Select by colour">
          {list.map(([color, n]) => (
            <button
              key={color}
              type="button"
              onClick={() => selectAll(color)}
              aria-label={`Select every ${colorName(color).toLowerCase()} ${hasPieces(doc) ? 'shape' : 'line'}, ${n}`}
            >
              <i style={{ background: color }} />
              <span>All {colorName(color).toLowerCase()}</span>
              <small>{n}</small>
            </button>
          ))}
        </div>
      )}
      {!selection.size && <p className="note">Then pick a colour, thickness or opacity for all of them at once.</p>}
    </Section>
  );
}

export function DrawPanel() {
  const doc = useDoc(),
    { tool, tools, view, selection } = useEditor();
  const sized = tool in SIZED ? (tool as keyof typeof SIZED) : null;
  const key = tool === 'pencil' || tool === 'brush' || tool === 'eraser' ? tool : 'pen';
  if (tool === 'fill') return <ColourPanel />;
  return (
    <Panel name="Draw">
      {selection.size > 0 && <SelectionPanel key={[...selection].slice(0, 3).join()} />}
      {doc.guide && !selection.size && !sized && <PageSections />}
      {(!sized || selection.size > 0) && <SelectSection />}
      {sized && (
        <Section title={SIZED[sized]}>
          {tool !== 'eraser' && <ColorRow value={tools.color} onChange={(color) => setTools({ color })} />}
          <Slider label="Size, px" value={tools[key]} min={0.5} max={tool === 'eraser' ? 200 : 80} step={0.5} onChange={(v) => setTools({ [key]: v })} />
          {tool !== 'eraser' && <Slider label="Opacity" value={tools.opacity * 100} min={5} onChange={(v) => setTools({ opacity: v / 100 })} />}
          {['pencil', 'pen', 'brush'].includes(tool) && (
            <Slider label="Steady hand" hint="Calms new lines as you draw them" value={tools.steady} onChange={(steady) => setTools({ steady })} />
          )}
          {tool === 'path' && <p className="note">Click to place points, drag to bend. Click the first point to close the curve, or press Enter to finish.</p>}
        </Section>
      )}
      {!sized && !selection.size && (
        <Section title="Nothing selected">
          <p className="note">
            {tool === 'text'
              ? 'Tap where the text should go, or tap text to change it.'
              : tool === 'node'
                ? 'Click a line to see its points.'
                : 'Click a line to change it, drag across several, or pick a drawing tool.'}
          </p>
        </Section>
      )}
      {doc.scan && (
        <Section title="Original underneath">
          <Segments
            label="Original underneath"
            value={view.reference}
            onChange={(reference) => setView({ reference })}
            options={[
              { value: 'off', label: 'Off' },
              { value: 'blue', label: 'Blue pencil', hint: 'Your drawing in light blue, like an animator’s underdrawing' },
              { value: 'photo', label: 'Photo' },
            ]}
          />
          <Slider
            label="Strength"
            value={view.referenceOpacity * 100}
            min={5}
            disabled={view.reference === 'off'}
            onChange={(v) => setView({ referenceOpacity: v / 100 })}
          />
        </Section>
      )}
      <Section title="Canvas" open={!doc.scan}>
        <Segments
          label="Canvas background"
          value={doc.background === 'transparent' ? 'clear' : doc.background === '#ffffff' ? 'white' : doc.background === '#1d1f21' ? 'dark' : 'own'}
          onChange={(v) =>
            change('Canvas background', (d) => ({ ...d, background: { clear: 'transparent', white: '#ffffff', dark: '#1d1f21', own: '#f3ead8' }[v] }))
          }
          options={[
            { value: 'white', label: 'White' },
            { value: 'dark', label: 'Dark' },
            { value: 'clear', label: 'Clear' },
            { value: 'own', label: 'Own' },
          ]}
        />
        {doc.background !== 'transparent' && (
          <ColorRow value={doc.background} onChange={(background) => change('Canvas background', (d) => ({ ...d, background }), 'background')} />
        )}
        <Switch label="Grid" checked={view.grid} onChange={(grid) => setView({ grid })} />
      </Section>
    </Panel>
  );
}
