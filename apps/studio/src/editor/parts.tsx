import type { ReactNode } from 'react';
import { endMerge } from '../state/editor';

export function Panel({ children, footer, name }: { children: ReactNode; footer?: ReactNode; name: string }) {
  return (
    <section className="panel" aria-label={name}>
      <div className="panel-scroll">{children}</div>
      {footer && <div className="panel-foot">{footer}</div>}
    </section>
  );
}

const INKS = ['#1c1b1a', '#5b5a57', '#ffffff', '#b5452c', '#d9902f', '#4c7a4a', '#1f86ad', '#3d4d8a', '#7a4a7d'];
export function ColorRow({
  value,
  onChange,
  colors = INKS,
  name = 'Colour',
}: {
  value: string;
  onChange: (c: string) => void;
  colors?: string[];
  name?: string;
}) {
  return (
    <div className="color-row">
      <span className="swatch" style={{ background: value }} data-tip="Any colour">
        <input type="color" aria-label={name} value={value} onChange={(e) => onChange(e.target.value)} onBlur={endMerge} />
      </span>
      <div className="palette">
        {colors.map((c) => (
          <button
            key={c}
            type="button"
            style={{ background: c }}
            aria-label={`${name} ${c}`}
            aria-pressed={c === value}
            onClick={() => {
              onChange(c);
              endMerge();
            }}
          />
        ))}
      </div>
    </div>
  );
}
