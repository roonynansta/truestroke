import { readFileSync } from 'node:fs';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import axe from 'axe-core';
import { beforeEach, expect, it, vi } from 'vitest';
import { App } from '../../apps/studio/src/App';
import { DEFAULT_SETTINGS, useApp } from '../../apps/studio/src/state/app';
import { useEditor } from '../../apps/studio/src/state/editor';

/** jsdom has no layout, so colour contrast is left to tests/unit/contrast.test.ts and the browser tests. */
const check = async (where: string) => {
  const r = await act(() =>
    axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'], rules: { 'color-contrast': { enabled: false } } }),
  );
  expect(r.violations.map((v) => `${where}: ${v.id}: ${v.nodes.map((n) => n.html.slice(0, 160)).join('\n   ')}`)).toEqual([]);
};
const press = (name: string | RegExp) =>
  act(async () => {
    fireEvent.click(screen.getAllByRole('button', { name })[0]!);
  });

beforeEach(() => {
  document.documentElement.lang = 'en';
  document.title = 'TrueStroke Studio';
  vi.stubGlobal('fetch', () => Promise.reject(new Error('offline')));
  useApp.setState({ screen: 'home', dialog: null, toasts: [], settings: { ...DEFAULT_SETTINGS, autosave: false, workingSize: 700 } });
});

it('main screens and dialogs pass automated accessibility rules', async () => {
  render(<App />);
  await check('home');
  for (const dialog of ['Settings', 'Keyboard shortcuts']) {
    await press(dialog);
    await check(dialog);
    act(() => useApp.setState({ dialog: null }));
  }
  const photo = new File([new Uint8Array(readFileSync('apps/studio/public/samples/cat-angled.jpg'))], 'cat.jpg', { type: 'image/jpeg' });
  await act(async () => {
    fireEvent.change(document.querySelector('#photo-input')!, { target: { files: [photo] } });
  });
  await waitFor(() => expect(useApp.getState().screen).toBe('editor'));
  await check('scan');
  await press('Find the lines');
  await waitFor(() => expect(useEditor.getState().stage).toBe('lines'), { timeout: 20_000 });
  await check('lines');
  await press('Refine these lines');
  await waitFor(() => screen.getByText('What changed'));
  await check('refine');
  await press('Compare with the original');
  await check('compare');
  await press('Close comparison');
  await press('Draw on it');
  await check('draw');
  await press('Export');
  await check('export');
});
