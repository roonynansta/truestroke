import { useEffect, useRef, useState } from 'react';
import type { FontData, Trim, VectorObject } from '@truestroke/core';
import { capHeight, missingLetters, objectBounds, textAt, textObject } from '@truestroke/core';
import { deleteSelected, editSelected, endMerge, useDoc, useEditor } from '../state/editor';
import { changeText, fontNow, FONTS, goodOutline, loadFont } from '../state/text';
import { drawObject } from '../canvas/compose';
import { Section, Segments, Slider, Switch } from '../ui/kit';
import { ColorRow } from './parts';

/** The name of a lettering, written in itself. */
function Sample({ id, name }: { id: string; name: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let gone = false;
    const draw = (f: FontData) => {
      const c = ref.current?.getContext('2d');
      if (gone || !c) return;
      const { width: w, height: h } = c.canvas,
        o = textObject(textAt(w / 2, h / 2, { value: name, font: id, fit: { width: w * 0.86, height: h * 0.52 } }), f, {
          color: getComputedStyle(ref.current!).color.replace(/[^\d,]/g, '') ? hex(getComputedStyle(ref.current!).color) : '#808080',
        });
      c.clearRect(0, 0, w, h);
      if (o) drawObject(c, o);
    };
    const now = () => void loadFont(id).then(draw, () => undefined);
    now();
    addEventListener('truestroke-theme', now);
    return () => {
      gone = true;
      removeEventListener('truestroke-theme', now);
    };
  }, [id, name]);
  return <canvas ref={ref} width={180} height={72} aria-hidden />;
}
const hex = (rgb: string): string =>
  `#${(rgb.match(/\d+(\.\d+)?/g) ?? ['128', '128', '128'])
    .slice(0, 3)
    .map((v) => Math.round(Number(v)).toString(16).padStart(2, '0'))
    .join('')}`;

export function TextSection({ o }: { o: VectorObject }) {
  const t = o.text!,
    doc = useDoc(),
    typing = useEditor((s) => s.typing === o.id),
    box = useRef<HTMLTextAreaElement>(null),
    [draft, setDraft] = useState<string | null>(null);
  useEffect(() => {
    if (!typing || !box.current) return;
    box.current.focus();
    box.current.select();
    useEditor.setState({ typing: null });
  }, [typing]);
  const f = fontNow(t.font),
    missing = f ? missingLetters(draft ?? t.value, f) : [],
    cap = capHeight(t),
    k = cap / t.size || 1;
  return (
    <>
      <Section title="Text">
        <textarea
          ref={box}
          className="input words"
          aria-label="Words"
          rows={Math.min(4, (draft ?? t.value).split('\n').length + 1)}
          maxLength={300}
          value={draft ?? t.value}
          onChange={(e) => {
            setDraft(e.target.value);
            if (e.target.value.trim()) changeText({ value: e.target.value }, `words:${o.id}`);
          }}
          onBlur={() => {
            if (draft !== null && !draft.trim()) deleteSelected();
            setDraft(null);
            endMerge();
          }}
        />
        {missing.length > 0 && (
          <p className="note" role="status">
            This lettering has no {missing.slice(0, 6).join(' ')}. Try another one.
          </p>
        )}
        <div className="fonts" role="radiogroup" aria-label="Lettering">
          {FONTS.map((q) => (
            <label key={q.id}>
              <input
                type="radio"
                name="lettering"
                aria-label={q.name}
                checked={t.font === q.id}
                onChange={() => {
                  changeText({ font: q.id }, 'font');
                  endMerge();
                }}
              />
              <Sample id={q.id} name={q.name} />
            </label>
          ))}
        </div>
        <Slider
          label="Letter height, px"
          value={cap}
          min={4}
          max={Math.round(Math.max(doc.height, cap))}
          onChange={(v) => changeText({ size: v / k }, 'size')}
          onEnd={endMerge}
        />
      </Section>
      <Section title="Letter shape" open={false}>
        <Slider label="Bend" hint="Sets the line on an arch" value={t.curve} min={-100} onChange={(curve) => changeText({ curve }, 'curve')} onEnd={endMerge} />
        <Slider label="Lean" unit="°" value={t.slant} min={-30} max={30} onChange={(slant) => changeText({ slant }, 'slant')} onEnd={endMerge} />
        <Slider label="Letter spacing" value={t.spacing} min={-20} max={100} onChange={(spacing) => changeText({ spacing }, 'spacing')} onEnd={endMerge} />
        {t.value.includes('\n') && (
          <>
            <Slider
              label="Line spacing"
              value={t.leading}
              min={0.9}
              max={2.5}
              step={0.05}
              onChange={(leading) => changeText({ leading }, 'leading')}
              onEnd={endMerge}
            />
            <Segments
              label="Line up"
              value={t.align}
              onChange={(align) => {
                changeText({ align }, 'align');
                endMerge();
              }}
              options={[
                { value: 'left', label: 'Left' },
                { value: 'center', label: 'Middle' },
                { value: 'right', label: 'Right' },
              ]}
            />
          </>
        )}
      </Section>
    </>
  );
}

/** An outline and a solid block behind filled shapes and letters. */
export function TrimSection({ list }: { list: VectorObject[] }) {
  const first = list[0]!,
    { outline, block } = first.trim ?? {},
    usual = goodOutline(first),
    b = objectBounds(first),
    most = first.text ? capHeight(first.text) : Math.max(20, Math.min(b?.width ?? 0, b?.height ?? 0));
  const set = (p: Partial<Trim>, label: string, key: string) =>
    editSelected(
      label,
      (o) => {
        if (o.kind !== 'shape') return o;
        const trim: Trim = { ...o.trim, ...p };
        for (const q of ['outline', 'block'] as const) if (!trim[q]) delete trim[q];
        const { trim: _old, ...rest } = o;
        return Object.keys(trim).length ? { ...rest, trim } : rest;
      },
      key,
    );
  const depth = block ? Math.hypot(block.x, block.y) : 0,
    turn = block ? Math.round((Math.atan2(block.y, block.x) * 180) / Math.PI) : 0,
    aim = (d: number, a: number) => ({ x: Math.cos((a * Math.PI) / 180) * d, y: Math.sin((a * Math.PI) / 180) * d });
  return (
    <Section title="Outline and depth">
      <Switch
        label="Outline"
        hint="Keeps it readable on any background"
        checked={!!outline}
        onChange={(on) => set({ outline: on ? { color: '#17181b', width: usual } : (undefined as never) }, on ? 'Outline on' : 'Outline off', '')}
      />
      {outline && (
        <>
          <ColorRow
            value={outline.color}
            onChange={(color) => set({ outline: { ...outline, color } }, 'Outline colour', 'outline-colour')}
            name="Outline colour"
          />
          <Slider
            label="Outline, px"
            value={outline.width}
            min={0.5}
            max={Math.max(4, Math.round(most * 0.35))}
            step={0.5}
            onChange={(width) => set({ outline: { ...outline, width } }, 'Outline width', 'outline-width')}
            onEnd={endMerge}
          />
        </>
      )}
      <Switch
        label="Solid block behind"
        hint="Makes it stand up from the page"
        checked={!!block}
        onChange={(on) =>
          set({ block: on ? { color: outline?.color ?? '#17181b', ...aim(usual * 1.4, 60) } : (undefined as never) }, on ? 'Block on' : 'Block off', '')
        }
      />
      {block && (
        <>
          <ColorRow value={block.color} onChange={(color) => set({ block: { ...block, color } }, 'Block colour', 'block-colour')} name="Block colour" />
          <Slider
            label="Depth, px"
            value={depth}
            min={1}
            max={Math.max(6, Math.round(most * 0.7))}
            step={0.5}
            onChange={(v) => set({ block: { ...block, ...aim(v, turn) } }, 'Block depth', 'block-depth')}
            onEnd={endMerge}
          />
          <Slider
            label="Direction"
            unit="°"
            value={turn}
            min={-180}
            max={180}
            step={5}
            onChange={(v) => set({ block: { ...block, ...aim(depth, v) } }, 'Block direction', 'block-turn')}
            onEnd={endMerge}
          />
        </>
      )}
    </Section>
  );
}
