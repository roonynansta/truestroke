/** Undo history over immutable snapshots. Unchanged parts are shared, so entries stay small. */
export interface History<T> {
  past: { state: T; label: string }[];
  present: T;
  future: { state: T; label: string }[];
  /** Consecutive commits with the same key are merged into one step. */
  mergeKey: string | null;
}

export const createHistory = <T>(present: T): History<T> => ({ past: [], present, future: [], mergeKey: null });

export function commit<T>(h: History<T>, state: T, label: string, mergeKey: string | null = null, limit = 200): History<T> {
  if (state === h.present) return h;
  if (mergeKey && mergeKey === h.mergeKey && h.past.length) return { ...h, present: state, future: [] };
  return { past: [...h.past, { state: h.present, label }].slice(-limit), present: state, future: [], mergeKey };
}

/** Changes the present without a step of its own, e.g. for view settings. */
export const amend = <T>(h: History<T>, state: T): History<T> => ({ ...h, present: state });

/** Ends a run of merged commits; the next commit starts a new step. */
export const seal = <T>(h: History<T>): History<T> => (h.mergeKey ? { ...h, mergeKey: null } : h);

export function undo<T>(h: History<T>): History<T> {
  const last = h.past[h.past.length - 1];
  return last ? { past: h.past.slice(0, -1), present: last.state, future: [{ state: h.present, label: last.label }, ...h.future], mergeKey: null } : h;
}

export function redo<T>(h: History<T>): History<T> {
  const next = h.future[0];
  return next ? { past: [...h.past, { state: h.present, label: next.label }], present: next.state, future: h.future.slice(1), mergeKey: null } : h;
}
