import { create } from 'zustand';
import type { Template } from '@truestroke/core';
import { printTemplate, readTemplate, TEMPLATE_LIMITS, toTemplate } from '@truestroke/core';
import { saveFile } from '../platform/save';
import { useApp } from './app';
import { db } from './db';
import { currentDoc } from './editor';

export interface Entry {
  key: string;
  template: Template;
  /** Added on this device, from a file. */
  own: boolean;
}

/** Every file in the project's `templates` folder. Adding one there is all it takes to add it to the app. */
const files = import.meta.glob<unknown>('../../../../templates/*.json', { eager: true, import: 'default' });
const ORDER = ['big-words', 'big-number', 'versus', 'match-day', 'before-after', 'one-idea'];
const place = (id: string) => (ORDER.includes(id) ? ORDER.indexOf(id) : ORDER.length);
const BUILT_IN: Entry[] = Object.values(files)
  .flatMap((f) => readTemplate(f).template ?? [])
  .sort((a, b) => place(a.id) - place(b.id) || a.name.localeCompare(b.name))
  .map((template) => ({ key: template.id, template, own: false }));

export const useLibrary = create<{ own: Entry[]; problems: { file: string; list: string[] } | null }>(() => ({ own: [], problems: null }));
export const allTemplates = (own: Entry[]): Entry[] => [...own, ...BUILT_IN];

const say = useApp.getState().toast;
let count = 0;
/** The key changes with each reading, so that a corrected file is drawn afresh. */
const entry = (template: Template): Entry => ({ key: `own-${template.id}-${count++}`, template, own: true });

export async function loadOwnTemplates(): Promise<void> {
  try {
    const rows = await db.templates.orderBy('addedAt').reverse().toArray();
    useLibrary.setState({ own: rows.flatMap((r) => readTemplate(r.source).template ?? []).map(entry) });
  } catch {
    /* Without storage there are none. */
  }
}

/** Reads a template file. A good one joins the list on this device; a faulty one says what to put right. */
export async function addTemplateFile(file: File): Promise<Entry | null> {
  if (file.size > TEMPLATE_LIMITS.bytes) {
    useLibrary.setState({ problems: { file: file.name, list: ['The file is too large for a template.'] } });
    return null;
  }
  const source = await file.text(),
    { template, problems } = readTemplate(source);
  if (!template) {
    useLibrary.setState({ problems: { file: file.name, list: problems } });
    return null;
  }
  const e = entry(template);
  useLibrary.setState((s) => ({ problems: null, own: [e, ...s.own.filter((o) => o.template.id !== template.id)] }));
  try {
    await db.templates.put({ id: template.id, source, addedAt: Date.now() });
  } catch {
    say('This browser would not store the template, so it is gone once you close TrueStroke.');
  }
  return e;
}

export async function removeTemplate(e: Entry): Promise<void> {
  useLibrary.setState((s) => ({ own: s.own.filter((o) => o !== e) }));
  await db.templates.delete(e.template.id).catch(() => undefined);
}

/** Writes the open page as a template file and adds it to the list here. */
export async function saveAsTemplate(about: { name: string; about: string; author: string }): Promise<string[] | null> {
  const d = currentDoc();
  if (!d) return null;
  const { file, left } = toTemplate(d, about),
    source = printTemplate(file),
    { template, problems } = readTemplate(source);
  if (!template) return problems;
  if (!(await saveFile(new Blob([source], { type: 'application/json' }), `${template.id}.json`))) return null;
  await addTemplateFile(new File([source], `${template.id}.json`));
  say(`Template saved.${left ? ` ${left === 1 ? 'One picture was' : `${left} pictures were`} left out: a template holds only shapes and words.` : ''}`);
  useApp.getState().set({ dialog: null });
  return null;
}
