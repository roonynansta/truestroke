import { useEffect, useState } from 'react';
import { useApp } from './app';
import { useEditor } from './editor';

const PHONE = '(max-width: 720px), (max-height: 480px) and (max-width: 960px)';
export const isPhone = (): boolean => matchMedia(PHONE).matches;
export function usePhone(): boolean {
  const [phone, set] = useState(isPhone);
  useEffect(() => {
    const m = matchMedia(PHONE),
      f = () => set(m.matches);
    m.addEventListener('change', f);
    return () => m.removeEventListener('change', f);
  }, []);
  return phone;
}

/** The easy view guides a photo to a coloured picture in three steps. Phones start in it; anyone can switch. */
export const easyOn = (): boolean => {
  const { easy } = useApp.getState().settings;
  return !!useEditor.getState().history?.present.scan && (easy ?? isPhone());
};
export function useEasy(): boolean {
  const phone = usePhone(),
    easy = useApp((s) => s.settings.easy),
    scan = useEditor((s) => !!s.history?.present.scan);
  return scan && (easy ?? phone);
}
export const setEasy = (easy: boolean): void => useApp.getState().setSettings({ easy });
