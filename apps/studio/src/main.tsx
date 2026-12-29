import '@fontsource-variable/instrument-sans/index.css';
import './styles/base.css';
import './styles/home.css';
import './styles/editor.css';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { applyTheme, useApp } from './state/app';

applyTheme(useApp.getState().settings.theme);
matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => {
  const { theme } = useApp.getState().settings;
  if (theme === 'system') applyTheme(theme);
});

createRoot(document.getElementById('root')!).render(<App />);

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  addEventListener('load', () => {
    void navigator.serviceWorker
      .register('./sw.js')
      .then((r) => {
        const ready = () => {
          if (r.waiting && navigator.serviceWorker.controller) useApp.getState().set({ updateReady: true });
        };
        ready();
        r.addEventListener('updatefound', () => r.installing?.addEventListener('statechange', ready));
      })
      .catch(() => undefined);
    // Reload only when an update takes over, not on the very first visit.
    let had = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (had) location.reload();
      had = true;
    });
  });
}
