import { memo, useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Copy, Ellipsis, Eye, EyeOff, Image, Lock, LockOpen, MousePointer2, Paintbrush, Pencil, Plus, Spline, Trash2 } from 'lucide-react';
import type { Layer } from '@truestroke/core';
import { addLayer, canRemoveLayer, duplicateLayer, findLayer, moveLayer, rasterLayer, removeLayer, updateLayer, vectorLayer } from '@truestroke/core';
import { useApp } from '../state/app';
import { onAssetReady } from '../state/assets';
import { change, endMerge, select, setTool, useDoc } from '../state/editor';
import { drawLayer } from '../canvas/compose';
import { IconButton, Menu, MenuItem, Slider, Switch } from '../ui/kit';
import { ColorRow } from './parts';

const Thumb = memo(function Thumb({ layer, width, height, ground }: { layer: Layer; width: number; height: number; ground: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let timer = 0;
    const draw = () => {
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        const c = ref.current?.getContext('2d');
        if (!c) return;
        const k = Math.min(52 / width, 48 / height);
        c.canvas.width = Math.max(1, width * k);
        c.canvas.height = Math.max(1, height * k);
        c.scale(k, k);
        drawLayer(c, { ...layer, opacity: 1 }, { width, height }, null, undefined, { small: true });
        // Thin lines all but vanish at this size. Laying the picture over itself brings them back.
        c.resetTransform();
        if (layer.type === 'vector' && layer.role !== 'colour') for (let i = 0; i < 2; i++) c.drawImage(c.canvas, 0, 0);
      }, 250);
    };
    draw();
    const off = onAssetReady(draw);
    return () => {
      clearTimeout(timer);
      off();
    };
  }, [layer, width, height]);
  const empty = layer.type === 'vector' ? !layer.objects.length : !layer.asset && !layer.marks.length;
  return (
    <span className="layer-kind" aria-hidden>
      {empty ? layer.type === 'vector' ? <Spline size={13} /> : <Image size={13} /> : <canvas ref={ref} style={{ background: ground }} />}
    </span>
  );
});

export function Layers() {
  const doc = useDoc(),
    [renaming, setRenaming] = useState<string | null>(null),
    [drag, setDrag] = useState<{ id: string; over: string | null } | null>(null);
  const active = findLayer(doc, doc.activeLayer),
    n = doc.layers.length;
  const set = (l: Layer, p: Partial<Layer>, label: string, merge: string | null = null) =>
    change(label, (d) => updateLayer(d, l.id, (q) => ({ ...q, ...p }) as Layer), merge);
  const toggleLock = (l: Layer) => {
    if (l.role === 'original') {
      useApp.getState().toast('The original photograph stays protected. Duplicate it to draw on a copy.');
      return;
    }
    set(l, { locked: !l.locked }, l.locked ? 'Unlock layer' : 'Lock layer');
  };
  const index = (id: string) => doc.layers.findIndex((l) => l.id === id);
  const drop = () => {
    if (drag?.over && drag.over !== drag.id) change('Reorder layers', (d) => moveLayer(d, drag.id, index(drag.over!)));
    setDrag(null);
  };
  return (
    <section className="layers" aria-label="Layers">
      <div className="layers-head">
        <span>Layers</span>
        <Menu label="Add layer" icon={<Plus size={16} />} small>
          <MenuItem icon={<Spline size={15} />} onClick={() => change('Add layer', (d) => addLayer(d, vectorLayer(`Layer ${n + 1}`), d.activeLayer))}>
            Stroke layer
          </MenuItem>
          <MenuItem icon={<Paintbrush size={15} />} onClick={() => change('Add layer', (d) => addLayer(d, rasterLayer(`Paint ${n + 1}`), d.activeLayer))}>
            Paint layer
          </MenuItem>
        </Menu>
        <Menu label="Layer actions" icon={<Ellipsis size={16} />} small>
          <MenuItem icon={<Pencil size={15} />} onClick={() => active && setRenaming(active.id)}>
            Rename
          </MenuItem>
          <MenuItem icon={<Copy size={15} />} onClick={() => active && change('Duplicate layer', (d) => duplicateLayer(d, active.id))}>
            Duplicate
          </MenuItem>
          <MenuItem
            icon={<ArrowUp size={15} />}
            disabled={!active || index(active.id) === n - 1}
            onClick={() => active && change('Move layer up', (d) => moveLayer(d, active.id, index(active.id) + 1))}
          >
            Move up
          </MenuItem>
          <MenuItem
            icon={<ArrowDown size={15} />}
            disabled={!active || index(active.id) === 0}
            onClick={() => active && change('Move layer down', (d) => moveLayer(d, active.id, index(active.id) - 1))}
          >
            Move down
          </MenuItem>
          <MenuItem
            icon={<MousePointer2 size={15} />}
            disabled={active?.type !== 'vector' || !active.objects.length || active.locked}
            onClick={() => {
              if (active?.type !== 'vector') return;
              setTool('select');
              select(active.objects.filter((o) => o.visible && !o.locked).map((o) => o.id));
            }}
          >
            Select all on it
          </MenuItem>
          <hr />
          <MenuItem
            icon={<Trash2 size={15} />}
            disabled={!active || !canRemoveLayer(doc, active)}
            onClick={() => active && change('Delete layer', (d) => removeLayer(d, active.id))}
          >
            Delete
          </MenuItem>
        </Menu>
      </div>
      <ul className="layer-list">
        {[...doc.layers].reverse().map((l) => (
          <li
            key={l.id}
            className={`layer ${l.id === doc.activeLayer ? 'active' : ''} ${l.visible ? '' : 'off'} ${drag?.over === l.id && drag.id !== l.id ? 'over-top' : ''}`}
            draggable={renaming !== l.id}
            onDragStart={(e) => {
              e.dataTransfer.effectAllowed = 'move';
              e.dataTransfer.setData('text/plain', l.name);
              setDrag({ id: l.id, over: null });
            }}
            onDragOver={(e) => {
              if (drag) {
                e.preventDefault();
                if (drag.over !== l.id) setDrag({ ...drag, over: l.id });
              }
            }}
            onDrop={(e) => {
              e.preventDefault();
              e.stopPropagation();
              drop();
            }}
            onDragEnd={() => setDrag(null)}
          >
            <IconButton
              small
              label={l.visible ? `Hide ${l.name}` : `Show ${l.name}`}
              aria-pressed={undefined}
              onClick={() => set(l, { visible: !l.visible }, l.visible ? 'Hide layer' : 'Show layer')}
            >
              {l.visible ? <Eye size={15} /> : <EyeOff size={15} />}
            </IconButton>
            <Thumb layer={l} width={doc.width} height={doc.height} ground={doc.background === 'transparent' ? '#ffffff' : doc.background} />
            {renaming === l.id ? (
              <input
                className="input"
                aria-label="Layer name"
                defaultValue={l.name}
                autoFocus
                onFocus={(e) => e.target.select()}
                onBlur={(e) => {
                  const name = e.target.value.trim();
                  if (name && name !== l.name) set(l, { name }, 'Rename layer');
                  setRenaming(null);
                }}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === 'Enter') e.currentTarget.blur();
                  if (e.key === 'Escape') {
                    e.currentTarget.value = l.name;
                    e.currentTarget.blur();
                  }
                }}
              />
            ) : (
              <button
                type="button"
                className="layer-name"
                aria-pressed={l.id === doc.activeLayer}
                onClick={() => change('Choose layer', (d) => (d.activeLayer === l.id ? d : { ...d, activeLayer: l.id }), 'active-layer')}
                onDoubleClick={() => setRenaming(l.id)}
              >
                {l.name}
              </button>
            )}
            <IconButton small label={l.locked ? `Unlock ${l.name}` : `Lock ${l.name}`} data-quiet={l.locked ? undefined : ''} onClick={() => toggleLock(l)}>
              {l.locked ? <Lock size={13} /> : <LockOpen size={13} />}
            </IconButton>
          </li>
        ))}
      </ul>
      {active && (
        <div className="layers-foot">
          <Slider
            label="Layer opacity"
            value={active.opacity * 100}
            onChange={(v) => set(active, { opacity: v / 100 }, 'Layer opacity', `layer-opacity:${active.id}`)}
            onEnd={endMerge}
          />
          {active.type === 'vector' && active.role !== 'colour' && active.role !== 'extracted' && (
            <>
              <Switch
                label="Sticker edge"
                hint="One even edge around everything on this layer"
                checked={!!active.edge}
                onChange={(on) =>
                  set(
                    active,
                    { edge: on ? { color: '#ffffff', width: Math.round(Math.max(doc.width, doc.height) * 0.007) } : undefined } as never,
                    on ? 'Edge on' : 'Edge off',
                  )
                }
              />
              {active.edge && (
                <>
                  <ColorRow
                    value={active.edge.color}
                    onChange={(color) => set(active, { edge: { ...active.edge!, color } }, 'Edge colour', `edge-colour:${active.id}`)}
                    name="Edge colour"
                  />
                  <Slider
                    label="Edge, px"
                    value={active.edge.width}
                    min={1}
                    max={Math.round(Math.max(doc.width, doc.height) * 0.04)}
                    onChange={(width) => set(active, { edge: { ...active.edge!, width } }, 'Edge width', `edge-width:${active.id}`)}
                    onEnd={endMerge}
                  />
                </>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
