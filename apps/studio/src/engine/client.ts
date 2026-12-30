import type { Jobs, JobName, Reply } from './protocol';

export class Cancelled extends Error {
  constructor() {
    super('Cancelled');
  }
}
export class Superseded extends Cancelled {}
export class EngineError extends Error {
  constructor(
    message: string,
    readonly missing = false,
  ) {
    super(message);
  }
}

interface Pending {
  resolve: (v: never) => void;
  reject: (e: Error) => void;
  progress?: ((stage: string, fraction: number) => void) | undefined;
}

/**
 * Talks to one engine worker. Jobs run one at a time in the worker; `cancel` ends the worker at
 * once, so even a job deep inside a loop stops, and the next job starts a fresh one.
 */
export class Engine {
  private worker: Worker | null = null;
  private pending = new Map<number, Pending>();
  private next = 1;
  lastMs = 0;

  private start(): Worker {
    if (this.worker) return this.worker;
    const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'truestroke-engine' });
    w.onmessage = ({ data }: MessageEvent<Reply>) => {
      const p = this.pending.get(data.id);
      if (!p) return;
      if (data.type === 'progress') {
        p.progress?.(data.stage, data.fraction);
        return;
      }
      this.pending.delete(data.id);
      if (data.type === 'done') {
        this.lastMs = data.ms;
        p.resolve(data.result as never);
      } else p.reject(new EngineError(data.message, data.missing));
    };
    w.onerror = (e) => {
      e.preventDefault();
      this.drop(new EngineError('The engine ran out of memory or stopped. Try a smaller working size in Settings.'));
    };
    return (this.worker = w);
  }

  run<J extends JobName>(job: J, payload: Jobs[J]['in'], progress?: Pending['progress'], transfer: Transferable[] = []): Promise<Jobs[J]['out']> {
    return new Promise((resolve, reject) => {
      const id = this.next++;
      this.pending.set(id, { resolve, reject, progress });
      try {
        this.start().postMessage({ id, job, payload }, transfer);
      } catch (e) {
        this.pending.delete(id);
        reject(e as Error);
      }
    });
  }

  cancel(): void {
    this.drop(new Cancelled());
  }
  /** Like `cancel`, for work that a newer request replaces; the caller sees no message. */
  cancelQuietly(): void {
    this.drop(new Superseded());
  }

  private drop(reason: Error): void {
    this.worker?.terminate();
    this.worker = null;
    const list = [...this.pending.values()];
    this.pending.clear();
    for (const p of list) p.reject(reason);
  }
}

/** Main worker for full-size work, and a second one so previews never wait behind it. */
export const engine = new Engine();
export const previewEngine = new Engine();
/** Colours areas, apart from the other two so that a tap never waits behind a scan. */
export const paintEngine = new Engine();
