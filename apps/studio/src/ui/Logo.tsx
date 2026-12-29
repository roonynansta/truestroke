/** The mark: a shaky blue-pencil line that settles into one clean, weighted stroke. */
export function Logo({ size = 24, title }: { size?: number; title?: string }) {
  const small = size <= 20;
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" role={title ? 'img' : undefined} aria-label={title} aria-hidden={title ? undefined : true}>
      <path
        d={small ? 'M7 41c5-9 8-15 13-18 5-3 8 1 9 6' : 'M6 43l3.2-4.6 1.2.4 2.4-6.2 2.2.2 1.6-5.4 2.6-.6 1.8-3.6 3.2.8 2.6-.6 1.4 3 2.2 1.6.4 3.6'}
        fill="none"
        stroke="var(--accent, #8fd0ea)"
        strokeWidth={small ? 6 : 3.4}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d={
          small
            ? 'M27 27c2 9 5 17 12 17 9 0 14-11 18-24 2 14-5 32-18 32-10 0-15-12-14-24z'
            : 'M29.4 29c1.6 8.6 4.4 15.6 10.6 15.6 8.4 0 13.2-10.4 17.6-23.4.6-1.6 1.6-1.2 1.4.2C57.200 36.600 50.400 51 39.400 51c-8.600 0-12.600-10-13-21.200-.1-2.200 2.600-2.600 3-.8z'
        }
        fill="currentColor"
      />
    </svg>
  );
}
