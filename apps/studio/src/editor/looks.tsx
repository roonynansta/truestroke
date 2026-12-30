import type { AreaRole, LogoTheme, Material, Tones } from '@truestroke/core';
import { LOGO_THEMES } from '@truestroke/core';
import { useDoc, useEditor } from '../state/editor';
import { applyTheme, paintPicked } from '../state/look';

/** Pairs of tones for one area: the lit top and the bottom. */
export const TONES: readonly { name: string; tones: Tones }[] = [
  { name: 'Gold', tones: ['#ffe552', '#ff8b12'] },
  { name: 'Orange', tones: ['#ffb13d', '#e8441a'] },
  { name: 'Red', tones: ['#ff5b45', '#b8122f'] },
  { name: 'Dark red', tones: ['#c91c37', '#6b0a26'] },
  { name: 'Pink', tones: ['#ff9ecb', '#e5358c'] },
  { name: 'Purple', tones: ['#b06cff', '#4f1fb0'] },
  { name: 'Violet', tones: ['#8d7bff', '#3a2ab0'] },
  { name: 'Blue', tones: ['#3fb6ff', '#1650cf'] },
  { name: 'Sky', tones: ['#9be7ff', '#2f9de8'] },
  { name: 'Teal', tones: ['#4fe3cb', '#0f8f97'] },
  { name: 'Green', tones: ['#a4e05c', '#2c9440'] },
  { name: 'Dark green', tones: ['#3fa65a', '#0f4f35'] },
  { name: 'Brown', tones: ['#e0a565', '#87491f'] },
  { name: 'Dark brown', tones: ['#a86a43', '#4d2816'] },
  { name: 'Cream', tones: ['#fff9e3', '#e3c48c'] },
  { name: 'White', tones: ['#ffffff', '#bcd2ee'] },
  { name: 'Silver', tones: ['#eef3f8', '#8294a8'] },
  { name: 'Grey', tones: ['#9aa4b0', '#4b5563'] },
  { name: 'Night', tones: ['#4a4f7a', '#15172e'] },
  { name: 'Sunset', tones: ['#5b38cf', '#ff8d62'] },
];
export const LOOKS: readonly { id: Material; name: string }[] = [
  { id: 'glossy', name: 'Glossy' },
  { id: 'carved', name: 'Carved' },
  { id: 'metal', name: 'Metal' },
  { id: 'sunk', name: 'Sunk in' },
  { id: 'gradient', name: 'Plain' },
];

const fade = ([a, b]: Tones) => `linear-gradient(${a}, ${b})`;

/** A colour set, shown as a small sign in its own colours. */
function Sign({ t }: { t: LogoTheme }) {
  return (
    <span className="sign" style={{ background: `radial-gradient(circle at 50% 40%, ${t.page[0]}, ${t.page[1]})` }} aria-hidden>
      <i style={{ background: fade(t.frame), borderColor: t.line }} />
      <i style={{ background: fade(t.back), borderColor: t.line }} />
      <b style={{ background: fade(t.banner), borderColor: t.line }}>
        <u style={{ background: fade(t.letters), borderColor: t.line }} />
        <u style={{ background: fade(t.letters), borderColor: t.line }} />
        <u style={{ background: fade(t.letters), borderColor: t.line }} />
      </b>
    </span>
  );
}

export function ThemeCards() {
  const chosen = useDoc().look?.theme,
    busy = useEditor((s) => !!s.busy);
  return (
    <div className="signs" role="radiogroup" aria-label="Colour sets">
      {LOGO_THEMES.map((t) => (
        <button key={t.id} type="button" role="radio" aria-checked={chosen === t.id} disabled={busy} onClick={() => void applyTheme(t.id)}>
          <Sign t={t} />
          <span>{t.name}</span>
        </button>
      ))}
    </div>
  );
}

const PARTS: Record<AreaRole, string> = {
  letter: 'The word',
  second: 'The second word',
  hole: 'This part',
  banner: 'The ribbon',
  tail: 'The ribbon ends',
  frame: 'The frame',
  back: 'The back',
  round: 'This part',
  rest: 'This part',
};
export const partName = (role: AreaRole | undefined, n: number): string =>
  role === 'rest' && n > 1 ? 'These parts' : role && n > 1 ? PARTS[role] : n === 1 && role === 'letter' ? 'One letter' : role ? PARTS[role] : 'This part';

/** Colours and look for what was tapped. */
export function ToneCards({ now, look }: { now: Tones; look: Material }) {
  return (
    <>
      <div className="tones" role="radiogroup" aria-label="Colours">
        {TONES.map((t) => (
          <button
            key={t.name}
            type="button"
            role="radio"
            aria-label={t.name}
            aria-checked={t.tones[0] === now[0] && t.tones[1] === now[1]}
            onClick={() => paintPicked({ tones: t.tones })}
          >
            <i style={{ background: fade(t.tones) }} aria-hidden />
          </button>
        ))}
      </div>
      <div className="chips" role="radiogroup" aria-label="Look">
        {LOOKS.map((l) => (
          <button key={l.id} type="button" role="radio" aria-checked={look === l.id} onClick={() => paintPicked({ look: l.id })}>
            {l.name}
          </button>
        ))}
      </div>
    </>
  );
}
