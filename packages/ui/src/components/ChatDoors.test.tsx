import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { Btn } from '@nakama/kit';
import { ChatDoors } from './ChatDoors.tsx';

const mocks = vi.hoisted(() => ({ shell: false, invoke: vi.fn(), open: vi.fn(), copy: vi.fn(), status: vi.fn() }));
vi.mock('../lib/daemon.ts', () => ({
  isTauri: () => mocks.shell,
  daemonHttpUrl: (path: string) => `http://127.0.0.1:4372${path}`,
}));
vi.mock('@tauri-apps/api/core', () => ({ invoke: mocks.invoke }));
vi.mock('../lib/openLink.ts', () => ({ openExternal: mocks.open }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(), useState: () => ['', mocks.status] }));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.shell = false;
  mocks.invoke.mockResolvedValue(undefined);
  mocks.open.mockResolvedValue(undefined);
  mocks.copy.mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText: mocks.copy } });
});
afterEach(() => vi.unstubAllGlobals());
const url = 'http://127.0.0.1:4372/overlay/chat/desk';
function buttons() {
  const children = ChatDoors().props.children as ReactElement<{ children: string; onClick: () => Promise<void> }>[];
  return children.filter(child => child && child.type === Btn);
}

it('offers the browser and copy doors outside the shell, with the daemon URL', () => {
  const html = renderToStaticMarkup(<ChatDoors />);
  expect(html).toContain('Open in browser');
  expect(html).toContain('Copy link');
  expect(html).toContain(url);
  expect(html).not.toContain('Open Nakama Chat');
});
it('leaves the window door to the shared header button in the shell, so the row never repeats it', () => {
  mocks.shell = true;
  const html = renderToStaticMarkup(<ChatDoors />);
  expect(html).not.toContain('Open Nakama Chat');
  expect(html).not.toContain('Open chat<');
  expect(html).toContain('Open in browser');
});
it('uses the existing default-browser opener and copies the identical URL', async () => {
  await buttons()[0]!.props.onClick();
  expect(mocks.open).toHaveBeenCalledWith(url);
  await buttons()[1]!.props.onClick();
  expect(mocks.copy).toHaveBeenCalledWith(url);
  expect(mocks.status).toHaveBeenLastCalledWith('Copied.');
});
it('reports opener and clipboard failures without claiming success', async () => {
  mocks.open.mockRejectedValueOnce(new Error('opener refused'));
  await buttons()[0]!.props.onClick();
  expect(mocks.status).toHaveBeenLastCalledWith('opener refused');
  mocks.copy.mockRejectedValueOnce(new Error('clipboard refused'));
  await buttons()[1]!.props.onClick();
  expect(mocks.status).toHaveBeenLastCalledWith(expect.stringMatching(/Could not copy/));
});
