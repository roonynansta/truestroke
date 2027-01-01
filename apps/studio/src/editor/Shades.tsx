import { endMerge } from '../state/editor';
import { setExtract } from '../state/workflow';
import { Segments } from '../ui/kit';

/** For logos: only the outline and one colour, or every shade there is. */
export function ShadeChoice({ simple }: { simple: boolean }) {
  return (
    <Segments
      label="How much of the shading to keep"
      value={simple ? 'simple' : 'all'}
      onChange={(v) => {
        setExtract({ simple: v === 'simple', skipInks: [] }, v === 'simple' ? 'Simple logo' : 'All shades');
        endMerge();
      }}
      options={[
        { value: 'simple', label: 'Simple', hint: 'A clean outline and one colour inside' },
        { value: 'all', label: 'All shades', hint: 'Every colour and shade as its own shape' },
      ]}
    />
  );
}
