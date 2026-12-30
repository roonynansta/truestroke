import { create } from 'zustand';

export type ThemeChoice = 'dark' | 'light' | 'system';
export type DialogName = 'new' | 'export' | 'settings' | 'shortcuts' | 'templates' | 'save-template' | 'place' | null;

export interface Settings {
  theme: ThemeChoice;
  /** Longest side of the working canvas made from a photo. */
  workingSize: number;
  autosave: boolean;
  /** Fingers draw; when off they only move the canvas and a stylus draws. */
  fingerDraws: boolean;
  /** Show the original in blue under new lines. */
  blueUnderlay: boolean;
  /** The easy view with three steps. Null: on phones only. */
  easy: boolean | null;
}

export const DEFAULT_SETTINGS: Settings = { theme: 'dark', workingSize: 2400, autosave: true, fingerDraws: true, blueUnderlay: true, easy: null };

export interface Toast {
  id: number;
  text: string;
  tone: 'info' | 'error';
  action?: { label: string; run: () => void };
}

export interface Question {
  title: string;
  text: string;
  yes: string;
  answer: (ok: boolean) => void;
}

interface AppState {
  question: Question | null;
  /** Asks before something that cannot be undone. */
  ask: (title: string, text: string, yes: string) => Promise<boolean>;
  screen: 'home' | 'editor';
  dialog: DialogName;
  settings: Settings;
  toasts: Toast[];
  updateReady: boolean;
  set: (p: Partial<Pick<AppState, 'screen' | 'dialog' | 'updateReady'>>) => void;
  setSettings: (p: Partial<Settings>) => void;
  toast: (text: string, tone?: Toast['tone'], action?: Toast['action']) => void;
  dismiss: (id: number) => void;
}

const KEY = 'truestroke.settings';
function load(): Settings {
  try {
    return { ...DEFAULT_SETTINGS, ...(JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Settings>) };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function applyTheme(choice: ThemeChoice): void {
  const light = choice === 'light' || (choice === 'system' && matchMedia('(prefers-color-scheme: light)').matches);
  document.documentElement.dataset.theme = light ? 'light' : 'dark';
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', light ? '#f1efe9' : '#17181a');
  dispatchEvent(new Event('truestroke-theme'));
}

let toastId = 0;
export const useApp = create<AppState>((set, get) => ({
  screen: 'home',
  dialog: null,
  settings: load(),
  toasts: [],
  updateReady: false,
  question: null,
  ask: (title, text, yes) =>
    new Promise((ok) =>
      set({
        question: {
          title,
          text,
          yes,
          answer: (v) => {
            set({ question: null });
            ok(v);
          },
        },
      }),
    ),
  set: (p) => set(p),
  setSettings: (p) => {
    const settings = { ...get().settings, ...p };
    set({ settings });
    try {
      localStorage.setItem(KEY, JSON.stringify(settings));
    } catch {
      /* Settings then last for this visit only. */
    }
    if (p.theme) applyTheme(p.theme);
  },
  toast: (text, tone = 'info', action) => {
    const id = ++toastId;
    set({ toasts: [...get().toasts.slice(-2), { id, text, tone, ...(action ? { action } : {}) }] });
    setTimeout(() => get().dismiss(id), tone === 'error' ? 9000 : action ? 8000 : 4500);
  },
  dismiss: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
}));
