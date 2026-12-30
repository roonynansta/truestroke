import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useApp } from './state/app';
import { openAny, startAutosave } from './state/projects';
import { Home, IMAGE_TYPES } from './home/Home';
import { Editor } from './editor/Editor';
import { PlaceDialog, SaveTemplateDialog, TemplateDialog } from './editor/templates';
import { ExportDialog, NewDialog, QuestionDialog, SettingsDialog, ShortcutsDialog } from './editor/dialogs';
import { IconButton, Tooltips } from './ui/kit';

export function App() {
  const { screen, dialog, toasts, dismiss, updateReady } = useApp();
  const [dropping, setDropping] = useState(false),
    open = useRef<HTMLInputElement>(null);
  useEffect(startAutosave, []);
  useEffect(() => {
    let depth = 0;
    const files = (e: DragEvent) => e.dataTransfer?.types.includes('Files');
    const enter = (e: DragEvent) => {
      if (files(e)) {
        depth++;
        setDropping(true);
      }
    };
    const leave = (e: DragEvent) => {
      if (files(e) && --depth <= 0) {
        depth = 0;
        setDropping(false);
      }
    };
    const over = (e: DragEvent) => {
      if (files(e)) e.preventDefault();
    };
    const drop = (e: DragEvent) => {
      if (!files(e)) return;
      e.preventDefault();
      depth = 0;
      setDropping(false);
      void openAny(e.dataTransfer!.files);
    };
    const paste = (e: ClipboardEvent) => {
      const f = e.clipboardData?.files;
      if (f?.length) {
        e.preventDefault();
        void openAny(f);
      }
    };
    const key = (e: KeyboardEvent) => {
      const app = useApp.getState();
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'o' && !app.dialog) {
        e.preventDefault();
        open.current?.click();
      }
      if (e.key === '?' && app.screen === 'home' && !app.dialog && !(e.target instanceof HTMLInputElement)) app.set({ dialog: 'shortcuts' });
    };
    addEventListener('dragenter', enter);
    addEventListener('dragleave', leave);
    addEventListener('dragover', over);
    addEventListener('drop', drop);
    addEventListener('paste', paste);
    addEventListener('keydown', key);
    return () => {
      removeEventListener('dragenter', enter);
      removeEventListener('dragleave', leave);
      removeEventListener('dragover', over);
      removeEventListener('drop', drop);
      removeEventListener('paste', paste);
      removeEventListener('keydown', key);
    };
  }, []);
  return (
    <>
      {screen === 'editor' ? <Editor /> : <Home />}
      <input
        ref={open}
        id="open-any"
        type="file"
        accept={`${IMAGE_TYPES},.truestroke`}
        hidden
        onChange={(e) => {
          const f = [...(e.target.files ?? [])];
          e.target.value = '';
          void openAny(f);
        }}
      />
      {dialog === 'new' && <NewDialog />}
      {dialog === 'templates' && <TemplateDialog />}
      {dialog === 'save-template' && screen === 'editor' && <SaveTemplateDialog />}
      {dialog === 'place' && screen === 'editor' && <PlaceDialog />}
      {dialog === 'settings' && <SettingsDialog />}
      {dialog === 'shortcuts' && <ShortcutsDialog />}
      {dialog === 'export' && screen === 'editor' && <ExportDialog />}
      <QuestionDialog />
      <div className="toasts" role="region" aria-label="Messages">
        {updateReady && (
          <div className="toast" role="status">
            A new version is ready.
            <button className="btn" onClick={() => void navigator.serviceWorker.getRegistration().then((r) => r?.waiting?.postMessage('activate'))}>
              Reload
            </button>
          </div>
        )}
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.tone}`} role={t.tone === 'error' ? 'alert' : 'status'}>
            <span>{t.text}</span>
            {t.action && (
              <button
                className="btn"
                onClick={() => {
                  t.action!.run();
                  dismiss(t.id);
                }}
              >
                {t.action.label}
              </button>
            )}
            <IconButton small label="Dismiss" onClick={() => dismiss(t.id)}>
              <X size={14} />
            </IconButton>
          </div>
        ))}
      </div>
      {dropping && <div className="drop">Drop your drawing to open it</div>}
      <Tooltips />
    </>
  );
}
